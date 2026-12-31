// Guards rights: nothing merges a change that somebody holds, and the end of a hold merges nothing
//! Somebody holds the merge of one change, in Orchard or where it is. Nothing merges it then, and taking
//! the hold away merges nothing either. And what merges by itself was checked and reviewed exactly as it is.

mod before_holds;
#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;
#[allow(dead_code)] // Each journey uses its own part of it.
mod outside;

use std::collections::BTreeMap;

use desk::*;
use orchard_core::{
    artifact::{Choice, Condition, DraftOf, Field, Look, No, Of, Test, Type, Value, Values, Who},
    merging::{MergeOf, Merging},
    needs_person::Action,
};
use orchard_store::{
    ActionEnd, ActionState, ActionWords, Allowed, ByRule, HeldElsewhere, HoldView, Kept,
    KindProposes, NeedsAt, NewAction, NewRule, NotNow, OfKind, PreparedAction, Refusal, RulePlace,
    Seen, SeenArchiving, Tapped, ToActFor,
};
use sqlx::Result;

const MERGE: &str = "merge";
const ADDRESS: &str = "https://github.com/tide/timer/pull/7";
/// Where its repository is one day.
const MOVED: &str = "https://github.com/shore/timer/pull/7";
const OTHER: &str = "https://github.com/tide/timer/pull/8";

fn field(name: &str, test: Test) -> Vec<Condition> {
    vec![Condition {
        of: Of::Field(name.into()),
        test,
    }]
}

/// Its kind can tell all that a merge needs.
fn kind() -> OfKind {
    let mut kind = outside::letters("files");
    let fields = [
        ("on_hold", Type::YesNo),
        ("held_by", Type::Text),
        ("against", Type::Number),
        ("checks", Type::Text),
        ("green", Type::YesNo),
        ("approvals", Type::Number),
        ("draft", Type::YesNo),
        ("was_draft", Type::YesNo),
        ("drafts_again", Type::Number),
    ];
    kind.fields.extend(fields.map(|(name, of)| Field {
        name: name.into(),
        of,
        per_version: false,
    }));
    let merge = outside::as_the_kind_has_it(MERGE, "files");
    kind.acts.insert(MERGE.into(), merge);
    kind.merge = Some(MergeOf {
        hold: "on_hold".into(),
        held_by: "held_by".into(),
        under_way: vec![],
        unopposed: field("against", Test::AtMost(0.0)),
        checked: field("green", Test::Is(Value::YesNo(true))),
        no_checks: field("checks", Test::Is(Value::Text("none".into()))),
        reviewed: field("approvals", Test::AtLeast(1.0)),
    });
    // Nothing acts at a pull request whose kind cannot tell whether it is a draft.
    kind.draft = Some(DraftOf {
        field: "draft".into(),
        ever: "was_draft".into(),
        again: "drafts_again".into(),
        ends: "make_ready".into(),
    });
    kind
}

/// The same for a kind that says nothing about a merge.
fn silent() -> OfKind {
    OfKind {
        merge: None,
        ..kind()
    }
}

fn words() -> ActionWords {
    ActionWords {
        title: "Merge".into(),
        changes: String::new(),
        protects: String::new(),
        risk: None,
        acts_as: None,
        seen_by_others: true,
        can_be_undone: false,
    }
}

/// Everything there is as it should be, at this commit.
fn good(commit: &str) -> Look {
    let mut look = outside::Letter::default().look();
    look.link = Some(ADDRESS.into());
    look.reading.version = commit.into();
    let fields = [
        ("on_hold", Value::YesNo(false)),
        ("against", Value::Number(0.0)),
        ("checks", Value::Text("passed".into())),
        ("green", Value::YesNo(true)),
        ("approvals", Value::Number(1.0)),
        ("draft", Value::YesNo(false)),
        ("was_draft", Value::YesNo(false)),
        ("drafts_again", Value::Number(0.0)),
    ];
    let fields = fields.map(|(name, value)| (name.to_owned(), value));
    look.reading.fields.extend(fields);
    look
}

fn but(mut look: Look, name: &str, value: Option<Value>) -> Look {
    match value {
        Some(value) => look.reading.fields.insert(name.into(), value),
        None => look.reading.fields.remove(name),
    };
    look
}

fn held(commit: &str) -> Look {
    let look = but(good(commit), "on_hold", Some(Value::YesNo(true)));
    but(look, "held_by", Some(Value::Text("set by lee".into())))
}

struct Change {
    action: &'static str,
    desk: Desk,
    kind: OfKind,
    task: String,
    id: String,
}

impl Change {
    /// The owner lets Orchard merge it by itself, and nothing stands in the way.
    async fn open() -> Result<Self> {
        let desk = Desk::open().await?;
        let task = desk.ready("Alarms").await?;
        let mut new = outside::letter("7", &task);
        new.link = Some(ADDRESS);
        let ids = outside::link(&desk.store, "home", new).await?;
        let change = Self {
            action: MERGE,
            desk,
            kind: kind(),
            task,
            id: ids.artifact,
        };
        // Without this the store lets nothing out at all.
        let (store, files) = (&change.desk.store, BTreeMap::new());
        for kind in ["letter", "card", "note"] {
            done(store.agree_to_kind(tap(), kind, "files", &files).await?);
        }
        change.reads(&good("one")).await?;
        change.lets_merge().await?;
        Ok(change)
    }

    async fn lets_merge(&self) -> Result<()> {
        self.lets("letter").await
    }

    async fn lets(&self, kind: &str) -> Result<()> {
        let choice = Choice {
            who: Who::ByItself,
            conditions: field("signed", Test::Is(Value::YesNo(false))),
            input: BTreeMap::new(),
            every_hours: None,
            ready: None,
            again: None,
        };
        let new = NewRule {
            kind,
            action: self.action,
            place: RulePlace::Project,
            choice: Some(&choice),
            says: "As soon as it can",
            digest: "files",
            was: 0,
        };
        let (store, project) = (&self.desk.store, &self.desk.project);
        done(store.set_rule(tap(), project, new, 1).await?);
        Ok(())
    }

    async fn reads(&self, look: &Look) -> Result<()> {
        let at = ("home", &*self.id);
        outside::see_as(&self.desk.store, at, 1, &self.kind, look).await?;
        Ok(())
    }

    /// Nobody could read it this time.
    async fn cannot_read(&self, id: &str) -> Result<()> {
        let sql = "UPDATE artifacts SET why='No answer.', why_since=1 WHERE id=?";
        let done = sqlx::query(sql).bind(id).execute(&self.desk.raw);
        assert_eq!(done.await?.rows_affected(), 1);
        Ok(())
    }

    /// Something else in Orchard, for this task, that knows the same change. Its link and its own.
    async fn card(&self, task: &str) -> Result<(String, String)> {
        let mut new = outside::letter("card-7", task);
        let address = ADDRESS.to_uppercase();
        (new.kind, new.title, new.link) = ("card", "The card", Some(address.as_str()));
        let ids = outside::link(&self.desk.store, "home", new).await?;
        Ok((ids.link, ids.artifact))
    }

    /// Another kind knows something at this address, and the owner lets Orchard merge that by itself too.
    async fn by_another_kind(&self, link: &str) -> Result<String> {
        self.lets("card").await?;
        let mut new = outside::letter("card-7", &self.task);
        (new.kind, new.link) = ("card", Some(link));
        Ok(outside::link(&self.desk.store, "home", new).await?.artifact)
    }

    /// Another one of the same kind.
    async fn letter(&self, theirs: &str, link: &str) -> Result<String> {
        let mut new = outside::letter(theirs, &self.task);
        new.link = Some(link);
        Ok(outside::link(&self.desk.store, "home", new).await?.artifact)
    }

    async fn linked(&self, (kind, theirs): (&str, &str), task: &str, link: &str) -> Result<String> {
        let mut new = outside::letter(theirs, task);
        (new.kind, new.link) = (kind, Some(link));
        Ok(outside::link(&self.desk.store, "home", new).await?.artifact)
    }

    /// The project with everything so far is deleted, and the owner lets the same in the next one.
    async fn begins_anew(&mut self) -> Result<()> {
        let (next, task) = self.elsewhere().await?;
        let mine = std::mem::replace(&mut self.desk.project, next);
        self.archives(&mine, true).await?;
        self.task = task;
        for kind in ["letter", "card", "note"] {
            self.lets(kind).await?;
        }
        Ok(())
    }

    async fn at(&self, id: &str, link: &str, look: Look) -> Result<()> {
        let mut look = look;
        look.link = Some(link.into());
        outside::see_as(&self.desk.store, ("home", id), 1, &self.kind, &look).await?;
        Ok(())
    }

    /// What the kind of that one says about the change, which can tell all of it.
    async fn card_reads(&self, card: &str, look: Look) -> Result<()> {
        let mut look = look;
        look.link = Some(ADDRESS.to_uppercase());
        let at = ("home", card);
        outside::see_as(&self.desk.store, at, 1, &kind(), &look).await?;
        Ok(())
    }

    /// The owner archives this project, and deletes it if they want that too.
    async fn archives(&self, project: &str, deletes: bool) -> Result<()> {
        let store = &self.desk.store;
        let now = store.archiving("home", project).await?;
        let seen = SeenArchiving {
            newest: now.newest,
            open_tasks: now.open_tasks,
            ..SeenArchiving::default()
        };
        done(store.archive_project(tap(), project, seen).await?);
        if deletes {
            let all = store.archived_projects("home").await?;
            let old = all.iter().find(|one| one.id == project).unwrap();
            let gone = store.delete_project(
                tap(),
                project,
                old.pause,
                &old.name,
                old.only_here(&Default::default()),
                Default::default(),
            );
            done(gone.await?);
        }
        Ok(())
    }

    /// A task of another project.
    async fn elsewhere(&mut self) -> Result<(String, String)> {
        let other = new_project(&self.desk.store).await?;
        let here = std::mem::replace(&mut self.desk.project, other);
        let task = self.desk.ready("Elsewhere").await?;
        Ok((std::mem::replace(&mut self.desk.project, here), task))
    }

    /// A program was asked and has not answered yet.
    async fn begins_to_look(&self) -> Result<i64> {
        let look = self.desk.store.begin_look("home", &self.id, 1);
        Ok(look.await?.expect("it may be asked"))
    }

    async fn keeps(&self, look: i64, said: &Look) -> Result<()> {
        let store = &self.desk.store;
        let kept = store.keep_look("home", &self.id, look, &self.kind, Seen::Reading(said), 1);
        assert!(matches!(kept.await?, Kept::Kept { .. }));
        Ok(())
    }

    async fn look(&self) -> Result<i64> {
        let look = sqlx::query_scalar("SELECT kept FROM artifacts WHERE id=?");
        look.bind(&self.id).fetch_one(&self.desk.raw).await
    }

    async fn plan(&self) -> Result<Option<PreparedAction>> {
        let wanted = ByRule {
            look: self.look().await?,
            what: self.wanted(),
            kind: &self.kind,
            operation: &outside::request(),
            words: &|given, _| Ok((given.clone(), words())),
        };
        self.desk.store.prepare_action("home", wanted, 9).await
    }

    fn wanted(&self) -> ToActFor<'_> {
        ToActFor {
            artifact: &self.id,
            action: self.action,
            task: &self.task,
            draft: None,
        }
    }

    /// Whether it goes by itself now. It is written down if it does.
    async fn by_rule(&self) -> Result<Allowed> {
        let wanted = ByRule {
            look: self.look().await?,
            what: self.wanted(),
            kind: &self.kind,
            operation: &outside::request(),
            words: &|given, _| Ok((given.clone(), words())),
        };
        self.desk.store.begin_by_rule("home", wanted, 9).await
    }

    async fn rests_as(&self, why: Merging, when: &str) -> Result<()> {
        let no = Allowed::No(NotNow::Rule(No::Merging(why)));
        assert_eq!(self.by_rule().await?, no, "{when}");
        assert_eq!(self.plan().await?.map(|_| ()), None, "{when}");
        Ok(())
    }

    async fn taps(&self, action: &str) -> Result<Tapped<String>> {
        self.taps_as(action, &outside::request()).await
    }

    async fn taps_as(&self, action: &str, operation: &str) -> Result<Tapped<String>> {
        let there = self.desk.store.artifact("home", &self.id).await?;
        let there = there.unwrap().artifact;
        self.taps_from(action, operation, there.reading).await
    }

    async fn taps_from(
        &self,
        action: &str,
        operation: &str,
        reading: i64,
    ) -> Result<Tapped<String>> {
        let there = self
            .desk
            .store
            .artifact("home", &self.id)
            .await?
            .unwrap()
            .artifact;
        let new = NewAction {
            artifact: &self.id,
            action,
            runs: action,
            given: &Values::new(),
            input: &Values::new(),
            version: &there.version,
            reading,
            shown: "files",
            kind: &self.kind,
            words: &words(),
            operation,
            proposal: None,
            again_of: None,
            names: &[],
            tasks: &[],
            retry_of: None,
        };
        self.desk.store.begin_action(tap(), new, 9).await
    }

    async fn hold(&self) -> Result<i64> {
        Ok(done(self.desk.store.hold_merge(tap(), &self.id).await?))
    }

    /// The one that holds it, by the owner or by what its source says.
    async fn held_at(&self, id: &str) -> Result<Option<String>> {
        let store = &self.desk.store;
        if let Some(hold) = store.hold("home", id).await? {
            return Ok(Some(hold.on.map_or(id.into(), |(there, _)| there)));
        }
        let other = store.held_elsewhere("home", id).await?;
        Ok(other.filter(|one| one.held).map(|one| one.id))
    }

    async fn ends(&self, number: i64) -> Result<Tapped<()>> {
        self.desk.store.end_hold(tap(), &self.id, number).await
    }

    /// The questions to the owner that Home shows.
    async fn at_home(&self) -> Result<i64> {
        let sql = "SELECT count(*) FROM actions_for_owner WHERE artifact=?";
        let all = sqlx::query_scalar(sql).bind(&self.id);
        all.fetch_one(&self.desk.raw).await
    }

    async fn asks(&self) -> Result<Vec<(String, String)>> {
        let sql = "SELECT state, why FROM artifact_actions WHERE by='rule' AND state='asks'";
        sqlx::query_as(sql).fetch_all(&self.desk.raw).await
    }

    /// Orchard sent these files as this commit, for a phase that is or is not a review of another one.
    async fn sent(&self, commit: &str) -> Result<String> {
        let result = self.desk.accept_all(&self.task).await?;
        let sql =
            "INSERT INTO sendings(space,id,task,result,kind,host,repository,public,base,branch,
                parent,files,author,title,text,credit,at,sent_by,commit_id,state,number,stood,
                branch_there,request_there,artifact,line)
            SELECT space,'s-1',?2,id,'github','github.com','tide/timer',0,'main','orchard/x','base',
                files,'Kim','Alarms','','',1,?5,?3,'opened',7,'open','yes','yes',?4,?2||'-1'
                FROM results WHERE id=?1";
        let done = sqlx::query(sql)
            .bind(&result)
            .bind(&self.task)
            .bind(commit)
            .bind(&self.id)
            .bind(tap().owner);
        assert_eq!(done.execute(&self.desk.raw).await?.rows_affected(), 1);
        Ok(result)
    }

    /// How many are deleted and still count for others, with nothing in it that anybody can read.
    async fn left(&self) -> Result<i64> {
        let sql = "SELECT count(DISTINCT x.artifact) FROM (
            SELECT artifact, kind||address AS says FROM artifact_addresses
            UNION SELECT artifact, version FROM held_versions
            UNION SELECT artifact, '' FROM needs_person WHERE artifact IS NOT NULL) x
            WHERE x.artifact NOT IN (SELECT id FROM artifacts)";
        let readable = "SELECT count(*) FROM artifact_addresses a LEFT JOIN held_versions v
            ON v.artifact=a.artifact WHERE length(a.kind)<>64 OR length(a.address)<>64
            OR a.artifact NOT IN (SELECT id FROM artifacts) AND (length(a.artifact)<>64
                OR v.version<>'' AND v.version NOT LIKE 'deleted ________________________________%')";
        let none: i64 = sqlx::query_scalar(readable)
            .fetch_one(&self.desk.raw)
            .await?;
        assert_eq!(none, 0);
        sqlx::query_scalar(sql).fetch_one(&self.desk.raw).await
    }

    async fn recorded_merge(&self, id: &str) -> Result<()> {
        let sql = "SELECT EXISTS(SELECT 1 FROM artifact_actions x, json_each(x.does) d
            WHERE x.id=? AND d.value='merge')";
        let recorded: bool = sqlx::query_scalar(sql)
            .bind(id)
            .fetch_one(&self.desk.raw)
            .await?;
        assert!(recorded);
        Ok(())
    }

    async fn sql(&self, sql: &str) -> Result<()> {
        sqlx::raw_sql(sql).execute(&self.desk.raw).await?;
        Ok(())
    }
}

fn refused<T: std::fmt::Debug>(tapped: Tapped<T>, why: Refusal) {
    match tapped {
        Tapped::Refused(no) if no == why => {}
        other => panic!("not {why:?}: {other:?}"),
    }
}

