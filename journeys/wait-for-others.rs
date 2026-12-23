//! What a step waits for is kept, said once, and never lets it start too early. Each case runs over
//! real connections to one SQLite file. The repository, the flag service and workers are stand-ins.

use std::{
    collections::BTreeMap,
    future::{Future, poll_fn},
    path::PathBuf,
    pin::pin,
    sync::atomic::{AtomicU64, Ordering},
    task::Poll,
};

use orchard_core::{
    AccountKind, Budget, RoutePolicy,
    phase::{Blocker, Status},
    point::{NotTheirs, Point, Reading, Source, Stage},
    wait::{Refused, Step, Wait},
};
use orchard_store::{
    Approve, Decide, Finished, Handed, Impossible, NewPhase, NewProject, NewTask, NewWait, Order,
    Plan, PlanView, Planned, Reach, Refusal, Report, Saving, Says, Shown, Speaker, Store, Taken,
    Tap, Tapped, Undoes, Verdict, Worker,
};
use serde_json::Value;
use sqlx::Result;

const PHASES: [&str; 3] = ["Implement", "Verify", "Review"];
const FLAGS: Source<'static> = Source::Connector("flags");

static TAPS: AtomicU64 = AtomicU64::new(0);

fn tap() -> Tap<'static> {
    named(TAPS.fetch_add(1, Ordering::Relaxed).to_string().leak())
}

fn named(request: &str) -> Tap<'_> {
    Tap {
        space: "home",
        owner: "drew",
        request,
    }
}

#[track_caller]
fn done<T: std::fmt::Debug>(tapped: Tapped<T>) -> T {
    match tapped {
        Tapped::Done(done) => done,
        other => panic!("{other:?}"),
    }
}

fn order() -> Order<'static> {
    Order {
        account: "codex",
        publication: 1,
        policy: RoutePolicy {
            route: AccountKind::Codex.route(),
            source_allowed: true,
            provider_allowed: true,
            data_allowed: true,
            grant_active: true,
            budget: Budget::NoLimit,
            balanced: true,
        },
        reach: Reach::HostOnly,
    }
}

fn on(other: &str) -> NewWait<'_> {
    until(other, Point::Merged)
}

fn until(other: &str, until: Point) -> NewWait<'_> {
    NewWait {
        step: Step::Phase(1),
        on: other,
        until,
        why: "It builds on that",
    }
}

