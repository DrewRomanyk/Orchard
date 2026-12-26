//! A worker that lost a reply hears what its call really did, and nothing happens twice. The
//! Host finds what is left to do after a crash. Two connections to one SQLite file. The Host,
//! git and the checks are stand-ins.

use orchard_core::{AccountKind, Budget, RoutePolicy, question::Kind};
use orchard_store::*;
use sqlx::Result;

const OPEN: RoutePolicy = RoutePolicy {
    route: orchard_core::ExecutionRoute::Managed {
        allow_automatic: true,
    },
    source_allowed: true,
    provider_allowed: true,
    data_allowed: true,
    grant_active: true,
    budget: Budget::NoLimit,
    balanced: true,
};

struct Desk {
    one: Store,
    two: Store,
    raw: sqlx::SqlitePool,
    project: String,
    phases: Vec<String>,
    _dir: tempfile::TempDir,
}

fn tap() -> Tap<'static> {
    use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    Tap {
        space: "home",
        owner: "Drew",
        request: Box::leak(format!("tap-{}", NEXT.fetch_add(1, Relaxed)).into_boxed_str()),
    }
}

fn done<T: std::fmt::Debug>(tapped: Tapped<T>) -> T {
    match tapped {
        Tapped::Done(value) => value,
        other => panic!("{other:?}"),
    }
}

fn saving(after: i64, files: &str) -> Saving<'_> {
    Saving {
        after,
        files,
        note: "",
        handled: &[],
    }
}

fn asking() -> Asking {
    Asking {
        kind: Kind::Clarification,
        blocking: true,
        requested_scope: None,
        section: None,
        wording: Wording {
            ask: "Louder?".into(),
            options: vec![("Yes".into(), "Loud".into()), ("No".into(), "Quiet".into())],
            ..Wording::default()
        },
    }
}

fn call<'a>(id: &'a str, tool: &'a str) -> Call<'a> {
    Call { id, tool }
}

impl Desk {
    async fn open() -> Result<Self> {
        let dir = tempfile::tempdir()?;
        let db = dir.path().join("orchard.db");
        let (one, two) = (Store::open(&db).await?, Store::open(&db).await?);
        let raw = sqlx::SqlitePool::connect(&format!("sqlite://{}", db.display())).await?;
        one.save_account("home", "codex", "Codex", AccountKind::Codex)
            .await?;
        done(
            one.set_budget(tap(), "codex", Budget::NoLimit, Budget::NotSet)
                .await?,
        );
        done(one.set_balanced(tap(), "codex", true, false).await?);
        let project = NewProject {
            name: "Radio",
            repo: "/repo",
            git: "/repo/.git",
            base: "main",
            checks: &[("test".into(), vec!["true".into()]).into()],
        };
        let project = done(one.create_project(tap(), project).await?);
        let phase = |name, read_only| NewPhase {
            name,
            purpose: "",
            proof: "",
            read_only,
            review: false,
            skills: &[],
        };
        let task = NewTask {
            project: &project,
            title: "Volume",
            outcome: "Louder",
            design: "# Volume",
            workflow: "w",
            snapshot: "{}",
            phases: &[phase("build", false), phase("review", true)],
        };
        let task = done(one.create_task(tap(), task, None).await?);
        let shown = Approve {
            revision: 1,
            newest: 1,
            publication: 0,
            plan: 0,
            closes: &[],
            stops: &[],
            outdates: &[],
            left_out: None,
            starts: None,
        };
        done(one.approve(tap(), &task, shown).await?);
        let phases = one.task("home", &task).await?.unwrap().phases;
        Ok(Self {
            one,
            two,
            raw,
            project,
            phases: phases.into_iter().map(|phase| phase.id).collect(),
            _dir: dir,
        })
    }