fn goes(allowed: Allowed) -> String {
    match allowed {
        Allowed::Now { id, .. } => id,
        other => panic!("it does not go: {other:?}"),
    }
}

/// Nobody works on that change any more, so nothing happens to its pull request without a tap of the owner.
/// What still had to look at it is no less than before.
#[tokio::test]
async fn a_rule_leaves_the_pull_request_of_a_change_that_is_out_alone() -> Result<()> {
    let mut change = Change::open().await?;
    change.sent("one").await?;
    change.desk.another_change(&change.task).await?;
    let of = format!("UPDATE sendings SET artifact='{}'", change.id);
    change.sql(&of).await?;
    let planned = change.plan().await?;
    assert!(planned.is_some(), "it could be merged");
    let out = |is: &str| format!("UPDATE lines SET out_by={is} WHERE number=1");
    change.sql(&out("1")).await?;
    let over = Allowed::No(NotNow::TaskIsOver);
    assert_eq!(change.by_rule().await?, over);
    assert_eq!(change.plan().await?.map(|_| ()), None);

    // Somebody else opened it, and the step that it was linked to is of that change.
    let by_hand = "UPDATE sendings SET artifact=NULL, number=9;
        UPDATE artifact_links SET phase=(SELECT id FROM phases WHERE position=1)";
    change.sql(by_hand).await?;
    assert_eq!(change.by_rule().await?, over);
    // Another kind knows it too, and the owner linked that one to the whole task.
    let card = change.by_another_kind(ADDRESS).await?;
    change.card_reads(&card, good("one")).await?;
    let first = std::mem::replace(&mut change.id, card.clone());
    assert_eq!(change.by_rule().await?, over);
    let raw = &change.desk.raw;
    let next: String = sqlx::query_scalar("SELECT id FROM phases WHERE line=?1||'-2' LIMIT 1")
        .bind(&change.task)
        .fetch_one(raw)
        .await?;
    let not_its = change.desk.store.of_other_changes("home", &next).await?;
    assert_eq!(not_its, [first.clone(), card.clone()].into());
    let news = async || -> Result<Vec<Option<String>>> {
        let all = "SELECT phase FROM link_phases";
        sqlx::query_scalar(all).fetch_all(raw).await
    };
    let nobody = [None, None];
    assert_eq!(news().await?, nobody, "the next change hears nothing of it");
    // Also if its agent says that it is of their step.
    let asks = "UPDATE artifact_links SET phase=?, confirmed=0, by='agent' WHERE artifact=?";
    let asks = sqlx::query(asks)
        .bind(&next)
        .bind(&card)
        .execute(raw)
        .await?;
    assert_eq!(asks.rows_affected(), 1);
    assert_eq!(news().await?, nobody);
    let back = "UPDATE artifact_links SET phase=NULL, confirmed=1, by='owner' WHERE phase=?";
    sqlx::query(back).bind(&next).execute(raw).await?;
    // The same for another task that has it.
    let other = change.desk.task("Colors").await?;
    let moves = format!("UPDATE artifact_links SET task='{other}' WHERE artifact='{card}'");
    change.sql(&moves).await?;
    assert_eq!(change.by_rule().await?, over);
    // An agent can say of anything that it is of its step.
    change
        .sql("UPDATE artifact_links SET confirmed=0 WHERE phase IS NOT NULL")
        .await?;
    assert_ne!(change.by_rule().await?, over);
    change
        .sql("UPDATE artifact_links SET confirmed=1; UPDATE artifact_links SET ended=1 WHERE phase IS NULL")
        .await?;
    change.id = first;
    change.sql(&out("NULL")).await?;
    assert!(change.plan().await?.is_some(), "it is back");
    // Nobody knows of which change it is, only that its commit is one that was sent for this one. So the review of
    // that is still to come, whether somebody works on the change or not.
    let review =
        "UPDATE artifact_links SET phase=NULL; UPDATE phases SET review=1 WHERE position=1";
    change.sql(review).await?;
    // A missing review can still arrive. It cannot bring back a change the design left out.
    for (is, reason) in [("NULL", Merging::Unreviewed), ("1", Merging::Out)] {
        change.sql(&out(is)).await?;
        change.rests_as(reason, is).await?;
    }
    done(change.taps(MERGE).await?);
    Ok(())
}

/// The owner sets it in Orchard. Their own tap does not go around it, everything else at the change goes on,
/// and it is theirs to say when it ends.
#[tokio::test]
async fn a_hold_of_the_owner_stops_their_rule_and_their_own_tap() -> Result<()> {
    let change = Change::open().await?;
    let store = &change.desk.store;
    let number = change.hold().await?;
    assert_eq!(change.hold().await?, number, "one is enough");
    let hold = store.hold("home", &change.id).await?;
    let HoldView { number: at, by, .. } = hold.expect("it is there");
    assert_eq!((at, &*by), (number, tap().owner));
    change.rests_as(Merging::Held, "a hold").await?;
    refused(change.taps(MERGE).await?, Refusal::Held);
    // A new commit is on hold as well.
    change.reads(&good("two")).await?;
    change.rests_as(Merging::Held, "another commit").await?;
    refused(change.taps(MERGE).await?, Refusal::Held);
    done(change.taps("remark").await?);

    // It is no setting of the space, and no such setting ends it.
    let all = store.needs_person("home", NeedsAt::Space).await?.unwrap();
    assert!(all.iter().all(|one| one.here.is_none()), "{all:?}");
    let space = NeedsAt::Space;
    refused(
        store
            .needs_no_person(tap(), space, number, (&[], &[]))
            .await?,
        Refusal::Outdated,
    );
    let other = done((store.always_needs_person(tap(), space, Action::Merge)).await?);
    assert_ne!(other, number);
    done(
        store
            .needs_no_person(tap(), space, other, (&[], &[]))
            .await?,
    );
    change.rests_as(Merging::Held, "still").await?;

    refused(change.ends(number + 100).await?, Refusal::Outdated);
    done(change.ends(number).await?);
    refused(change.ends(number).await?, Refusal::Outdated);
    assert_eq!(store.hold("home", &change.id).await?, None);
    done(change.taps(MERGE).await?);
    // An old page ends no newer one.
    let newer = change.hold().await?;
    refused(change.ends(number).await?, Refusal::Outdated);
    assert_ne!(newer, number);
    Ok(())
}

/// Whoever takes a hold away merges nothing with that, in Orchard or where it is. The rule asks the owner
/// once, and acts by itself again at the next commit.
#[tokio::test]
async fn the_end_of_a_hold_merges_nothing() -> Result<()> {
    for at_its_source in [false, true] {
        let change = Change::open().await?;
        let ends = async || -> Result<()> {
            match at_its_source {
                true => change.reads(&held("one")).await?,
                false => drop(change.hold().await?),
            }
            change.rests_as(Merging::Held, "a hold").await?;
            match at_its_source {
                true => change.reads(&good("one")).await,
                false => {
                    let hold = change.desk.store.hold("home", &change.id).await?;
                    done(change.ends(hold.unwrap().number).await?);
                    change.reads(&good("one")).await
                }
            }
        };
        ends().await?;
        let asked = Allowed::No(NotNow::AskedOwner);
        assert_eq!(change.by_rule().await?, asked, "{at_its_source}");
        assert_eq!(change.by_rule().await?, asked, "{at_its_source}: once");
        let asks = change.asks().await?;
        assert_eq!(asks.len(), 1);
        assert!(asks[0].1.contains("on hold"), "{asks:?}");
        assert_eq!(change.at_home().await?, 1);

        // While it is on hold again, nobody is asked for what could not happen anyway.
        match at_its_source {
            true => change.reads(&held("one")).await?,
            false => drop(change.hold().await?),
        }
        assert_eq!(change.at_home().await?, 0, "{at_its_source}");
        let hold = change.desk.store.hold("home", &change.id).await?;
        if let Some(hold) = hold {
            done(change.ends(hold.number).await?);
        }
        change.reads(&good("one")).await?;
        assert_eq!(change.at_home().await?, 1, "{at_its_source}");
        change.reads(&good("two")).await?;
        goes(change.by_rule().await?);
    }
    Ok(())
}

/// Nobody looked between the new commit and the end of the hold. It was on hold all the same.
#[tokio::test]
async fn a_commit_that_came_during_a_hold_waits_too() -> Result<()> {
    let change = Change::open().await?;
    let number = change.hold().await?;
    done(change.ends(number).await?);
    change.reads(&good("two")).await?;
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);
    change.reads(&good("three")).await?;
    goes(change.by_rule().await?);

    // A look was on its way while the hold ended. It saw the commit from before, so it says nothing about
    // what came in the meantime.
    let change = Change::open().await?;
    let number = change.hold().await?;
    let look = change.begins_to_look().await?;
    done(change.ends(number).await?);
    change.keeps(look, &good("one")).await?;
    change.reads(&good("two")).await?;
    assert_eq!(change.by_rule().await?, asked);
    change.reads(&good("three")).await?;
    goes(change.by_rule().await?);

    // Several came, and somebody goes back to an earlier one.
    let change = Change::open().await?;
    let number = change.hold().await?;
    for commit in ["two", "three"] {
        change.reads(&good(commit)).await?;
    }
    done(change.ends(number).await?);
    for commit in ["four", "one", "two", "three", "four"] {
        change.reads(&good(commit)).await?;
        assert_eq!(change.by_rule().await?, asked, "{commit}");
    }
    change.reads(&good("five")).await?;
    goes(change.by_rule().await?);

    // The same if something else holds it. That one never saw the commit in between.
    let change = Change::open().await?;
    let (_, card) = change.card(&change.task).await?;
    change.card_reads(&card, held("revision-1")).await?;
    for commit in ["two", "three"] {
        change.reads(&good(commit)).await?;
    }
    change.card_reads(&card, good("revision-1")).await?;
    for commit in ["four", "two"] {
        change.reads(&good(commit)).await?;
        assert_eq!(change.by_rule().await?, asked, "{commit}");
    }

    // At its source nobody can tell when the label went.
    let change = Change::open().await?;
    change.reads(&held("one")).await?;
    change.reads(&good("two")).await?;
    assert_eq!(change.by_rule().await?, asked);
    change.reads(&good("one")).await?;
    assert_eq!(
        change.by_rule().await?,
        asked,
        "the first version seen under the label"
    );
    Ok(())
}

/// Unknown is no "no", whoever wants to merge.
#[tokio::test]
async fn a_hold_that_nobody_can_read_stops_it_too() -> Result<()> {
    let change = Change::open().await?;
    change.reads(&but(good("one"), "on_hold", None)).await?;
    change.rests_as(Merging::HoldUnknown, "no word").await?;
    refused(change.taps(MERGE).await?, Refusal::HoldUnknown);
    done(change.taps("remark").await?);
    change.reads(&good("one")).await?;
    change.cannot_read(&change.id).await?;
    refused(change.taps(MERGE).await?, Refusal::HoldUnknown);
    assert!(!matches!(change.by_rule().await?, Allowed::Now { .. }));

    // It was on hold, then nobody could read it, and then the hold is gone. That starts nothing.
    let change = Change::open().await?;
    change.reads(&held("one")).await?;
    refused(change.taps(MERGE).await?, Refusal::Held);
    change.reads(&but(good("one"), "on_hold", None)).await?;
    change.reads(&good("two")).await?;
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);
    Ok(())
}

/// The program has everything ready and asks for the last time. A hold from right before that counts.
#[tokio::test]
async fn a_hold_in_the_last_moment_still_stops_it() -> Result<()> {
    for by in ["nobody", "the owner", "a label"] {
        let change = Change::open().await?;
        let operation = outside::request();
        let tapped = done(change.taps_as(MERGE, &operation).await?);
        match by {
            "the owner" => drop(change.hold().await?),
            "a label" => change.reads(&held("one")).await?,
            _ => {}
        }
        let sent = (change.desk.store).send_tapped("home", &tapped, &operation, &change.kind, 9);
        assert_eq!(sent.await?, by == "nobody", "a tap, held by {by}");
    }
    for is_held in [false, true] {
        let change = Change::open().await?;
        let plan = change.plan().await?.expect("it is ready");
        if is_held {
            change.hold().await?;
        }
        let sent = change.desk.store.send_prepared("home", &plan, 9).await?;
        let began = "SELECT count(*) FROM artifact_actions WHERE state='running'";
        let began = sqlx::query_scalar(began).fetch_one(&change.desk.raw);
        let began: i64 = began.await?;
        assert_eq!((sent.is_ok(), began), (!is_held, i64::from(!is_held)));
        if let Err(why) = sent {
            assert!(why.contains("holds this merge"), "{why}");
        }
    }
    Ok(())
}

/// It is about this one change and no setting. Everything else merges as before.
#[tokio::test]
async fn a_hold_on_one_change_holds_no_other() -> Result<()> {
    let mut change = Change::open().await?;
    let held = change.id.clone();
    change.hold().await?;
    let store = &change.desk.store;
    let kept = store.kept_at_artifact("home", &held).await?;
    assert!(kept.is_empty(), "a hold is told as one: {kept:?}");
    let kept = store.kept_at_task("home", &change.task).await?;
    assert!(kept.is_empty(), "{kept:?}");
    let mut new = outside::letter("8", &change.task);
    new.link = Some(OTHER);
    change.id = outside::link(store, "home", new).await?.artifact;
    let mut look = good("one");
    look.link = Some(OTHER.into());
    change.reads(&look).await?;
    let id = goes(change.by_rule().await?);
    let of = "SELECT artifact FROM artifact_actions WHERE id=?";
    let of = sqlx::query_scalar(of).bind(&id).fetch_one(&change.desk.raw);
    let of: String = of.await?;
    assert_eq!(of, change.id);
    change.id = held;
    change.rests_as(Merging::Held, "the first one").await
}

/// Two kinds know the same pull request. A hold is about the change, whoever would merge it.
#[tokio::test]
async fn a_hold_counts_for_everything_that_knows_the_same_change() -> Result<()> {
    let change = Change::open().await?;
    let (_, card) = change.card(&change.task).await?;
    change.card_reads(&card, good("one")).await?;
    let store = &change.desk.store;
    let number = done(store.hold_merge(tap(), &card).await?);
    change.rests_as(Merging::Held, "the other one").await?;
    refused(change.taps(MERGE).await?, Refusal::Held);
    assert_eq!(change.held_at(&change.id).await?.as_ref(), Some(&card));
    done(change.ends(number).await?);
    done(change.taps(MERGE).await?);

    // Each of two cards holds it, whichever Orchard knew first, by the owner or by a label.
    for (at_first, label) in [(true, true), (true, false), (false, true), (false, false)] {
        let change = Change::open().await?;
        let store = &change.desk.store;
        let (link, first) = change.card(&change.task).await?;
        let mut new = outside::letter("card-8", &change.task);
        (new.kind, new.link) = ("card", Some(ADDRESS));
        let second = outside::link(store, "home", new).await?.artifact;
        for id in [&first, &second] {
            change.card_reads(id, good("one")).await?;
        }
        let there = if at_first { &first } else { &second };
        match label {
            true => change.card_reads(there, held("one")).await?,
            false => drop(done(store.hold_merge(tap(), there).await?)),
        }
        let when = format!("{at_first} {label}");
        change.rests_as(Merging::Held, &when).await?;
        refused(change.taps(MERGE).await?, Refusal::Held);
        change.reads(&good("two")).await?;
        change.rests_as(Merging::Held, &when).await?;
        // Whether the first one is still there changes nothing for the second.
        done(store.unlink(tap(), &link, 1, 3).await?);
        change.reads(&good("three")).await?;
        if !at_first {
            change.rests_as(Merging::Held, &when).await?;
        }
    }
    Ok(())
}

/// Only one of the two kinds can tell. What it said last counts for the other one, until nobody asks it.
#[tokio::test]
async fn what_one_kind_knows_about_a_hold_counts_for_the_other_one() -> Result<()> {
    let mut change = Change::open().await?;
    let (link, card) = change.card(&change.task).await?;
    change.kind = silent();
    // The next thing that is missing, if there is no hold.
    const NONE: Merging = Merging::Unchecked;
    let store = &change.desk.store;
    let says = async |held: Option<bool>| {
        let word = store.held_elsewhere("home", &change.id).await?;
        let title = || word.as_ref().map(|one| one.title.clone()).unwrap();
        let expected = held.map(|held| HeldElsewhere {
            id: word.as_ref().unwrap().id.clone(),
            title: title(),
            held,
        });
        assert_eq!(word, expected);
        Ok::<_, sqlx::Error>(())
    };
    change.rests_as(Merging::HoldUnknown, "never read").await?;
    refused(change.taps(MERGE).await?, Refusal::HoldUnknown);
    says(Some(false)).await?;
    change.card_reads(&card, held("one")).await?;
    change.rests_as(Merging::Held, "a label").await?;
    refused(change.taps(MERGE).await?, Refusal::Held);
    says(Some(true)).await?;
    done(change.taps("remark").await?);
    // Nobody can see it any more, and that is no end of it.
    let none = but(good("one"), "on_hold", None);
    change.card_reads(&card, none.clone()).await?;
    change.rests_as(Merging::Held, "still").await?;
    change.card_reads(&card, good("one")).await?;
    change.rests_as(NONE, "the label is gone").await?;
    says(None).await?;
    change.card_reads(&card, none).await?;
    change.rests_as(Merging::HoldUnknown, "no word").await?;
    refused(change.taps(MERGE).await?, Refusal::HoldUnknown);
    change.card_reads(&card, good("one")).await?;
    change.cannot_read(&card).await?;
    change.rests_as(Merging::HoldUnknown, "no answer").await?;
    let gone = "UPDATE artifacts SET gone=1 WHERE kind='card'";
    change.sql(gone).await?;
    change.rests_as(NONE, "it is not there any more").await?;
    change.card_reads(&card, held("one")).await?;
    change.rests_as(Merging::Held, "it is back").await?;
    // Nobody looks at it from here on, so nobody can say when that label goes.
    done(store.unlink(tap(), &link, 1, 3).await?);
    change.rests_as(NONE, "its link ended").await?;
    done(change.taps(MERGE).await?);

    // The same one in a project that the owner archives.
    let mut change = Change::open().await?;
    let (other, task) = change.elsewhere().await?;
    let (_, card) = change.card(&task).await?;
    change.card_reads(&card, held("one")).await?;
    change.rests_as(Merging::Held, "a label").await?;
    change.archives(&other, false).await?;
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);
    assert_eq!(change.at_home().await?, 1);
    Ok(())
}