fn plan<'a>(version: i64, waits: &'a [NewWait<'a>]) -> Plan<'a> {
    Plan {
        version,
        flag: None,
        waits,
    }
}

/// Drop the work after it has paused `pauses` times, as a crash would. `None` if it was cut short.
async fn cut_short<T>(pauses: usize, work: impl Future<Output = T>) -> Option<T> {
    let mut work = pin!(work);
    let mut left = pauses;
    poll_fn(|cx| match work.as_mut().poll(cx) {
        Poll::Ready(value) => Poll::Ready(Some(value)),
        Poll::Pending if left == 0 => Poll::Ready(None),
        Poll::Pending => {
            left -= 1;
            Poll::Pending
        }
    })
    .await
}

struct Desk {
    store: Store,
    raw: sqlx::SqlitePool,
    project: String,
    file: PathBuf,
    _dir: tempfile::TempDir,
}

impl Desk {
    async fn open() -> Result<Self> {
        let dir = tempfile::tempdir()?;
        let file = dir.path().join("orchard.db");
        let store = Store::open(&file).await?;
        let codex = AccountKind::Codex;
        store.save_account("home", "codex", "Codex", codex).await?;
        let budget = store.set_budget(tap(), "codex", Budget::NoLimit, Budget::NotSet);
        done(budget.await?);
        let project = new_project(&store).await?;
        Ok(Self {
            raw: sqlx::SqlitePool::connect(&format!("sqlite://{}", file.display())).await?,
            store,
            project,
            file,
            _dir: dir,
        })
    }

    /// The Host ends and another one starts.
    async fn restart(&mut self) -> Result<()> {
        let next = Store::open(&self.file).await?;
        std::mem::replace(&mut self.store, next).close().await;
        Ok(())
    }

    async fn task(&self, title: &str) -> Result<String> {
        let phase = |name| NewPhase {
            name,
            purpose: "",
            proof: "",
            read_only: false,
            skills: &[],
        };
        let task = NewTask {
            project: &self.project,
            title,
            outcome: "",
            design: "",
            workflow: "feature",
            snapshot: "{}",
            phases: &PHASES.map(phase),
        };
        Ok(done(self.store.create_task(tap(), task).await?))
    }

    async fn approve(&self, task: &str) -> Result<()> {
        let shown = Approve {
            revision: 1,
            newest: 1,
            publication: 0,
            closes: &[],
            stops: &[],
            outdates: &[],
        };
        done(self.store.approve(tap(), task, shown).await?);
        Ok(())
    }

    /// A task with an approved design.
    async fn ready(&self, title: &str) -> Result<String> {
        let task = self.task(title).await?;
        self.approve(&task).await?;
        Ok(task)
    }

    /// Its phases in order, each with its status, how many workers it had and its accepted result.
    async fn phases(&self, task: &str) -> Result<Vec<(String, Status, i64, Option<String>)>> {
        let view = self.store.task("home", task).await?.unwrap();
        let phases = view.summary.phases.into_iter().map(|phase| {
            let result = phase.result.filter(|_| phase.status == Status::Done);
            let ran = phase.run.map_or(0, |run| run.generation);
            (phase.id, phase.status, ran, result.map(|r| r.id))
        });
        Ok(phases.collect())
    }

    async fn start(&self, task: &str, position: usize) -> Result<Tapped<Handed>> {
        let phases = self.phases(task).await?;
        let (phase, _, ran, _) = &phases[position];
        if *ran == 0 {
            let start = self.store.start(tap(), phase, "base", &[], &[], order());
            return start.await;
        }
        let view = self.store.task("home", task).await?.unwrap();
        let view = &view.phases[position];
        let waiting: Vec<_> = view.waiting.iter().map(|message| message.id).collect();
        let shown = Shown {
            generation: *ran,
            base: "base",
            save: view.save.as_ref().map_or(0, |save| save.number),
            set_aside: None,
            reviewed: false,
            earlier: &[],
            waiting: &waiting,
        };
        self.store.resume(tap(), phase, shown, order()).await
    }

    /// Run the phase and accept what it leaves. Gives the result.
    async fn accept(&self, task: &str, position: usize) -> Result<String> {
        let handed = done(self.start(task, position).await?);
        self.finish(&handed).await
    }

    async fn finish(&self, handed: &Handed) -> Result<String> {
        self.store.lease(&handed.worker, order().policy).await?;
        let result = self.propose(handed).await?;
        done(self.decide(&self.store, tap(), &result).await?);
        Ok(result)
    }

    async fn propose(&self, handed: &Handed) -> Result<String> {
        let saving = Saving {
            after: handed.after,
            files: "base",
            note: "",
            handled: &[],
        };
        let finished = self.store.finish(&handed.worker, saving, "", &[]).await?;
        let Finished::Proposed(result) = finished else {
            panic!("{finished:?}")
        };
        self.store.confirm_stopped(&handed.worker).await?;
        Ok(result)
    }

    async fn decide(&self, store: &Store, tap: Tap<'_>, result: &str) -> Result<Tapped<()>> {
        let decide = Decide {
            result,
            commit: "base",
            publication: 1,
            checks: &[],
            verdict: Verdict::Accept {
                despite_checks: false,
            },
            note: "",
        };
        store.decide(tap, decide).await
    }

    /// Accept every phase that is left. Gives the result of the last one.
    async fn accept_all(&self, task: &str) -> Result<String> {
        for (position, phase) in self.phases(task).await?.iter().enumerate() {
            if phase.1 != Status::Done {
                self.accept(task, position).await?;
            }
        }
        Ok(self.result(task).await?.unwrap())
    }

    async fn result(&self, task: &str) -> Result<Option<String>> {
        Ok(self.phases(task).await?.pop().unwrap().3)
    }

    /// Take back the result of the last phase.
    async fn take_back(&self, task: &str) -> Result<()> {
        let undoes = Undoes {
            publication: 1,
            ..Undoes::default()
        };
        let result = self.result(task).await?.unwrap();
        let reopened = self.store.reopen(tap(), &result, undoes, "Again");
        done(reopened.await?);
        Ok(())
    }

    async fn plan(&self, task: &str) -> Result<PlanView> {
        Ok(self.store.plans("home").await?.remove(task).unwrap())
    }

    /// The owner sets the whole plan on top of the one that is there.
    async fn set(
        &self,
        task: &str,
        flag: Option<&str>,
        waits: &[NewWait<'_>],
    ) -> Result<std::result::Result<Tapped<i64>, Impossible>> {
        let version = self.plan(task).await?.version;
        let plan = Plan {
            version,
            flag,
            waits,
        };
        self.store.set_plan(tap(), task, plan).await
    }

    async fn merged(&self, task: &str, reached: bool) -> Result<Taken> {
        let result = self.result(task).await?.unwrap();
        self.store.report(repository(task, &result, reached)).await
    }

    async fn unreadable(&self, source: Source<'_>, task: Option<&str>) -> Result<()> {
        let project = &self.project;
        self.store.cannot_read("home", source, project, task).await
    }

    async fn say(
        &self,
        task: &str,
        point: Point,
        reached: bool,
    ) -> Result<std::result::Result<Tapped<()>, NotTheirs>> {
        let plan = self.plan(task).await?;
        let result = self.result(task).await?;
        let says = Says {
            result: result.as_deref(),
            flag: plan.flag.as_deref(),
            newest: plan.words.iter().map(|word| word.at).max().unwrap_or(0),
            point,
            reached,
            note: "I looked",
        };
        self.store.say(tap(), task, says).await
    }

    /// What was said since the last time that this was asked.
    async fn news(&self, after: &mut i64) -> Result<Vec<String>> {
        let news = self.store.news("home", *after).await?;
        *after = news.last().map_or(*after, |last| last.seq);
        Ok(news.into_iter().map(|news| news.says).collect())
    }
}

async fn new_project(store: &Store) -> Result<String> {
    let project = NewProject {
        name: "Orchard",
        repo: "/repo",
        git: "/repo/.git",
        base: "main",
        checks: &[],
    };
    Ok(done(store.create_project(tap(), project).await?))
}

fn repository<'a>(task: &'a str, result: &'a str, reached: bool) -> Report<'a> {
    Report {
        space: "home",
        task,
        source: Source::Repository,
        result,
        flag: None,
        points: if reached {
            &[(Point::Merged, true)]
        } else {
            &[(Point::Merged, false)]
        },
        on_for: None,
        proof: "main at c2 has c1",
    }
}

#[tokio::test]
async fn a_step_starts_only_once_all_it_waits_for_is_there() -> Result<()> {
    let mut desk = Desk::open().await?;
    let (older, install) = (
        desk.ready("Open older data").await?,
        desk.ready("Install").await?,
    );
    let update = desk.ready("Update now").await?;
    let second = NewWait {
        step: Step::Phase(2),
        ..until(&install, Point::DesignApproved)
    };
    let waits = [on(&older), second];
    done(desk.set(&update, None, &waits).await?.unwrap());
    let held = Status::Blocked(Blocker::OtherTask);
    let refused = Tapped::Refused(Refusal::PhaseBlocked(Blocker::OtherTask));
    assert_eq!(desk.phases(&update).await?[0].1, held);
    assert_eq!(desk.start(&update, 0).await?, refused);
    let says = desk.plan(&update).await?.says;
    assert_eq!(
        says.as_deref(),
        Some("Implement waits until “Open older data” is merged.")
    );

    desk.accept_all(&older).await?;
    assert_eq!(
        desk.start(&update, 0).await?,
        refused,
        "nobody saw the merge"
    );
    let says = desk.plan(&update).await?.says.unwrap();
    assert!(says.contains("Orchard cannot see whether"), "{says}");
    assert_eq!(desk.merged(&older, true).await?, Taken::New);
    assert_eq!(desk.phases(&update).await?[0].1, Status::Ready);

    // After a restart nobody knows until somebody looked again.
    desk.restart().await?;
    assert_eq!(desk.start(&update, 0).await?, refused);
    assert_eq!(desk.merged(&older, true).await?, Taken::New);
    let handed = done(desk.start(&update, 0).await?);

    // Nothing stops a worker, but it cannot be continued.
    done(desk.say(&older, Point::Merged, false).await?.unwrap());
    assert_eq!(desk.phases(&update).await?[0].1, Status::Working);
    desk.store.fence(&handed.worker).await?;
    desk.store.confirm_stopped(&handed.worker).await?;
    assert_eq!(desk.phases(&update).await?[0].1, held);
    assert_eq!(desk.start(&update, 0).await?, refused);

    // The list of all tasks and the one task say the same.
    let all = desk.store.tasks("home").await?;
    let listed = all.iter().find(|one| one.id == update).unwrap();
    assert_eq!(listed.phases[0].status, held);
    Ok(())
}

#[tokio::test]
async fn a_plan_is_kept_with_its_reasons_and_who_set_it() -> Result<()> {
    let mut desk = Desk::open().await?;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    let c = desk.ready("C").await?;
    done(desk.set(&a, Some("new-charts"), &[]).await?.unwrap());
    let own = NewWait {
        step: Step::Merging,
        on: &a,
        until: Point::FlagEveryone,
        why: "Nobody may see the old one then",
    };
    assert_eq!(done(desk.set(&b, None, &[own, on(&c)]).await?.unwrap()), 1);
    desk.restart().await?;
    let plan = desk.plan(&b).await?;
    assert_eq!((plan.version, plan.flag.as_deref()), (1, None));
    let first = &plan.waits[0];
    let wait = Wait {
        step: Step::Merging,
        on: a.clone(),
        until: Point::FlagEveryone,
    };
    assert_eq!(
        (&first.wait, &*first.why, first.by_owner),
        (&wait, own.why, true)
    );
    assert_eq!(first.reads, Reading::NotYet);
    let of_a = desk.plan(&a).await?;
    assert_eq!(
        (of_a.flag.as_deref(), of_a.flag_by_owner),
        (Some("new-charts"), true)
    );
    assert_eq!(desk.plan(&c).await?.version, 0);

    // An old page changes nothing, and neither does the same plan again.
    let old = Plan {
        version: 0,
        flag: None,
        waits: &[],
    };
    let outdated = desk.store.set_plan(tap(), &b, old).await?;
    assert_eq!(outdated, Ok(Tapped::Refused(Refusal::Outdated)));
    assert_eq!(done(desk.set(&b, None, &[own, on(&c)]).await?.unwrap()), 1);
    let gone = desk.store.set_plan(tap(), "t99", old).await?;
    assert_eq!(gone, Ok(Tapped::Refused(Refusal::Missing)));

    // The flag stays while somebody waits for it. Another name is fine.
    let needed = Err(Impossible::FlagNeeded(vec![b.clone()]));
    assert_eq!(desk.set(&a, None, &[]).await?, needed);
    done(desk.set(&a, Some("other-charts"), &[]).await?.unwrap());

    // Another list begins with what is true then, and that is no news. Later turns are.
    let d = desk.ready("D").await?;
    done(desk.set(&d, None, &[on(&c)]).await?.unwrap());
    let mut seen = 0;
    desk.news(&mut seen).await?;
    let approved = [until(&c, Point::DesignApproved)];
    done(desk.set(&d, None, &approved).await?.unwrap());
    done(desk.set(&d, None, &[on(&c)]).await?.unwrap());
    assert_eq!(desk.news(&mut seen).await?, [""; 0]);

    // What the rules refuse leaves the old plan.
    let missing = Err(Impossible::Wait(Refused::NoSuchTask("t99".into())));
    assert_eq!(desk.set(&b, None, &[on("t99")]).await?, missing);
    assert_eq!(
        desk.set(&b, None, &[on(&b)]).await?,
        Err(Impossible::Wait(Refused::Itself))
    );
    let no_flag = Err(Impossible::Wait(Refused::NoFlag(c.clone())));
    assert_eq!(
        desk.set(&b, None, &[until(&c, Point::FlagSome)]).await?,
        no_flag
    );
    let fourth = NewWait {
        step: Step::Phase(4),
        ..on(&c)
    };
    let no_phase = Err(Impossible::Wait(Refused::NoSuchPhase(4)));
    assert_eq!(desk.set(&b, None, &[fourth]).await?, no_phase);
    assert_eq!(desk.plan(&b).await?, plan);
    Ok(())
}

#[tokio::test]
async fn two_lists_at_once_never_close_a_circle() -> Result<()> {
    let desk = Desk::open().await?;
    let other = Store::open(&desk.file).await?;
    for _ in 0..20 {
        let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
        let (for_b, for_a) = ([on(&b)], [on(&a)]);
        let first = desk.store.set_plan(tap(), &a, plan(0, &for_b));
        let second = other.set_plan(tap(), &b, plan(0, &for_a));
        let (first, second) = tokio::join!(first, second);
        let (refused, kept) = match (first?, second?) {
            (Ok(Tapped::Done(1)), Err(why)) => (why, (1, 0)),
            (Err(why), Ok(Tapped::Done(1))) => (why, (0, 1)),
            both => panic!("{both:?}"),
        };
        let Impossible::Wait(Refused::Circle(circle)) = refused else {
            panic!("{refused:?}")
        };
        assert_eq!(circle.len(), 2, "it names both waits");
        let now = (desk.plan(&a).await?, desk.plan(&b).await?);
        assert_eq!((now.0.waits.len(), now.1.waits.len()), kept);
        assert_eq!(
            (now.0.version, now.1.version),
            (kept.0 as i64, kept.1 as i64)
        );
    }
    Ok(())
}

#[tokio::test]
async fn the_lead_makes_it_stricter_and_only_the_owner_looser() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    done(
        store
            .set_lead(tap(), &desk.project, Some("codex"), false, None, None)
            .await?,
    );
    let (a, b) = (desk.ready("A").await?, desk.task("B").await?);
    // A Lead only starts for a question, so this one is put there by hand.
    sqlx::query(
        "INSERT INTO workers(space,phase,generation,state,automatic,own_logins)
        SELECT space, id, 1, 'active', 0, 0 FROM phases WHERE task IS NULL",
    )
    .execute(&desk.raw)
    .await?;
    sqlx::query(
        "INSERT INTO runs(space,phase,generation,account,publication,base)
        SELECT space, id, 1, 'codex', 0, 'base' FROM phases WHERE task IS NULL",
    )
    .execute(&desk.raw)
    .await?;
    let phase = sqlx::query_scalar("SELECT id FROM phases WHERE task IS NULL");
    let lead = Worker {
        space: "home".into(),
        phase: phase.fetch_one(&desk.raw).await?,
        generation: 1,
    };
    let (accepted, merged) = ([until(&a, Point::Accepted)], [on(&a)]);

    // Before the first approval it may rewrite what it set itself, and not what the owner set.
    assert_eq!(
        store.plan(&lead, &b, plan(0, &merged)).await?,
        Planned::Set(1)
    );
    assert_eq!(
        store.plan(&lead, &b, plan(0, &merged)).await?,
        Planned::Set(1),
        "again"
    );
    assert_eq!(
        store.plan(&lead, &b, plan(0, &[])).await?,
        Planned::Outdated
    );
    assert_eq!(store.plan(&lead, &b, plan(1, &[])).await?, Planned::Set(2));
    done(
        store
            .set_plan(tap(), &b, plan(2, &accepted))
            .await?
            .unwrap(),
    );
    assert_eq!(
        store.plan(&lead, &b, plan(3, &[])).await?,
        Planned::OwnerDecides
    );

    // A stricter one in place of the owner's binds it as much.
    assert_eq!(
        store.plan(&lead, &b, plan(3, &merged)).await?,
        Planned::Set(4)
    );
    assert!(desk.plan(&b).await?.waits[0].by_owner);
    assert_eq!(
        store.plan(&lead, &b, plan(4, &[])).await?,
        Planned::OwnerDecides
    );
    assert_eq!(desk.plan(&b).await?.version, 4);

    // What the owner keeps as the Lead set it stays the Lead's.
    let c = desk.task("C").await?;
    assert_eq!(
        store.plan(&lead, &c, plan(0, &merged)).await?,
        Planned::Set(1)
    );
    done(
        store
            .set_plan(tap(), &c, plan(1, &[merged[0], on(&b)]))
            .await?
            .unwrap(),
    );
    let waits = desk.plan(&c).await?.waits;
    assert_eq!((waits[0].by_owner, waits[1].by_owner), (false, true));
    assert_eq!(
        store.plan(&lead, &c, plan(2, &[on(&b)])).await?,
        Planned::Set(3)
    );

    // After the approval all of it binds the Lead.
    desk.approve(&c).await?;
    let circle = store.plan(&lead, &b, plan(4, &[merged[0], on(&c)])).await?;
    assert!(matches!(
        circle,
        Planned::Impossible(Impossible::Wait(Refused::Circle(_)))
    ));
    let more = [on(&b), merged[0]];
    assert_eq!(
        store.plan(&lead, &c, plan(3, &more)).await?,
        Planned::Set(4)
    );
    assert_eq!(
        store.plan(&lead, &c, plan(4, &[on(&b)])).await?,
        Planned::OwnerDecides
    );

    // The same for the flag: it stays with whoever named it, whatever else changes.
    let d = desk.task("D").await?;
    let flag = |version, flag, waits| Plan {
        flag: Some(flag),
        ..plan(version, waits)
    };
    assert_eq!(
        store.plan(&lead, &d, flag(0, "old", &[])).await?,
        Planned::Set(1)
    );
    done(
        store
            .set_plan(tap(), &d, flag(1, "old", &merged))
            .await?
            .unwrap(),
    );
    assert_eq!(
        store.plan(&lead, &d, flag(2, "new", &merged)).await?,
        Planned::Set(3)
    );
    done(
        store
            .set_plan(tap(), &d, flag(3, "own", &merged))
            .await?
            .unwrap(),
    );
    let stricter = [until(&a, Point::Done)];
    assert_eq!(
        store.plan(&lead, &d, flag(4, "own", &stricter)).await?,
        Planned::Set(5)
    );
    let renamed = store.plan(&lead, &d, flag(5, "new", &stricter)).await?;
    assert_eq!(renamed, Planned::OwnerDecides);

    // A task's worker is no Lead, and a Lead has only its own project.
    let worker = done(desk.start(&a, 0).await?).worker;
    assert_eq!(
        store.plan(&worker, &c, plan(4, &more)).await?,
        Planned::Missing
    );
    let elsewhere = new_project(store).await?;
    let moved = "UPDATE phases SET project=? WHERE task IS NULL AND project<>?";
    sqlx::query("DELETE FROM phases WHERE task IS NULL AND project=?")
        .bind(&elsewhere)
        .execute(&desk.raw)
        .await?;
    sqlx::query(moved)
        .bind(&elsewhere)
        .bind(&elsewhere)
        .execute(&desk.raw)
        .await?;
    assert_eq!(
        store.plan(&lead, &c, plan(4, &more)).await?,
        Planned::Missing
    );
    store.fence(&lead).await?;
    assert_eq!(
        store.plan(&lead, &c, plan(4, &more)).await?,
        Planned::Fenced
    );
    Ok(())
}

#[tokio::test]
async fn an_answer_keeps_its_time_until_it_changes() -> Result<()> {
    let mut desk = Desk::open().await?;
    let task = desk.ready("Charts").await?;
    done(desk.set(&task, Some("new-charts"), &[]).await?.unwrap());
    let result = desk.accept_all(&task).await?;

    // The commit is not there. That proves nothing, because a squash makes another one.
    assert_eq!(desk.merged(&task, false).await?, Taken::Same);
    assert_eq!(desk.plan(&task).await?.words, []);
    assert_eq!(desk.merged(&task, true).await?, Taken::New);
    let first = desk.plan(&task).await?.words.remove(0);
    assert_eq!((&first.by, first.fresh), (&Speaker::Repository, true));
    assert_eq!(
        (first.at, &*first.proof),
        (first.read_at, "main at c2 has c1")
    );
    assert_eq!(desk.merged(&task, true).await?, Taken::Same);
    let again = desk.plan(&task).await?.words.remove(0);
    assert_eq!(again.at, first.at);
    assert!(again.read_at > first.read_at);

    // The owner overrules a no. The next look at the same no changes nothing about that.
    assert_eq!(desk.merged(&task, false).await?, Taken::New);
    done(desk.say(&task, Point::Merged, true).await?.unwrap());
    assert_eq!(desk.merged(&task, false).await?, Taken::Same);
    desk.restart().await?;
    assert_eq!(desk.merged(&task, false).await?, Taken::New);
    let plan = desk.plan(&task).await?;
    // The computer's clock is an hour behind from now on. The order stays right.
    let ahead = "UPDATE clock SET last=last+3600000";
    sqlx::query(ahead).execute(&desk.raw).await?;
    done(desk.say(&task, Point::Merged, false).await?.unwrap());
    done(desk.say(&task, Point::Merged, true).await?.unwrap());
    let late = desk.plan(&task).await?.words;
    let (no, yes) = (&late[3], late.iter().rfind(|word| word.reached).unwrap());
    assert!(no.at > plan.words[2].at + 3_600_000 && yes.at > no.at);
    assert_eq!(plan.words.len(), 3);
    let own = &plan.words[2];
    assert_eq!(
        (&own.by, &*own.proof),
        (&Speaker::Owner("drew".into()), "I looked")
    );
    assert!(plan.words[1].at < own.at && own.fresh);

    // How far a flag is on is kept beside the answer, and tells the page without being news.
    let some = [(Point::FlagSome, true), (Point::FlagEveryone, false)];
    let on_for = |on_for| Report {
        source: FLAGS,
        flag: Some("new-charts"),
        points: &some,
        on_for: Some(on_for),
        ..repository(&task, &result, true)
    };
    let mut after = 0;
    assert_eq!(desk.store.report(on_for("10%")).await?, Taken::New);
    desk.news(&mut after).await?;
    let cursor = desk.store.changes("home", None).await?.cursor;
    assert_eq!(desk.store.report(on_for("10%")).await?, Taken::Same);
    let changes = async || desk.store.changes("home", Some(cursor)).await;
    assert_eq!(changes().await?.tasks, [""; 0], "only the time of the look");
    assert_eq!(desk.store.report(on_for("50%")).await?, Taken::Same);
    assert_eq!(changes().await?.tasks, [&*task]);
    assert_eq!(desk.news(&mut after).await?, [""; 0]);
    let words = desk.plan(&task).await?.words;
    assert_eq!(words.last().unwrap().on_for.as_deref(), Some("50%"));

    // Nobody says what they cannot know.
    let wrong = [
        Report {
            source: Source::Owner,
            ..repository(&task, &result, true)
        },
        Report {
            points: &some,
            flag: Some("new-charts"),
            ..repository(&task, &result, true)
        },
        Report {
            flag: None,
            ..on_for("all")
        },
        Report {
            points: &[(Point::Done, true)],
            ..on_for("all")
        },
        Report {
            points: &[(Point::Accepted, true)],
            ..on_for("all")
        },
        repository(&task, "r99", true),
        Report {
            space: "work",
            ..repository(&task, &result, true)
        },
    ];
    for report in wrong {
        assert_eq!(
            desk.store.report(report).await?,
            Taken::Refused,
            "{report:?}"
        );
    }
    let other = desk.ready("Other").await?;
    let foreign = repository(&other, &result, true);
    assert_eq!(desk.store.report(foreign).await?, Taken::Refused);
    assert_eq!(desk.plan(&task).await?.words, words);
    Ok(())
}

#[tokio::test]
async fn only_what_cannot_be_read_stops_counting() -> Result<()> {
    let desk = Desk::open().await?;
    let mut tasks = Vec::new();
    for title in ["A", "B"] {
        let task = desk.ready(title).await?;
        done(desk.set(&task, Some("new-charts"), &[]).await?.unwrap());
        let result = desk.accept_all(&task).await?;
        desk.merged(&task, true).await?;
        for name in ["flags", "pulls"] {
            let report = Report {
                source: Source::Connector(name),
                flag: Some("new-charts"),
                points: &[(Point::FlagSome, true)],
                ..repository(&task, &result, true)
            };
            desk.store.report(report).await?;
        }
        tasks.push(task);
    }
    let fresh = async || -> Result<Vec<Vec<bool>>> {
        let plans = desk.store.plans("home").await?;
        let words = |task| plans[task].words.iter().map(|word| word.fresh).collect();
        Ok(tasks.iter().map(words).collect())
    };
    desk.unreadable(Source::Repository, Some(&tasks[0])).await?;
    assert_eq!(fresh().await?, [[false, true, true], [true, true, true]]);
    desk.unreadable(FLAGS, None).await?;
    assert_eq!(fresh().await?, [[false, false, true], [true, false, true]]);
    let other = new_project(&desk.store).await?;
    let pulls = Source::Connector("pulls");
    desk.store.cannot_read("home", pulls, &other, None).await?;
    assert_eq!(fresh().await?, [[false, false, true], [true, false, true]]);
    Ok(())
}

#[tokio::test]
async fn the_owner_speaks_about_what_is_on_screen() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("Charts").await?;
    assert_eq!(
        desk.say(&task, Point::Merged, true).await?,
        Err(NotTheirs::NotAccepted)
    );
    let result = desk.accept_all(&task).await?;
    assert_eq!(
        desk.say(&task, Point::Accepted, true).await?,
        Err(NotTheirs::OrchardKnows)
    );
    assert_eq!(
        desk.say(&task, Point::FlagSome, true).await?,
        Err(NotTheirs::NoFlag)
    );
    done(desk.set(&task, Some("new-charts"), &[]).await?.unwrap());
    desk.merged(&task, true).await?;
    let newest = desk.plan(&task).await?.words[0].at;
    let shown = Says {
        result: Some(&result),
        flag: Some("new-charts"),
        newest,
        point: Point::Done,
        reached: true,
        note: "",
    };
    let old = [
        Says {
            result: None,
            ..shown
        },
        Says {
            flag: None,
            ..shown
        },
        Says { newest: 0, ..shown },
    ];
    for old in old {
        let refused = desk.store.say(tap(), &task, old).await?;
        assert_eq!(refused, Ok(Tapped::Refused(Refusal::Outdated)), "{old:?}");
    }
    assert_eq!(desk.plan(&task).await?.stage, Stage::OnItsWay);
    let once = named("say it is done");
    done(desk.store.say(once, &task, shown).await?.unwrap());
    let again = desk.store.say(once, &task, shown).await?;
    assert_eq!(again, Ok(Tapped::Repeat(task.clone())));
    let plan = desk.plan(&task).await?;
    let own: Vec<_> = plan.words[1..].iter().map(|word| word.point).collect();
    assert_eq!(own, [Point::Merged, Point::FlagSome, Point::FlagEveryone]);
    assert_eq!(plan.stage, Stage::Done);

    // It is done since then, whoever looks again and whatever cannot be read.
    desk.unreadable(Source::Repository, None).await?;
    assert_eq!(desk.plan(&task).await?.done, plan.done);
    assert_eq!(desk.merged(&task, true).await?, Taken::New);
    assert_eq!(desk.plan(&task).await?.done, plan.done);
    done(desk.say(&task, Point::FlagEveryone, false).await?.unwrap());
    assert_eq!(desk.plan(&task).await?.done, None);
    done(desk.say(&task, Point::FlagEveryone, true).await?.unwrap());
    assert!(desk.plan(&task).await?.done > plan.done);
    Ok(())
}

