// Guards rights, start, data: when the checks of a pull request let a step go on, send it back or ask the owner
//! The checks of a pull request count beside the project's own ones, on exactly the commit that Orchard
//! sent there. Each way that decision 012 names is tried here in the store. The place and its checks are
//! stand-ins, and so is the time between two looks.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;
#[allow(dead_code)]
mod outside;

use desk::{Desk, done, order, tap};
use orchard_core::{
    artifact::{Look, Value, WhyFailed},
    may_create::Bound,
    needs_person::Action,
    phase::Status,
    request_checks::{ChecksOf, LONGEST, QUIET, REQUEST_CHECKS, SETTLES, Stands},
    review::Word,
    touched::Touched,
};
use orchard_store::{
    ByItself, CheckOn, CheckState, DraftRight, Finished, FoundSending, Handed, LinkedSending,
    NeedsAt, NewPhase, NewProject, NewSending, NewTask, OfKind, Order, PhaseSummary, Saving,
    SendingState, StartsByItself, Stood, Store, There, UpstreamView,
};
use sqlx::Result;

const KIND: &str = "letter";
const ADDRESS: &str = "https://github.com/tide/timer/pull/7";
const MINUTE: i64 = 60 * 1000;
const NOT_SENT: &str =
    "The pull request does not have this commit, so its checks say nothing about it.";