    fn order(publication: i64) -> Order<'static> {
        Order {
            account: "codex",
            publication,
            plan: 0,
            pause: PauseShown::default(),
            policy: OPEN,
            reach: Reach::HostOnly,
            asks: &orchard_store::Asks::NOTHING,
        }
    }

    async fn start(&self, phase: usize, base: &str) -> Result<Worker> {
        let phase = &self.phases[phase];
        let started = self
            .one
            .start(tap(), phase, base, &[], &[], Self::order(1))
            .await?;
        Ok(done(started).worker)
    }

    /// The messages the page shows as waiting for the next worker.
    async fn waiting(&self, phase: &str) -> Result<Vec<i64>> {
        let place = self.two.place("home", phase).await?.unwrap();
        let task = self.two.task("home", place.task().unwrap()).await?.unwrap();
        let phase = task.phases.into_iter().find(|p| p.id == phase).unwrap();
        Ok(phase.waiting.iter().map(|message| message.id).collect())
    }

    async fn made(&self, worker: &Worker, id: &str) -> Result<Made> {
        Ok(self.two.made(worker, id).await?.expect("a receipt"))
    }

    async fn accept(&self, result: &str, commit: &str) -> Result<()> {
        self.accept_with(result, commit, CheckState::Waiting, 0)
            .await
    }

    async fn accept_with(
        &self,
        result: &str,
        commit: &str,
        state: CheckState,
        attempt: i64,
    ) -> Result<()> {
        let checks = [("test".to_string(), state, attempt)];
        let decide = Decide {
            result,
            commit,
            publication: 1,
            checks: &checks,
            verdict: Verdict::Accept {
                despite_checks: true,
            },
            note: "",
        };
        done(self.one.decide(tap(), decide).await?);
        Ok(())
    }
}

/// After a newer base came in, the work counts as begun there. What was saved before keeps its
/// start, so an earlier picture of it never changes.
#[tokio::test]
async fn a_newer_base_moves_the_start_for_what_is_saved_from_then_on() -> Result<()> {
    let desk = Desk::open().await?;
    let build = desk.phases[0].clone();
    let worker = desk.start(0, "base").await?;
    assert_eq!(
        desk.one.save(&worker, saving(0, "c1")).await?,
        Progress::Saved(1)
    );
    desk.one.fence(&worker).await?;
    desk.one.confirm_stopped(&worker).await?;
    let waiting = desk.waiting(&build).await?;
    let conflicts = ["a.txt".to_owned()];
    let joins = Joins {
        branch: "main",
        files: "both",
        conflicts: &conflicts,
        taken_back: &[],
        note: "Brought in",
    };
    let shown = Shown {
        generation: 1,
        base: "base",
        save: 1,
        set_aside: None,
        reviewed: false,
        earlier: &[],
        waiting: &waiting,
        newer: Some("newer"),
        joins: Some(joins),
    };
    let first = tap();
    let resume = async |shown| desk.one.resume(first, &build, shown, Desk::order(1)).await;
    let next = done(resume(shown).await?);
    assert_eq!((next.after, &*next.files), (2, "both"));
    assert_eq!(resume(shown).await?, Tapped::Repeat(build.clone()));
    // It can come again after the Host forgot what it made.
    let again = Shown {
        joins: None,
        ..shown
    };
    assert_eq!(resume(again).await?, Tapped::Repeat(build.clone()));
    // With another choice it is another one.
    let without = Shown {
        newer: None,
        ..again
    };
    assert!(matches!(resume(without).await?, Tapped::Refused(_)));

    let standing = desk.two.standing(&next.worker).await?.unwrap();
    assert_eq!((standing.after, &*standing.files), (2, "both"));
    // For the rest of the task too.
    for phase in &desk.phases {
        let owners = desk.two.owners_commit("home", phase).await?;
        assert_eq!(owners.as_deref(), Some("newer"));
    }
    let apart = desk.two.joined_apart("home", &build).await?;
    assert_eq!((apart.len(), apart[0].settled), (1, false));
    assert_eq!((&*apart[0].work, &*apart[0].commit), ("c1", "newer"));
    // Whoever saves nothing after Orchard's merge has no work in it.
    let made = async |commit| desk.two.made_by("home", &build, commit, None).await;
    let who = |all: Vec<Worked>| all.iter().map(|one| one.generation).collect::<Vec<_>>();
    assert_eq!(who(made("both").await?), [1]);
    let from = async |commit| desk.two.compared_with("home", &build, commit).await;
    assert_eq!(from("both").await?.as_deref(), Some("newer"));
    assert_eq!(
        desk.one.save(&next.worker, saving(2, "c3")).await?,
        Progress::Saved(3)
    );
    assert_eq!(who(made("c3").await?), [1, 2]);
    assert_eq!(from("c3").await?.as_deref(), Some("newer"));
    assert_eq!(from("c1").await?.as_deref(), Some("base"));
    let who: (String, String) = sqlx::query_as("SELECT into_work, by FROM joined")
        .fetch_one(&desk.raw)
        .await?;
    assert_eq!(who, ("c1".into(), "Drew".into()));
    Ok(())
}