#[tokio::test]
async fn clients_hear_of_a_change_in_what_a_task_waits_for() -> Result<()> {
    let desk = Desk::open().await?;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    let (c, _far) = (desk.ready("C").await?, desk.ready("Far").await?);
    done(desk.set(&b, None, &[on(&a), on(&c)]).await?.unwrap());
    let told = async |cursor| -> Result<Vec<String>> {
        let mut tasks = desk.store.changes("home", Some(cursor)).await?.tasks;
        tasks.sort();
        Ok(tasks)
    };
    let cursor = async || -> Result<i64> { Ok(desk.store.changes("home", None).await?.cursor) };
    let both = [a.clone(), b.clone()];
    // B still waits for C, but what it says about A is different each time.
    let before = cursor().await?;
    desk.accept_all(&a).await?;
    assert_eq!(told(before).await?, both);
    let before = cursor().await?;
    desk.merged(&a, true).await?;
    assert_eq!(told(before).await?, both);
    let before = cursor().await?;
    desk.unreadable(Source::Repository, Some(&a)).await?;
    assert_eq!(told(before).await?, both);
    let before = cursor().await?;
    done(desk.say(&a, Point::Merged, false).await?.unwrap());
    assert_eq!(told(before).await?, both);
    // The same again changes nothing else, but the page lists each word.
    let before = cursor().await?;
    done(desk.say(&a, Point::Merged, false).await?.unwrap());
    assert_eq!(told(before).await?, both);
    let before = cursor().await?;
    desk.take_back(&a).await?;
    assert_eq!(told(before).await?, both);
    Ok(())
}