/// Both kinds can tell, but only one looked while the label was there. Whoever takes it away merges nothing
/// through the other one either.
#[tokio::test]
async fn the_end_of_a_hold_at_one_kind_merges_nothing_through_the_other() -> Result<()> {
    for ends in ["the label", "the link", "the project"] {
        let mut change = Change::open().await?;
        let (other, task) = change.elsewhere().await?;
        let (link, card) = change.card(&task).await?;
        change.card_reads(&card, good("one")).await?;
        change.card_reads(&card, held("one")).await?;
        // This one began to look before the end and is kept after it. The next commit came in between.
        let look = change.begins_to_look().await?;
        match ends {
            "the label" => change.card_reads(&card, good("one")).await?,
            "the link" => drop(done(change.desk.store.unlink(tap(), &link, 1, 3).await?)),
            _ => change.archives(&other, true).await?,
        }
        change.keeps(look, &good("one")).await?;
        let asked = Allowed::No(NotNow::AskedOwner);
        assert_eq!(change.by_rule().await?, asked, "{ends}");
        assert_eq!(change.at_home().await?, 1, "{ends}");
        change.reads(&good("two")).await?;
        assert_eq!(change.by_rule().await?, asked, "{ends}: it came before");
        change.reads(&good("three")).await?;
        goes(change.by_rule().await?);
    }
    // While the label is there, Home asks nothing about the other one.
    let change = Change::open().await?;
    let (_, card) = change.card(&change.task).await?;
    change.card_reads(&card, held("one")).await?;
    change.card_reads(&card, good("one")).await?;
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);
    assert_eq!(change.at_home().await?, 1);
    change.card_reads(&card, held("one")).await?;
    assert_eq!(change.at_home().await?, 0);
    Ok(())
}

/// The hold was set at the one whose project goes. The owner never ended it.
#[tokio::test]
async fn a_hold_stays_when_the_project_goes_in_which_it_was_set() -> Result<()> {
    let mut change = Change::open().await?;
    let (other, task) = change.elsewhere().await?;
    let (_, card) = change.card(&task).await?;
    change.card_reads(&card, good("one")).await?;
    let first = done(change.desk.store.hold_merge(tap(), &card).await?);
    change.card_reads(&card, good("two")).await?;
    let store = &change.desk.store;
    done(store.end_hold(tap(), &card, first).await?);
    done(store.hold_merge(tap(), &card).await?);
    let was = store.hold("home", &card).await?.unwrap();
    change.archives(&other, true).await?;
    let hold = store.hold("home", &change.id).await?;
    let hold = hold.expect("it still counts");
    assert_eq!((hold.at, hold.by), (was.at, was.by));
    change.rests_as(Merging::Held, "after that").await?;
    done(change.ends(hold.number).await?);
    // Only the one that is gone ever saw this commit.
    change.reads(&good("three")).await?;
    change.reads(&good("two")).await?;
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);
    change.reads(&good("four")).await?;
    goes(change.by_rule().await?);
    Ok(())
}

/// Its repository moved, and only one of the two heard of that. The other one may never look again.
#[tokio::test]
async fn a_hold_stays_when_the_change_gets_another_address() -> Result<()> {
    let asked = || Allowed::No(NotNow::AskedOwner);
    for next in [Some(MOVED), None] {
        let at = |commit: &str| {
            let mut look = good(commit);
            look.link = next.map(Into::into);
            look
        };
        // The owner set it at the one that hears of it later, and at the one that hears of it now.
        for at_card in [true, false] {
            let change = Change::open().await?;
            let store = &change.desk.store;
            let (_, card) = change.card(&change.task).await?;
            change.card_reads(&card, good("one")).await?;
            let there = if at_card { &card } else { &change.id };
            let set = done(store.hold_merge(tap(), there).await?);
            change.reads(&at("one")).await?;
            change.rests_as(Merging::Held, "another address").await?;
            refused(change.taps(MERGE).await?, Refusal::Held);
            change.reads(&at("two")).await?;
            change.rests_as(Merging::Held, "another commit").await?;
            // It still names the old address, and that parts nothing.
            change.card_reads(&card, good("two")).await?;
            change
                .rests_as(Merging::Held, "the other one is read")
                .await?;

            // It is one hold, so one tap ends it, and that merges nothing.
            done(change.ends(set).await?);
            assert_eq!(change.held_at(&card).await?, None);
            assert_eq!(change.by_rule().await?, asked());
        }
    }

    // Its source names no address any more, and something else still finds it by the last one.
    let change = Change::open().await?;
    let set = change.hold().await?;
    let mut look = good("one");
    look.link = None;
    change.reads(&look).await?;
    let (_, card) = change.card(&change.task).await?;
    let hold = change.held_at(&card).await?;
    assert_eq!(hold.as_ref(), Some(&change.id));
    done(change.desk.store.end_hold(tap(), &card, set).await?);

    // What was held before stays held, wherever Orchard saw that.
    let change = Change::open().await?;
    let (_, card) = change.card(&change.task).await?;
    change.card_reads(&card, held("two")).await?;
    for _ in 0..2 {
        change.card_reads(&card, good("three")).await?;
    }
    change.reads(&good("four")).await?;
    change.reads(&good("two")).await?;
    assert!(change.plan().await?.is_none(), "only the card saw it");
    change.reads(&good("four")).await?;
    let mut moved = good("two");
    moved.link = Some(MOVED.into());
    change.reads(&moved).await?;
    assert_eq!(change.by_rule().await?, asked());
    Ok(())
}

/// Only the other one sees it, and its own work is finished, so nobody would read it for that.
#[tokio::test]
async fn a_label_goes_along_to_another_address() -> Result<()> {
    let change = Change::open().await?;
    let task = change.desk.ready("Another").await?;
    let (_, card) = change.card(&task).await?;
    change.desk.accept_all(&task).await?;
    let finished = sqlx::query("UPDATE plans SET done=1 WHERE task=?").bind(&task);
    finished.execute(&change.desk.raw).await?;
    change.card_reads(&card, held("one")).await?;
    let at_new = |commit: &str| {
        let mut look = good(commit);
        look.link = Some(MOVED.into());
        look
    };
    for commit in ["one", "two", "three"] {
        change.reads(&at_new(commit)).await?;
        change.rests_as(Merging::Held, commit).await?;
        refused(change.taps(MERGE).await?, Refusal::Held);
        let all = change.desk.store.to_look("home", 1_000_000_000_000).await?;
        assert!(all.iter().any(|one| one.id == card), "{commit}");
    }
    // It still says the old address, now and later, and that parts nothing.
    change.card_reads(&card, held("three")).await?;
    change.rests_as(Merging::Held, "the old address").await?;
    change.reads(&at_new("three")).await?;
    change.rests_as(Merging::Held, "the new one again").await?;
    // Once the label is away, both go on as ever, although each of them names its own address.
    for _ in 0..2 {
        change.card_reads(&card, good("three")).await?;
        change.reads(&at_new("three")).await?;
    }
    assert_eq!(change.by_rule().await?, Allowed::No(NotNow::AskedOwner));
    // That each says something else is no news, and it opens no hold again that is over.
    change.card_reads(&card, good("four")).await?;
    change.reads(&at_new("four")).await?;
    goes(change.by_rule().await?);
    let readings = async || {
        let sql = "SELECT id, reading, link FROM artifacts ORDER BY id";
        sqlx::query_as::<_, (String, i64, String)>(sql)
            .fetch_all(&change.desk.raw)
            .await
    };
    let before = readings().await?;
    change.card_reads(&card, good("four")).await?;
    change.reads(&at_new("four")).await?;
    assert_eq!(readings().await?, before);
    Ok(())
}

/// Its repository moved, and a new one with the old name has a pull request with the same number. Whoever is
/// read first, a hold on one of the two is none on the other, and nobody ends it there.
#[tokio::test]
async fn two_of_one_kind_at_one_address_are_two_changes() -> Result<()> {
    for card_first in [None, Some(true), Some(false)] {
        let mut change = Change::open().await?;
        let old = change.id.clone();
        let card = match card_first {
            Some(true) => Some(change.card(&change.task).await?.1),
            _ => None,
        };
        let new = change.letter("8", ADDRESS).await?;
        let card = match card_first {
            Some(false) => Some(change.card(&change.task).await?.1),
            _ => card,
        };
        change.at(&new, ADDRESS, good("other")).await?;
        if let Some(card) = &card {
            change.card_reads(card, good("one")).await?;
        }
        let set = change.hold().await?;
        if let Some(card) = &card {
            let hold = change.held_at(card).await?;
            assert_eq!(hold.as_ref(), Some(&old), "{card_first:?}");
        }
        for _ in 0..2 {
            change.at(&old, MOVED, good("one")).await?;
            change.at(&new, ADDRESS, good("other")).await?;
        }
        let store = &change.desk.store;
        assert_eq!(store.hold("home", &new).await?, None, "{card_first:?}");
        let ends = store.end_hold(tap(), &new, set).await?;
        refused(ends, Refusal::Outdated);
        change.id = new;
        goes(change.by_rule().await?);
        change.id = old;
        change.rests_as(Merging::Held, "its own hold").await?;
    }

    // Something at the new address says nothing about the one at the old address, although the first one was at
    // both.
    let mut change = Change::open().await?;
    let new = change.letter("8", ADDRESS).await?;
    change.at(&change.id, MOVED, good("one")).await?;
    let card = change.by_another_kind(MOVED).await?;
    change.at(&card, MOVED, held("one")).await?;
    assert_eq!(change.held_at(&change.id).await?.as_ref(), Some(&card));
    change.id = new;
    assert_eq!(change.held_at(&change.id).await?, None);
    // Nor the other way round.
    change.at(&card, MOVED, good("one")).await?;
    change.hold().await?;
    assert_eq!(change.held_at(&card).await?, None);

    // Only the card sees a label, and it names the old address for ever. It can be about each of the two now, so
    // it holds both, also the first one, which Orchard linked with it.
    let mut change = Change::open().await?;
    let (_, card) = change.card(&change.task).await?;
    change.card_reads(&card, held("one")).await?;
    change.at(&change.id, MOVED, good("one")).await?;
    let new = change.letter("8", ADDRESS).await?;
    change.at(&new, ADDRESS, good("other")).await?;
    let old = std::mem::replace(&mut change.id, new);
    change.rests_as(Merging::Held, "the new one").await?;
    change.id = old;
    for commit in ["one", "two", "three"] {
        change.card_reads(&card, held("one")).await?;
        change.at(&change.id, MOVED, good(commit)).await?;
        change.rests_as(Merging::Held, commit).await?;
    }
    Ok(())
}

/// A card names one pull request today and another one tomorrow. It can be about each of the two, so it holds
/// both. But what holds one of the two holds nothing at the other one.
#[tokio::test]
async fn what_names_two_changes_holds_both_and_ties_them_no_further() -> Result<()> {
    for known_before in [true, false] {
        let when = format!("{known_before}");
        let mut change = Change::open().await?;
        let (link, card) = change.card(&change.task).await?;
        change.at(&card, ADDRESS, good("one")).await?;
        let seven = change.id.clone();
        let mut eight = None;
        if known_before {
            eight = Some(change.letter("8", OTHER).await?);
        }
        change.at(&card, OTHER, good("other")).await?;
        let eight = match eight {
            Some(eight) => eight,
            None => change.letter("8", OTHER).await?,
        };
        change.at(&eight, OTHER, good("other")).await?;

        // The owner holds the first one. Whoever is read, the second one is not held, and no commit of it was.
        let set = change.hold().await?;
        change.at(&card, OTHER, good("other")).await?;
        change.at(&eight, OTHER, good("other")).await?;
        let store = &change.desk.store;
        assert_eq!(change.held_at(&eight).await?, None, "{when}");
        refused(store.end_hold(tap(), &eight, set).await?, Refusal::Outdated);
        let by = change.held_at(&card).await?;
        assert_eq!(by.as_ref(), Some(&seven), "{when}");
        change.id = eight.clone();
        assert!(change.plan().await?.is_some(), "{when}");
        change.id = seven.clone();
        done(change.ends(set).await?);

        // At the card it counts for both. It is one hold, so it also ends for both.
        for at in [&seven, &eight] {
            let set = done(change.desk.store.hold_merge(tap(), &card).await?);
            for id in [&seven, &eight] {
                change.id = id.clone();
                change.rests_as(Merging::Held, &when).await?;
            }
            // The first one was asked before the end and answers after it, so what it shows next can have come
            // while it was on hold.
            change.id = seven.clone();
            let look = change.begins_to_look().await?;
            done(change.desk.store.end_hold(tap(), at, set).await?);
            for id in [&card, &seven, &eight] {
                assert_eq!(change.held_at(id).await?, None, "{when}");
            }
            change.keeps(look, &good("one")).await?;
            let next = format!("after {at}");
            change.reads(&good(&next)).await?;
            let asked = Allowed::No(NotNow::AskedOwner);
            assert_eq!(change.by_rule().await?, asked, "{when} {at}");
            // With another commit that question is over.
            change.reads(&good("later")).await?;
        }
        // And so does a label that only the card can see, until nobody needs the card any more.
        change.at(&card, OTHER, held("other")).await?;
        for id in [&seven, &eight] {
            change.id = id.clone();
            change.rests_as(Merging::Held, &when).await?;
        }
        done(change.desk.store.unlink(tap(), &link, 1, 3).await?);
        for id in [&seven, &eight] {
            change.id = id.clone();
            let asked = Allowed::No(NotNow::AskedOwner);
            assert_eq!(change.by_rule().await?, asked, "{when}");
        }
    }

    // The project of the card is deleted while the owner holds it. It still is one hold, and ends for both.
    let mut change = Change::open().await?;
    let (other, task) = change.elsewhere().await?;
    let (_, card) = change.card(&task).await?;
    let eight = change.letter("8", OTHER).await?;
    change.at(&card, OTHER, good("other")).await?;
    done(change.desk.store.hold_merge(tap(), &card).await?);
    change.archives(&other, true).await?;
    let hold = change.desk.store.hold("home", &eight).await?.unwrap();
    assert!(matches!(&hold.on, Some((_, None))), "{hold:?}");
    done(
        change
            .desk
            .store
            .end_hold(tap(), &eight, hold.number)
            .await?,
    );
    for id in [&eight, &change.id] {
        assert_eq!(change.held_at(id).await?, None);
    }
    Ok(())
}

/// Orchard heard of the second one before the change moved, and of the third one after that. So these two never had
/// one address, and still are the same change.
#[tokio::test]
async fn what_two_know_through_a_third_one_holds_too() -> Result<()> {
    let mut change = Change::open().await?;
    let (_, card) = change.card(&change.task).await?;
    change.card_reads(&card, good("one")).await?;
    change.at(&change.id, MOVED, good("one")).await?;
    change.lets("note").await?;
    let mut new = outside::letter("note-7", &change.task);
    (new.kind, new.link) = ("note", Some(MOVED));
    let note = outside::link(&change.desk.store, "home", new)
        .await?
        .artifact;
    change.card_reads(&card, held("one")).await?;
    let first = std::mem::replace(&mut change.id, note);
    change.at(&change.id, MOVED, good("one")).await?;
    change
        .rests_as(Merging::Held, "the label of the card")
        .await?;

    // The one between them goes with its project, and they stay what they were.
    let (other, task) = change.elsewhere().await?;
    change
        .sql(&format!(
            "UPDATE artifact_links SET task='{task}' WHERE artifact='{first}'"
        ))
        .await?;
    change.archives(&other, true).await?;
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM artifacts WHERE id=?")
        .bind(&first)
        .fetch_one(&change.desk.raw)
        .await?;
    assert_eq!(left, 0);
    assert_eq!(change.held_at(&change.id).await?, Some(card));
    Ok(())
}