/// What it names opens the owner's programs to an agent. A later run begins at a commit that an agent
/// made, so that one is never it.
#[tokio::test]
async fn the_owners_commit_is_never_one_that_a_worker_saved() -> Result<()> {
    let desk = Desk::open().await?;
    let build = desk.phases[0].clone();
    let owners = async || desk.two.owners_commit("home", &build).await;
    assert_eq!(owners().await?, None, "nothing began");
    let mut worker = desk.start(0, "base").await?;
    for (run, saves) in ["c1", "c2"].into_iter().enumerate() {
        let after = i64::try_from(run).unwrap();
        desk.one.save(&worker, saving(after, saves)).await?;
        desk.one.fence(&worker).await?;
        desk.one.confirm_stopped(&worker).await?;
        let waiting = desk.waiting(&build).await?;
        let shown = Shown {
            generation: after + 1,
            base: "base",
            save: after + 1,
            set_aside: None,
            reviewed: false,
            earlier: &[],
            waiting: &waiting,
            newer: None,
            joins: None,
        };
        let next = desk
            .one
            .resume(tap(), &build, shown, Desk::order(1))
            .await?;
        worker = done(next).worker;
        let standing = desk.two.standing(&worker).await?.unwrap();
        assert_eq!(standing.files, saves, "the run begins there");
        assert_eq!(owners().await?.as_deref(), Some("base"));
    }
    // Where a strange branch left the owner's.
    sqlx::query(
        "INSERT INTO reviews(space,task,host,scope,name,version,base,read_at,whose)
        SELECT space,task,'github.com','ann/shop','7','theirs','owners',0,'others_copy'
        FROM phases WHERE id=?",
    )
    .bind(&build)
    .execute(&desk.raw)
    .await?;
    assert_eq!(owners().await?.as_deref(), Some("owners"));
    Ok(())
}