/// Cut the change after every pause it makes and repeat it, as the client or the Host would.
/// `prepare` makes what it is about, and `news` is what has to be said once in the end.
async fn cuts(
    prepare: impl AsyncFn(&Desk) -> Result<String>,
    work: impl AsyncFn(&Desk, &Store, &str) -> Result<()>,
    news: &str,
) -> Result<()> {
    for pauses in 0..600 {
        let desk = Desk::open().await?;
        let other = Store::open(&desk.file).await?;
        let about = prepare(&desk).await?;
        let mut seen = 0;
        desk.news(&mut seen).await?;
        let first = cut_short(pauses, work(&desk, &desk.store, &about));
        let finished = first.await.transpose()?;
        // This takes the write lock, so whatever was in flight has settled.
        work(&desk, &other, &about).await?;
        let said = desk.news(&mut seen).await?;
        assert_eq!(said, [news], "cut after {pauses} pauses");
        if finished.is_some() {
            assert!(pauses >= 5, "only {pauses} cuts");
            return Ok(());
        }
    }
    panic!("never finished")
}

/// B waits until A reaches this point.
async fn pair(desk: &Desk, flag: Option<&str>, point: Point) -> Result<String> {
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    done(desk.set(&a, flag, &[]).await?.unwrap());
    done(desk.set(&b, None, &[until(&a, point)]).await?.unwrap());
    Ok(a)
}