/// Something else has the old address one day, and nobody ever held that.
#[tokio::test]
async fn what_gets_the_old_address_later_is_another_change() -> Result<()> {
    let mut change = Change::open().await?;
    let (link, card) = change.card(&change.task).await?;
    change.card_reads(&card, good("one")).await?;
    let set = done(change.desk.store.hold_merge(tap(), &card).await?);
    done(change.desk.store.unlink(tap(), &link, 1, 3).await?);
    let mut moved = good("one");
    moved.link = Some(MOVED.into());
    change.reads(&moved).await?;

    let mut new = outside::letter("8", &change.task);
    new.link = Some(ADDRESS);
    let other = outside::link(&change.desk.store, "home", new)
        .await?
        .artifact;
    let first = std::mem::replace(&mut change.id, other.clone());
    change.reads(&good("other")).await?;
    // The card still named that address when the owner held it, and nobody can tell which one they meant.
    let by = change.held_at(&change.id).await?;
    assert_eq!(by.as_ref(), Some(&card));
    change.id = first;
    change
        .rests_as(Merging::Held, "the hold of the card")
        .await?;
    done(change.ends(set).await?);

    // A hold on the first one itself is none here.
    let set = change.hold().await?;
    change.id = other;
    refused(change.ends(set).await?, Refusal::Outdated);
    assert_eq!(change.held_at(&change.id).await?, None);
    for commit in ["other", "next"] {
        change.reads(&good(commit)).await?;
    }
    goes(change.by_rule().await?);
    Ok(())
}

/// Two that nobody knew to be the same change meet at one address.
#[tokio::test]
async fn what_meets_at_one_address_shares_what_was_held() -> Result<()> {
    let mut change = Change::open().await?;
    let there = change.by_another_kind(MOVED).await?;
    let first = std::mem::replace(&mut change.id, there);
    let at_new = |commit: &str| {
        let mut look = good(commit);
        look.link = Some(MOVED.into());
        look
    };
    change.reads(&at_new("one")).await?;
    let there = std::mem::replace(&mut change.id, first);
    let set = change.hold().await?;
    done(change.ends(set).await?);
    // Nobody looked at this one since, so what comes with this look can be from the time of the hold.
    change.reads(&at_new("two")).await?;
    change.id = there;
    change.reads(&at_new("two")).await?;
    assert_eq!(change.by_rule().await?, Allowed::No(NotNow::AskedOwner));
    for commit in ["two", "three"] {
        change.reads(&at_new(commit)).await?;
    }
    goes(change.by_rule().await?);
    Ok(())
}

/// The same with a commit that only one of them saw while it was on hold, long before they met.
#[tokio::test]
async fn what_meets_at_one_address_shares_which_commits_were_held() -> Result<()> {
    let mut change = Change::open().await?;
    let there = change.by_another_kind(MOVED).await?;
    change.at(&there, MOVED, held("two")).await?;
    for _ in 0..2 {
        change.at(&there, MOVED, good("three")).await?;
    }
    let seven = change.id.clone();
    for commit in ["three", "four", "five"] {
        change.at(&seven, MOVED, good(commit)).await?;
    }
    assert!(change.plan().await?.is_some(), "nobody held this one");
    change.at(&seven, MOVED, good("two")).await?;
    assert_eq!(change.by_rule().await?, Allowed::No(NotNow::AskedOwner));

    // One that never named an address is known by its ID alone.
    let (other, task) = change.elsewhere().await?;
    let mine = std::mem::replace(&mut change.desk.project, other);
    let silent = |commit: &str| {
        let mut look = good(commit);
        look.link = None;
        look
    };
    let new = outside::letter("9", &change.task);
    assert_eq!(new.link, None);
    change.id = outside::link(&change.desk.store, "home", new)
        .await?
        .artifact;
    // Orchard has not read it yet, so there is no commit to remember.
    let set = change.hold().await?;
    done(change.ends(set).await?);
    change.archives(&mine, true).await?;
    change.task = task;
    change.lets_merge().await?;
    let new = outside::letter("9", &change.task);
    change.id = outside::link(&change.desk.store, "home", new)
        .await?
        .artifact;
    change.reads(&silent("one")).await?;
    assert_eq!(change.by_rule().await?, Allowed::No(NotNow::AskedOwner));
    for commit in ["one", "two"] {
        change.reads(&silent(commit)).await?;
    }
    goes(change.by_rule().await?);
    Ok(())
}

/// Nobody looks at the other one any more, so its label from back then holds nothing. That is no yes either.
#[tokio::test]
async fn what_nobody_reads_any_more_holds_nothing() -> Result<()> {
    let asked = || Allowed::No(NotNow::AskedOwner);
    let change = Change::open().await?;
    let task = change.desk.ready("Another").await?;
    let (_, card) = change.card(&task).await?;
    change.rests_as(Merging::HoldUnknown, "never read").await?;
    change.card_reads(&card, held("one")).await?;
    change.rests_as(Merging::Held, "a label").await?;
    // This look still finds the old commit, and only the next one what came while it was on hold.
    let look = change.begins_to_look().await?;
    change.desk.drop(&task).await?;
    change.keeps(look, &good("one")).await?;
    change.reads(&good("two")).await?;
    assert_eq!(change.by_rule().await?, asked());
    assert_eq!(change.at_home().await?, 1);
    done(change.taps(MERGE).await?);

    // One that was never read says nothing at all then.
    let change = Change::open().await?;
    let task = change.desk.ready("Another").await?;
    change.card(&task).await?;
    change.desk.drop(&task).await?;
    goes(change.by_rule().await?);

    // The same if its project is archived.
    let mut change = Change::open().await?;
    let (other, task) = change.elsewhere().await?;
    let (_, card) = change.card(&task).await?;
    change.card_reads(&card, held("one")).await?;
    let look = change.begins_to_look().await?;
    change.archives(&other, false).await?;
    change.keeps(look, &good("one")).await?;
    change.reads(&good("two")).await?;
    assert_eq!(change.by_rule().await?, asked());

    // And if it is not there any more where it was.
    let change = Change::open().await?;
    let (_, card) = change.card(&change.task).await?;
    change.card_reads(&card, held("one")).await?;
    let look = change.begins_to_look().await?;
    let store = &change.desk.store;
    let last = store.begin_look("home", &card, 1).await?.unwrap();
    let gone = Seen::Gone("It is not there.");
    let kind = kind();
    let kept = store.keep_look("home", &card, last, &kind, gone, 1);
    assert!(matches!(kept.await?, Kept::Kept { .. }));
    change.keeps(look, &good("one")).await?;
    change.reads(&good("two")).await?;
    assert_eq!(change.by_rule().await?, asked());
    assert_eq!(change.at_home().await?, 1);
    done(change.taps(MERGE).await?);
    Ok(())
}

/// Its own work is finished, so nobody needs it for that. But the same change is still looked at.
#[tokio::test]
async fn what_can_hold_a_change_is_read_as_long_as_the_change_is() -> Result<()> {
    let change = Change::open().await?;
    let task = change.desk.ready("Another").await?;
    let (link, card) = change.card(&task).await?;
    change.desk.accept_all(&task).await?;
    let done_with = sqlx::query("UPDATE plans SET done=1 WHERE task=?").bind(&task);
    done_with.execute(&change.desk.raw).await?;
    let looks = async |id: &str| {
        let all = change.desk.store.to_look("home", 1_000_000_000_000).await?;
        Ok::<_, sqlx::Error>(all.iter().any(|one| one.id == id))
    };
    assert!(looks(&card).await?, "never read");
    change.card_reads(&card, held("one")).await?;
    assert!(looks(&card).await? && looks(&change.id).await?);
    // It has no word about holds.
    change
        .sql("UPDATE artifacts SET hold='none' WHERE kind='card'")
        .await?;
    assert!(!looks(&card).await?);
    change
        .sql("UPDATE artifacts SET hold='yes' WHERE kind='card'")
        .await?;
    done(change.desk.store.unlink(tap(), &link, 1, 3).await?);
    assert!(!looks(&card).await?);
    Ok(())
}

/// Orchard hears of it by a second way, right after a hold ended that this one never saw.
#[tokio::test]
async fn one_that_is_linked_after_a_hold_knows_of_it() -> Result<()> {
    let mut change = Change::open().await?;
    let number = change.hold().await?;
    done(change.ends(number).await?);
    change.id = change.by_another_kind(ADDRESS).await?;
    // This commit came while it was on hold, and nobody looked since.
    change.reads(&good("two")).await?;
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);
    // The first one still waits for its look, and that holds the later ones no longer.
    change.reads(&good("three")).await?;
    change.reads(&good("four")).await?;
    goes(change.by_rule().await?);
    Ok(())
}

/// It calls the same commit by another name, so only that it was held at any time can count, however long ago.
#[tokio::test]
async fn one_with_other_names_for_the_versions_knows_of_an_old_hold() -> Result<()> {
    let asked = || Allowed::No(NotNow::AskedOwner);
    let mut change = Change::open().await?;
    let number = change.hold().await?;
    done(change.ends(number).await?);
    // The end is long known here.
    for _ in 0..2 {
        change.reads(&good("one")).await?;
    }
    change.id = change.by_another_kind(ADDRESS).await?;
    for _ in 0..3 {
        change.reads(&good("revision-1")).await?;
        assert_eq!(change.by_rule().await?, asked());
    }
    change.reads(&good("revision-2")).await?;
    goes(change.by_rule().await?);

    // The same if both are there and only meet later.
    let mut change = Change::open().await?;
    let there = change.by_another_kind(MOVED).await?;
    let first = std::mem::replace(&mut change.id, there);
    let mut there = good("revision-1");
    there.link = Some(MOVED.into());
    change.reads(&there).await?;
    let there = std::mem::replace(&mut change.id, first);
    let number = change.hold().await?;
    done(change.ends(number).await?);
    for _ in 0..2 {
        change.reads(&good("one")).await?;
    }
    change.id = there;
    for _ in 0..3 {
        change.reads(&good("revision-1")).await?;
        assert_eq!(change.by_rule().await?, asked());
    }
    Ok(())
}

/// The owner tapped, and before its program asks for the last time somebody holds it and lets go again. That
/// tap was for the time before, so it does not go on.
#[tokio::test]
async fn a_tap_from_before_a_hold_does_not_outlive_it() -> Result<()> {
    for at_card in [false, true] {
        let change = Change::open().await?;
        let store = &change.desk.store;
        let (_, card) = change.card(&change.task).await?;
        change.card_reads(&card, good("one")).await?;
        let there = if at_card { &card } else { &change.id };
        let operation = outside::request();
        let id = done(change.taps_as(MERGE, &operation).await?);
        let number = done(store.hold_merge(tap(), there).await?);
        done(store.end_hold(tap(), there, number).await?);
        let sends = async |id: &str, operation: &str| {
            let kind = &change.kind;
            let begins = store.may_still_merge("home", id, operation, kind).await?;
            let asks = store.send_tapped("home", id, operation, kind, 9).await?;
            assert_eq!(begins, asks, "both ways to start it");
            Ok::<_, sqlx::Error>(asks)
        };
        assert!(!sends(&id, &operation).await?, "{at_card}");
        let end = ActionEnd {
            state: ActionState::Refused,
            says: "Held.",
            version: None,
            entry: None,
            made: None,
        };
        store.end_action("home", &id, end, 9).await?;
        // A new tap is one for the time after.
        let operation = outside::request();
        let id = done(change.taps_as(MERGE, &operation).await?);
        assert!(sends(&id, &operation).await?, "{at_card}");
        // Nobody can tell any more whether somebody holds it, and that is no "no".
        change.cannot_read(&change.id).await?;
        assert!(!sends(&id, &operation).await?, "{at_card}: no answer");
    }
    Ok(())
}

/// Its program asks nothing itself, so this is the last question of all, also for a rule. It is written down
/// by then.
#[tokio::test]
async fn what_a_rule_began_does_not_start_if_something_came_in_between() -> Result<()> {
    for came in [
        "nothing",
        "a hold",
        "a label",
        "a reviewer",
        "a person",
        "no answer",
    ] {
        let change = Change::open().await?;
        let operation = outside::request();
        let wanted = ByRule {
            look: change.look().await?,
            what: change.wanted(),
            kind: &change.kind,
            operation: &operation,
            words: &|given, _| Ok((given.clone(), words())),
        };
        let store = &change.desk.store;
        let id = goes(store.begin_by_rule("home", wanted, 9).await?);
        change.recorded_merge(&id).await?;
        match came {
            "a hold" => drop(change.hold().await?),
            "a label" => change.reads(&held("one")).await?,
            "a reviewer" => {
                let against = but(good("one"), "against", Some(Value::Number(1.0)));
                change.reads(&against).await?;
            }
            "a person" => {
                let space = NeedsAt::Space;
                done(
                    store
                        .always_needs_person(tap(), space, Action::Merge)
                        .await?,
                );
            }
            "no answer" => change.cannot_read(&change.id).await?,
            _ => {}
        }
        let may = store.may_still_merge("home", &id, &operation, &change.kind);
        assert_eq!(may.await?, came == "nothing", "{came}");
    }
    Ok(())
}

/// The owner says why it has to wait, and holds it right after. Only merges wait for a hold.
#[tokio::test]
async fn a_comment_on_its_way_goes_on_although_somebody_holds_the_merge() -> Result<()> {
    let change = Change::open().await?;
    let store = &change.desk.store;
    let operation = outside::request();
    let id = done(change.taps_as("remark", &operation).await?);
    change.hold().await?;
    let sends = store.send_tapped("home", &id, &operation, &change.kind, 9);
    assert!(sends.await?);
    Ok(())
}

/// The program of the kind saw a label right before it merged, and that is gone again before the next look.
#[tokio::test]
async fn a_hold_that_only_the_program_saw_counts_too() -> Result<()> {
    let change = Change::open().await?;
    change
        .desk
        .store
        .observe_merge("home", &change.id, orchard_store::Observation::Held(None))
        .await?;
    for _ in 0..2 {
        change.reads(&good("one")).await?;
        let asked = Allowed::No(NotNow::AskedOwner);
        assert_eq!(change.by_rule().await?, asked);
    }
    change.reads(&good("two")).await?;
    goes(change.by_rule().await?);

    // The next look can show another commit already, and the one that was held comes back later.
    let change = Change::open().await?;
    change
        .desk
        .store
        .observe_merge("home", &change.id, orchard_store::Observation::Held(None))
        .await?;
    for commit in ["two", "three"] {
        change.reads(&good(commit)).await?;
    }
    assert!(change.plan().await?.is_some(), "nobody held this one");
    change.reads(&good("one")).await?;
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);

    // Another kind cannot see the label. That holds its merge too until the next look at this one.
    let mut change = Change::open().await?;
    let (_, card) = change.card(&change.task).await?;
    change.card_reads(&card, good("one")).await?;
    change
        .desk
        .store
        .observe_merge("home", &card, orchard_store::Observation::Held(None))
        .await?;
    change.kind = silent();
    refused(change.taps(MERGE).await?, Refusal::Held);
    change.card_reads(&card, good("one")).await?;
    done(change.taps(MERGE).await?);
    Ok(())
}

/// The last project that knew the change is deleted, and then somebody adds it again. The owner never ended
/// their hold, and one that was over still starts nothing.
#[tokio::test]
async fn a_hold_outlives_the_last_project_that_knew_the_change() -> Result<()> {
    for is_over in [false, true] {
        // Under the ID that its kind gave it, or only at the same address.
        for (kind, link) in [("letter", MOVED), ("card", ADDRESS)] {
            let when = format!("{is_over} {kind}");
            let mut change = Change::open().await?;
            let (other, task) = change.elsewhere().await?;
            let mine = std::mem::replace(&mut change.desk.project, other);
            let set = change.hold().await?;
            let was = change.desk.store.hold("home", &change.id).await?.unwrap();
            if is_over {
                done(change.ends(set).await?);
            }
            change.archives(&mine, true).await?;
            assert_eq!(change.left().await?, 1, "nothing of it can be read");

            let mut new = outside::letter("7", &task);
            (new.kind, new.link) = (kind, Some(link));
            change.id = outside::link(&change.desk.store, "home", new)
                .await?
                .artifact;
            change.task = task;
            change.lets(kind).await?;
            let at = |commit: &str| {
                let mut look = good(commit);
                look.link = Some(link.into());
                look
            };
            change.reads(&at("one")).await?;
            let hold = change.desk.store.hold("home", &change.id).await?;
            assert_eq!(hold.is_some(), !is_over, "{when}");
            if let Some(hold) = hold {
                assert_eq!((hold.at, hold.by), (was.at, was.by), "{when}");
                refused(change.taps(MERGE).await?, Refusal::Held);
                done(change.ends(hold.number).await?);
            }
            let asked = Allowed::No(NotNow::AskedOwner);
            assert_eq!(change.by_rule().await?, asked, "{when}");
            // The first one would still find its own.
            assert_eq!(change.left().await?, i64::from(kind == "card"), "{when}");
            for _ in 0..2 {
                change.reads(&at("two")).await?;
            }
            change.reads(&at("three")).await?;
            goes(change.by_rule().await?);
        }
    }
    Ok(())
}