#[tokio::test]
async fn each_change_leaves_a_receipt_that_outlives_the_run() -> Result<()> {
    let desk = Desk::open().await?;
    let worker = desk.start(0, "base").await?;
    let begin = async |id, tool, extra| desk.one.begin_call(&worker, call(id, tool), extra).await;

    assert_eq!(begin("1", "save_progress", r#"{"n":1}"#).await?, Begun::New);
    assert_eq!(desk.two.made(&worker, "1").await?, None, "nothing yet");
    desk.one.save(&worker, saving(0, "c1")).await?;
    let first = desk.made(&worker, "1").await?;
    assert_eq!(first.save, Some((1, "c1".into())));
    assert_eq!(first.extra, r#"{"n":1}"#);
    // The same call again, with whatever it says now, is the first one.
    let again = begin("1", "save_progress", "{}").await?;
    assert_eq!(again, Begun::Before(first));

    begin("2", "attach_evidence", "{}").await?;
    desk.one.attach(&worker, "Loud", "Listened", "Yes").await?;
    assert_eq!(desk.made(&worker, "2").await?.save.unwrap().1, "c1");

    // A call that failed leaves no receipt, and does not get the next one's.
    begin("3", "save_progress", "{}").await?;
    let failed = desk.one.save(&worker, saving(7, "c9")).await?;
    assert_eq!(failed, Progress::OutOfOrder);
    begin("4", "submit_feedback", "{}").await?;
    let feedback = desk.one.keep_feedback(&worker, "4", "{}").await?;
    let kept = desk.made(&worker, "4").await?.feedback.unwrap();
    assert_eq!(feedback, Reported::Kept(kept));
    for _ in 1..MOST_FEEDBACK {
        let more = desk.one.keep_feedback(&worker, "4", "{}").await?;
        assert!(matches!(more, Reported::Kept(_)));
    }
    let more = desk.one.keep_feedback(&worker, "4", "{}").await?;
    assert_eq!(more, Reported::TooMany);

    begin("5", "request_help", "{}").await?;
    let Asked::New(question) = (desk.one)
        .ask(&worker, saving(1, "c2"), &asking(), OPEN)
        .await?
    else {
        panic!("not asked")
    };
    let asked = desk.made(&worker, "5").await?;
    assert_eq!(asked.request, Some(question));
    assert_eq!(asked.save, Some((2, "c2".into())));
    assert_eq!(desk.two.made(&worker, "3").await?, None);

    // The run is over. Old calls still have their answer and new ones do nothing.
    let again = begin("5", "request_help", "{}").await?;
    assert_eq!(again, Begun::Before(asked));
    assert_eq!(begin("6", "save_progress", "{}").await?, Begun::Fenced);
    Ok(())
}

#[tokio::test]
async fn a_change_that_did_not_commit_has_no_receipt() -> Result<()> {
    let desk = Desk::open().await?;
    let worker = desk.start(0, "base").await?;
    // The save is written before the result, so this stops the change halfway.
    sqlx::raw_sql(
        "CREATE TRIGGER no_results BEFORE INSERT ON results BEGIN
        SELECT RAISE(ABORT, 'cut'); END",
    )
    .execute(&desk.raw)
    .await?;
    let finish = call("1", "finish_phase");
    desk.one.begin_call(&worker, finish, "{}").await?;
    let cut = desk
        .one
        .finish(&worker, saving(0, "c1"), "Done", &[], None)
        .await;
    assert!(cut.is_err());
    assert_eq!(desk.two.made(&worker, "1").await?, None);

    sqlx::raw_sql("DROP TRIGGER no_results")
        .execute(&desk.raw)
        .await?;
    assert_eq!(
        desk.one.begin_call(&worker, finish, "{}").await?,
        Begun::New
    );
    let Finished::Proposed(result) = (desk.one)
        .finish(&worker, saving(0, "c1"), "Done", &[], None)
        .await?
    else {
        panic!("not proposed")
    };
    assert_eq!(desk.made(&worker, "1").await?.result, Some(result));
    Ok(())
}

#[tokio::test]
async fn a_lead_hears_what_became_of_each_question() -> Result<()> {
    let desk = Desk::open().await?;
    let lead = desk
        .one
        .set_lead(tap(), &desk.project, Some("codex"), true, None, None);
    done(lead.await?);
    for (tool, passes) in [("answer_question", false), ("pass_up", true)] {
        let phase = &desk.phases[0];
        let worker = match desk.one.holder("home", phase).await? {
            None => desk.start(0, "base").await?,
            Some(old) => {
                let waiting = desk.waiting(phase).await?;
                let shown = Shown {
                    generation: old.generation,
                    base: "base",
                    save: 1,
                    set_aside: None,
                    reviewed: false,
                    earlier: &[],
                    waiting: &waiting,
                    newer: None,
                    joins: None,
                };
                let order = Desk::order(1);
                done(desk.one.resume(tap(), phase, shown, order).await?).worker
            }
        };
        let after = desk.one.standing(&worker).await?.unwrap().after;
        let Asked::New(question) = (desk.one)
            .ask(&worker, saving(after, "c1"), &asking(), OPEN)
            .await?
        else {
            panic!("not asked")
        };
        let started = desk
            .one
            .start_lead("home", &desk.project, "empty", OPEN, Reach::HostOnly);
        let LeadStarted::New(lead) = started.await? else {
            panic!("no Lead")
        };
        let lead = lead.worker;
        desk.one.lease(&lead, OPEN).await?;
        desk.one.begin_call(&lead, call("1", tool), "{}").await?;
        if passes {
            desk.one.pass_up(&lead, &question, 1, "", None).await?;
        } else {
            let choice = Choice {
                request: &question,
                version: 1,
                publication: 1,
                wording: 1,
                response: None,
                note: "Yes",
            };
            desk.one.interpret(&lead, choice, "Scope", OPEN).await?;
        }
        let made = desk.made(&lead, "1").await?;
        assert_eq!((&*made.tool, made.request), (tool, Some(question)));

        desk.one
            .begin_call(&lead, call("2", "finish"), "{}")
            .await?;
        let after = desk.one.standing(&lead).await?.unwrap().after;
        let finished = desk.one.finish_lead(&lead, saving(after, "notes")).await?;
        assert_eq!(finished, Progress::Saved(after + 1));
        let made = desk.made(&lead, "2").await?;
        assert_eq!(made.save, Some((after + 1, "notes".into())));
        desk.one.confirm_stopped(&lead).await?;
    }
    Ok(())
}

#[tokio::test]
async fn a_worker_stands_on_its_own_last_save() -> Result<()> {
    let desk = Desk::open().await?;
    let worker = desk.start(0, "base").await?;
    let standing = desk.one.standing(&worker).await?.unwrap();
    assert_eq!((standing.after, &*standing.files), (0, "base"));
    assert!(!standing.has_saved);
    assert!(!standing.read_only);

    desk.one.save(&worker, saving(0, "c1")).await?;
    let standing = desk.one.standing(&worker).await?.unwrap();
    assert_eq!((standing.after, &*standing.files), (1, "c1"));
    assert!(standing.has_saved);

    assert!(!desk.one.has_reached(&worker).await?);
    desk.one.reach(&worker).await?;
    desk.one.reach(&worker).await?;
    assert!(desk.two.has_reached(&worker).await?);
    Ok(())
}

#[tokio::test]
async fn only_checks_on_a_current_save_run() -> Result<()> {
    let desk = Desk::open().await?;
    let worker = desk.start(0, "base").await?;
    desk.one.save(&worker, saving(0, "c1")).await?;
    let next = async || desk.one.next_check("home", &desk.project).await;
    let first = next().await?.unwrap();
    assert_eq!((&*first.commit, &first.phase), ("c1", &desk.phases[0]));

    let on = |commit| CheckOn {
        space: "home",
        project: &desk.project,
        commit,
        name: "test",
    };
    let attempt = desk.one.start_check(on("c1")).await?.unwrap();
    assert!(desk.one.check_is_wanted(on("c1"), attempt).await?);
    // Still first after a crash.
    assert_eq!(next().await?, Some(first));

    desk.one.save(&worker, saving(1, "c2")).await?;
    assert!(!desk.one.check_is_wanted(on("c1"), attempt).await?);
    assert_eq!(next().await?.unwrap().commit, "c2");
    let old: String = sqlx::query_scalar("SELECT state FROM checks WHERE files='c1'")
        .fetch_one(&desk.raw)
        .await?;
    assert_eq!(old, "cancelled");
    let late = (desk.one).end_check(on("c1"), attempt, CheckState::Pass, "");
    assert!(!late.await?);
    Ok(())
}

/// The skill says so to every worker, so that none waits for a check or asks for it again.
#[tokio::test]
async fn a_check_result_that_nobody_took_does_not_hold_up_a_finish() -> Result<()> {
    let desk = Desk::open().await?;
    let worker = desk.start(0, "base").await?;
    desk.one.save(&worker, saving(0, "c1")).await?;
    let on = CheckOn {
        space: "home",
        project: &desk.project,
        commit: "c1",
        name: "test",
    };
    let attempt = desk.one.start_check(on).await?.unwrap();
    let ended = desk.one.end_check(on, attempt, CheckState::Fail, "Quiet.");
    assert!(ended.await?);
    let untaken = "SELECT count(*) FROM deliveries WHERE state='pending'";
    let untaken: i64 = sqlx::query_scalar(untaken).fetch_one(&desk.raw).await?;
    assert_eq!(untaken, 1);
    let finished = desk
        .one
        .finish(&worker, saving(1, "c1"), "Louder", &[], None);
    assert!(matches!(finished.await?, Finished::Proposed(_)));
    Ok(())
}

/// The newer save is not checked yet, so the older result is still the newest. It keeps its own
/// commit and output.
#[tokio::test]
async fn a_check_result_stays_with_its_own_commit_and_output() -> Result<()> {
    let desk = Desk::open().await?;
    let build = desk.phases[0].clone();
    let worker = desk.start(0, "base").await?;
    let on = |commit| CheckOn {
        space: "home",
        project: &desk.project,
        commit,
        name: "test",
    };
    let told = async || {
        let place = desk.two.place("home", &build).await?.unwrap();
        let task = desk.two.task("home", place.task().unwrap()).await?.unwrap();
        let waiting = task.phases[0].waiting.iter();
        let told = waiting.map(|m| [&*m.text, &*m.commit, &*m.output].map(str::to_owned));
        Ok::<_, sqlx::Error>(told.collect::<Vec<_>>())
    };
    desk.one.save(&worker, saving(0, "c1")).await?;
    let first = desk.one.start_check(on("c1")).await?.unwrap();
    let ended = desk
        .one
        .end_check(on("c1"), first, CheckState::Fail, "No file.");
    assert!(ended.await?);
    desk.one.save(&worker, saving(1, "c2")).await?;
    let failed = ["fail", "c1", "No file."].map(str::to_owned);
    assert_eq!(told().await?, std::slice::from_ref(&failed));
    let second = desk.one.start_check(on("c2")).await?.unwrap();
    assert_eq!(
        told().await?,
        [failed],
        "it runs, and nobody knows how it ends"
    );
    let ended = desk
        .one
        .end_check(on("c2"), second, CheckState::Pass, "Hush.");
    assert!(ended.await?);
    assert_eq!(told().await?, [["pass", "c2", "Hush."].map(str::to_owned)]);

    // It runs again and nobody knows how that ended. What it printed is not from the pass.
    let seen = [("test".to_owned(), CheckState::Pass, second)];
    done(desk.one.rerun_checks(tap(), &build, "c2", &seen).await?);
    let third = desk.one.start_check(on("c2")).await?.unwrap();
    let ended = desk
        .one
        .end_check(on("c2"), third, CheckState::Unknown, "Lost.");
    assert!(ended.await?);
    assert_eq!(told().await?, [["pass", "c2", ""].map(str::to_owned)]);
    Ok(())
}

/// The owner may reopen it, and then its next worker is told how the checks stand.
#[tokio::test]
async fn an_accepted_phase_hears_how_a_check_ended_now() -> Result<()> {
    use CheckState::{Fail, Pass};
    for (before, now, word) in [(Fail, Pass, "pass"), (Pass, Fail, "fail")] {
        let desk = Desk::open().await?;
        let build = desk.phases[0].clone();
        let worker = desk.start(0, "base").await?;
        let on = || CheckOn {
            space: "home",
            project: &desk.project,
            commit: "c1",
            name: "test",
        };
        let finished = desk.one.finish(&worker, saving(0, "c1"), "Done", &[], None);
        let Finished::Proposed(result) = finished.await? else {
            panic!("not proposed")
        };
        let first = desk.one.start_check(on()).await?.unwrap();
        let ended = desk.one.end_check(on(), first, before, "Before.");
        assert!(ended.await?);
        desk.accept_with(&result, "c1", before, first).await?;
        let shown = [("test".to_string(), before, first)];
        done(desk.one.rerun_checks(tap(), &build, "c1", &shown).await?);
        let second = desk.one.start_check(on()).await?.unwrap();
        let ended = desk.one.end_check(on(), second, now, "Now.");
        assert!(ended.await?);

        let place = desk.two.place("home", &build).await?.unwrap();
        let task = desk.two.task("home", place.task().unwrap()).await?.unwrap();
        let waiting = task.phases[0].waiting.iter();
        let told: Vec<_> = waiting.map(|m| (&*m.text, &*m.output)).collect();
        assert_eq!(told, [(word, "Now.")]);
    }
    Ok(())
}

#[tokio::test]
async fn an_accepted_commit_is_owed_until_the_owner_has_it() -> Result<()> {
    let desk = Desk::open().await?;
    let build = desk.phases[0].clone();
    let worker = desk.start(0, "base").await?;
    let finished = desk.one.finish(&worker, saving(0, "c1"), "Done", &[], None);
    let Finished::Proposed(result) = finished.await? else {
        panic!("not proposed")
    };
    assert_eq!(desk.one.owed("home").await?, []);
    desk.accept(&result, "c1").await?;
    let owed = desk.two.owed("home").await?;
    let owed = <[Owed; 1]>::try_from(owed).unwrap();
    assert_eq!((&*owed[0].commit, &owed[0].before), ("c1", &None));

    let given = async |given| (desk.one.record_given("home", &result, "ours", given)).await;
    assert!(given(Given::Failed("It is gone.")).await?);
    assert!(!given(Given::Failed("It is gone.")).await?, "no news");
    assert_eq!(desk.two.owed("home").await?[0].problem, "It is gone.");
    assert!(given(Given::There).await?);
    assert!(!given(Given::Failed("Late.")).await?);
    assert_eq!(desk.two.owed("home").await?, []);

    // Accepted again after a reopen, it follows the commit that is there.
    let undoes = Undoes {
        publication: 1,
        ..Undoes::default()
    };
    done(desk.one.reopen(tap(), &result, undoes, "Louder").await?);
    let shown = Shown {
        generation: 1,
        base: "base",
        save: 1,
        set_aside: None,
        reviewed: false,
        earlier: &[],
        waiting: &desk.waiting(&build).await?,
        newer: None,
        joins: None,
    };
    // Somebody else goes on with it.
    let agy = AccountKind::Antigravity;
    desk.one.save_account("home", "agy", "Agy", agy).await?;
    let free = desk
        .one
        .set_budget(tap(), "agy", Budget::NoLimit, Budget::NotSet);
    done(free.await?);
    let order = Order {
        account: "agy",
        ..Desk::order(1)
    };
    let next = desk.one.resume(tap(), &build, shown, order);
    let worker = done(next.await?).worker;
    desk.one.lease(&worker, OPEN).await?;
    let finished = desk
        .one
        .finish(&worker, saving(1, "c2"), "Louder", &[], None);
    let Finished::Proposed(second) = finished.await? else {
        panic!("not proposed")
    };
    desk.accept(&second, "c2").await?;
    let owed = desk.two.owed("home").await?.remove(0);
    let known = [&owed.before, &owed.branch, &owed.chosen].map(Option::as_deref);
    assert_eq!(known, [Some("c1"), Some("ours"), None]);

    // The owner's choice is kept before anybody tries it, and it stays when that fails.
    let there = Given::Failed("Theirs is there.");
    desk.one
        .record_given("home", &second, "ours", there)
        .await?;
    let first = tap();
    for tap in [first, first] {
        desk.one.retry_branch(tap, &second, "other").await?;
        let owed = desk.two.owed("home").await?.remove(0);
        assert_eq!(
            (owed.chosen.as_deref(), &*owed.problem),
            (Some("other"), "")
        );
    }

    // Everything on the phase compares with where its work began.
    for commit in ["c1", "c2"] {
        let from = desk.two.compared_with("home", &build, commit).await?;
        assert_eq!(from.as_deref(), Some("base"));
    }
    assert_eq!(desk.two.compared_with("home", &build, "c3").await?, None);

    // Everybody counts whose saved work is in a commit, or only those after an earlier one.
    let codex = (1, "codex", Some("Done"));
    let agy = (2, "agy", Some("Louder"));
    for (commit, since, made) in [
        ("c1", None, vec![codex]),
        ("c2", None, vec![codex, agy]),
        ("c2", Some("c1"), vec![agy]),
        ("c2", Some("elsewhere"), vec![codex, agy]),
        ("c2", Some("c2"), vec![]),
        ("c3", None, vec![]),
    ] {
        let all = desk.two.made_by("home", &build, commit, since).await?;
        let all = all
            .iter()
            .map(|one| (one.generation, &*one.account, one.summary.as_deref()));
        assert_eq!(all.collect::<Vec<_>>(), made, "{commit} since {since:?}");
    }

    // A read-only phase has no commit of its own to give.
    let review = desk.start(1, "c2").await?;
    let finished = desk.one.finish(&review, saving(0, "c2"), "Fine", &[], None);
    let Finished::Proposed(result) = finished.await? else {
        panic!("not proposed")
    };
    desk.accept(&result, "c2").await?;
    let only_read = desk.two.made_by("home", &desk.phases[1], "c2", None);
    assert_eq!(only_read.await?, []);
    desk.one
        .record_given("home", &second, "other", Given::There)
        .await?;
    assert_eq!(desk.two.owed("home").await?, []);
    // A late tap changes nothing about where it is.
    done(desk.one.retry_branch(tap(), &second, "ours").await?);
    let there = desk.two.given_branches("home").await?;
    assert_eq!(there, [(build.clone(), "other".to_owned())]);
    Ok(())
}

#[tokio::test]
async fn a_lead_with_its_own_logins_needs_a_look_after_every_bad_end() -> Result<()> {
    for (ending, limited_until, needs) in [
        (Ending::Finished, None, false),
        (Ending::Failed, None, true),
        (Ending::Failed, Some(1), true),
        (Ending::Lost, None, true),
    ] {
        let desk = Desk::open().await?;
        let (one, project) = (&desk.one, &desk.project);
        done(
            one.set_lead(tap(), project, Some("codex"), true, None, None)
                .await?,
        );
        let worker = desk.start(0, "base").await?;
        one.ask(&worker, saving(0, "c1"), &asking(), OPEN).await?;
        let reach = Reach::OwnLogins;
        let started = one.start_lead("home", project, "empty", OPEN, reach);
        let LeadStarted::New(lead) = started.await? else {
            panic!("no Lead")
        };
        let lead = lead.worker;
        if ending == Ending::Finished {
            one.finish_lead(&lead, saving(0, "notes")).await?;
        }
        one.end_run(&lead, ending, "", limited_until).await?;
        one.confirm_stopped(&lead).await?;
        let review = desk.two.lead_needs_review("home", project).await?;
        assert_eq!(review, needs, "{ending:?} {limited_until:?}");
        one.confirm_reviewed(&lead, "Drew").await?;
        assert!(!desk.two.lead_needs_review("home", project).await?);
    }
    Ok(())
}

#[tokio::test]
async fn an_account_is_at_its_limit_until_time_or_a_later_run_says_otherwise() -> Result<()> {
    let desk = Desk::open().await?;
    let (one, project) = (&desk.one, &desk.project);
    let limit = async || {
        desk.two
            .accounts("home")
            .await
            .map(|all| all[0].limit.clone())
    };
    let set = async |sql: &'static str| sqlx::query(sql).execute(&desk.raw).await;
    done(
        one.set_lead(tap(), project, Some("codex"), true, None, None)
            .await?,
    );
    let worker = desk.start(0, "base").await?;
    one.ask(&worker, saving(0, "c1"), &asking(), OPEN).await?;
    let started = one.start_lead("home", project, "empty", OPEN, Reach::HostOnly);
    let LeadStarted::New(lead) = started.await? else {
        panic!("no Lead")
    };
    assert_eq!(limit().await?, None);
    let (said, late) = ("Usage limit reached until then.", 32_503_680_000);
    one.end_run(&lead.worker, Ending::Failed, said, Some(late))
        .await?;
    let known = limit().await?.unwrap();
    assert_eq!(known.said, said);
    assert_eq!(
        (&*known.until, known.guessed),
        ("3000-01-01T00:00:00Z", false)
    );

    // A later run that failed as well proves nothing. One that got to a question does.
    set("UPDATE runs SET started_at='2999-01-01T00:00:00.000Z', ending='failed' WHERE ending='asked'")
        .await?;
    assert!(limit().await?.is_some());
    set("UPDATE runs SET ending='asked' WHERE started_at>'2999'").await?;
    assert_eq!(limit().await?, None);
    set("UPDATE runs SET started_at='2020-01-01T00:00:00.000Z' WHERE ending='asked'").await?;
    assert!(limit().await?.is_some());

    set("UPDATE runs SET limited_until=1 WHERE limited_until IS NOT NULL").await?;
    assert_eq!(limit().await?, None, "it has reset");
    // Nobody said when. It cannot stay like that for ever.
    set("UPDATE runs SET limited_until=0 WHERE limited_until IS NOT NULL").await?;
    set("UPDATE runs SET ended_at=strftime('%Y-%m-%dT%H:00:00.000Z','now') WHERE limited_until=0")
        .await?;
    let guess = limit().await?.unwrap();
    assert!(
        guess.guessed && guess.until.ends_with(":00:00Z"),
        "{}",
        guess.until
    );
    // No tool means a year with five digits, and the accounts have to stay readable.
    set("UPDATE runs SET limited_until=253402300800 WHERE limited_until=0").await?;
    assert_eq!(limit().await?.unwrap(), guess);
    set("UPDATE runs SET limited_until=9223372036854775807 WHERE limited_until>0").await?;
    assert_eq!(limit().await?.unwrap(), guess);
    set("UPDATE runs SET limited_until=0 WHERE limited_until>0").await?;
    set("UPDATE runs SET ended_at='2020-01-01T00:00:00.000Z' WHERE limited_until=0").await?;
    assert_eq!(limit().await?, None);
    Ok(())
}