#[tokio::test]
async fn a_crash_while_a_merge_is_reported_says_it_once() -> Result<()> {
    let accepted = async |desk: &Desk| {
        let a = pair(desk, None, Point::Merged).await?;
        desk.accept_all(&a).await?;
        Ok(a)
    };
    let report = async |desk: &Desk, store: &Store, task: &str| {
        let result = desk.result(task).await?.unwrap();
        store.report(repository(task, &result, true)).await?;
        Ok(())
    };
    let merged = "“A” is merged. That frees Implement of “B”.";
    cuts(accepted, report, merged).await
}

#[tokio::test]
async fn a_crash_while_a_result_is_accepted_says_it_once() -> Result<()> {
    let proposed = async |desk: &Desk| {
        let a = pair(desk, None, Point::Accepted).await?;
        desk.accept(&a, 0).await?;
        desk.accept(&a, 1).await?;
        let handed = done(desk.start(&a, 2).await?);
        desk.propose(&handed).await
    };
    let decide = async |desk: &Desk, store: &Store, result: &str| {
        let decided = desk.decide(store, named("accept"), result).await?;
        assert!(!matches!(decided, Tapped::Refused(_)), "{decided:?}");
        Ok(())
    };
    let accepted = "“A” is accepted. That frees Implement of “B”.";
    cuts(proposed, decide, accepted).await
}