/// How the checks at the place stand: how many run, then the names of those that failed, stopped and did
/// not run.
type At = (f64, [&'static str; 3]);
const PASSED: At = (0.0, ["", "", ""]);
const RUNNING: At = (1.0, ["", "", ""]);
const FAILED: At = (0.0, ["unit", "", ""]);
const NOT_RUN: At = (0.0, ["", "", "Linux"]);

fn kind() -> OfKind {
    let [field, none, running, failed, stopped, not_run] =
        ["checks", "none", "running", "failed", "stopped", "not_run"].map(String::from);
    OfKind {
        checks: Some(ChecksOf {
            field,
            none,
            running,
            failed,
            stopped,
            not_run,
        }),
        ..outside::letters("files")
    }
}

/// A project whose work goes to a place, with one check of its own.
struct Trial {
    desk: Desk,
    /// The time of the last look.
    now: i64,
}

impl Trial {
    async fn open() -> Result<Self> {
        Self::with(&["tests"]).await
    }

    async fn with(checks: &[&str]) -> Result<Self> {
        let mut desk = Desk::open().await?;
        let checks: Vec<_> = checks
            .iter()
            .map(|name| ((*name).to_owned(), vec!["sh".into(), "check.sh".into()]).into())
            .collect();
        let project = NewProject {
            name: "Radio",
            repo: "/radio",
            git: "/radio/.git",
            base: "main",
            checks: &checks,
            how_to_try: None,
        };
        desk.project = done(desk.store.create_project(tap(), project).await?);
        let place = UpstreamView {
            host: "github.com".into(),
            repository: "tide/timer".into(),
            branch: "main".into(),
            opens: None,
        };
        let place = (desk.store).set_upstream(tap(), &desk.project, Some(&place), None);
        done(place.await?);
        let now = sqlx::query_scalar("SELECT CAST(unixepoch('subsec')*1000 AS INTEGER)");
        let now = now.fetch_one(&desk.raw).await?;
        Ok(Self { desk, now })
    }

    fn store(&self) -> &Store {
        &self.desk.store
    }

    /// Approved, with or without the yes to a draft. The owner lets all steps start and the checks accept.
    async fn task(&self, drafts: bool, counts: bool, tries: i64) -> Result<String> {
        let phase = |name, read_only, review| NewPhase {
            name,
            purpose: "",
            proof: "",
            read_only,
            review,
            part_of: None,
            shares_agent: false,
            designs: false,
            skills: &[],
        };
        let task = NewTask {
            project: &self.desk.project,
            title: "Louder",
            outcome: "",
            design: "# Louder\n",
            workflow: "feature",
            snapshot: "{}",
            phases: &[
                phase("Implement", false, false),
                phase("Verify", true, false),
                phase("Review", true, true),
            ],
            initiative: None,
            optional: &[],
            advice: &[],
        };
        let task = done(self.store().create_task(tap(), task, None).await?);
        let bound = Bound::default();
        let right = DraftRight {
            bound: &bound,
            kind: KIND,
            digest: "digest",
            says: "Orchard opens a draft.",
        };
        self.desk
            .approve_with(&task, drafts.then_some(right))
            .await?;
        let all = self.desk.phases(&task).await?;
        let phases: Vec<_> = all.iter().map(|one| (one.0.clone(), one.2)).collect();
        let from = self.desk.starts_from().await?;
        let plan = self.desk.plan(&task).await?;
        let starts = StartsByItself {
            starts: ByItself {
                account: "codex",
                phases: &phases,
                policy: order().policy,
                signed_in: Some("drew"),
                before: plan.starts_shown,
                asks: &orchard_store::Asks::NOTHING,
                pause: self.desk.sees(&task).await?,
                keep: false,
                starts_from: &from,
                tries,
                checks_accept: true,
                request_checks: counts,
            },
            publication: 1,
            newest: 1,
            plan: plan.version,
        };
        done(self.store().start_by_itself(tap(), &task, starts).await?);
        Ok(task)
    }

    /// The only thing that may start by itself now does. Gives its step, and whether it is a try.
    async fn starts(&self) -> Result<(String, bool, Handed)> {
        let mut all = self.store().to_start("home").await?;
        assert_eq!(all.len(), 1, "one starts");
        let one = all.remove(0);
        let (name, base): (String, Option<String>) = sqlx::query_as(
            "SELECT p.name, f.base FROM phases p JOIN phase_facts f ON f.space=p.space AND f.phase=p.id
            WHERE p.id=?",
        )
        .bind(&one.phase)
        .fetch_one(&self.desk.raw)
        .await?;
        let order = Order {
            plan: self.desk.plan(&one.task).await?.version,
            ..order()
        };
        let base = base.as_deref().unwrap_or("base");
        let handed = (self.store()).start_approved("home", &one.phase, base, order, Some("drew"));
        let handed = handed.await?.expect("it may start");
        self.store().runs_for(&handed.worker, "drew").await?;
        self.store().lease(&handed.worker, order.policy).await?;
        Ok((name, one.again, handed))
    }

    async fn nothing_starts(&self) -> Result<()> {
        assert!(self.store().to_start("home").await?.is_empty());
        Ok(())
    }

    async fn hands_in(&self, handed: &Handed, files: &str, word: Option<Word>) -> Result<()> {
        let after = (self.store().latest_save("home", &handed.worker.phase)).await?;
        let saving = Saving {
            after: after.map_or(0, |(number, _)| number),
            files,
            note: "",
            handled: &[],
        };
        let finished = (self.store()).finish(&handed.worker, saving, "Done", &[], word);
        assert!(matches!(finished.await?, Finished::Proposed(_)));
        self.store().confirm_stopped(&handed.worker).await?;
        Ok(())
    }

    /// Each check of the project that waits ends like this.
    async fn check(&self, state: CheckState) -> Result<()> {
        let store = self.store();
        while let Some(next) = store.next_check("home", &self.desk.project).await? {
            let on = CheckOn {
                space: "home",
                project: &self.desk.project,
                commit: &next.commit,
                name: &next.name,
            };
            let attempt = store.start_check(on).await?.unwrap();
            store.end_check(on, attempt, state, "").await?;
        }
        Ok(())
    }

    /// The only step that may start hands in these files, and the project's own checks passed on them.
    async fn does(&self, step: &str, files: &str) -> Result<()> {
        let (name, _, handed) = self.starts().await?;
        assert_eq!(name, step);
        let word = (step == "Review").then_some(Word::Clear);
        self.hands_in(&handed, files, word).await?;
        self.check(CheckState::Pass).await
    }

    /// What is due goes to its place now, as the commit `sent <files>`.
    async fn is_sent(&self, task: &str, files: &str) -> Result<()> {
        let store = self.store();
        let mut due = store.to_create("home").await?.into_iter();
        let of = due.find(|one| one.task == task).expect("it is due");
        let earlier = store.task("home", task).await?.unwrap().sending;
        let onto = earlier.as_ref().map(|_| 7);
        let new = NewSending {
            result: of.result.clone(),
            host: "github.com".into(),
            repository: "tide/timer".into(),
            public: false,
            internal: false,
            base: "main".into(),
            branch: "orchard/x".into(),
            parent: earlier.map_or("base".into(), |one| one.what.commit),
            files: files.into(),
            author: "Kim <kim@example.com>".into(),
            title: "Louder".into(),
            request_title: None,
            text: String::new(),
            credit: "Made with Orchard".into(),
            at: self.now / 1000,
            commit: format!("sent {files}"),
            onto,
            joined: None,
            draft: true,
            chose: None,
            shown: None,
            opens: None,
            confirms: None,
            operation: String::new(),
        };
        let sent = store.send_by_rule("home", &of, &new, (None, "gh"), self.now);
        let id = sent.await?.expect("it goes").id;
        assert_eq!(store.may_push("home", (&id, 1)).await?, Ok(()));
        assert_eq!(store.may_ask("home", (&id, 1)).await?, Ok(()));
        let state = SendingState::Opened {
            number: 7,
            as_sent: true,
            draft: true,
            stood: Stood::Open,
            merged_as: None,
            by_us: true,
        };
        let there = There {
            branch: Some(true),
            request: Some(true),
        };
        store.sent("home", (&id, 1), &state, there).await?;
        store.stands("home", &id, &state).await?;
        if onto.is_none() {
            let found = FoundSending {
                kind: KIND,
                theirs: "7",
                place: Some("tide/timer"),
                title: "Louder",
                link: Some(ADDRESS),
            };
            let linked = store.link_sending("home", &id, found, self.now).await?;
            assert_eq!(linked, LinkedSending::Linked);
        }
        Ok(())
    }

    async fn artifact(&self) -> Result<String> {
        sqlx::query_scalar("SELECT id FROM artifacts WHERE theirs='7'")
            .fetch_one(&self.desk.raw)
            .await
    }

    /// The look `later` milliseconds after the last one finds this commit with these checks.
    async fn sees(&mut self, commit: &str, (running, names): At, later: i64) -> Result<()> {
        self.sees_with(commit, (running, names), later, None, &kind())
            .await
    }

    async fn sees_with(
        &mut self,
        commit: &str,
        (running, [failed, stopped, not_run]): At,
        later: i64,
        why: Option<&str>,
        kind: &OfKind,
    ) -> Result<()> {
        self.now += later;
        let mut look: Look = outside::Letter::default().look();
        (look.link, look.reading.version) = (Some(ADDRESS.into()), commit.into());
        look.reading.fields.extend(
            [
                ("checks", Value::Text("some".into())),
                ("running", Value::Number(running)),
                ("failed", Value::Text(failed.into())),
                ("stopped", Value::Text(stopped.into())),
                ("not_run", Value::Text(not_run.into())),
            ]
            .map(|(name, value)| (name.to_owned(), value)),
        );
        look.why_failed = why.map(|says| {
            let one = |name: &str| WhyFailed {
                name: name.into(),
                says: says.into(),
            };
            failed.split("; ").map(one).collect()
        });
        let id = self.artifact().await?;
        outside::see_as(self.store(), ("home", &id), self.now, kind, &look).await?;
        Ok(())
    }

    /// The commit is there since so long.
    async fn was_sent_before(&self, long: i64) -> Result<()> {
        sqlx::query(
            "UPDATE sendings SET at=CAST(unixepoch('subsec') AS INTEGER)-? WHERE later IS NULL",
        )
        .bind(long / 1000)
        .execute(&self.desk.raw)
        .await?;
        Ok(())
    }

    async fn step(&self, task: &str, at: usize) -> Result<PhaseSummary> {
        let mut view = self.store().task("home", task).await?.unwrap();
        Ok(view.summary.phases.remove(at))
    }

    /// Nobody asks the owner yet, and nothing goes on.
    async fn waits(&self, when: &str) -> Result<()> {
        let found = self.store().results_for_checks("home").await?;
        assert_eq!(found, [], "{when}");
        self.nothing_starts().await
    }

    /// Orchard looks at the only result now. Gives why the owner has it, or nothing if it goes on.
    async fn looks(&self, task: &str, at: usize) -> Result<Option<String>> {
        let mut found = self.store().results_for_checks("home").await?;
        assert_eq!(found.len(), 1, "one waits for a look");
        let one = found.remove(0);
        let accepted = (self.store())
            .accept_by_checks("home", &one, Some(&Touched::default()))
            .await?;
        let step = self.step(task, at).await?;
        let result = step.result.unwrap();
        assert_eq!(result.id, one.result);
        assert_eq!(accepted, step.status == Status::Done);
        let because = result.looked.and_then(|looked| looked.because);
        assert_eq!(accepted, because.is_none());
        Ok(because)
    }
}

/// A draft with the commit `sent one`, which the project's own check passed.
async fn sent(tries: i64) -> Result<(Trial, String)> {
    let trial = Trial::open().await?;
    let task = trial.task(true, true, tries).await?;
    trial.does("Implement", "one").await?;
    trial.is_sent(&task, "one").await?;
    Ok((trial, task))
}

#[tokio::test]
async fn a_step_goes_on_only_once_they_passed_on_exactly_its_commit() -> Result<()> {
    let mut trial = Trial::open().await?;
    let task = trial.task(true, true, 0).await?;
    trial.does("Implement", "one").await?;
    trial.waits("its draft is not there").await?;
    let step = trial.step(&task, 0).await?;
    assert!(step.checks_first, "nobody asks the owner");
    trial.is_sent(&task, "one").await?;
    trial.waits("nobody looked").await?;
    trial.sees("another", PASSED, 0).await?;
    trial.sees("another", PASSED, QUIET).await?;
    trial.waits("they passed on another commit").await?;
    trial.sees("sent one", RUNNING, 0).await?;
    trial.sees("sent one", RUNNING, QUIET).await?;
    trial.waits("one still runs").await?;
    trial.sees("sent one", PASSED, MINUTE).await?;
    trial.waits("another one can still appear").await?;
    trial.sees("sent one", PASSED, SETTLES).await?;
    assert_eq!(trial.looks(&task, 0).await?, None);
    // The next step reads the same files, so they count for it too.
    trial.does("Verify", "one").await?;
    assert_eq!(trial.looks(&task, 1).await?, None);
    trial.does("Review", "one").await?;
    let review = trial.step(&task, 2).await?;
    assert_eq!(
        review.status,
        Status::Result,
        "the last step is the owner's"
    );
    assert_eq!(review.request_checks, Stands::Passed);
    Ok(())
}

/// The page that gave it did not say that they count, or nothing of the task goes to its place.
#[tokio::test]
async fn an_older_yes_and_work_without_a_pull_request_wait_for_none() -> Result<()> {
    for (drafts, counts) in [(true, false), (false, true)] {
        let trial = Trial::open().await?;
        let task = trial.task(drafts, counts, 0).await?;
        let starts = trial.store().task("home", &task).await?.unwrap();
        let says = starts.summary.plan.starts.unwrap().says;
        assert_eq!(says.contains(REQUEST_CHECKS), counts, "{says}");
        trial.does("Implement", "one").await?;
        assert_eq!(trial.step(&task, 0).await?.request_checks, Stands::NotThere);
        assert_eq!(trial.looks(&task, 0).await?, None);
    }
    Ok(())
}

#[tokio::test]
async fn what_did_not_run_is_left_to_the_project_and_named_until_the_end() -> Result<()> {
    let named = "These checks of the pull request did not run, so the project's own checks decided: \
        Linux.";
    let (mut trial, task) = sent(0).await?;
    trial.sees("sent one", NOT_RUN, 0).await?;
    trial.sees("sent one", NOT_RUN, QUIET - 1).await?;
    trial.waits("it can still begin").await?;
    trial.sees("sent one", NOT_RUN, 1).await?;
    assert_eq!(trial.looks(&task, 0).await?, None);
    let accepted = trial.step(&task, 0).await?.result.unwrap().decision;
    assert_eq!(accepted.unwrap().not_run.as_deref(), Some("Linux"));
    trial.does("Verify", "one").await?;
    assert_eq!(trial.looks(&task, 1).await?, None);
    trial.does("Review", "one").await?;
    let says =
        async |trial: &Trial| Ok(trial.step(&task, 2).await?.request_checks.words().unwrap());
    let is: Result<String> = says(&trial).await;
    assert_eq!(is?, named, "again beside the question at the end");
    // It runs after all, and nobody accepted the end yet.
    trial
        .sees("sent one", (0.0, ["Linux", "", ""]), MINUTE)
        .await?;
    let is: Result<String> = says(&trial).await;
    assert_eq!(is?, "Checks of the pull request failed: Linux.");
    Ok(())
}

#[tokio::test]
async fn one_that_runs_later_and_fails_stops_the_next_step() -> Result<()> {
    let (mut trial, task) = sent(3).await?;
    trial.sees("sent one", NOT_RUN, 0).await?;
    trial.sees("sent one", NOT_RUN, QUIET).await?;
    assert_eq!(trial.looks(&task, 0).await?, None);
    trial
        .sees("sent one", (0.0, ["Linux", "", ""]), MINUTE)
        .await?;
    trial.does("Verify", "one").await?;
    let why = trial.looks(&task, 1).await?;
    assert_eq!(
        why.as_deref(),
        Some("Checks of the pull request failed: Linux.")
    );
    trial.nothing_starts().await
}

/// Without checks of its own the project has nothing that could decide.
#[tokio::test]
async fn nothing_goes_on_without_a_passed_check_of_the_project() -> Result<()> {
    for (checks, ends, why) in [
        (&[][..], CheckState::Pass, "The project has no checks."),
        (&["tests"], CheckState::Fail, "Not every check passed."),
        (&["tests"], CheckState::Skipped, "Not every check passed."),
    ] {
        for at in [NOT_RUN, PASSED] {
            let mut trial = Trial::with(checks).await?;
            let task = trial.task(true, true, 0).await?;
            let (_, _, handed) = trial.starts().await?;
            trial.hands_in(&handed, "one", None).await?;
            trial.check(ends).await?;
            trial.is_sent(&task, "one").await?;
            trial.sees("sent one", at, 0).await?;
            trial.sees("sent one", at, QUIET).await?;
            assert_eq!(trial.looks(&task, 0).await?.as_deref(), Some(why));
            trial.nothing_starts().await?;
        }
    }
    Ok(())
}

#[tokio::test]
async fn what_ended_without_a_yes_or_a_no_is_the_owners() -> Result<()> {
    let (mut trial, task) = sent(3).await?;
    // Also beside one that did not run.
    let stopped = (0.0, ["", "e2e", "Linux"]);
    trial.sees("sent one", stopped, 0).await?;
    trial.waits("the look right after it began").await?;
    trial.sees("sent one", stopped, SETTLES).await?;
    let why = trial.looks(&task, 0).await?;
    let expected = "Checks of the pull request ended without a yes or a no: e2e.";
    assert_eq!(why.as_deref(), Some(expected));
    trial.nothing_starts().await
}

#[tokio::test]
async fn what_nobody_can_read_waits_and_then_asks() -> Result<()> {
    let too_long = "The checks of the pull request did not end within three hours.";
    let unreadable = "Orchard could not read the checks of the pull request for three hours.";
    for (seen, why) in [
        (Some(RUNNING), too_long),
        (None, unreadable),
        // Whoever cannot see all of them does not say so by a number.
        (Some((f64::NAN, ["", "", ""])), unreadable),
    ] {
        let (mut trial, task) = sent(3).await?;
        trial.sees("sent one", PASSED, 0).await?;
        match seen {
            Some((running, names)) if running.is_nan() => {
                let mut less = kind();
                less.checks.as_mut().unwrap().running = "nobody_knows".into();
                trial
                    .sees_with("sent one", (0.0, names), QUIET, None, &less)
                    .await?;
            }
            Some(at) => trial.sees("sent one", at, QUIET).await?,
            None => {
                trial.now += QUIET;
                let id = trial.artifact().await?;
                let look = trial.store().begin_look("home", &id, trial.now).await?;
                let nobody = orchard_store::Seen::Unknown("Nobody answers.", None);
                (trial.store())
                    .keep_look("home", &id, look.unwrap(), &kind(), nobody, trial.now)
                    .await?;
            }
        }
        trial.was_sent_before(LONGEST - 2 * MINUTE).await?;
        trial.waits(why).await?;
        trial.was_sent_before(LONGEST).await?;
        assert_eq!(trial.looks(&task, 0).await?.as_deref(), Some(why));
        trial.nothing_starts().await?;
    }
    Ok(())
}

/// A kind that says nothing about checks, and one that nobody can read at all.
#[tokio::test]
async fn where_nothing_can_tell_the_owner_is_asked() -> Result<()> {
    let why = "Nothing tells Orchard how the checks of the pull request stand.";
    let (mut trial, task) = sent(0).await?;
    let mute = OfKind {
        checks: None,
        ..kind()
    };
    trial.sees_with("sent one", PASSED, 0, None, &mute).await?;
    assert_eq!(trial.looks(&task, 0).await?.as_deref(), Some(why));

    let (trial, task) = sent(0).await?;
    let gone = "UPDATE sendings SET artifact=NULL";
    sqlx::query(gone).execute(&trial.desk.raw).await?;
    trial.waits("the link can still come").await?;
    trial.was_sent_before(QUIET).await?;
    assert_eq!(trial.looks(&task, 0).await?.as_deref(), Some(why));
    Ok(())
}

#[tokio::test]
async fn a_commit_that_is_not_there_asks_the_owner() -> Result<()> {
    // Somebody put another one on top.
    let (mut trial, task) = sent(0).await?;
    trial.sees("somebody else's", PASSED, MINUTE).await?;
    trial.waits("the look can be older than the push").await?;
    trial.was_sent_before(QUIET).await?;
    assert_eq!(trial.looks(&task, 0).await?.as_deref(), Some(NOT_SENT));

    // Pushing needs a person here.
    let trial = Trial::open().await?;
    let task = trial.task(true, true, 0).await?;
    let at = NeedsAt::Project(&trial.desk.project);
    let keeps = trial.store().always_needs_person(tap(), at, Action::Push);
    done(keeps.await?);
    trial.does("Implement", "one").await?;
    assert_eq!(trial.looks(&task, 0).await?.as_deref(), Some(NOT_SENT));
    Ok(())
}

#[tokio::test]
async fn a_failed_one_goes_back_with_what_it_said_and_uses_a_try() -> Result<()> {
    let (mut trial, task) = sent(3).await?;
    let id = trial.artifact().await?;
    let asks = async |trial: &Trial| trial.store().asks_why("home", &id).await;
    for n in 1..=3 {
        let files = ["", "one", "two", "three"][n];
        let commit = format!("sent {files}");
        // One repair answers all of them.
        trial.sees(&commit, (1.0, ["unit", "", ""]), MINUTE).await?;
        trial.waits("another one still runs").await?;
        assert!(!asks(&trial).await?);
        trial.sees(&commit, FAILED, MINUTE).await?;
        trial.waits("nobody read what it said").await?;
        assert!(asks(&trial).await?);
        let says = format!("Case {}", ["", "night", "noon", "dawn"][n]);
        trial
            .sees_with(&commit, FAILED, MINUTE, Some(&says), &kind())
            .await?;
        assert!(!asks(&trial).await?, "once");
        trial.sees(&commit, FAILED, MINUTE).await?;
        let (name, again, handed) = trial.starts().await?;
        assert_eq!((&*name, again), ("Implement", true));
        let tries = trial.step(&task, 0).await?.tries;
        assert_eq!(tries.used, n as i64);
        let orchard_core::tries::No::Checks(failed) = &tries.all.last().unwrap().no else {
            panic!("{tries:?}");
        };
        let failed: Vec<_> = failed
            .iter()
            .map(|one| (&*one.name, &*one.output))
            .collect();
        assert_eq!(failed, [("unit of the pull request", &*says)]);
        // The project's own check passes each time.
        let next = ["", "two", "three", "four"][n];
        trial.hands_in(&handed, next, None).await?;
        trial.check(CheckState::Pass).await?;
        trial.waits("nothing of it is at its place").await?;
        trial.is_sent(&task, next).await?;
        // What the last commit came to says nothing about this one.
        trial.waits("nobody looked at the repair").await?;
    }
    trial.sees("sent four", FAILED, MINUTE).await?;
    let why = trial.looks(&task, 0).await?;
    assert_eq!(
        why.as_deref(),
        Some("Checks of the pull request failed: unit.")
    );
    trial.nothing_starts().await
}

/// The project's own no goes back at once, whatever the place still does.
#[tokio::test]
async fn a_no_of_the_project_does_not_wait_for_the_place() -> Result<()> {
    let trial = Trial::open().await?;
    trial.task(true, true, 3).await?;
    let (_, _, handed) = trial.starts().await?;
    trial.hands_in(&handed, "one", None).await?;
    trial.check(CheckState::Fail).await?;
    let (name, again, _) = trial.starts().await?;
    assert_eq!((&*name, again), ("Implement", true));
    Ok(())
}

#[tokio::test]
async fn data_from_before_has_a_yes_that_does_not_count_them() -> Result<()> {
    let mut trial = Trial::open().await?;
    let task = trial.task(true, true, 0).await?;
    // SQLite takes away no column that a view or a trigger reads. The next Orchard makes all of them anew.
    let readers: String = sqlx::query_scalar(
        "SELECT group_concat('DROP '||type||' '||name||';', ' ') FROM sqlite_master
        WHERE type IN ('view','trigger')",
    )
    .fetch_one(&trial.desk.raw)
    .await?;
    let before = format!(
        "{readers} DROP TABLE request_checks; ALTER TABLE beforehand DROP COLUMN request_checks;
        ALTER TABLE check_looks DROP COLUMN not_run; PRAGMA user_version = {};",
        orchard_store::VERSION - 1
    );
    sqlx::raw_sql(&before).execute(&trial.desk.raw).await?;
    trial.desk.restart().await?;
    trial.does("Implement", "one").await?;
    assert_eq!(trial.looks(&task, 0).await?, None, "as that yes says");
    Ok(())
}