/// It was held at one commit, and that is there again once somebody added the change anew.
#[tokio::test]
async fn a_held_commit_is_known_after_its_project_is_deleted() -> Result<()> {
    let mut change = Change::open().await?;
    let number = change.hold().await?;
    done(change.ends(number).await?);
    // The hash of it is not hashed once more if the next project goes too.
    for _ in 0..2 {
        let (next, task) = change.elsewhere().await?;
        let mine = std::mem::replace(&mut change.desk.project, next);
        change.archives(&mine, true).await?;
        change.task = task;
        change.lets_merge().await?;
        change.id = change.letter("7", ADDRESS).await?;
        // This one can have come while it was on hold, and the next one not.
        change.reads(&good("two")).await?;
        assert!(change.plan().await?.is_none());
        for commit in ["two", "three"] {
            change.reads(&good(commit)).await?;
        }
        assert!(change.plan().await?.is_some(), "nobody held this one");
    }
    let versions =
        sqlx::query_scalar("SELECT group_concat(version) FROM held_versions WHERE artifact=?");
    let versions: String = versions
        .bind(&change.id)
        .fetch_one(&change.desk.raw)
        .await?;
    assert!(!versions.contains("one"), "{versions}");
    change.reads(&good("one")).await?;
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);
    Ok(())
}

/// Another kind adds it again, and tells its address only the second time.
#[tokio::test]
async fn a_hold_from_a_deleted_project_waits_for_the_address() -> Result<()> {
    let mut change = Change::open().await?;
    let (other, task) = change.elsewhere().await?;
    let mine = std::mem::replace(&mut change.desk.project, other);
    change.hold().await?;
    change.archives(&mine, true).await?;
    change.task = task;
    change.lets("card").await?;
    let mut new = outside::letter("card-7", &change.task);
    (new.kind, new.link) = ("card", None);
    change.id = outside::link(&change.desk.store, "home", new)
        .await?
        .artifact;
    let mut look = good("one");
    look.link = None;
    change.reads(&look).await?;
    assert_eq!(change.desk.store.hold("home", &change.id).await?, None);
    change.reads(&good("one")).await?;
    change.rests_as(Merging::Held, "now it is known").await?;

    // The first one is there again too, now at another address. It is the same hold.
    change.lets_merge().await?;
    let card = change.id.clone();
    change.id = change.letter("7", MOVED).await?;
    change.at(&change.id, MOVED, good("one")).await?;
    change.rests_as(Merging::Held, "by its ID").await?;
    let hold = change.desk.store.hold("home", &card).await?.unwrap();
    done(
        change
            .desk
            .store
            .end_hold(tap(), &card, hold.number)
            .await?,
    );
    assert_eq!(change.desk.store.hold("home", &change.id).await?, None);
    let asked = Allowed::No(NotNow::AskedOwner);
    assert_eq!(change.by_rule().await?, asked);
    // Together with its ID its old address came back, so the card still says something about it.
    change.card_reads(&card, held("one")).await?;
    assert_eq!(change.held_at(&change.id).await?, Some(card));
    Ok(())
}

/// Two entries of one change are deleted and come back one after the other. The owner ended the hold in between.
#[tokio::test]
async fn a_hold_that_ended_does_not_come_back_with_the_next_one() -> Result<()> {
    for same_kind in [false, true] {
        let mut change = Change::open().await?;
        let (_, card) = change.card(&change.task).await?;
        change.card_reads(&card, good("one")).await?;
        let set = change.hold().await?;
        let (other, task) = change.elsewhere().await?;
        let mine = std::mem::replace(&mut change.desk.project, other);
        change.archives(&mine, true).await?;
        change.task = task;
        for kind in ["letter", "card"] {
            change.lets(kind).await?;
        }
        change.id = match same_kind {
            true => change.letter("8", ADDRESS).await?,
            false => change.card(&change.task).await?.1,
        };
        change.reads(&good("one")).await?;
        let hold = change.desk.store.hold("home", &change.id).await?;
        // Another one of its kind at that address is another change, so it is not held and ends nothing.
        match same_kind {
            true => assert_eq!(hold, None),
            false => assert_eq!(hold.expect("by its address").on.unwrap().1, None),
        }
        let ends = change.ends(set).await?;
        match same_kind {
            true => refused(ends, Refusal::Outdated),
            false => done(ends),
        }
        change.id = change.letter("7", ADDRESS).await?;
        change.reads(&good("one")).await?;
        let hold = change.desk.store.hold("home", &change.id).await?;
        assert_eq!(hold.is_some(), same_kind);
        if !same_kind {
            assert_eq!(change.by_rule().await?, Allowed::No(NotNow::AskedOwner));
        }
    }
    Ok(())
}

/// The owner held two entries of the change. Nobody ended the second hold, wherever the first one ended.
#[tokio::test]
async fn each_hold_outlives_its_own_project() -> Result<()> {
    let mut change = Change::open().await?;
    let (other, task) = change.elsewhere().await?;
    let (_, card) = change.card(&task).await?;
    let own = change.hold().await?;
    done(change.desk.store.hold_merge(tap(), &card).await?);
    change.archives(&other, true).await?;
    done(change.ends(own).await?);
    refused(change.taps(MERGE).await?, Refusal::Held);
    change
        .rests_as(Merging::Held, "the one of the card")
        .await?;
    let hold = change.desk.store.hold("home", &change.id).await?.unwrap();
    assert!(matches!(&hold.on, Some((_, None))), "{hold:?}");
    done(change.ends(hold.number).await?);
    assert_eq!(change.held_at(&change.id).await?, None);

    // Both go with one project, and only one of them is there again.
    let mut change = Change::open().await?;
    let (_, card) = change.card(&change.task).await?;
    let own = change.hold().await?;
    done(change.desk.store.hold_merge(tap(), &card).await?);
    change.begins_anew().await?;
    change.id = change.letter("7", ADDRESS).await?;
    done(change.ends(own).await?);
    change.reads(&good("two")).await?;
    change.rests_as(Merging::Held, "the one of the card").await
}

/// Whether a project is deleted changes nothing about which change is held, and an end is one for exactly one hold.
#[tokio::test]
async fn a_deleted_project_puts_no_other_change_on_hold() -> Result<()> {
    // The first pull request moved, and another one has its number at the old address.
    for deletes in [false, true] {
        let mut change = Change::open().await?;
        let (other, task) = change.elsewhere().await?;
        let set = change.hold().await?;
        change.at(&change.id, MOVED, good("one")).await?;
        let card = change.linked(("card", "card-7"), &task, ADDRESS).await?;
        let eight = change.linked(("letter", "8"), &task, ADDRESS).await?;
        if deletes {
            let mine = std::mem::replace(&mut change.desk.project, other);
            change.archives(&mine, true).await?;
        }
        change.at(&card, ADDRESS, good("other")).await?;
        change.at(&eight, ADDRESS, good("other")).await?;
        assert!(change.held_at(&card).await?.is_some(), "{deletes}");
        assert_eq!(change.held_at(&eight).await?, None, "{deletes}");
        let ends = change.desk.store.end_hold(tap(), &eight, set).await?;
        refused(ends, Refusal::Outdated);
        change.id = change.linked(("letter", "7"), &task, MOVED).await?;
        let hold = change.desk.store.hold("home", &change.id).await?.unwrap();
        assert_eq!((hold.number, hold.on), (set, None), "{deletes}");
        change.at(&change.id, MOVED, good("two")).await?;
        refused(change.taps(MERGE).await?, Refusal::Held);
    }

    // A hold on one card is none on the next one.
    for deletes in [false, true] {
        let mut change = Change::open().await?;
        let (other, task) = change.elsewhere().await?;
        let first = change.linked(("card", "card-7"), &task, ADDRESS).await?;
        let set = done(change.desk.store.hold_merge(tap(), &first).await?);
        if deletes {
            change.archives(&other, true).await?;
        }
        let task = change.task.clone();
        let second = change.linked(("card", "card-8"), &task, ADDRESS).await?;
        change.at(&second, ADDRESS, good("one")).await?;
        assert_eq!(change.held_at(&second).await?, None, "{deletes}");
        let ends = change.desk.store.end_hold(tap(), &second, set).await?;
        refused(ends, Refusal::Outdated);
        change.rests_as(Merging::Held, "the first card").await?;
    }
    Ok(())
}

/// Home asks the owner for the merge, and keeps quiet while the hold of a deleted one counts.
#[tokio::test]
async fn home_is_quiet_about_a_hold_from_a_deleted_project() -> Result<()> {
    let mut change = Change::open().await?;
    let (other, task) = change.elsewhere().await?;
    let (_, card) = change.card(&task).await?;
    change.card_reads(&card, good("one")).await?;
    let set = change.hold().await?;
    done(change.ends(set).await?);
    assert_eq!(change.by_rule().await?, Allowed::No(NotNow::AskedOwner));
    assert_eq!(change.at_home().await?, 1);
    let set = done(change.desk.store.hold_merge(tap(), &card).await?);
    change.archives(&other, true).await?;
    assert_eq!(change.at_home().await?, 0);
    done(change.ends(set).await?);
    assert_eq!(change.at_home().await?, 1);
    Ok(())
}

/// What nobody ever held leaves nothing, unless something else is still the same change.
#[tokio::test]
async fn what_was_never_held_leaves_nothing() -> Result<()> {
    for stays in [false, true] {
        let mut change = Change::open().await?;
        let (other, task) = change.elsewhere().await?;
        let there = if stays { &task } else { &change.task };
        change.linked(("card", "card-7"), there, ADDRESS).await?;
        let mine = std::mem::replace(&mut change.desk.project, other);
        change.archives(&mine, true).await?;
        assert_eq!(change.left().await?, i64::from(stays));
        // So it waits for nothing if it comes back.
        change.id = change.linked(("letter", "7"), &task, ADDRESS).await?;
        change.reads(&good("one")).await?;
        if !stays {
            change.task = task;
            change.lets_merge().await?;
            goes(change.by_rule().await?);
        }
        let held =
            sqlx::query_scalar("SELECT count(*) FROM artifacts WHERE held_until IS NOT NULL");
        let held: i64 = held.fetch_one(&change.desk.raw).await?;
        assert_eq!(held, 0);
    }
    Ok(())
}

/// Only the one in the middle was at both addresses. All three are deleted, and it does not come back.
#[tokio::test]
async fn a_hold_finds_its_way_through_one_that_is_deleted() -> Result<()> {
    let mut change = Change::open().await?;
    change.at(&change.id, MOVED, good("one")).await?;
    let task = change.task.clone();
    let card = change.linked(("card", "card-7"), &task, ADDRESS).await?;
    let note = change.linked(("note", "note-7"), &task, MOVED).await?;
    let set = done(change.desk.store.hold_merge(tap(), &note).await?);
    assert_eq!(change.held_at(&card).await?, Some(note));
    change.begins_anew().await?;
    change.id = change
        .linked(("card", "card-7"), &change.task, ADDRESS)
        .await?;
    change.reads(&good("two")).await?;
    refused(change.taps(MERGE).await?, Refusal::Held);
    let note = change
        .linked(("note", "note-7"), &change.task, MOVED)
        .await?;
    assert_eq!(change.held_at(&change.id).await?.as_ref(), Some(&note));
    done(change.ends(set).await?);
    change.at(&note, MOVED, good("two")).await?;
    assert_eq!(change.by_rule().await?, Allowed::No(NotNow::AskedOwner));
    for commit in ["two", "three"] {
        change.reads(&good(commit)).await?;
    }
    goes(change.by_rule().await?);
    Ok(())
}

/// The one at the new address was on hold, and that is long over. Then the one in the middle is there too, or it
/// was before.
#[tokio::test]
async fn what_was_held_is_known_at_the_far_end() -> Result<()> {
    for middle_first in [true, false] {
        let change = Change::open().await?;
        let task = change.task.clone();
        let card = change.linked(("card", "card-7"), &task, ADDRESS).await?;
        let note = change.linked(("note", "note-7"), &task, MOVED).await?;
        if middle_first {
            change.at(&card, MOVED, good("one")).await?;
        }
        change.at(&note, MOVED, held("one")).await?;
        for _ in 0..2 {
            change.at(&note, MOVED, good("one")).await?;
        }
        if !middle_first {
            change.at(&card, MOVED, good("one")).await?;
        }
        for commit in ["two", "three"] {
            change.reads(&good(commit)).await?;
        }
        assert!(change.plan().await?.is_some(), "nobody held this one");
        change.reads(&good("one")).await?;
        let asked = Allowed::No(NotNow::AskedOwner);
        assert_eq!(change.by_rule().await?, asked, "{middle_first}");
    }
    Ok(())
}

/// The change came to a commit and left it again, and only one of the two was read in between.
#[tokio::test]
async fn a_commit_that_only_the_other_one_saw_was_held_too() -> Result<()> {
    // While it was on hold, or right after that, when nobody can tell when it came.
    for is_over in [false, true] {
        let mut change = Change::open().await?;
        change.lets("note").await?;
        let task = change.task.clone();
        let card = change.linked(("card", "card-7"), &task, ADDRESS).await?;
        let note = change.linked(("note", "note-7"), &task, ADDRESS).await?;
        let set = change.hold().await?;
        if is_over {
            done(change.ends(set).await?);
        }
        change.at(&card, ADDRESS, good("two")).await?;
        change.at(&card, ADDRESS, good("three")).await?;
        if !is_over {
            done(change.ends(set).await?);
        }
        for id in [&change.id, &note] {
            for commit in ["three", "four"] {
                change.at(id, ADDRESS, good(commit)).await?;
            }
        }
        assert!(change.plan().await?.is_some(), "nobody held this one");
        for id in [change.id.clone(), note] {
            change.id = id;
            change.reads(&good("two")).await?;
            let asked = Allowed::No(NotNow::AskedOwner);
            assert_eq!(change.by_rule().await?, asked, "{is_over}");
        }
    }
    Ok(())
}

/// Each commit counts, not only the first and the last one, whoever holds it.
#[tokio::test]
async fn every_commit_during_a_hold_was_held() -> Result<()> {
    for by_label in [false, true] {
        let change = Change::open().await?;
        let (_, card) = change.card(&change.task).await?;
        change.card_reads(&card, good("one")).await?;
        let set = match by_label {
            true => change.card_reads(&card, held("one")).await.map(|()| None)?,
            false => Some(change.hold().await?),
        };
        for commit in ["two", "three", "four"] {
            change.reads(&good(commit)).await?;
        }
        if let Some(set) = set {
            done(change.ends(set).await?);
        }
        for _ in 0..2 {
            change.card_reads(&card, good("four")).await?;
        }
        for commit in ["four", "five"] {
            change.reads(&good(commit)).await?;
        }
        assert!(change.plan().await?.is_some(), "nobody held this one");
        change.reads(&good("three")).await?;
        let asked = Allowed::No(NotNow::AskedOwner);
        assert_eq!(change.by_rule().await?, asked, "{by_label}");
    }
    Ok(())
}

/// The first look after the end is the last one that counts, for the others too.
#[tokio::test]
async fn what_came_after_a_hold_waits_for_nothing() -> Result<()> {
    // The other one was read once more, or for the first time after this one was.
    for other_first in [true, false] {
        let change = Change::open().await?;
        let (_, card) = change.card(&change.task).await?;
        change.card_reads(&card, good("one")).await?;
        let set = change.hold().await?;
        done(change.ends(set).await?);
        if other_first {
            for commit in ["one", "two"] {
                change.card_reads(&card, good(commit)).await?;
            }
            change.reads(&good("one")).await?;
        } else {
            change.reads(&good("one")).await?;
            change.card_reads(&card, good("two")).await?;
        }
        change.reads(&good("two")).await?;
        goes(change.by_rule().await?);
    }
    Ok(())
}

/// Both were held at the same commit. One of them was not read since, so what came next can have been held there.
#[tokio::test]
async fn what_meets_one_that_was_not_read_since_waits_too() -> Result<()> {
    // The other one is deleted or only archived. This one can be back from a deleted project itself.
    for (deletes, is_back) in [(false, false), (true, false), (true, true)] {
        let when = format!("{deletes} {is_back}");
        let mut change = Change::open().await?;
        let (other, task) = change.elsewhere().await?;
        let note = change.linked(("note", "note-7"), &task, MOVED).await?;
        change.at(&note, MOVED, held("one")).await?;
        let set = change.hold().await?;
        done(change.ends(set).await?);
        if is_back {
            change.begins_anew().await?;
            change.id = change.letter("7", ADDRESS).await?;
        }
        for _ in 0..2 {
            change.reads(&good("one")).await?;
        }
        change.archives(&other, deletes).await?;
        change.at(&change.id, MOVED, good("two")).await?;
        let asked = Allowed::No(NotNow::AskedOwner);
        assert_eq!(change.by_rule().await?, asked, "{when}");
        for commit in ["two", "three"] {
            change.at(&change.id, MOVED, good(commit)).await?;
        }
        goes(change.by_rule().await?);
    }
    Ok(())
}