#[tokio::test]
async fn a_crash_while_a_plan_is_set_says_it_once() -> Result<()> {
    let merged = async |desk: &Desk| {
        let a = pair(desk, Some("new-charts"), Point::Done).await?;
        desk.accept_all(&a).await?;
        desk.merged(&a, true).await?;
        Ok(a)
    };
    let no_flag = async |_: &Desk, store: &Store, task: &str| {
        let set = store.set_plan(named("no flag"), task, plan(1, &[])).await?;
        let set = set.unwrap();
        assert!(!matches!(set, Tapped::Refused(_)), "{set:?}");
        Ok(())
    };
    let free = "Nothing holds Implement of “B” back any more.";
    cuts(merged, no_flag, free).await
}

const CASES: &str = include_str!("../contracts/waits/cases.json");

fn point(name: &str) -> Point {
    match name {
        "design_approved" => Point::DesignApproved,
        "accepted" => Point::Accepted,
        "merged" => Point::Merged,
        "flag_some" => Point::FlagSome,
        "flag_everyone" => Point::FlagEveryone,
        "done" => Point::Done,
        other => panic!("no point {other}"),
    }
}

/// A case from the contract, played on real tasks. The keys are the names that the case uses.
struct Play<'a> {
    desk: Desk,
    case: &'a Value,
    ids: BTreeMap<String, String>,
    /// The results of each task by the name in the case.
    results: BTreeMap<(String, String), String>,
    tasks: BTreeMap<String, Value>,
    /// What each source said last about a task. One that cannot be read has `fresh` set to false.
    heard: Vec<(String, Value)>,
    /// The owner's words so far, by their number in the case.
    own: Vec<i64>,
    seen: i64,
}

impl<'a> Play<'a> {
    async fn new(case: &'a Value, titles: &Value) -> Result<Self> {
        let desk = Desk::open().await?;
        let mut ids = BTreeMap::new();
        // In the order of their names, because the news name tasks from the oldest on.
        for (name, title) in titles.as_object().unwrap() {
            ids.insert(name.clone(), desk.task(title.as_str().unwrap()).await?);
        }
        let mut play = Self {
            desk,
            case,
            ids,
            results: BTreeMap::new(),
            tasks: BTreeMap::new(),
            heard: Vec::new(),
            own: Vec::new(),
            seen: 0,
        };
        for (name, task) in case["tasks"].as_object().unwrap() {
            play.becomes(name, task).await?;
            if case["announced"][name] == "merged" {
                play.desk.merged(&play.ids[name], true).await?;
            }
        }
        for (name, waits) in case["waits"].as_object().unwrap() {
            play.waits(name, waits.as_array().unwrap()).await?;
        }
        play.desk.news(&mut play.seen).await?;
        Ok(play)
    }

    /// Bring a task to the step that the case names, and then let it wait.
    async fn waits(&self, name: &str, waits: &[Value]) -> Result<()> {
        let (desk, id) = (&self.desk, &self.ids[name]);
        let at = self.case["at"][name].as_str();
        if at != Some("designing") {
            desk.approve(id).await?;
        }
        let place = PHASES.iter().position(|phase| Some(*phase) == at);
        for position in 0..place.unwrap_or(0) {
            desk.accept(id, position).await?;
        }
        if at.is_none() || at == Some("merging") {
            desk.accept_all(id).await?;
        }
        if at.is_none() {
            desk.merged(id, true).await?;
        }
        let begun = self.case["begun"].as_array().into_iter().flatten();
        if begun.into_iter().any(|one| one == name) {
            done(desk.start(id, place.unwrap()).await?);
        }
        let waits = waits.iter().map(|wait| NewWait {
            step: match wait["step"].as_str() {
                Some("merging") => Step::Merging,
                None => Step::Phase(1),
                other => panic!("no step {other:?}"),
            },
            ..until(
                &self.ids[wait["on"].as_str().unwrap()],
                wait["until"].as_str().map_or(Point::Merged, point),
            )
        });
        done(
            desk.set(id, None, &waits.collect::<Vec<_>>())
                .await?
                .unwrap(),
        );
        Ok(())
    }

    async fn becomes(&mut self, name: &str, task: &Value) -> Result<()> {
        let id = &self.ids[name];
        let was = self.tasks.insert(name.into(), task.clone());
        let was = was.unwrap_or(Value::Null);
        assert_eq!(task["approved"], true, "{name}");
        if was["approved"] != true {
            self.desk.approve(id).await?;
        }
        if was["flag"] != task["flag"] {
            done(
                self.desk
                    .set(id, task["flag"].as_str(), &[])
                    .await?
                    .unwrap(),
            );
        }
        match (was["result"].as_str(), task["result"].as_str()) {
            (None, Some(result)) => {
                let accepted = self.desk.accept_all(id).await?;
                self.results.insert((name.into(), result.into()), accepted);
            }
            (Some(_), None) => self.desk.take_back(id).await?,
            (was, now) => assert_eq!(was, now, "{name}"),
        }
        Ok(())
    }

    /// The repository or the flag service gives this answer, which may be the same as before.
    async fn reads(&self, name: &str, word: &Value) -> Result<()> {
        let result = &self.results[&(name.to_owned(), word["result"].as_str().unwrap().into())];
        let point = point(word["point"].as_str().unwrap());
        let report = Report {
            source: source(word),
            flag: word["flag"].as_str(),
            points: &[(point, word["yes"].as_bool().unwrap())],
            ..repository(&self.ids[name], result, true)
        };
        let taken = self.desk.store.report(report).await?;
        assert_ne!(taken, Taken::Refused, "{report:?}");
        Ok(())
    }

