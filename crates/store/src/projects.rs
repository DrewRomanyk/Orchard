use std::collections::BTreeSet;

use orchard_core::{AccountKind, Budget, Disposition, Pace, RoutePolicy, Trigger, lead::Skip};
use serde::Serialize;
use sqlx::{Result, Row as _, SqliteConnection, sqlite::SqliteRow};

use crate::{
    Store, Worker,
    artifact_links::{self, Clock, Over},
    beforehand::{Because, answered_at, end_because, held_by_budget},
    board::tick,
    checks::{ProjectCheck, expect_checks, keep_accepted},
    commands::{Refusal, Tap, Tapped, Touches},
    identities,
    lead_marks::{self, MarkedLead},
    leads::{Which, hand_up},
    pauses::{For, pace},
    read::{HowToTry, PaidByUse, ProjectView, UpstreamView, how_to_try, upstream},
    reviews::review,
    values::{json, new_id},
    who_accepts::end_with_lead,
    workers::Asks,
};

#[derive(Clone, Copy, Debug)]
pub struct NewProject<'a> {
    pub name: &'a str,
    pub repo: &'a str,
    /// The repository that folder belonged to when the owner connected it.
    pub git: &'a str,
    pub base: &'a str,
    pub checks: &'a [ProjectCheck],
    pub how_to_try: Option<&'a HowToTry>,
}

impl NewProject<'_> {
    pub(crate) fn receipt(&self, folder: &str) -> String {
        let how = self.how_to_try.map(|h| (&h.command, &h.opens, &h.note));
        json(&(
            "project",
            self.name,
            folder,
            self.git,
            self.base,
            json(self.checks),
            how,
        ))
    }
}

/// What the owner can change about a project later.
#[derive(Clone, Copy, Debug)]
pub struct Settings<'a> {
    pub name: &'a str,
    pub base: &'a str,
    pub checks: &'a [ProjectCheck],
}

/// Where work runs, as the page proposes it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Agent {
    pub account: String,
    pub asks: Asks,
}

impl Agent {
    pub(crate) fn from(project: &SqliteRow) -> Result<Option<Self>> {
        let account: Option<String> = project.try_get("agent_account")?;
        let Some(account) = account else {
            return Ok(None);
        };
        let asks = Asks {
            model: project.try_get("agent_model")?,
            effort: project.try_get("agent_effort")?,
        };
        Ok(Some(Self { account, asks }))
    }
}

/// Who leads a project, and how.
#[derive(Clone, Copy, Debug)]
pub struct LeadSetting<'a> {
    pub known_as: Option<&'a str>,
    pub account: &'a str,
    /// A worker's question may start it.
    pub starts_itself: bool,
    pub asks: &'a Asks,
}

impl<'a> LeadSetting<'a> {
    fn of(account: &'a str, starts_itself: bool) -> Self {
        Self {
            account,
            starts_itself,
            known_as: None,
            asks: &Asks::NOTHING,
        }
    }
}

/// Where new work starts from and what it is compared with: the base branch, and the branch outside if
/// the owner named one. In a form that is only good to be compared.
fn mark_of_start(base: &str, upstream: Option<&UpstreamView>) -> String {
    json(&(base, upstream.map(branch_outside)))
}

fn branch_outside(of: &UpstreamView) -> (&str, &str, &str) {
    (&of.host, &of.repository, &of.branch)
}

impl ProjectView {
    /// What a tap names that lets work start later.
    pub fn starts_from(&self) -> String {
        mark_of_start(&self.base, self.upstream.as_ref())
    }
}

/// [`ProjectView::starts_from`] as it is now. `None` without the project.
pub(crate) async fn starts_from(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
) -> Result<Option<String>> {
    let base: Option<String> =
        sqlx::query_scalar("SELECT base FROM projects WHERE space=? AND id=?")
            .bind(space)
            .bind(project)
            .fetch_optional(&mut *tx)
            .await?;
    let upstream = upstream(tx, space, project).await?;
    Ok(base.map(|base| mark_of_start(&base, upstream.as_ref())))
}

/// What the page showed of the work that goes on once an account is allowed.
#[derive(Clone, Copy, Debug, Default)]
pub struct Allows<'a> {
    /// What [`Store::starts_when_allowed`] gave, each phase with its [`crate::ToStart::approval`].
    pub starts: &'a [(String, i64)],
    /// What [`Store::continues_when_allowed`] gave, each phase with its [`crate::ToContinue::generation`].
    pub goes_on: &'a [(String, i64)],
    /// It said that agents there go on by themselves from then on, once their news has come.
    pub later: bool,
}