/// Each of these stands at the source, for exactly this commit.
#[tokio::test]
async fn what_merges_by_itself_was_checked_and_reviewed_and_nobody_is_against_it() -> Result<()> {
    let change = Change::open().await?;
    let (yes, no) = (Value::YesNo(true), Value::YesNo(false));
    let cases = [
        ("against", Some(Value::Number(1.0)), Merging::Opposed),
        ("against", None, Merging::Opposed),
        ("green", Some(no), Merging::Unchecked),
        ("green", None, Merging::Unchecked),
        ("approvals", Some(Value::Number(0.0)), Merging::Unreviewed),
        ("approvals", None, Merging::Unreviewed),
    ];
    for (name, value, why) in cases {
        let when = format!("{name} is {value:?}");
        change.reads(&but(good("one"), name, value)).await?;
        change.rests_as(why, &when).await?;
    }
    // The owner sees what is missing, and their tap is theirs.
    done(change.taps(MERGE).await?);
    let change = Change::open().await?;
    change.reads(&but(good("one"), "green", None)).await?;
    change.rests_as(Merging::Unchecked, "not yet").await?;
    change.reads(&but(good("one"), "green", Some(yes))).await?;
    goes(change.by_rule().await?);
    Ok(())
}

/// Orchard sends exactly the files of a result. So it knows about that commit what it knows about those.
#[tokio::test]
async fn checks_and_reviews_in_orchard_count_for_exactly_the_commit_that_it_sent() -> Result<()> {
    let mut change = Change::open().await?;
    change.kind = silent();
    change
        .rests_as(Merging::Unchecked, "nobody checked")
        .await?;
    let result = change.sent("one").await?;
    change
        .rests_as(Merging::Unchecked, "no checks at all")
        .await?;
    let project = change.desk.project.clone();
    change
        .sql("UPDATE projects SET checks='[[\"test\",[\"true\"]]]'")
        .await?;
    let state = async |state: &str| {
        let sql = "INSERT INTO checks(space,project,files,name,state)
            SELECT space,?,files,'test',? FROM results WHERE id=?
            ON CONFLICT DO UPDATE SET state=excluded.state";
        let done = sqlx::query(sql).bind(&project).bind(state).bind(&result);
        done.execute(&change.desk.raw).await
    };
    for not_passed in [
        "waiting",
        "running",
        "fail",
        "cancelled",
        "skipped",
        "unknown",
    ] {
        state(not_passed).await?;
        change.rests_as(Merging::Unchecked, not_passed).await?;
    }
    state("pass").await?;
    // The owner accepted it. Without their word, and without a review, nobody has looked at it.
    let as_the = async |role: &str| {
        let sql = "UPDATE result_decisions SET role=?1,
            permission=iif(?1='owner','own_tap','setting'), setting=iif(?1='owner',NULL,1),
            generation=iif(?1='lead',1,NULL)";
        sqlx::query(sql).bind(role).execute(&change.desk.raw).await
    };
    for role in ["lead", "checks"] {
        as_the(role).await?;
        change.rests_as(Merging::Unreviewed, role).await?;
    }
    let review = async |is: i64, word: &str| {
        let phase = "UPDATE phases SET review=?";
        sqlx::query(phase)
            .bind(is)
            .execute(&change.desk.raw)
            .await?;
        let word_of = "UPDATE results SET review=?";
        sqlx::query(word_of)
            .bind(word)
            .execute(&change.desk.raw)
            .await
    };
    review(0, "clear").await?;
    change
        .rests_as(Merging::Unreviewed, "a word of its maker")
        .await?;
    review(1, "findings").await?;
    change.rests_as(Merging::Opposed, "findings").await?;
    change.sql("UPDATE results SET superseded=1").await?;
    change.rests_as(Merging::Unreviewed, "an old one").await?;
    change.sql("UPDATE results SET superseded=0").await?;
    review(1, "clear").await?;
    assert!(change.plan().await?.is_some(), "a reviewer found nothing");
    review(0, "clear").await?;
    as_the("owner").await?;
    assert!(change.plan().await?.is_some(), "the owner accepted it");

    // The same commit in a second pull request has no right to this one's acceptance.
    change.sql("UPDATE sendings SET artifact=NULL").await?;
    change
        .rests_as(Merging::Unchecked, "no link to this change")
        .await?;
    let other = change.letter("8", ADDRESS).await?;
    for id in [&other, &change.id] {
        sqlx::query("UPDATE sendings SET artifact=?")
            .bind(id)
            .execute(&change.desk.raw)
            .await?;
        if id == &other {
            change
                .rests_as(Merging::Unchecked, "another change")
                .await?;
        }
    }

    // Another commit on top is not what they saw, whoever pushed it.
    change.reads(&good("two")).await?;
    change
        .rests_as(Merging::Unchecked, "another commit")
        .await?;
    change.reads(&good("one")).await?;
    goes(change.by_rule().await?);
    Ok(())
}

/// The newest review alone says nothing about the others, and an approval elsewhere stands in for none.
#[tokio::test]
async fn every_review_that_the_workflow_asks_for_has_to_end_with_clear() -> Result<()> {
    let change = Change::open().await?;
    change.sent("one").await?;
    let last = "(SELECT max(position) FROM phases)";
    let both = format!("UPDATE phases SET review=1 WHERE position IN (1,{last})");
    change.sql(&both).await?;
    let word = async |place: &str, word: &str| {
        let sql = format!(
            "UPDATE results SET review={word} WHERE phase=(SELECT id FROM phases WHERE position={place})"
        );
        change.sql(&sql).await
    };
    for (first, second, why, when) in [
        ("NULL", "NULL", Merging::Unreviewed, "none has ended"),
        (
            "NULL",
            "'clear'",
            Merging::Unreviewed,
            "only the newest one",
        ),
        ("'clear'", "NULL", Merging::Unreviewed, "only the first one"),
        (
            "'findings'",
            "'clear'",
            Merging::Unreviewed,
            "accepted all the same",
        ),
    ] {
        word("1", first).await?;
        word(last, second).await?;
        change.rests_as(why, when).await?;
    }
    word("1", "'clear'").await?;
    word(last, "'clear'").await?;
    assert!(change.plan().await?.is_some(), "both are clear");
    // Another change of the task has reviews of its own, and nobody did those.
    change.desk.another_change(&change.task).await?;
    assert!(change.plan().await?.is_some(), "of another change");
    change
        .sql("DELETE FROM phases WHERE line LIKE '%-2'; DELETE FROM lines WHERE number=2")
        .await?;
    // It was about other files.
    let of_last = format!("WHERE phase=(SELECT id FROM phases WHERE position={last})");
    let files = format!("UPDATE results SET files='other' {of_last}");
    change.sql(&files).await?;
    change
        .rests_as(Merging::Unreviewed, "of an earlier commit")
        .await?;
    // A step that the owner did not switch on asks for nothing.
    let off = "INSERT INTO optional_parts(space,task,part,name)
        SELECT space,task,'step',name FROM phases ORDER BY position DESC LIMIT 1";
    change.sql(off).await?;
    goes(change.by_rule().await?);
    Ok(())
}

#[derive(Clone, Copy, Debug)]
enum By {
    Rule,
    Bot,
    Owner,
}

impl Change {
    async fn tries_merge(mut self, by: By, why: Merging) -> Result<()> {
        match by {
            By::Owner => {
                let tap = self.taps(MERGE).await?;
                if why == Merging::OnOpen {
                    refused(tap, Refusal::BelowNotMerged("The data".into()));
                } else {
                    done(tap);
                }
                return Ok(());
            }
            By::Bot => {
                self.action = "comment";
                let mut comment = outside::as_the_kind_has_it(self.action, "files");
                comment
                    .fixed
                    .insert("text".into(), Value::Text("/merge".into()));
                self.kind.acts.insert(self.action.into(), comment);
                let kind = self
                    .desk
                    .store
                    .artifact("home", &self.id)
                    .await?
                    .unwrap()
                    .artifact
                    .kind;
                self.lets(&kind).await?;
            }
            By::Rule => {}
        }
        if why == Merging::Free {
            assert!(self.plan().await?.is_some(), "{by:?}");
            goes(self.by_rule().await?);
        } else {
            self.rests_as(why, &format!("{by:?}")).await?;
        }
        Ok(())
    }
}

/// The source approves whatever is there now. That is no right to merge another commit.
#[tokio::test]
async fn a_rule_or_a_bot_merges_only_the_commit_of_its_change() -> Result<()> {
    for several in [false, true] {
        for (version, expected) in [("one", Merging::Free), ("other", Merging::Unreviewed)] {
            for by in [By::Rule, By::Bot, By::Owner] {
                let mut change = Change::open().await?;
                change.sent("one").await?;
                if several {
                    change.desk.another_change(&change.task).await?;
                    change.id = change.by_another_kind(ADDRESS).await?;
                }
                change.reads(&good(version)).await?;
                change.tries_merge(by, expected).await?;
            }
        }
    }
    Ok(())
}

/// Two changes of a task can have the same files and with them the same commit. Each pull request has the
/// checks and reviews of its own change.
#[tokio::test]
async fn the_same_commit_of_another_change_counts_only_for_that_one() -> Result<()> {
    let mut change = Change::open().await?;
    change.sent("one").await?;
    change.desk.another_change(&change.task).await?;
    for position in 3..6 {
        change.desk.accept(&change.task, position).await?;
    }
    let mut other = outside::letter("8", &change.task);
    other.link = Some(OTHER);
    let other = outside::link(&change.desk.store, "home", other)
        .await?
        .artifact;
    change
        .sql(
            "UPDATE projects SET checks='[[\"test\",[\"true\"]]]';
            INSERT INTO checks(space,project,files,name,state)
                SELECT DISTINCT r.space,p.id,r.files,'test','pass' FROM results r, projects p;
            UPDATE sendings SET artifact=NULL;
            CREATE TEMP TABLE second AS SELECT * FROM sendings;
            UPDATE second SET id='s-2', number=8, branch='orchard/y', line=task||'-2',
                result=(SELECT t.result FROM task_results t WHERE t.line=task||'-2');
            INSERT INTO sendings SELECT * FROM second; DROP TABLE second;",
        )
        .await?;
    // Nobody can tell yet which of the two this pull request is of, whatever its source says.
    change
        .rests_as(Merging::Unreviewed, "of one of two, green there")
        .await?;
    change.kind = silent();
    change.rests_as(Merging::Unchecked, "of one of two").await?;
    let of_other = "(SELECT id FROM phases WHERE line LIKE '%-2')";
    let says = async |change: &Change, word: &str, of: &str| {
        // A reviewer said it, and the Lead accepted that.
        let sql = format!(
            "UPDATE phases SET review=1 WHERE id {of} AND position IN (3,6);
            UPDATE results SET review={word} WHERE phase IN (SELECT id FROM phases WHERE id {of} AND review=1);
            UPDATE result_decisions SET role='lead', permission='setting', setting=1, generation=1
                WHERE result IN (SELECT id FROM results WHERE phase {of})"
        );
        change.sql(&sql).await
    };
    says(&change, "'findings'", &format!("IN {of_other}")).await?;
    change.rests_as(Merging::Opposed, "one has a no").await?;
    let link = async |id: &str, artifact: &str| {
        let sql = "UPDATE sendings SET artifact=? WHERE id=?";
        sqlx::query(sql)
            .bind(artifact)
            .bind(id)
            .execute(&change.desk.raw)
            .await
    };
    link("s-2", &other).await?;
    change.rests_as(Merging::Opposed, "still").await?;
    link("s-1", &change.id).await?;
    assert!(change.plan().await?.is_some(), "that no is about another");

    // Nor does a yes to the other one count here.
    says(&change, "'clear'", &format!("IN {of_other}")).await?;
    says(&change, "NULL", &format!("NOT IN {of_other}")).await?;
    change.rests_as(Merging::Unreviewed, "of another").await?;
    says(&change, "'clear'", &format!("NOT IN {of_other}")).await?;
    goes(change.by_rule().await?);

    // What the owner went on without in this one leaves out no review of the other.
    let without = "INSERT INTO left_out(space,id,task,result,publication,at,by)
        SELECT space,'l-1',task,(SELECT r.id FROM results r JOIN phases p ON p.id=r.phase
            WHERE p.position=1),number,1,'owner' FROM publications";
    change.sql(without).await?;
    says(&change, "NULL", &format!("IN {of_other}")).await?;
    change.id = other;
    let mut its = good("one");
    its.link = Some(OTHER.into());
    change.reads(&its).await?;
    change
        .rests_as(Merging::Unreviewed, "the other one")
        .await?;
    let clear = "UPDATE results SET review='clear' WHERE phase IN
        (SELECT id FROM phases WHERE line LIKE '%-2' AND position=6)";
    change.sql(clear).await?;
    assert!(change.plan().await?.is_some(), "its own review");

    // Somebody puts the commit of the first change onto this pull request, which had another one. What is
    // known about that is no yes here, and a no is one. All of its reviews are on again, so they could count.
    change
        .sql(
            "UPDATE left_out SET taken_back=2;
            UPDATE sendings SET commit_id='two', files='two' WHERE id='s-2'",
        )
        .await?;
    says(&change, "'clear'", &format!("NOT IN {of_other}")).await?;
    change
        .rests_as(Merging::Unchecked, "of another change")
        .await?;
    // If its source has the checks, neither a review of the other change nor the owner's yes to that is one.
    change.kind = kind();
    let unread = but(its, "approvals", Some(Value::Number(0.0)));
    change.reads(&unread).await?;
    change
        .rests_as(Merging::Unreviewed, "a review of another change")
        .await?;
    let by_owner = "UPDATE phases SET review=0; UPDATE result_decisions
        SET role='owner', permission='own_tap', setting=NULL, generation=NULL";
    change.sql(by_owner).await?;
    change
        .rests_as(Merging::Unreviewed, "a yes to another change")
        .await?;
    // Another kind still says where it was before its repository moved, and it is the same change.
    let card = change.by_another_kind(OTHER).await?;
    change.at(&card, OTHER, unread.clone()).await?;
    change.at(&change.id, MOVED, unread.clone()).await?;
    let own = std::mem::replace(&mut change.id, card.clone());
    change
        .rests_as(Merging::Unreviewed, "a yes to another change, elsewhere")
        .await?;
    change.id = own;
    change.at(&change.id, OTHER, unread.clone()).await?;
    // Then the other kind names the first pull request, which Orchard has not linked. So it stays with this one
    // for now, and this one is none of the first change for that.
    let not_there = format!(
        "UPDATE sendings SET artifact=NULL WHERE id='s-1';
        UPDATE artifacts SET link=NULL WHERE link='{ADDRESS}'"
    );
    change.sql(&not_there).await?;
    change.at(&card, ADDRESS, unread).await?;
    change
        .rests_as(Merging::Unreviewed, "a yes to where the other kind is now")
        .await?;
    // Its address says of which change it is, also before Orchard links what it sent.
    change
        .sql("UPDATE sendings SET artifact=NULL WHERE id='s-2'")
        .await?;
    change
        .rests_as(Merging::Unreviewed, "not linked yet")
        .await?;
    says(&change, "'findings'", &format!("NOT IN {of_other}")).await?;
    change
        .rests_as(Merging::Opposed, "a no of another change")
        .await?;
    // Its repository moved, and a new one with the old name has another pull request with this number.
    let new = change.letter("9", OTHER).await?;
    let sent =
        "UPDATE sendings SET artifact=(SELECT id FROM artifacts WHERE theirs='8') WHERE id='s-2'";
    change.sql(sent).await?;
    let its = "SELECT artifact FROM changes_of_artifacts WHERE line LIKE '%-2'";
    let its: Vec<String> = sqlx::query_scalar(its).fetch_all(&change.desk.raw).await?;
    assert!(its.contains(&change.id) && !its.contains(&new), "{its:?}");
    Ok(())
}

async fn stack() -> Result<Change> {
    let change = Change::open().await?;
    change.sent("one").await?;
    change.desk.another_change(&change.task).await?;
    for position in 3..6 {
        change.desk.accept(&change.task, position).await?;
    }
    let below = "UPDATE lines SET title='The data' WHERE number=2;
        CREATE TEMP TABLE second AS SELECT * FROM sendings;
        UPDATE second SET id='s-2', number=8, branch='orchard/y', commit_id='below', line=task||'-2',
            result=(SELECT t.result FROM task_results t WHERE t.line=task||'-2');
        INSERT INTO sendings SELECT * FROM second; DROP TABLE second;";
    change.sql(below).await?;
    // Copying the sending also copied the first pull request's link. That would give
    // the same entry two different changes and commits.
    change
        .rests_as(Merging::Unreviewed, "both linked to one entry")
        .await?;
    change.sql("UPDATE sendings SET artifact=NULL").await?;
    Ok(change)
}

async fn says_merged(change: &Change, result: &str, reached: bool) -> Result<()> {
    let newest = change.desk.plan(&change.task).await?.words;
    let says = orchard_store::Says {
        result: Some(result),
        flag: None,
        newest: newest.iter().map(|word| word.at).max().unwrap_or(0),
        point: orchard_core::point::Point::Merged,
        reached,
        note: "",
    };
    done(
        change
            .desk
            .store
            .say(tap(), &change.task, says)
            .await?
            .expect("theirs"),
    );
    Ok(())
}

async fn on_top() -> Result<Change> {
    let change = stack().await?;
    change
        .sql(
            "UPDATE lines SET stands_on=task||'-2' WHERE number=1;
        UPDATE sendings SET stands_on='below' WHERE id='s-1'",
        )
        .await?;
    change.rests_as(Merging::OnOpen, "open").await?;
    Ok(change)
}