    async fn event(&mut self, event: &Value) -> Result<()> {
        for (name, task) in event["tasks"].as_object().into_iter().flatten() {
            self.becomes(name, task).await?;
        }
        for (name, words) in event["words"].as_object().into_iter().flatten() {
            // The case tells them all at once. Here one follows the other, so the later points
            // come first. Nothing is reached until the one before it is.
            let words: Vec<_> = words.as_array().unwrap().iter().rev().collect();
            let (own, read): (Vec<_>, Vec<_>) = words.into_iter().partition(|w| w["by"] == "owner");
            for word in read.iter().filter(|word| word["fresh"] == false) {
                let same = |(of, old): &(String, Value)| of == name && answer(old) == answer(word);
                if !self.heard.iter().any(same) {
                    self.reads(name, word).await?;
                }
            }
            for word in read.iter().filter(|word| word["fresh"] == false) {
                self.desk
                    .unreadable(source(word), Some(&self.ids[name]))
                    .await?;
            }
            self.heard.retain(|(of, _)| of != name);
            for word in read {
                if word["fresh"] != false {
                    self.reads(name, word).await?;
                }
                self.heard.push((name.clone(), word.clone()));
            }
            for word in own {
                let at = word["at"].as_i64().unwrap();
                if !self.own.contains(&at) {
                    let point = point(word["point"].as_str().unwrap());
                    let yes = word["yes"].as_bool().unwrap();
                    done(self.desk.say(&self.ids[name], point, yes).await?.unwrap());
                    self.own.push(at);
                }
            }
        }
        Ok(())
    }

    /// Another Host starts and looks at everything again.
    async fn restart(&mut self) -> Result<()> {
        self.desk.restart().await?;
        for (name, word) in &self.heard {
            if word["fresh"] != false {
                self.reads(name, word).await?;
            }
        }
        Ok(())
    }
}

fn source(word: &Value) -> Source<'_> {
    match word["by"].as_str().unwrap() {
        "repository" => Source::Repository,
        name => Source::Connector(name),
    }
}

fn answer(word: &Value) -> [&Value; 5] {
    ["by", "point", "yes", "result", "flag"].map(|field| &word[field])
}

/// `crates/core/src/cases.rs` asks the rules the same. Here the store has to ask them at the right
/// moment, with the right facts, and keep what they answer, also from one Host to the next.
#[tokio::test]
async fn the_news_are_those_that_the_contract_lists() -> Result<()> {
    let all: Value = serde_json::from_str(CASES).unwrap();
    let mut played = 0;
    for case in all["news"].as_array().unwrap() {
        if case.to_string().contains("\"dropped\"") {
            // The store cannot drop a task yet.
            continue;
        }
        for restarts in [false, true] {
            let mut play = Play::new(case, &all["titles"]).await?;
            for (number, event) in case["events"].as_array().unwrap().iter().enumerate() {
                let about = format!("{}: {number}, restarts: {restarts}", case["name"]);
                if restarts {
                    play.restart().await?;
                    let news = play.desk.news(&mut play.seen).await?;
                    assert_eq!(news, [""; 0], "{about}");
                }
                play.event(event).await?;
                let news = play.desk.news(&mut play.seen).await?;
                assert_eq!(news, Vec::from_iter(event["says"].as_str()), "{about}");
                for (name, stage) in event["stage"].as_object().into_iter().flatten() {
                    let is = play.desk.plan(&play.ids[name]).await?.stage;
                    let expected = match stage.as_str().unwrap() {
                        "on_its_way" => Stage::OnItsWay,
                        "done" => Stage::Done,
                        other => panic!("no stage {other}"),
                    };
                    assert_eq!(is, expected, "{about}");
                }
            }
            played += 1;
        }
    }
    assert!(played >= 36, "only {played}");
    Ok(())
}

/// What this version added to the database.
const ADDED: [&str; 8] = [
    "TRIGGER plans_update",
    "TRIGGER words_update",
    "TABLE news_tasks",
    "TABLE news",
    "TABLE words",
    "TABLE waits",
    "TABLE plans",
    "TABLE clock",
];

impl Desk {
    /// The database as the version before had it. Nothing that was there before has changed.
    async fn as_before(&self) -> Result<()> {
        for one in ADDED {
            let drop = format!("DROP {one}");
            sqlx::query(&drop).execute(&self.raw).await?;
        }
        Ok(())
    }

    /// The statements that this version added, in the order in which they ran.
    async fn added(&self) -> Result<Vec<String>> {
        let names = ADDED.map(|one| one.split(' ').nth(1).unwrap());
        sqlx::query_scalar(
            "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL
            AND (name IN (SELECT value FROM json_each(?1))
                OR (type='index' AND tbl_name IN (SELECT value FROM json_each(?1))))
            ORDER BY rowid",
        )
        .bind(serde_json::to_string(&names).unwrap())
        .fetch_all(&self.raw)
        .await
    }
}

#[tokio::test]
async fn data_from_before_opens_unchanged_also_after_a_stop_in_the_middle() -> Result<()> {
    let mut desk = Desk::open().await?;
    let designed = desk.task("Designed").await?;
    let approved = desk.ready("Approved").await?;
    let begun = desk.ready("Begun").await?;
    desk.accept(&begun, 0).await?;
    let worker = done(desk.start(&begun, 1).await?);
    let accepted = desk.ready("Accepted").await?;
    desk.accept_all(&accepted).await?;
    let taken_back = desk.ready("Taken back").await?;
    desk.accept_all(&taken_back).await?;
    desk.take_back(&taken_back).await?;
    let before = desk.store.tasks("home").await?;

    // Each statement of the upgrade takes effect as a whole, so it can stop only between two.
    let added = desk.added().await?;
    assert_eq!(
        added.len(),
        ADDED.len() + 2,
        "two of the tables have an index"
    );
    for stop in 0..=added.len() {
        desk.as_before().await?;
        for statement in &added[..stop] {
            sqlx::query(statement).execute(&desk.raw).await?;
        }
        desk.restart().await?;
        assert_eq!(desk.added().await?, added, "stopped after {stop}");
        let expected = [
            (&designed, None),
            (&approved, Some("design_approved")),
            (&begun, Some("design_approved")),
            (&accepted, Some("accepted")),
            (&taken_back, Some("design_approved")),
        ];
        for (task, announced) in expected {
            let plan: (Option<String>, i64) =
                sqlx::query_as("SELECT announced, version FROM plans WHERE task=?")
                    .bind(task)
                    .fetch_one(&desk.raw)
                    .await?;
            let expected = (announced.map(str::to_owned), 0);
            assert_eq!(plan, expected, "stopped after {stop}");
        }
    }

    assert_eq!(desk.store.tasks("home").await?, before);
    let mut seen = 0;
    assert_eq!(desk.news(&mut seen).await?, [""; 0]);
    for plan in desk.store.plans("home").await?.values() {
        assert_eq!((plan.version, &plan.flag, plan.done), (0, &None, None));
        assert!(plan.waits.is_empty() && plan.words.is_empty() && plan.says.is_none());
    }
    // From here on it says what is new, and nothing of what was there.
    desk.finish(&worker).await?;
    desk.accept_all(&begun).await?;
    assert_eq!(desk.news(&mut seen).await?, ["“Begun” is accepted."]);
    desk.approve(&designed).await?;
    let news = desk.news(&mut seen).await?;
    assert_eq!(news, ["The design of “Designed” is approved."]);
    desk.take_back(&accepted).await?;
    let news = desk.news(&mut seen).await?;
    assert_eq!(news, ["“Accepted” is not accepted any more."]);
    done(desk.set(&approved, None, &[on(&begun)]).await?.unwrap());
    desk.merged(&begun, true).await?;
    let news = desk.news(&mut seen).await?;
    assert_eq!(
        news,
        ["“Begun” is merged. That frees Implement of “Approved”."]
    );
    Ok(())
}