impl Store {
    /// Make an account known. What the owner decided about a known one stays.
    pub async fn save_account(
        &self,
        space: &str,
        id: &str,
        name: &str,
        kind: AccountKind,
    ) -> Result<()> {
        self.change(
            sqlx::query(
                "INSERT INTO accounts(space,id,name,kind) VALUES (?,?,?,?)
            ON CONFLICT(space,id) DO UPDATE SET name=excluded.name, kind=excluded.kind",
            )
            .bind(space)
            .bind(id)
            .bind(name)
            .bind(name_of(&KINDS, kind)),
        )
        .await?;
        Ok(())
    }

    /// The owner decides what an account may spend. If that would let approved work start, it takes
    /// [`Store::allow`] with the names of that work.
    pub async fn set_budget(
        &self,
        tap: Tap<'_>,
        account: &str,
        budget: Budget,
        was: Budget,
    ) -> Result<Tapped<()>> {
        self.decide_budget(tap, account, budget, was, None).await
    }

    /// The owner allows an account without a limit and names what goes on then. If that is anything else
    /// by now, nothing changes, and the owner looks again.
    pub async fn allow(
        &self,
        tap: Tap<'_>,
        account: &str,
        was: Budget,
        allows: Allows<'_>,
        now: Clock<'_>,
    ) -> Result<Tapped<()>> {
        self.decide_budget(tap, account, Budget::NoLimit, was, Some((allows, now)))
            .await
    }