/// A look at the branch can come between two looks at the pull request. Even the owner's
/// word that it is merged says nothing about which commit was there.
#[tokio::test]
async fn a_right_waits_to_hear_which_head_was_merged() -> Result<()> {
    for owner in [false, true] {
        let change = on_top().await?;
        let result: String = sqlx::query_scalar("SELECT result FROM sendings WHERE id='s-2'")
            .fetch_one(&change.desk.raw)
            .await?;
        if owner {
            says_merged(&change, &result, true).await?;
            change
                .rests_as(Merging::OnAnother, "only the owner's word")
                .await?;
        } else {
            change
                .desk
                .store
                .report(repository(&change.task, &result, true))
                .await?;
            let view = change.desk.store.task("home", &change.task).await?.unwrap();
            assert!(view.lines[1].is_merged, "the work is in the branch");
            assert!(view.lines[1].merge_settled, "the work counts for order");
            change
                .rests_as(Merging::OnAnother, "only the branch")
                .await?;
        }
        change
            .sql("UPDATE sendings SET stood='merged' WHERE id='s-2'")
            .await?;
        change.tries_merge(By::Rule, Merging::Free).await?;
    }
    Ok(())
}

#[tokio::test]
async fn a_later_design_counts_even_if_the_upper_change_was_sent_alone() -> Result<()> {
    let change = stack().await?;
    change
        .sql("UPDATE lines SET stands_on=task||'-2' WHERE number=1")
        .await?;
    change
        .rests_as(Merging::OnOpen, "the new dependency")
        .await?;
    change
        .sql("UPDATE sendings SET stood='merged',as_sent=0 WHERE id='s-2'")
        .await?;
    change.rests_as(Merging::OnAnother, "another head").await?;
    change
        .sql("UPDATE sendings SET joined='the new base' WHERE id='s-1'")
        .await?;
    change
        .rests_as(
            Merging::OnAnother,
            "bringing in main grants no right over a foreign head",
        )
        .await?;
    done(change.taps(MERGE).await?);
    Ok(())
}

#[tokio::test]
async fn opening_the_work_again_does_not_undo_the_merge_below() -> Result<()> {
    let change = on_top().await?;
    change
        .sql("UPDATE sendings SET stood='merged',as_sent=0 WHERE id='s-2'")
        .await?;
    for reopened in [false, true] {
        if reopened {
            change
                .sql(
                    "UPDATE results SET decision='sent_back',note='Again'
                WHERE id=(SELECT result FROM sendings WHERE id='s-2')",
                )
                .await?;
        }
        let view = change.desk.store.task("home", &change.task).await?.unwrap();
        let below = &view.lines[1];
        assert!(below.merge_settled);
        assert_eq!(below.is_merged, !reopened);
        assert_eq!(below.result.is_none(), reopened);
        assert_eq!(view.summary.plan.changes[1].needs_settling, !reopened);
        change.rests_as(Merging::OnAnother, "another head").await?;
    }
    done(change.taps(MERGE).await?);
    Ok(())
}