/// Numbers that look random and are the same each time.
struct Pick(u64);

impl Pick {
    fn below(&mut self, end: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1);
        ((self.0 >> 33) as usize) % end
    }
}

type Turn = (Option<String>, bool, i64);

impl Desk {
    /// The step that each task is at, whether it was called free, and the version of its plan.
    async fn turns(&self) -> Result<BTreeMap<String, Turn>> {
        let rows: Vec<(String, Option<String>, bool, i64)> = sqlx::query_as(
            "SELECT task, step, free, version FROM plans p
            WHERE EXISTS (SELECT 1 FROM waits w WHERE w.task=p.task)",
        )
        .fetch_all(&self.raw)
        .await?;
        let rows = rows.into_iter();
        Ok(rows
            .map(|(id, step, free, version)| (id, (step, free, version)))
            .collect())
    }
}

/// A task, its result, and whether the flag service is asked and not the repository.
type About = (String, String, bool);
/// The flag and what is said about each point.
type Answer = (Option<String>, Vec<(Point, bool)>);

/// Whatever happens in which order: a step was called free exactly if nothing holds it, each turn
/// is in the news once, and a task is done exactly if that is what is read.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn in_any_order_the_news_agree_with_what_holds_a_step() -> Result<()> {
    let parts = [1, 6, 11, 16].map(|from| tokio::spawn(orders(from..from + 5)));
    let (mut turned, mut were_done) = (0, 0);
    for part in parts {
        let part = part.await.unwrap()?;
        turned += part.0;
        were_done += part.1;
    }
    assert!(
        turned > 20 && were_done > 200,
        "{turned} turned, {were_done} were done"
    );
    Ok(())
}

/// How often a step turned, and how often a task was found done.
async fn orders(seeds: std::ops::Range<u64>) -> Result<(usize, usize)> {
    const POINTS: [Point; 5] = [
        Point::Accepted,
        Point::Merged,
        Point::FlagSome,
        Point::FlagEveryone,
        Point::Done,
    ];
    let (mut turned, mut were_done) = (0, 0);
    for seed in seeds {
        let mut pick = Pick(seed);
        let mut desk = Desk::open().await?;
        let mut tasks = Vec::new();
        for title in ["A", "B", "C", "D"] {
            tasks.push(desk.ready(title).await?);
        }
        // This one shows whether each of the others is done. Nobody waits for it.
        let watcher = desk.task("Watcher").await?;
        let all: Vec<_> = tasks.iter().map(|task| until(task, Point::Done)).collect();
        done(desk.set(&watcher, None, &all).await?.unwrap());
        // What the repository and the flag service say now, to ask them again after a restart.
        let mut sources: BTreeMap<About, Answer> = BTreeMap::new();
        let mut seen = 0;
        desk.news(&mut seen).await?;
        for turn in 0..60 {
            let task = tasks[pick.below(tasks.len())].clone();
            let before = desk.turns().await?;
            let plan = desk.plan(&task).await?;
            let result = desk.result(&task).await?;
            let mut asked = None;
            match (pick.below(12), result) {
                // The next phase, if nothing holds it.
                (0..=2, None) => {
                    let phases = desk.phases(&task).await?;
                    let next = phases.iter().position(|phase| phase.1 != Status::Done);
                    if let Tapped::Done(handed) = desk.start(&task, next.unwrap()).await? {
                        desk.finish(&handed).await?;
                    }
                }
                (4, Some(_)) => desk.take_back(&task).await?,
                (0..=3, Some(result)) => {
                    let said = (None, vec![(Point::Merged, pick.below(3) > 0)]);
                    asked = Some(((task.clone(), result, false), said));
                }
                (5..=6, Some(result)) if plan.flag.is_some() => {
                    let on = pick.below(3);
                    let points = vec![(Point::FlagSome, on > 0), (Point::FlagEveryone, on > 1)];
                    asked = Some(((task.clone(), result, true), (plan.flag.clone(), points)));
                }
                (7..=8, Some(_)) => {
                    let point = POINTS[pick.below(POINTS.len())];
                    drop(desk.say(&task, point, pick.below(3) > 0).await?);
                }
                (9, _) | (3..=5, None) => {
                    let waits = plan.waits.iter().map(|w| NewWait {
                        step: w.wait.step,
                        ..until(&w.wait.on, w.wait.until)
                    });
                    let mut waits: Vec<_> = waits.collect();
                    let mut flag = plan.flag.as_deref();
                    if pick.below(3) == 0 {
                        flag = [None, Some("old"), Some("new")][pick.below(3)];
                    } else {
                        let other = &tasks[pick.below(tasks.len())];
                        waits = vec![until(other, POINTS[pick.below(POINTS.len())])];
                        waits[0].step =
                            [Step::Phase(1), Step::Phase(3), Step::Merging][pick.below(3)];
                    }
                    // A circle or a missing flag is refused, and that is fine.
                    drop(desk.set(&task, flag, &waits).await?);
                }
                (10, _) => {
                    desk.restart().await?;
                    for (of, said) in &sources {
                        asks(&desk, of, said).await?;
                    }
                }
                _ => {}
            }
            if let Some((of, said)) = asked {
                asks(&desk, &of, &said).await?;
                sources.insert(of, said);
            }

            let about = format!("seed {seed}, turn {turn}");
            let news = desk.store.news("home", seen).await?;
            seen = news.last().map_or(seen, |last| last.seq);
            assert!(news.len() <= 1, "{about}: {news:?}");
            let plans = desk.store.plans("home").await?;
            for (id, (step, free, version)) in desk.turns().await? {
                if step.is_some() {
                    assert_eq!(free, plans[&id].says.is_none(), "{about}: {id}");
                }
                let same = before
                    .get(&id)
                    .filter(|was| was.0 == step && was.2 == version);
                let flipped = same.is_some_and(|was| was.1 != free);
                let named = news.iter().any(|news| news.tasks.contains(&id));
                assert!(id == task || flipped == named, "{about}: {id} {news:?}");
                turned += usize::from(flipped);
            }
            for wait in &plans[&watcher].waits {
                let is = plans[&wait.wait.on].stage == Stage::Done;
                assert_eq!(is, wait.reads == Reading::Reached, "{about}");
                were_done += usize::from(is);
            }
        }
    }
    Ok((turned, were_done))
}

async fn asks(desk: &Desk, (task, result, flags): &About, (flag, points): &Answer) -> Result<()> {
    let report = Report {
        source: if *flags { FLAGS } else { Source::Repository },
        flag: flag.as_deref(),
        points,
        ..repository(task, result, true)
    };
    assert_ne!(desk.store.report(report).await?, Taken::Refused);
    Ok(())
}