    async fn decide_budget(
        &self,
        tap: Tap<'_>,
        account: &str,
        budget: Budget,
        was: Budget,
        said: Option<(Allows<'_>, Clock<'_>)>,
    ) -> Result<Tapped<()>> {
        let allows = said.map(|(allows, _)| allows).unwrap_or_default();
        let may_start = matches!(budget, Budget::NoLimit | Budget::Left);
        let (budget, was) = (name_of(&BUDGETS, budget), name_of(&BUDGETS, was));
        let shown: BTreeSet<_> = allows.starts.iter().map(|(id, n)| (&**id, *n)).collect();
        let named: BTreeSet<_> = allows.goes_on.iter().map(|(id, n)| (&**id, *n)).collect();
        // Without any it says what it always said, so that it can come again after an update.
        let what = match (shown.is_empty(), allows.later) {
            (_, true) => json(&("budget", account, budget, was, &shown, &named)),
            (true, false) => json(&("budget", account, budget, was)),
            (false, false) => json(&("budget", account, budget, was, &shown)),
        };
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let now: Option<String> =
            sqlx::query_scalar("SELECT budget FROM accounts WHERE space=? AND id=?")
                .bind(tap.space)
                .bind(account)
                .fetch_optional(&mut *tx)
                .await?;
        match now {
            None => return Ok(Refusal::Missing.into()),
            Some(now) if now != was => return Ok(Refusal::Outdated.into()),
            Some(_) => {}
        }
        if may_start {
            if let Some((_, now)) = said {
                // Its wait can be over although no look of the Host has ended it yet.
                let here = Over::CameOn(account);
                artifact_links::end_over(&mut tx, tap.space, here, now()).await?;
            }
            let now = held_by_budget(&mut tx, tap.space, account).await?;
            let now: BTreeSet<_> = now.iter().map(|one| (&*one.phase, one.approval)).collect();
            let goes_on = artifact_links::held_by_budget(&mut tx, tap.space, account).await?;
            let next = goes_on.iter().flatten();
            let next = next.map(|one| (&*one.phase, one.generation));
            if now != shown || next.collect::<BTreeSet<_>>() != named {
                return Ok(Refusal::Outdated.into());
            }
            if goes_on.is_some() {
                if said.is_some() && !allows.later {
                    return Ok(Refusal::Outdated.into());
                }
                artifact_links::others_ask(&mut tx, tap.space, account, &named).await?;
            }
        }
        sqlx::query("UPDATE accounts SET budget=? WHERE space=? AND id=?")
            .bind(budget)
            .bind(tap.space)
            .bind(account)
            .execute(&mut *tx)
            .await?;
        // An answer goes with a budget that was never set, because the owner tapped after they saw that.
        // This is the other way round: they take it back while the answer waits for something.
        if budget != was && budget == name_of(&BUDGETS, Budget::NotSet) {
            end_because(&mut tx, tap.space, Because::Budget(account)).await?;
        }
        tap.record(&mut tx, &what, account, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The owner keeps this much of the account's limit for themselves, or nothing with `None`. `was` is what
    /// the screen showed. Whether it can be kept there at all is for the Host to say.
    pub async fn set_keeps(
        &self,
        tap: Tap<'_>,
        account: &str,
        keeps: Option<u8>,
        was: Option<u8>,
    ) -> Result<Tapped<()>> {
        let what = json(&("keeps", account, keeps, was));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let now: Option<Option<u8>> =
            sqlx::query_scalar("SELECT keeps FROM accounts WHERE space=? AND id=?")
                .bind(tap.space)
                .bind(account)
                .fetch_optional(&mut *tx)
                .await?;
        match now {
            None => return Ok(Refusal::Missing.into()),
            Some(now) if now != was => return Ok(Refusal::Outdated.into()),
            Some(_) => {}
        }
        sqlx::query("UPDATE accounts SET keeps=? WHERE space=? AND id=?")
            .bind(keeps)
            .bind(tap.space)
            .bind(account)
            .execute(&mut *tx)
            .await?;
        tap.record(&mut tx, &what, account, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The owner lets an account start by itself where policy allows it, or stops that. `was` is
    /// what the screen showed.
    pub async fn set_balanced(
        &self,
        tap: Tap<'_>,
        account: &str,
        balanced: bool,
        was: bool,
    ) -> Result<Tapped<()>> {
        let what = json(&("balanced", account, balanced, was));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let now: Option<bool> =
            sqlx::query_scalar("SELECT balanced FROM accounts WHERE space=? AND id=?")
                .bind(tap.space)
                .bind(account)
                .fetch_optional(&mut *tx)
                .await?;
        let Some(now) = now else {
            return Ok(Refusal::Missing.into());
        };
        if now != was {
            return Ok(Refusal::Outdated.into());
        }
        sqlx::query("UPDATE accounts SET balanced=?, choice=choice+1 WHERE space=? AND id=?")
            .bind(balanced)
            .bind(tap.space)
            .bind(account)
            .execute(&mut *tx)
            .await?;
        tap.record(&mut tx, &what, account, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The same for an account that is paid by use. `shown` has to be what is there now: its number
    /// goes up with each change, so a tap that comes late never brings back what was taken back.
    pub async fn set_starts(
        &self,
        tap: Tap<'_>,
        account: &str,
        balanced: bool,
        shown: &PaidByUse,
    ) -> Result<Tapped<()>> {
        let what = json(&("starts", account, balanced, &shown.mark, shown.number));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let set = sqlx::query(
            "UPDATE accounts SET balanced=?, choice=choice+1
            WHERE space=? AND id=? AND by_use=? AND choice=?",
        )
        .bind(balanced)
        .bind(tap.space)
        .bind(account)
        .bind(&shown.mark)
        .bind(shown.number)
        .execute(&mut *tx)
        .await?;
        if set.rows_affected() == 0 {
            return Ok(Refusal::Outdated.into());
        }
        tap.record(&mut tx, &what, account, None).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// Add a project and return its ID.
    pub async fn create_project(
        &self,
        tap: Tap<'_>,
        new: NewProject<'_>,
    ) -> Result<Tapped<String>> {
        let what = new.receipt(new.repo);
        self.add_project(tap, new, what).await
    }

    /// A retry needs only the path on screen, even if the folder has since gone away.
    pub async fn create_empty_project(
        &self,
        tap: Tap<'_>,
        new: NewProject<'_>,
        folder: &str,
    ) -> Result<Tapped<String>> {
        let what = json(&("empty-project", new.name, folder));
        self.add_project(tap, new, what).await
    }

    async fn add_project(
        &self,
        tap: Tap<'_>,
        new: NewProject<'_>,
        what: String,
    ) -> Result<Tapped<String>> {
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::NoWork).await? {
            return Ok(earlier.into());
        }
        let id = create(&mut tx, tap.space, new).await?;
        tap.record(&mut tx, &what, &id, Some(&id)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(id))
    }

    /// A rename never writes a branch or checks, even if they changed in another window.
    pub async fn rename_project(
        &self,
        tap: Tap<'_>,
        project: &str,
        name: &str,
        was: &str,
    ) -> Result<Tapped<()>> {
        let what = json(&("rename", project, name, was));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(earlier.into());
        }
        let changed = sqlx::query("UPDATE projects SET name=? WHERE space=? AND id=? AND name=?")
            .bind(name)
            .bind(tap.space)
            .bind(project)
            .bind(was)
            .execute(&mut *tx)
            .await?;
        if changed.rows_affected() == 0 {
            return Ok(Refusal::Outdated.into());
        }
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The owner changes a project's settings. `was` is what the screen showed.
    ///
    /// New checks count for every task whose design is approved for the first time from now on. The
    /// others keep the ones from their first approval until [`Store::renew_checks`], also if a
    /// design is approved again. An accepted result keeps the checks it was accepted with.
    pub async fn change_project(
        &self,
        tap: Tap<'_>,
        project: &str,
        new: Settings<'_>,
        was: Settings<'_>,
    ) -> Result<Tapped<()>> {
        let space = tap.space;
        let (checks, had) = (json(new.checks), json(was.checks));
        let what = json(&(
            ("settings", project),
            (new.name, new.base, &checks),
            (was.name, was.base, &had),
        ));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(earlier.into());
        }
        let now: Option<(String, String, String)> =
            sqlx::query_as("SELECT name,base,checks FROM projects WHERE space=? AND id=?")
                .bind(space)
                .bind(project)
                .fetch_optional(&mut *tx)
                .await?;
        let Some(now) = now else {
            return Ok(Refusal::Missing.into());
        };
        if (&*now.0, &*now.1, &now.2) != (was.name, was.base, &had) {
            return Ok(Refusal::Outdated.into());
        }
        if checks != had {
            // Before this record existed, a check could only be the project's own.
            sqlx::query(
                "INSERT INTO check_commands(space,project,files,name,item)
                SELECT k.space, k.project, k.files, k.name, c.value
                FROM checks k JOIN projects j ON j.space=k.space AND j.id=k.project,
                json_each(j.checks) c
                WHERE k.space=? AND k.project=? AND json_extract(c.value,'$[0]')=k.name
                ON CONFLICT DO NOTHING",
            )
            .bind(space)
            .bind(project)
            .execute(&mut *tx)
            .await?;
            sqlx::query(
                "INSERT INTO task_checks(space,task,checks) SELECT t.space, t.id, ?3 FROM tasks t
                WHERE t.space=?1 AND t.project=?2 AND EXISTS (SELECT 1 FROM publications b
                    WHERE b.space=t.space AND b.task=t.id) ON CONFLICT DO NOTHING",
            )
            .bind(space)
            .bind(project)
            .bind(&had)
            .execute(&mut *tx)
            .await?;
        }
        sqlx::query("UPDATE projects SET name=?, base=?, checks=? WHERE space=? AND id=?")
            .bind(new.name)
            .bind(new.base)
            .bind(&checks)
            .bind(space)
            .bind(project)
            .execute(&mut *tx)
            .await?;
        if new.base != was.base {
            end_because(&mut tx, space, Because::StartsFrom(project)).await?;
        }
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The owner says where the project's work goes outside of this computer, or nowhere. `was` is
    /// what the screen showed.
    pub async fn set_upstream(
        &self,
        tap: Tap<'_>,
        project: &str,
        new: Option<&UpstreamView>,
        was: Option<&UpstreamView>,
    ) -> Result<Tapped<()>> {
        let words = |one: Option<&UpstreamView>| {
            one.map(|u| match &u.opens {
                None => json(&(&u.host, &u.repository, &u.branch)),
                Some(opens) => json(&(&u.host, &u.repository, &u.branch, opens)),
            })
        };
        let what = json(&("upstream", project, words(new), words(was)));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(earlier.into());
        }
        let known: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM projects WHERE space=? AND id=?)")
                .bind(tap.space)
                .bind(project)
                .fetch_one(&mut *tx)
                .await?;
        if !known {
            return Ok(Refusal::Missing.into());
        }
        if upstream(&mut tx, tap.space, project).await?.as_ref() != was {
            return Ok(Refusal::Outdated.into());
        }
        // An older Host could leave the right behind while disconnected.
        if new.is_none() || was.is_none() {
            crate::wishes::end_create_rule(&mut tx, tap, project, None).await?;
            crate::draft_rights::disconnect(&mut tx, tap, project).await?;
        }
        sqlx::query("DELETE FROM upstreams WHERE space=? AND project=?")
            .bind(tap.space)
            .bind(project)
            .execute(&mut *tx)
            .await?;
        if let Some(new) = new {
            sqlx::query(
                "INSERT INTO upstreams(space,project,kind,host,repository,branch,opens)
                VALUES (?,?,'github',?,?,?,?)",
            )
            .bind(tap.space)
            .bind(project)
            .bind(&new.host)
            .bind(&new.repository)
            .bind(&new.branch)
            .bind(&new.opens)
            .execute(&mut *tx)
            .await?;
        }
        if new.map(branch_outside) != was.map(branch_outside) {
            end_because(&mut tx, tap.space, Because::StartsFrom(project)).await?;
        }
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The owner says how they try a result of the project, or takes that away. `was` is what the
    /// screen showed. It starts nothing.
    pub async fn set_how_to_try(
        &self,
        tap: Tap<'_>,
        project: &str,
        new: Option<&HowToTry>,
        was: Option<&HowToTry>,
    ) -> Result<Tapped<()>> {
        let words = |one: Option<&HowToTry>| one.map(HowToTry::kept);
        let what = json(&("how to try", project, words(new), words(was)));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(earlier.into());
        }
        let known: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM projects WHERE space=? AND id=?)")
                .bind(tap.space)
                .bind(project)
                .fetch_one(&mut *tx)
                .await?;
        if !known {
            return Ok(Refusal::Missing.into());
        }
        if how_to_try(&mut tx, tap.space, project).await?.as_ref() != was {
            return Ok(Refusal::Outdated.into());
        }
        sqlx::query("DELETE FROM how_to_try WHERE space=? AND project=?")
            .bind(tap.space)
            .bind(project)
            .execute(&mut *tx)
            .await?;
        if let Some(new) = new {
            save_how_to_try(&mut tx, tap.space, project, new).await?;
        }
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The owner lets the project's present checks count for a task that kept older ones. They
    /// run on the current save of every phase that is not accepted. `was` and `now` are both
    /// lists as the screen showed them. A dropped task has to be taken up first.
    pub async fn renew_checks(
        &self,
        tap: Tap<'_>,
        task: &str,
        now: &[ProjectCheck],
        was: &[ProjectCheck],
        accept_under: Option<i64>,
    ) -> Result<Tapped<()>> {
        let space = tap.space;
        let (now, was) = (json(now), json(was));
        let what = json(&("renew checks", task, &now, &was));
        let what = match accept_under {
            Some(number) => json(&(what, "checks accept", number)),
            None => what,
        };
        let mut tx = self.write().await?;
        if let Some(earlier) = tap.earlier(&mut tx, &what, Touches::Task(task)).await? {
            return Ok(earlier.into());
        }
        let found: Option<(String, String, String)> = sqlx::query_as(
            "SELECT o.project, o.list, j.checks FROM checks_of o
            JOIN projects j ON j.space=o.space AND j.id=o.project WHERE o.space=? AND o.task=?",
        )
        .bind(space)
        .bind(task)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((project, counts, present)) = found else {
            return Ok(Refusal::Missing.into());
        };
        // The owner chose them with the author and the copy on screen.
        if review(&mut tx, space, task).await?.is_some() {
            return Ok(Refusal::ReviewKeepsChecks.into());
        }
        if (&counts, &present) != (&was, &now) {
            return Ok(Refusal::Outdated.into());
        }
        keep_accepted(&mut tx, space, &project, task, "").await?;
        if let Some(number) = accept_under {
            let current = crate::beforehand::read(&mut tx, space, Some(task)).await?;
            let Some(one) = current.get(task).filter(|one| one.number == number) else {
                return Ok(Refusal::Outdated.into());
            };
            let setting: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT 1 FROM tasks_with_setting WHERE space=? AND task=?)",
            )
            .bind(space)
            .bind(task)
            .fetch_one(&mut *tx)
            .await?;
            if setting
                || now == "[]"
                || was == now
                || crate::needs_person::held(
                    &mut tx,
                    space,
                    orchard_core::needs_person::Action::Accept,
                    crate::needs_person::About::Task(task),
                )
                .await?
                .is_some()
                || crate::checks_accept::choice(&mut tx, space, task, one)
                    .await?
                    .is_empty()
            {
                return Ok(Refusal::Outdated.into());
            }
        }
        if was != now {
            sqlx::query("UPDATE beforehand SET checks_accept=number IS ? WHERE space=? AND task=? AND ended IS NULL")
                .bind(accept_under).bind(space).bind(task).execute(&mut *tx).await?;
        }
        sqlx::query("DELETE FROM task_checks WHERE space=? AND task=?")
            .bind(space)
            .bind(task)
            .execute(&mut *tx)
            .await?;
        let open: Vec<(String, String)> = sqlx::query_as(
            "SELECT phase, files FROM phase_facts
            WHERE space=? AND task=? AND accepted=0 AND files IS NOT NULL ORDER BY position",
        )
        .bind(space)
        .bind(task)
        .fetch_all(&mut *tx)
        .await?;
        for (phase, files) in open {
            expect_checks(&mut tx, space, &phase, &files).await?;
        }
        tap.record(&mut tx, &what, task, Some(&project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The agent that the page proposes for new work in this project. It permits nothing, and each
    /// approval and each start still names its own. `was` is what the screen showed.
    pub async fn choose_agent(
        &self,
        tap: Tap<'_>,
        project: &str,
        new: Option<&Agent>,
        was: Option<&Agent>,
    ) -> Result<Tapped<()>> {
        let space = tap.space;
        let what = json(&("agent", project, new, was));
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(earlier.into());
        }
        let row = sqlx::query("SELECT * FROM projects WHERE space=? AND id=?")
            .bind(space)
            .bind(project)
            .fetch_optional(&mut *tx)
            .await?;
        let Some(row) = row else {
            return Ok(Refusal::Missing.into());
        };
        if Agent::from(&row)?.as_ref() != was {
            return Ok(Refusal::Outdated.into());
        }
        if let Some(new) = new
            && stored_policy(&mut tx, space, &new.account).await?.is_none()
        {
            return Ok(Refusal::Missing.into());
        }
        set_agent(&mut tx, space, project, new, false).await?;
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(()))
    }

    /// The same as [`Store::choose_lead`] for one whose tool takes its own model.
    pub async fn set_lead(
        &self,
        tap: Tap<'_>,
        project: &str,
        account: Option<&str>,
        starts_itself: bool,
        was: Option<(&str, bool)>,
        working: Option<i64>,
    ) -> Result<Tapped<Option<Worker>>> {
        let new = account.map(|account| LeadSetting::of(account, starts_itself));
        let was = was.map(|(account, starts_itself)| LeadSetting::of(account, starts_itself));
        self.choose_lead(tap, project, new, was, working).await
    }

    /// Give a project a Lead on this account, change it, or turn it off with `None`.
    ///
    /// Turning it off or choosing another account fences the current one and gives its open
    /// questions and results to the owner. It ends what the Lead may accept, for good. The Host must
    /// stop the worker this returns. Another model counts from
    /// the next run on. `starts_itself` is the owner's consent. It is not kept for a plan that may
    /// never start by itself.
    ///
    /// `was` and `working` are what the screen showed: the setting, and the generation of the
    /// Lead's run if one was going on.
    pub async fn choose_lead(
        &self,
        tap: Tap<'_>,
        project: &str,
        new: Option<LeadSetting<'_>>,
        was: Option<LeadSetting<'_>>,
        working: Option<i64>,
    ) -> Result<Tapped<Option<Worker>>> {
        let space = tap.space;
        let account = new.map(|new| new.account);
        let starts_itself = new.is_some_and(|new| new.starts_itself);
        let asks = |setting: Option<LeadSetting<'_>>| {
            setting.map_or(Asks::NOTHING, |setting| setting.asks.clone())
        };
        let (asks, asked) = (asks(new), asks(was));
        let was = was.map(|was| (was.account, was.starts_itself));
        let what = json(&("lead", project, account, starts_itself, was, working));
        // Without a choice it is stored as it always was, so that the tap can come again.
        let what = match (&asks, &asked) == (&Asks::NOTHING, &Asks::NOTHING) {
            true => what,
            false => json(&(what, &asks, &asked)),
        };
        let mut tx = self.write().await?;
        if let Some(earlier) = tap
            .earlier(&mut tx, &what, Touches::Project(project))
            .await?
        {
            return Ok(earlier.into());
        }
        type Before = (Option<String>, bool, Option<String>, Option<String>);
        let before: Option<Before> = sqlx::query_as(concat!(
            "SELECT j.lead_account, j.lead_starts_itself AND ",
            crate::beforehand::confirmed_sign_in!(
                "a",
                "j.lead_person",
                "j.lead_sign_outs",
                "j.lead_known_as"
            ),
            ", j.lead_model, j.lead_effort FROM projects j
            LEFT JOIN accounts a ON a.space=j.space AND a.id=j.lead_account
            WHERE j.space=? AND j.id=?"
        ))
        .bind(space)
        .bind(project)
        .fetch_optional(&mut *tx)
        .await?;
        let Some((before, started_itself, model, effort)) = before else {
            return Ok(Refusal::Missing.into());
        };
        let marked = |account: &str, asks: &Asks| MarkedLead {
            account: account.into(),
            model: asks.model.clone(),
            effort: asks.effort.clone(),
        };
        let (marked_was, marked_now) = (
            before.as_deref().map(|account| marked(account, &asked)),
            account.map(|account| marked(account, &asks)),
        );
        let now: Option<i64> = sqlx::query_scalar(
            "SELECT generation FROM workers JOIN phases p USING(space)
            WHERE space=? AND p.id=phase AND state='active' AND p.project=? AND p.task IS NULL",
        )
        .bind(space)
        .bind(project)
        .fetch_optional(&mut *tx)
        .await?;
        let setting = before.as_deref().map(|account| (account, started_itself));
        if (was, &asked, working) != (setting, &Asks { model, effort }, now) {
            return Ok(Refusal::Outdated.into());
        }
        let mut may_ever = false;
        if let Some(account) = account {
            let Some(policy) = stored_policy(&mut tx, space, account).await? else {
                return Ok(Refusal::Missing.into());
            };
            let decided = RoutePolicy {
                budget: Budget::NoLimit,
                balanced: true,
                ..policy
            };
            // A pause ends, and this setting stays.
            let answer = decided.evaluate(Trigger::LeadQuestion, Pace::Runs);
            may_ever = answer == Disposition::EligibleForDispatch;
        }
        let mut fenced: Option<(String, i64)> = None;
        if before.is_some() && before.as_deref() != account {
            let turned_off = Skip::TurnedOff;
            hand_up(&mut tx, space, project, Which::All, turned_off).await?;
            fenced = sqlx::query_as(
                "UPDATE workers SET state='fenced' WHERE space=?1 AND state='active' AND phase=
                (SELECT id FROM phases WHERE space=?1 AND project=?2 AND task IS NULL)
                RETURNING phase,generation",
            )
            .bind(space)
            .bind(project)
            .fetch_optional(&mut *tx)
            .await?;
        }
        if before.as_deref() != account {
            // After the results of this Lead have gone to the owner, with the reason.
            end_with_lead(&mut tx, tap, project).await?;
        }
        sqlx::query(
            "UPDATE projects SET lead_account=?1, lead_starts_itself=?2, lead_model=?3, lead_effort=?4,
            (lead_person,lead_sign_outs,lead_known_as)=(SELECT observed_person,sign_outs,?7 FROM accounts
                WHERE space=?5 AND id=?1 AND ?2 AND signed_out IS NOT 1)
            WHERE space=?5 AND id=?6",
        )
        .bind(account)
        .bind(starts_itself && may_ever)
        .bind(&asks.model)
        .bind(&asks.effort)
        .bind(space)
        .bind(project)
        .bind(new.and_then(|setting| setting.known_as))
        .execute(&mut *tx)
        .await?;
        if account.is_some() {
            place_for_lead(&mut tx, space, project).await?;
        }
        let ended = fenced.as_ref().map(|(_, generation)| *generation);
        lead_marks::changed(&mut tx, space, project, marked_was, marked_now, ended).await?;
        tap.record(&mut tx, &what, project, Some(project)).await?;
        tx.commit().await?;
        Ok(Tapped::Done(fenced.map(|(phase, generation)| Worker {
            space: space.into(),
            phase,
            generation,
        })))
    }
}

/// Gives its ID.
pub(crate) async fn create(
    tx: &mut SqliteConnection,
    space: &str,
    new: NewProject<'_>,
) -> Result<String> {
    let id = new_id(&mut *tx, "j").await?;
    sqlx::query("INSERT INTO projects(space,id,name,repo,git,base,checks) VALUES (?,?,?,?,?,?,?)")
        .bind(space)
        .bind(&id)
        .bind(new.name)
        .bind(new.repo)
        .bind(new.git)
        .bind(new.base)
        .bind(json(new.checks))
        .execute(&mut *tx)
        .await?;
    identities::give(&mut *tx, space, &id, new.name).await?;
    if let Some(how) = new.how_to_try {
        save_how_to_try(&mut *tx, space, &id, how).await?;
    }
    // Nothing of it is accepted yet, so there is no old merge to find.
    sqlx::query("INSERT INTO first_looks(space,project,at) VALUES (?,?,?)")
        .bind(space)
        .bind(&id)
        .bind(tick(&mut *tx).await?)
        .execute(tx)
        .await?;
    Ok(id)
}

/// The place where the Lead of a project works, which it keeps whoever leads.
pub(crate) async fn place_for_lead(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
) -> Result<()> {
    let id = new_id(&mut *tx, "p").await?;
    sqlx::query(
        "INSERT INTO phases(space,id,project,position,name,purpose,proof,read_only,skills)
        SELECT ?1,?2,?3,0,'Lead','','',1,'[]' WHERE NOT EXISTS
        (SELECT 1 FROM phases WHERE space=?1 AND project=?3 AND task IS NULL)",
    )
    .bind(space)
    .bind(id)
    .bind(project)
    .execute(tx)
    .await?;
    Ok(())
}

pub(crate) async fn agent_of(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
) -> Result<Option<Agent>> {
    let row = sqlx::query("SELECT * FROM projects WHERE space=? AND id=?")
        .bind(space)
        .bind(project)
        .fetch_one(tx)
        .await?;
    Agent::from(&row)
}

/// With `only_the_first`, one that the project has by now stays.
pub(crate) async fn set_agent(
    tx: &mut SqliteConnection,
    space: &str,
    project: &str,
    agent: Option<&Agent>,
    only_the_first: bool,
) -> Result<()> {
    sqlx::query(
        "UPDATE projects SET agent_account=?, agent_model=?, agent_effort=?
        WHERE space=? AND id=? AND (agent_account IS NULL OR NOT ?)",
    )
    .bind(agent.map(|agent| &agent.account))
    .bind(agent.and_then(|agent| agent.asks.model.as_ref()))
    .bind(agent.and_then(|agent| agent.asks.effort.as_ref()))
    .bind(space)
    .bind(project)
    .bind(only_the_first)
    .execute(tx)
    .await?;
    Ok(())
}

/// What the owner decided about an account, with every other gate open. The Host's own policy
/// covers those, and the stricter of the two holds.
pub(crate) async fn stored_policy(
    tx: &mut SqliteConnection,
    space: &str,
    account: &str,
) -> Result<Option<RoutePolicy>> {
    let stored: Option<(String, String, bool, bool, bool)> = sqlx::query_as(
        "SELECT kind,budget,balanced,by_use IS NOT NULL,
            EXISTS (SELECT 1 FROM plugin_accounts p WHERE p.space=a.space AND p.account=a.id)
        FROM accounts a WHERE space=? AND id=?",
    )
    .bind(space)
    .bind(account)
    .fetch_optional(tx)
    .await?;
    Ok(
        stored.map(|(kind, budget, balanced, by_use, by_plugin)| RoutePolicy {
            route: match kind_named(&kind) {
                kind if by_use => kind.route_by_use(),
                kind => kind.route(),
            },
            source_allowed: true,
            provider_allowed: true,
            data_allowed: true,
            // Orchard starts agents only by itself. So nothing starts on an account of a plugin,
            // whatever the owner said about it then.
            grant_active: !by_plugin,
            budget: budget_named(&budget),
            balanced,
        }),
    )
}

/// Dispatch policy's answer, from the Host's policy and the stored account together. Read in the
/// transaction that starts the work, so a budget that just ran out counts, and so does a
/// pause, a yes that was just taken back, or that every start needs a person now.
/// `None` means there is no such account.
pub(crate) async fn dispatch(
    tx: &mut SqliteConnection,
    space: &str,
    account: &str,
    policy: RoutePolicy,
    trigger: Trigger,
    start: For<'_>,
) -> Result<Option<Disposition>> {
    let stored = stored_policy(tx, space, account).await?;
    let tapped = match (trigger, start) {
        (Trigger::Answered, For::Phase(phase)) => answered_at(tx, space, phase).await?,
        _ => None,
    };
    let pace = pace(tx, space, start, tapped).await?;
    let answer = |policy: RoutePolicy| policy.evaluate(trigger, pace);
    Ok(stored.map(|stored| answer(stored).min(answer(policy))))
}

const KINDS: [(AccountKind, &str); 4] = [
    (AccountKind::StandIn, "stand_in"),
    (AccountKind::Codex, "codex"),
    (AccountKind::Antigravity, "antigravity"),
    (AccountKind::Claude, "claude"),
];

const BUDGETS: [(Budget, &str); 4] = [
    (Budget::NotSet, "not_set"),
    (Budget::NoLimit, "no_limit"),
    (Budget::Left, "left"),
    (Budget::Spent, "spent"),
];

fn name_of<T: PartialEq + Copy>(names: &[(T, &'static str)], value: T) -> &'static str {
    let found = names.iter().find(|(known, _)| *known == value);
    found.expect("every value is listed").1
}

pub(crate) fn kind_name(kind: AccountKind) -> &'static str {
    name_of(&KINDS, kind)
}

/// The schema allows no other name. If one appears anyway, take the strictest plan.
pub(crate) fn kind_named(name: &str) -> AccountKind {
    let found = KINDS.iter().find(|(_, known)| *known == name);
    found.map_or(AccountKind::Claude, |(kind, _)| *kind)
}

/// As with [`kind_named`], anything unknown is the strictest.
pub(crate) fn budget_named(name: &str) -> Budget {
    let found = BUDGETS.iter().find(|(_, known)| *known == name);
    found.map_or(Budget::Spent, |(budget, _)| *budget)
}

async fn save_how_to_try(
    db: &mut SqliteConnection,
    space: &str,
    project: &str,
    how: &HowToTry,
) -> Result<()> {
    sqlx::query("INSERT INTO how_to_try(space,project,command,opens,note) VALUES (?,?,?,?,?)")
        .bind(space)
        .bind(project)
        .bind(json(&how.command))
        .bind(&how.opens)
        .bind(&how.note)
        .execute(db)
        .await?;
    Ok(())
}