async fn three() -> Result<Change> {
    let change = on_top().await?;
    change.sql("INSERT INTO lines(space,id,task,number) SELECT space,task||'-3',task,3 FROM lines WHERE number=1;
        INSERT INTO phases(space,id,project,task,position,name,purpose,proof,read_only,skills,review,part_of,line)
        SELECT space,id||'-3',project,task,position+6,name,purpose,proof,read_only,skills,review,part_of,task||'-3'
            FROM phases WHERE line=task||'-1'").await?;
    for position in 6..9 {
        change.desk.accept(&change.task, position).await?;
    }
    change.sql("CREATE TEMP TABLE third AS SELECT * FROM sendings WHERE id='s-2';
        UPDATE third SET id='s-3', number=9, branch='orchard/z', commit_id='lowest', line=task||'-3', artifact=NULL,
            result=(SELECT t.result FROM task_results t WHERE t.line=task||'-3');
        INSERT INTO sendings SELECT * FROM third; DROP TABLE third;
        UPDATE lines SET stands_on=task||'-3' WHERE number=2;
        UPDATE sendings SET stands_on='lowest' WHERE id='s-2';
        UPDATE sendings SET stood='merged', as_sent=0 WHERE id='s-3'").await?;
    change
        .rests_as(Merging::OnOpen, "the middle one is open")
        .await?;
    Ok(change)
}

#[tokio::test]
async fn only_the_change_being_merged_can_be_out_of_the_design() -> Result<()> {
    let change = on_top().await?;
    change
        .sql(
            "UPDATE lines SET out_by=1 WHERE number=2;
        UPDATE sendings SET stood='merged' WHERE id='s-2'",
        )
        .await?;
    change.tries_merge(By::Rule, Merging::Free).await
}

#[tokio::test]
async fn a_merge_in_the_middle_settles_the_order_but_gives_no_right() -> Result<()> {
    let change = three().await?;
    change
        .sql(
            "UPDATE sendings SET stood='open',as_sent=1 WHERE id='s-3';
        UPDATE sendings SET stood='merged' WHERE id='s-2'",
        )
        .await?;
    change
        .rests_as(Merging::OnAnother, "only the middle one was merged")
        .await?;
    done(change.taps(MERGE).await?);
    Ok(())
}

/// The page and the action see the same lower change before, during and after the work.
#[tokio::test]
async fn what_the_change_above_can_do_at_each_step() -> Result<()> {
    use orchard_core::phase::{Blocker, Status};

    let open = Merging::OnOpen;
    let another = Merging::OnAnother;
    let free = Merging::Free;
    for (lower, waits_for, right) in [
        ("open", None, open),
        ("as sent", Some(Blocker::MergeUnconfirmed), free),
        ("by hand without a pull request", None, another),
        ("another head", None, another),
        ("reopened", Some(Blocker::ChangeBelow), another),
        ("left out", None, free),
    ] {
        for upper in ["not begun", "working", "accepted before the merge"] {
            let change = Change::open().await?;
            let result = change.sent("below").await?;
            let (desk, task) = (&change.desk, &change.task);
            desk.another_change(task).await?;
            change
                .sql(
                    "UPDATE sendings SET number=8,artifact=NULL,branch='below';
                UPDATE lines SET title='The data' WHERE number=1;
                UPDATE lines SET stands_on=task||'-1' WHERE number=2",
                )
                .await?;
            let by_hand = lower == "by hand without a pull request";
            if by_hand {
                change.sql("UPDATE sendings SET commit_id=files").await?;
            }
            let working = if upper == "not begun" {
                None
            } else {
                let base = if by_hand { "base" } else { "below" };
                let started = done(desk.start_from(task, 3, base).await?);
                if upper == "working" {
                    Some(started)
                } else {
                    desk.finish(&started).await?;
                    desk.accept(task, 4).await?;
                    desk.accept(task, 5).await?;
                    change.sql("CREATE TEMP TABLE top AS SELECT * FROM sendings;
                        UPDATE top SET id='s-2',number=7,branch='page',commit_id='one',stands_on='below',
                            line=task||'-2',result=(SELECT result FROM task_results WHERE line=task||'-2');
                        INSERT INTO sendings SELECT * FROM top; DROP TABLE top").await?;
                    None
                }
            };
            if lower != "open" {
                change
                    .sql("UPDATE sendings SET stood='merged' WHERE number=8")
                    .await?;
            }
            match lower {
                "by hand without a pull request" => {
                    change
                        .sql(
                            "DELETE FROM sendings WHERE number=8;
                         UPDATE sendings SET stands_on=NULL WHERE number=7",
                        )
                        .await?;
                    desk.store.report(repository(task, &result, true)).await?;
                }
                "another head" => {
                    change
                        .sql("UPDATE sendings SET as_sent=0 WHERE number=8")
                        .await?;
                    desk.store.report(repository(task, &result, false)).await?;
                }
                "reopened" => {
                    change
                        .sql(
                            "UPDATE results SET decision='sent_back',note='Again'
                    WHERE id=(SELECT result FROM sendings WHERE number=8)",
                        )
                        .await?
                }
                "left out" => {
                    change
                        .sql(
                            "UPDATE lines SET out_by=1 WHERE number=1;
                    UPDATE lines SET stands_on=NULL WHERE number=2",
                        )
                        .await?
                }
                _ => {}
            }
            let view = desk.store.task("home", task).await?.unwrap();
            let below = &view.lines[0];
            assert_eq!(below.merge_settled, lower != "open", "{lower}, {upper}");
            assert_eq!(
                below.is_merged,
                !matches!(lower, "open" | "reopened"),
                "{lower}, {upper}"
            );
            let first = if lower == "left out" { 0 } else { 3 };
            let page = view.summary.phases[first].status;
            if upper == "not begun" {
                let base = if lower == "open" { "below" } else { "base" };
                let tap = desk.start_from(task, first, base).await?;
                if let Some(reason) = waits_for {
                    assert_eq!(page, Status::Blocked(reason), "{lower}");
                    refused(tap, Refusal::PhaseBlocked(reason));
                } else {
                    assert_eq!(page, Status::Ready, "{lower}");
                    assert_eq!(done(tap).files, base, "{lower}");
                }
            } else if let Some(started) = working {
                assert_eq!(page, Status::Working, "{lower}");
                desk.finish(&started).await?;
                assert_eq!(
                    desk.phases(task).await?[first + 1].1,
                    Status::Ready,
                    "{lower}"
                );
            } else {
                assert_eq!(page, Status::Done, "{lower}");
                if right == free {
                    assert!(change.plan().await?.is_some(), "{lower}");
                } else {
                    change.rests_as(right, lower).await?;
                }
                change.tries_merge(By::Owner, right).await?;
            }
        }
    }
    Ok(())
}

#[tokio::test]
async fn a_branch_merge_counts_for_one_change_and_allows_a_tap_above_it() -> Result<()> {
    let single = Change::open().await?;
    let result = single.sent("one").await?;
    single
        .desk
        .store
        .report(repository(&single.task, &result, true))
        .await?;
    let view = single.desk.store.task("home", &single.task).await?.unwrap();
    assert!(view.lines[0].is_merged && view.summary.plan.changes[0].is_merged);

    let change = on_top().await?;
    let result: String = sqlx::query_scalar("SELECT result FROM sendings WHERE number=8")
        .fetch_one(&change.desk.raw)
        .await?;
    change
        .desk
        .store
        .report(repository(&change.task, &result, true))
        .await?;
    change
        .rests_as(Merging::OnAnother, "GitHub has not confirmed the head")
        .await?;
    done(change.taps(MERGE).await?);
    Ok(())
}

async fn tap_below(change: &mut Change, number: i64, commit: &str) -> Result<String> {
    let link = &format!("https://github.com/tide/timer/pull/{number}");
    let id = change.letter(commit, link).await?;
    let top = std::mem::replace(&mut change.id, id);
    let mut look = good(commit);
    look.link = Some(link.into());
    change.reads(&look).await?;
    let action = done(change.taps(MERGE).await?);
    change.recorded_merge(&action).await?;
    change.id = top;
    Ok(action)
}

async fn finish_tap(change: &Change, action: &str) -> Result<()> {
    change
        .desk
        .store
        .end_action(
            "home",
            action,
            ActionEnd {
                state: ActionState::Did,
                says: "Merged.",
                version: None,
                entry: None,
                made: None,
            },
            9,
        )
        .await?;
    Ok(())
}

/// A merge outside Orchard, an unfinished tap and a right all leave the lower changes to check.
#[tokio::test]
async fn only_the_owners_own_merge_settles_everything_below_it() -> Result<()> {
    let mut change = three().await?;
    let middle = "UPDATE sendings SET stood='merged' WHERE id='s-2'";
    change.sql(middle).await?;
    change
        .rests_as(Merging::OnAnother, "another head two below")
        .await?;
    change
        .sql("UPDATE sendings SET stood='open' WHERE id='s-2'")
        .await?;

    let action = tap_below(&mut change, 8, "below").await?;
    change.sql(middle).await?;
    change
        .rests_as(Merging::OnAnother, "the tap has not finished")
        .await?;
    finish_tap(&change, &action).await?;
    assert!(
        change.plan().await?.is_some(),
        "the owner merged the middle one"
    );
    change
        .sql("UPDATE artifact_actions SET rule='By itself' WHERE state='did'")
        .await?;
    change
        .rests_as(Merging::OnAnother, "the right was used")
        .await?;

    // The same three changes, this time with the owner's tap below the foreign merge.
    let mut change = three().await?;
    change
        .sql("UPDATE sendings SET stood='open',as_sent=1 WHERE id='s-3'")
        .await?;
    let action = tap_below(&mut change, 9, "lowest").await?;
    finish_tap(&change, &action).await?;
    change
        .sql("UPDATE sendings SET stood='merged',as_sent=id='s-3' WHERE id IN ('s-2','s-3')")
        .await?;
    change
        .rests_as(Merging::OnAnother, "another head above the tap")
        .await?;
    change.sql("UPDATE sendings SET as_sent=1").await?;
    change.tries_merge(By::Rule, Merging::Free).await
}

/// Both the pull request and what it was built on must be what was accepted. A squash
/// can put a different commit in the base without changing what was merged.
#[tokio::test]
async fn only_the_lower_commit_that_was_accepted_frees_a_rule_or_a_bot() -> Result<()> {
    for (as_sent, contained, word, expected) in [
        (true, true, None, Merging::Free),
        (true, false, None, Merging::Free),
        (false, true, None, Merging::OnAnother),
        (false, false, None, Merging::OnAnother),
        (false, false, Some(true), Merging::OnAnother),
        (false, false, Some(false), Merging::OnOpen),
    ] {
        for by in [By::Rule, By::Bot, By::Owner] {
            let change = on_top().await?;
            let result: String = sqlx::query_scalar(
                "UPDATE sendings SET stood='merged',as_sent=?,merged_as=? WHERE id='s-2' RETURNING result"
            ).bind(as_sent).bind(contained.then_some("merge")).fetch_one(&change.desk.raw).await?;
            change
                .desk
                .store
                .report(repository(&change.task, &result, contained))
                .await?;
            if let Some(reached) = word {
                says_merged(&change, &result, reached).await?;
            }
            change.tries_merge(by, expected).await?;
        }
    }
    Ok(())
}

/// Its work would bring that of the other one along. And once that is merged as something else than this one
/// was built on, nobody checked or reviewed both together.
#[tokio::test]
async fn what_stands_on_another_change_merges_after_it_and_as_it_was_built() -> Result<()> {
    let change = stack().await?;
    assert!(change.plan().await?.is_some(), "it stands on none");
    let on_it = "UPDATE lines SET stands_on=task||'-2' WHERE number=1;
        UPDATE sendings SET stands_on='below' WHERE id='s-1'";
    change.sql(on_it).await?;

    // Neither a rule nor the owner's own tap, as long as the one below is open.
    let open = || Refusal::BelowNotMerged("The data".into());
    change.rests_as(Merging::OnOpen, "open").await?;
    refused(change.taps(MERGE).await?, open());
    let linked = format!(
        "UPDATE sendings SET artifact='{}' WHERE id='s-1'",
        change.id
    );
    change.sql(&linked).await?;
    change.rests_as(Merging::OnOpen, "linked").await?;
    refused(change.taps(MERGE).await?, open());
    // A later design can take out the dependency. Its work still went into this commit.
    change
        .sql("UPDATE lines SET stands_on=NULL WHERE number=1")
        .await?;
    change
        .rests_as(Merging::OnOpen, "the same work is still there")
        .await?;
    refused(change.taps(MERGE).await?, open());
    change.sql(on_it).await?;
    // Also not with a commit that somebody else put on top.
    change.reads(&good("two")).await?;
    change.rests_as(Merging::OnOpen, "another commit").await?;
    refused(change.taps(MERGE).await?, open());
    change.reads(&good("one")).await?;

    let merged = "UPDATE sendings SET stood='merged' WHERE id='s-2'";
    change.sql(merged).await?;
    assert!(change.plan().await?.is_some(), "merged as it was built on");
    // What went in is not what this one was built on, or was sent once more since.
    let files = async |files: &str| {
        let sql = format!(
            "UPDATE results SET files={files} WHERE id=(SELECT result FROM sendings WHERE id='s-2')"
        );
        change.sql(&sql).await
    };
    files("'other'").await?;
    change.rests_as(Merging::OnAnother, "other files").await?;
    files("(SELECT files FROM sendings WHERE id='s-2')").await?;
    let on = async |commit: &str| {
        let sql = format!("UPDATE sendings SET stands_on={commit} WHERE id='s-1'");
        change.sql(&sql).await
    };
    on("'an earlier one'").await?;
    change
        .rests_as(Merging::OnAnother, "another commit")
        .await?;
    // It could have been sent before the design put it on the other one.
    on("NULL").await?;
    change
        .rests_as(
            Merging::OnAnother,
            "no evidence that both were seen together",
        )
        .await?;
    // A fresh base that contains the merge records its head too.
    change
        .sql("UPDATE sendings SET parent='main',stands_on='below' WHERE id='s-1'")
        .await?;
    assert!(change.plan().await?.is_some(), "built on the project");

    // Of a change that the design does not name any more only the owner can merge something.
    change
        .sql("UPDATE lines SET out_by=1 WHERE number=1")
        .await?;
    assert_eq!(change.by_rule().await?, Allowed::No(NotNow::TaskIsOver));
    // Even before the link is known, the commit identifies the removed change.
    change
        .sql("UPDATE sendings SET artifact=NULL, number=9 WHERE id='s-1'")
        .await?;
    change.rests_as(Merging::Out, "taken out").await?;
    done(change.taps(MERGE).await?);
    Ok(())
}

/// Its source has no checks, so those of Orchard count. If it has some, they do not replace them.
#[tokio::test]
async fn checks_of_orchard_replace_none_that_failed_elsewhere() -> Result<()> {
    let change = Change::open().await?;
    change.sent("one").await?;
    change
        .sql(
            "UPDATE projects SET checks='[[\"test\",[\"true\"]]]';
        INSERT INTO checks(space,project,files,name,state)
            SELECT DISTINCT r.space,p.id,r.files,'test','pass' FROM results r, projects p",
        )
        .await?;
    let red = but(good("one"), "green", Some(Value::YesNo(false)));
    change.reads(&red).await?;
    change.rests_as(Merging::Unchecked, "red there").await?;
    let none = but(red, "checks", Some(Value::Text("none".into())));
    change.reads(&none).await?;
    goes(change.by_rule().await?);
    Ok(())
}

/// The program of a kind proposes a merge once the work is accepted. While somebody holds it, Home stays
/// quiet about that.
#[tokio::test]
async fn what_a_kind_proposes_waits_as_long_as_the_hold() -> Result<()> {
    let change = Change::open().await?;
    let store = &change.desk.store;
    let moment = store.moments("home", i64::MAX).await?.remove(0);
    let proposes = [KindProposes {
        action: MERGE.into(),
        input: Values::new(),
        words: words(),
        why: "It is accepted.".into(),
    }];
    let kept = store.keep_proposals("home", &moment, &proposes, &change.kind, 5);
    kept.await?;
    assert_eq!(change.at_home().await?, 1);
    let number = change.hold().await?;
    assert_eq!(change.at_home().await?, 0);
    done(change.ends(number).await?);
    change.reads(&good("one")).await?;
    assert_eq!(change.at_home().await?, 1);

    // Orchard did not write down what an older one does. Its kind tells with the next look.
    change.hold().await?;
    for (action, input, there) in [
        (MERGE, "{}", 0),
        ("comment", "{\"text\":\"/Merge\"}", 0),
        ("comment", "{\"text\":\"bors r+\"}", 0),
        ("comment", "{\"text\":\"Thanks\"}", 1),
        (
            "comment",
            "{\"text\":\"See https://example.org/merge-guide\"}",
            1,
        ),
    ] {
        let older = "UPDATE artifact_actions SET does=NULL, action=?, input=?";
        let older = sqlx::query(older).bind(action).bind(input);
        older.execute(&change.desk.raw).await?;
        assert_eq!(change.at_home().await?, 1, "nobody knows yet");
        change.reads(&good("one")).await?;
        assert_eq!(change.at_home().await?, there, "{action} {input}");
    }
    Ok(())
}

/// The data of the version before had no hold. Everything in it stays as it was, and a hold works there.
fn before_merge_holds() -> String {
    let before = "DROP TRIGGER draft_yes_sent_back; DROP TRIGGER draft_yes_brought_back;
        DROP VIEW link_phases; DROP VIEW linked_changes; DROP VIEW linked_steps;
        DROP VIEW changes_of_artifacts; DROP VIEW artifacts_of_tasks;
        CREATE VIEW artifacts_of_tasks AS SELECT space, task, artifact FROM linked_or_sent
            UNION SELECT t.space, t.task, b.id FROM linked_or_sent t
            JOIN artifacts a ON a.space = t.space AND a.id = t.artifact AND a.link IS NOT NULL
            JOIN artifacts b ON b.space = a.space AND lower(b.link) = lower(a.link);
        ";
    format!("{before} {}", before_holds::BEFORE_HOLDS.join("; "))
}

#[tokio::test]
async fn data_from_before_takes_a_hold() -> Result<()> {
    let mut change = Change::open().await?;
    let space = NeedsAt::Space;
    let kept = change
        .desk
        .store
        .always_needs_person(tap(), space, Action::Merge);
    let kept = done(kept.await?);
    let (_, card) = change.card(&change.task).await?;
    let second = change.letter("8", ADDRESS).await?;
    let version: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&change.desk.raw)
        .await?;
    let made = "SELECT name, sql FROM sqlite_master WHERE type IN ('view','trigger','index') ORDER BY name";
    let new: Vec<(String, Option<String>)> =
        sqlx::query_as(made).fetch_all(&change.desk.raw).await?;
    let before = before_merge_holds();
    change
        .sql(&format!("{before}; PRAGMA user_version = {}", version - 1))
        .await?;
    change.desk.restart().await?;
    let now: Vec<(String, Option<String>)> =
        sqlx::query_as(made).fetch_all(&change.desk.raw).await?;
    assert_eq!(now, new, "they are made like new ones");
    // The setting of the space is in no way of a hold, and the other way round.
    let number = change.hold().await?;
    assert_ne!(number, kept);
    // What named the same address before is the same change now, but not a second one of its kind.
    let by = change.held_at(&card).await?;
    assert_eq!(by.as_ref(), Some(&change.id));
    assert_eq!(change.held_at(&second).await?, None);
    let last = "SELECT project FROM changes ORDER BY seq DESC LIMIT 1";
    let last: String = sqlx::query_scalar(last).fetch_one(&change.desk.raw).await?;
    assert_eq!(last, change.id, "its page hears of it");
    change.card_reads(&card, good("one")).await?;
    done(
        (change.desk.store)
            .needs_no_person(tap(), space, kept, (&[], &[]))
            .await?,
    );
    change.rests_as(Merging::Held, "a hold").await?;
    // And what only the card sees holds each of the two.
    change.card_reads(&card, held("one")).await?;
    let by = change.held_at(&second).await?;
    assert_eq!(by.as_ref(), Some(&card));
    change.card_reads(&card, good("one")).await?;
    done(change.ends(number).await?);
    let first = change.by_rule().await?;
    assert_eq!(first, Allowed::No(NotNow::AskedOwner));
    assert_eq!(change.at_home().await?, 1);
    // An earlier build with the same number asked for a column that is not there any more.
    let between = "DROP VIEW actions_for_owner; CREATE VIEW actions_for_owner AS
        SELECT x.space, x.id, x.artifact FROM open_actions x JOIN artifacts a ON a.id = x.artifact
        WHERE a.held = 0";
    change.sql(between).await?;
    change.desk.restart().await?;
    assert_eq!(change.at_home().await?, 1);
    Ok(())
}

/// Even when the reply was lost, and the page no longer lists that action, a hold cannot promise safety.
#[tokio::test]
async fn an_earlier_merge_can_still_go_through_outside_orchard() -> Result<()> {
    let change = Change::open().await?;
    let id = done(change.taps(MERGE).await?);
    change.hold().await?;
    change.recorded_merge(&id).await?;
    change
        .sql("UPDATE artifact_actions SET state='unsure'")
        .await?;
    change.sql("WITH RECURSIVE more(i) AS (VALUES (1) UNION ALL SELECT i+1 FROM more WHERE i<51)
        INSERT INTO artifact_actions(space,id,artifact,action,input,version,digest,words,state,by,at)
        SELECT space,'more-'||i,artifact,'remark',input,version,digest,words,'declined',by,at+i
        FROM artifact_actions,more WHERE state='unsure'").await?;
    let store = &change.desk.store;
    let page = store.artifact("home", &change.id).await?.unwrap();
    assert!(page.actions.iter().all(|one| one.action != MERGE));
    let under_way = || store.merge_under_way("home", &change.id, ("letter", &change.kind));
    assert!(under_way().await?);
    let (_, card) = change.card(&change.task).await?;
    let missing = OfKind::default();
    assert!(
        store
            .merge_under_way("home", &card, ("card", &missing))
            .await?
    );
    change
        .sql("UPDATE artifact_actions SET state='did_not' WHERE state='unsure'")
        .await?;
    assert!(!under_way().await?);
    Ok(())
}

#[tokio::test]
async fn a_hold_after_the_tap_but_before_the_action_ends_the_tap() -> Result<()> {
    for at_card in [false, true] {
        let change = Change::open().await?;
        let store = &change.desk.store;
        let (_, card) = change.card(&change.task).await?;
        change.card_reads(&card, good("one")).await?;
        let there = if at_card { &card } else { &change.id };
        let before = store.artifact("home", &change.id).await?.unwrap().artifact;
        let number = done(store.hold_merge(tap(), there).await?);
        done(store.end_hold(tap(), there, number).await?);
        change.reads(&good("one")).await?;
        refused(
            change
                .taps_from(MERGE, &outside::request(), before.reading)
                .await?,
            Refusal::Outdated,
        );
        done(change.taps(MERGE).await?);
    }
    Ok(())
}

#[tokio::test]
async fn a_hold_after_an_update_knows_former_addresses() -> Result<()> {
    let mut change = Change::open().await?;
    let (_, card) = change.card(&change.task).await?;
    change.at(&change.id, MOVED, good("one")).await?;
    let old: String = sqlx::query_scalar("SELECT addresses FROM artifacts WHERE id=?")
        .bind(&change.id)
        .fetch_one(&change.desk.raw)
        .await?;
    assert!(old.contains(ADDRESS), "{old}");
    change.sql(&before_merge_holds()).await?;
    change.desk.restart().await?;
    done(change.desk.store.hold_merge(tap(), &card).await?);
    assert_eq!(change.held_at(&change.id).await?, Some(card));
    refused(change.taps(MERGE).await?, Refusal::Held);
    Ok(())
}

#[tokio::test]
async fn a_hold_never_keeps_the_words_of_a_version_after_deletion() -> Result<()> {
    let mut change = Change::open().await?;
    let version = "deleted private-customer-name";
    change.reads(&good(version)).await?;
    let number = change.hold().await?;
    done(change.ends(number).await?);
    change.begins_anew().await?;
    let clear: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM held_versions WHERE version=?)")
            .bind(version)
            .fetch_one(&change.desk.raw)
            .await?;
    assert!(!clear);
    change.id = change.letter("7", ADDRESS).await?;
    for commit in ["two", "three", version] {
        change.reads(&good(commit)).await?;
    }
    assert_eq!(change.by_rule().await?, Allowed::No(NotNow::AskedOwner));
    Ok(())
}

#[tokio::test]
async fn the_last_check_saw_a_different_commit_held() -> Result<()> {
    let change = Change::open().await?;
    change
        .desk
        .store
        .observe_merge(
            "home",
            &change.id,
            orchard_store::Observation::Held(Some("between")),
        )
        .await?;
    refused(change.taps(MERGE).await?, Refusal::Held);
    for commit in ["two", "three", "between"] {
        change.reads(&good(commit)).await?;
    }
    assert_eq!(change.by_rule().await?, Allowed::No(NotNow::AskedOwner));
    done(change.taps(MERGE).await?);
    Ok(())
}

#[tokio::test]
async fn learning_the_address_of_a_past_hold_ends_earlier_taps_and_yeses() -> Result<()> {
    let change = Change::open().await?;
    let store = &change.desk.store;
    let card = change
        .linked(("card", "card-7"), &change.task, MOVED)
        .await?;
    change.at(&card, MOVED, good("other")).await?;
    let before = store.artifact("home", &change.id).await?.unwrap().artifact;
    sqlx::query(
        "INSERT INTO draft_yeses(space,artifact,version,again,by,who,names,at)
        VALUES('home',?,'one',0,'Pat','Pat','[]',1)",
    )
    .bind(&change.id)
    .execute(&change.desk.raw)
    .await?;
    let number = done(store.hold_merge(tap(), &card).await?);
    done(store.end_hold(tap(), &card, number).await?);
    change.at(&card, ADDRESS, good("other")).await?;
    let ended: Option<String> =
        sqlx::query_scalar("SELECT ended FROM draft_yeses WHERE artifact=?")
            .bind(&change.id)
            .fetch_one(&change.desk.raw)
            .await?;
    assert_eq!(ended.as_deref(), Some("held"));
    refused(
        change
            .taps_from(MERGE, &outside::request(), before.reading)
            .await?,
        Refusal::Outdated,
    );
    done(change.taps(MERGE).await?);
    Ok(())
}

#[tokio::test]
async fn a_discarded_reading_under_an_orchard_hold_counts() -> Result<()> {
    for late in [false, true] {
        let change = Change::open().await?;
        let store = &change.desk.store;
        let number = change.hold().await?;
        let look = store.begin_look("home", &change.id, 1).await?.unwrap();
        let two = good("two");
        if !late {
            // The answer which makes the Host look again for parts.
            let saw = orchard_store::Observation::Reading(&two, change.kind.merge.as_ref());
            store.observe_merge("home", &change.id, saw).await?;
        }
        change.reads(&good("three")).await?;
        if late {
            let kept = store
                .keep_look(
                    "home",
                    &change.id,
                    look,
                    &change.kind,
                    Seen::Reading(&two),
                    1,
                )
                .await?;
            assert!(matches!(kept, Kept::Late));
        }
        done(change.ends(number).await?);
        for commit in ["three", "four", "two"] {
            change.reads(&good(commit)).await?;
        }
        assert_eq!(change.by_rule().await?, Allowed::No(NotNow::AskedOwner));
    }
    Ok(())
}

/// Every way in decision 023. Count callers as well as writes, so even an extra look in
/// the same function or a second start beside a checked one needs a decision.
#[test]
fn every_way_to_see_a_hold_or_start_a_merge_is_known() {
    use std::{fs, path::Path};

    fn files(dir: &Path, all: &mut BTreeMap<String, String>) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                files(&path, all);
            } else if matches!(
                path.extension().and_then(|s| s.to_str()),
                Some("rs" | "sql" | "mjs")
            ) && !path.ends_with("check.mjs")
            {
                let code = fs::read_to_string(&path).unwrap();
                let name = path.file_stem().unwrap().to_str().unwrap().to_owned();
                let words = code
                    .split_whitespace()
                    .collect::<String>()
                    .to_ascii_lowercase();
                all.entry(name).or_default().push_str(&words);
            }
        }
    }

    let check = |dir: &str, wanted: &[(&str, &str)]| {
        let mut all = BTreeMap::new();
        files(&Path::new(env!("CARGO_MANIFEST_DIR")).join(dir), &mut all);
        for &(what, known) in wanted {
            let needle = what
                .split_whitespace()
                .collect::<String>()
                .to_ascii_lowercase();
            let mut found = vec![];
            for (file, code) in &all {
                for _ in code.matches(&needle) {
                    found.push(file.as_str());
                }
            }
            assert_eq!(found.join(" "), known, "{what} in {dir}");
        }
    };
    check(
        "../host/src",
        &[
            (".look(", "merges sending"),
            (".look_and_note(", "artifacts"),
            (".observe_merge(", "acting artifacts"),
            (".keep_look(", "artifacts"),
            (".act_checked(", "acting"),
            (".begin_action(", "acting"),
            (".begin_by_rule(", "who_may"),
            (".send_prepared(", "acting acting"),
            (".send_tapped(", "acting"),
            (".may_still_merge(", "acting"),
        ],
    );
    check(
        "../packs/src",
        &[
            (".looked(", "check kind"),
            (".look_and_note(", "kind"),
            ("note(&asked.id,", "kind"),
        ],
    );
    check(
        "src",
        &[
            ("observe(", "artifacts artifacts holds holds"),
            ("holds::read_hold(", "artifacts"),
            ("holds::meet(", "artifact_links"),
            ("holds::mark_if_held(", "artifact_links artifacts"),
            ("holds::mark_work(", "archives drops"),
            ("holds::forget(", "archives"),
            ("INTO held_versions(", "holds holds"),
            ("INTO artifact_addresses(", "holds holds"),
            ("INTO needs_person(", "holds needs_person"),
            ("UPDATE needs_person SET ended_at=", "holds needs_person"),
            ("UPDATE artifacts SET hold=", "holds holds"),
            ("changed_hold(", "holds holds holds holds holds holds holds"),
            (
                "INTO artifact_actions(",
                "action_rules action_rules action_rules artifact_actions artifact_actions artifact_moments rollouts without_plugins",
            ),
            (
                "UPDATE artifact_actions SET state='running'",
                "action_rules artifact_actions",
            ),
            (
                "UPDATE artifact_actions SET decided_at=",
                "action_rules rollouts",
            ),
            (
                "merge_gate(",
                "action_rules action_rules action_rules artifact_actions holds",
            ),
        ],
    );
    check(
        "../../kinds/pull-request",
        &[
            ("look(", "act look main"),
            ("heldBy(", "act labels look"),
            ("checkHold", "act act act look look"),
            (
                "graphql(",
                "act act act act github look look look look main",
            ),
            ("send(", "act act checks create github github"),
            ("write(", "act act act act act act main"),
            ("mutate(", "act act act"),
            ("permission(", "act act act main"),
            ("stillFree(", "act act act"),
        ],
    );
}
