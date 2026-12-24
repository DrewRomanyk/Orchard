//! The Lead proposes a list of new tasks, and the owner accepts exactly that list or nothing. The
//! contract is in `contracts/proposal`. The Host and the Lead are stand-ins.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use std::{
    collections::BTreeMap,
    future::{Future, poll_fn},
    pin::pin,
};

use desk::*;
use orchard_core::{
    AccountKind, Budget,
    handoff::Blocked,
    phase::{Blocker, Status},
    point::Point,
    wait::{Refused, Step},
};
use orchard_store::{
    Aim, AutoStart, Completing, Ending, Line, LineWait, List, Misfit, NotAccepted, On, Proposed,
    Refusal, Settings, Store, Suggested, TalkShown, Tap, Tapped, Unfit, Worker, Workflow,
    WorkflowPhase,
};
use sqlx::Result;

const CHANGE: &str = "engineering/build-a-change";

fn workflows() -> BTreeMap<String, Workflow> {
    let phases = PHASES.map(|name| WorkflowPhase {
        name: name.into(),
        purpose: "Do it".into(),
        proof: "It works".into(),
        read_only: name == "Review",
        skills: vec!["review".into()],
    });
    let change = Workflow {
        name: "Build a change".into(),
        snapshot: r#"{"version":1}"#.into(),
        phases: phases.into(),
    };
    let unused = Workflow {
        name: "Unused".into(),
        snapshot: "{}".into(),
        phases: vec![],
    };
    BTreeMap::from([(CHANGE.into(), change), ("unused".into(), unused)])
}

/// The snapshots that the Host reads from the packs at the tap.
fn today() -> BTreeMap<String, String> {
    let all = workflows().into_iter();
    all.map(|(name, one)| (name, one.snapshot)).collect()
}

fn line(key: &str, title: &str) -> Line {
    Line {
        key: key.into(),
        title: title.into(),
        outcome: "A file".into(),
        workflow: CHANGE.into(),
        initiative: None,
        flag: None,
        waits: vec![],
        design: format!("How {title} works"),
        accept: false,
        starts: None,
    }
}

fn wait(on: On, until: Point) -> LineWait {
    LineWait {
        step: Step::Phase(1),
        on,
        until,
        why: "It calls that code".into(),
    }
}

fn new(key: &str) -> On {
    On::New(key.into())
}

/// The example of the contract. The first task starts by itself and the second one waits for it.
fn example() -> List {
    let format = Line {
        accept: true,
        starts: Some(Suggested {
            account: "codex".into(),
            phases: PHASES.map(str::to_owned).into(),
        }),
        ..line("format", "Write a month as CSV")
    };
    let button = Line {
        waits: vec![wait(new("format"), Point::Merged)],
        ..line("button", "Export button")
    };
    List {
        why: "Times can leave Tide as a file.".into(),
        tasks: vec![format, button],
    }
}

fn starts() -> BTreeMap<&'static str, AutoStart<'static>> {
    let codex = AutoStart {
        account: "codex",
        policy: order().policy,
        signed_in: Some("drew"),
    };
    BTreeMap::from([("format", codex)])
}

type Accepted = std::result::Result<Tapped<BTreeMap<String, String>>, NotAccepted>;

impl Desk {
    /// The owner writes to the project's Lead, and that starts it.
    async fn lead(&self) -> Result<Worker> {
        let lead = (self.store).set_lead(tap(), &self.project, Some("codex"), false, None, None);
        done(lead.await?);
        let (shown, says) = (TalkShown::default(), Some("Plan the export."));
        let wrote = (self.store).write_to_lead(tap(), &self.project, says, shown, "base", order());
        Ok(done(wrote.await?).unwrap().worker)
    }

    async fn sends(&self, lead: &Worker, call: &str, list: &List) -> Result<i64> {
        let proposed = self.store.propose(lead, call, list, &workflows()).await?;
        let Proposed::Open(number) = proposed else {
            panic!("{proposed:?}")
        };
        Ok(number)
    }

    async fn accepts(&self, tap: Tap<'_>, number: i64) -> Result<Accepted> {
        self.accepts_with(tap, number, &starts()).await
    }

    async fn accepts_with(
        &self,
        tap: Tap<'_>,
        number: i64,
        starts: &BTreeMap<&str, AutoStart<'_>>,
    ) -> Result<Accepted> {
        let today = today();
        let accept = self.store.accept_proposal(tap, number, starts, &today);
        accept.await
    }

    async fn count(&self) -> Result<usize> {
        Ok(self.store.tasks("home").await?.len())
    }

    async fn is_open(&self, number: i64) -> Result<bool> {
        let open = self.store.open_proposals("home").await?;
        Ok(open.iter().any(|(_, open)| *open == number))
    }
}

fn unfit<T>(line: &str, why: Unfit) -> std::result::Result<T, NotAccepted> {
    let line = line.into();
    Err(NotAccepted::Misfit(Misfit { line, why }))
}

#[tokio::test]
async fn one_tap_creates_exactly_the_list_and_keeps_who_decided() -> Result<()> {
    let mut desk = Desk::open().await?;
    let lead = desk.lead().await?;
    let number = desk.sends(&lead, "c1", &example()).await?;
    assert_eq!(desk.sends(&lead, "c1", &example()).await?, number);
    assert_eq!(desk.count().await?, 0, "until the tap no task exists");
    // It waits for the owner, not for the Lead.
    desk.store.fence(&lead).await?;
    desk.store.end_run(&lead, Ending::Stopped, "", None).await?;
    desk.restart().await?;
    let store = &desk.store;
    let open = store.open_proposals("home").await?;
    assert_eq!(open, [(desk.project.clone(), number)]);
    let shown = store.proposal("home", number).await?.unwrap();
    assert_eq!((&shown.list, shown.decision), (&example(), None));
    assert_eq!((&*shown.account, &shown.run), ("codex", &lead));
    assert_eq!(shown.workflows.len(), 1, "only what the list names");

    let tasks = done(desk.accepts(named("yes"), number).await?.unwrap());
    let (format, button) = (&tasks["format"], &tasks["button"]);
    let same = desk.accepts(named("yes"), number).await?;
    assert_eq!(same, Ok(Tapped::Repeat(number.to_string())));
    let second = desk.accepts(tap(), number).await?;
    assert_eq!(second, Ok(Tapped::Refused(Refusal::Outdated)));
    let late = store.decline_proposal(tap(), number).await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));
    assert_eq!(desk.count().await?, 2);
    assert!(!desk.is_open(number).await?);

    let decision = store.proposal("home", number).await?.unwrap().decision;
    let decision = decision.unwrap();
    assert!(decision.accepted);
    assert_eq!((&*decision.decided_by, &*decision.who), ("owner", "drew"));
    assert_eq!(decision.permission, "own_tap");
    let chosen = BTreeMap::from([("format".to_owned(), "codex".to_owned())]);
    assert_eq!((decision.starts, &decision.tasks), (chosen, &tasks));
    let approved = "SELECT line, publication FROM proposal_tasks ORDER BY line";
    let approved: Vec<(String, Option<i64>)> =
        sqlx::query_as(approved).fetch_all(&desk.raw).await?;
    let expected = [("button".into(), None), ("format".into(), Some(1))];
    assert_eq!(approved, expected);

    let first = store.task("home", format).await?.unwrap();
    assert_eq!(first.summary.title, "Write a month as CSV");
    assert_eq!(first.summary.workflow, "Build a change");
    assert_eq!(first.text, "How Write a month as CSV works");
    assert_eq!(first.revisions[0].author, "codex", "the Lead wrote it");
    assert_eq!(first.summary.publication.unwrap().by, "drew");
    let second = store.task("home", button).await?.unwrap();
    assert!(second.summary.publication.is_none(), "it is a draft");
    let waits = &second.summary.plan.waits;
    assert_eq!((&waits[0].wait.on, waits[0].by_owner), (format, true));

    // Nothing started in the tap. The first one may, and the second one needs a merge and a tap.
    let ready = store.to_start("home").await?;
    assert_eq!((ready.len(), &ready[0].task), (1, format));
    for name in PHASES {
        let mut started = desk.start_approved().await?;
        let (phase, handed) = started.pop().unwrap();
        assert_eq!((&*phase, started.len()), (name, 0));
        desk.finish(&handed).await?;
    }
    desk.approve(button).await?;
    let held = Status::Blocked(Blocker::OtherTask);
    assert_eq!(desk.phases(button).await?[0].1, held);
    desk.merged(format, true).await?;
    assert_eq!(desk.phases(button).await?[0].1, Status::Ready);
    assert!(desk.start_approved().await?.is_empty());
    Ok(())
}

/// The case that fails in the contract: the budget is gone in another window.
#[tokio::test]
async fn one_line_that_cannot_start_creates_nothing_until_it_asks_first() -> Result<()> {
    let desk = Desk::open().await?;
    let number = desk.sends(&desk.lead().await?, "c1", &example()).await?;
    let budget = async |now, was| -> Result<()> {
        done((desk.store.set_budget(tap(), "codex", now, was)).await?);
        Ok(())
    };
    budget(Budget::NotSet, Budget::NoLimit).await?;
    let refused = desk.accepts(tap(), number).await?;
    let ask = Refusal::Handoff(Blocked::AskOwner);
    assert_eq!(refused, unfit("format", Unfit::Start(ask)));
    assert_eq!(
        desk.count().await?,
        0,
        "not even the one that starts nothing"
    );
    assert!(desk.is_open(number).await?);

    // A line whose design is a draft cannot start, whatever the tap says.
    let codex = starts()["format"];
    let both = BTreeMap::from([("button", codex)]);
    let refused = desk.accepts_with(tap(), number, &both);
    assert_eq!(refused.await?, unfit("button", Unfit::CannotStart));

    let none = BTreeMap::new();
    let accept = desk.accepts_with(tap(), number, &none);
    let tasks = done(accept.await?.unwrap());
    budget(Budget::NoLimit, Budget::NotSet).await?;
    assert!(desk.store.to_start("home").await?.is_empty());
    assert_eq!(desk.phases(&tasks["format"]).await?[0].1, Status::Ready);
    Ok(())
}

/// The owner takes another account than the one that the Lead suggested.
#[tokio::test]
async fn the_owner_chooses_the_account() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let other = AccountKind::Codex;
    store
        .save_account("home", "second", "Second", other)
        .await?;
    let budget = store.set_budget(tap(), "second", Budget::NoLimit, Budget::NotSet);
    done(budget.await?);
    let number = desk.sends(&desk.lead().await?, "c1", &example()).await?;
    let second = AutoStart {
        account: "second",
        ..starts()["format"]
    };
    let chosen = BTreeMap::from([("format", second)]);
    let accept = desk.accepts_with(named("yes"), number, &chosen);
    done(accept.await?.unwrap());
    // The same tap cannot say something else the next time.
    let conflict = desk.accepts(named("yes"), number).await?;
    assert_eq!(conflict, Ok(Tapped::Refused(Refusal::Conflict)));
    assert_eq!(store.to_start("home").await?[0].account, "second");
    Ok(())
}

#[tokio::test]
async fn only_the_newest_list_as_it_was_shown_counts() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let lead = desk.lead().await?;
    let old = desk.sends(&lead, "c1", &example()).await?;
    let newer = desk.sends(&lead, "c2", &example()).await?;
    assert!(newer > old && !desk.is_open(old).await?);
    let outdated = Tapped::Refused(Refusal::Outdated);
    assert_eq!(desk.accepts(tap(), old).await?, Ok(outdated));
    let missing = desk.accepts(tap(), newer + 1).await?;
    assert_eq!(missing, Ok(Tapped::Refused(Refusal::Missing)));

    // The phases on screen would not be those that run.
    let mut later = today();
    later.insert(CHANGE.into(), r#"{"version":2}"#.into());
    let starts = starts();
    for workflows in [later, BTreeMap::new()] {
        let refused = store.accept_proposal(tap(), newer, &starts, &workflows);
        let changed = NotAccepted::WorkflowChanged(CHANGE.into());
        assert_eq!(refused.await?, Err(changed));
    }

    // Nor would the checks be those that test it.
    let was = Settings {
        name: "Orchard",
        base: "main",
        checks: &[],
    };
    let checks = [("Tests".to_owned(), vec!["true".to_owned()]).into()];
    let now = Settings {
        checks: &checks,
        ..was
    };
    done(store.change_project(tap(), &desk.project, now, was).await?);
    let refused = desk.accepts(tap(), newer).await?;
    assert_eq!(refused, Err(NotAccepted::ChecksChanged));
    assert!(desk.is_open(newer).await?);
    let third = desk.sends(&lead, "c3", &example()).await?;
    let shown = store.proposal("home", third).await?.unwrap();
    assert_eq!(shown.checks, checks);

    done(store.decline_proposal(named("no"), third).await?);
    let again = store.decline_proposal(named("no"), third).await?;
    assert_eq!(again, Tapped::Repeat(third.to_string()));
    let declined = desk.accepts(tap(), third).await?;
    assert_eq!(declined, Ok(Tapped::Refused(Refusal::Outdated)));
    let decision = store.proposal("home", third).await?.unwrap().decision;
    assert!(!decision.unwrap().accepted);
    assert!(store.open_proposals("home").await?.is_empty());
    assert_eq!(desk.count().await?, 0);
    Ok(())
}

/// Each of these is refused as a whole, with the line that it is about.
#[tokio::test]
async fn a_list_that_does_not_fit_is_no_proposal() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let lead = desk.lead().await?;
    let there = desk.ready("There").await?;
    let elsewhere = new_project(store).await?;
    let aim = Aim {
        name: "Export",
        goal: "",
        reached_when: "",
        wanted_by: None,
    };
    let foreign = done(store.create_initiative(tap(), &elsewhere, aim).await?);
    store.know_plugin("home", "t3-code", "/a").await?;
    (store.save_account("home", "plugged", "Plugged", AccountKind::Codex)).await?;
    sqlx::query(
        "INSERT INTO plugin_accounts(space,account,plugin,theirs,pays,reach,shown)
        VALUES ('home','plugged','t3-code','codex-abc','chatgpt_plan','own_logins','')",
    )
    .execute(&desk.raw)
    .await?;
    let started = |account: &str, phase: &str| {
        Some(Suggested {
            account: account.into(),
            phases: vec![phase.into()],
        })
    };
    let task = |id: &str| On::Task(id.into());
    let (merged, flagged) = (Point::Merged, Point::FlagEveryone);
    type Change<'a> = Box<dyn Fn(&mut List) + 'a>;
    let format =
        |change: fn(&mut Line)| -> Change<'_> { Box::new(move |list| change(&mut list.tasks[0])) };
    let waits = |on: On, until| -> Change<'_> {
        Box::new(move |list| list.tasks[0].waits = vec![wait(on.clone(), until)])
    };
    let starts = |account, phase| -> Change<'_> {
        Box::new(move |list| list.tasks[0].starts = started(account, phase))
    };
    let cases: Vec<(Change<'_>, Unfit)> = vec![
        (
            format(|line| line.workflow = "gone".into()),
            Unfit::NoSuchWorkflow,
        ),
        (
            format(|line| line.initiative = Some("i99".into())),
            Unfit::NoSuchInitiative,
        ),
        (
            Box::new(|list| list.tasks[0].initiative = Some(foreign.clone())),
            Unfit::NoSuchInitiative,
        ),
        (
            format(|line| line.flag = Some(" ".into())),
            Unfit::EmptyFlag,
        ),
        (format(|line| line.accept = false), Unfit::CannotStart),
        (starts("nobody", "Implement"), Unfit::NoSuchAccount),
        (starts("plugged", "Implement"), Unfit::AccountOfPlugin),
        (starts("codex", "Paint"), Unfit::NoSuchPhase("Paint".into())),
        (waits(new("format"), merged), Unfit::Wait(Refused::Itself)),
        (
            waits(new("nothing"), merged),
            Unfit::Wait(Refused::NoSuchTask(new("nothing"))),
        ),
        (
            waits(task("t99"), merged),
            Unfit::Wait(Refused::NoSuchTask(task("t99"))),
        ),
        (
            waits(task(&there), flagged),
            Unfit::Wait(Refused::NoFlag(task(&there))),
        ),
    ];
    for (n, (change, why)) in cases.into_iter().enumerate() {
        let mut list = example();
        change(&mut list);
        let proposed = (store.propose(&lead, &format!("c{n}"), &list, &workflows())).await?;
        let line = "format".into();
        assert_eq!(proposed, Proposed::Misfit(Misfit { line, why }));
    }
    let refused = async |change: fn(&mut List)| -> Result<Unfit> {
        let mut list = example();
        change(&mut list);
        match store.propose(&lead, "c", &list, &workflows()).await? {
            Proposed::Misfit(misfit) => Ok(misfit.why),
            other => panic!("{other:?}"),
        }
    };
    let twice = refused(|list| list.tasks[1].key = "format".into());
    assert_eq!(twice.await?, Unfit::SameKey);
    let circle = refused(|list| list.tasks[0].waits = vec![wait(new("button"), Point::Merged)]);
    assert!(matches!(
        circle.await?,
        Unfit::Wait(Refused::Circle(circle)) if circle.len() == 2
    ));
    assert!(store.open_proposals("home").await?.is_empty());

    // Only a Lead that is at work proposes.
    let worker = done(desk.start(&there, 0).await?).worker;
    let (list, workflows) = (example(), workflows());
    let wrong = store.propose(&worker, "c", &list, &workflows);
    assert_eq!(wrong.await?, Proposed::WrongRole);
    store.fence(&lead).await?;
    let late = store.propose(&lead, "c", &list, &workflows);
    assert_eq!(late.await?, Proposed::Fenced);
    Ok(())
}

/// What the list builds on can change while it waits for the owner.
#[tokio::test]
async fn the_tap_looks_again_at_everything_the_list_builds_on() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let lead = desk.lead().await?;
    let there = desk.ready("There").await?;
    let aim = Aim {
        name: "Export",
        goal: "",
        reached_when: "",
        wanted_by: None,
    };
    let export = done(store.create_initiative(tap(), &desk.project, aim).await?);
    let mut list = example();
    list.tasks[0].flag = Some("export".into());
    list.tasks[0].initiative = Some(export.clone());
    // A line can wait for the flag of one that comes after it.
    list.tasks.reverse();
    list.tasks[0].waits = vec![
        wait(On::Task(there.clone()), Point::Merged),
        wait(new("format"), Point::FlagEveryone),
    ];
    let number = desk.sends(&lead, "c1", &list).await?;

    desk.drop(&there).await?;
    let dropped = desk.accepts(tap(), number).await?;
    assert_eq!(dropped, unfit("button", Unfit::Dropped(there.clone())));
    desk.take_up(&there).await?;
    let complete = Completing {
        version: 1,
        results: &[],
        open: &BTreeMap::new(),
        unchecked: &BTreeMap::new(),
        waited_for_by: &[],
    };
    done(store.complete(tap(), &export, complete).await?);
    let closed = desk.accepts(tap(), number).await?;
    let why = Unfit::InitiativeComplete("Export".into());
    assert_eq!(closed, unfit("format", why));
    done(store.open_initiative(tap(), &export, 2).await?);
    assert_eq!(desk.count().await?, 1);

    let tasks = done(desk.accepts(tap(), number).await?.unwrap());
    let format = tasks["format"].clone();
    let one = store.initiative("home", &export).await?.unwrap();
    assert_eq!(one.tasks, [format.clone()]);
    assert_eq!(desk.plan(&format).await?.flag.as_deref(), Some("export"));
    assert_eq!(desk.plan(&tasks["button"]).await?.waits.len(), 2);
    assert_eq!(store.to_start("home").await?[0].task, format);
    Ok(())
}

/// The Host dies during the tap. After it there are all tasks or none.
#[tokio::test]
async fn a_crash_during_the_tap_leaves_all_or_nothing() -> Result<()> {
    const CUTS: usize = 24;
    let mut whole = 0;
    let mut kept = 0;
    // The first time only counts how often the tap waits for something.
    for cut in 0..=CUTS {
        let desk = Desk::open().await?;
        let other = Store::open(&desk.file).await?;
        let number = desk.sends(&desk.lead().await?, "c1", &example()).await?;
        let accept = desk.accepts(named("yes"), number);
        if cut == 0 {
            let mut accept = pin!(accept);
            let count = poll_fn(|cx| {
                let now = accept.as_mut().poll(cx).map(|_| ());
                whole += usize::from(now.is_pending());
                now
            });
            count.await;
            assert!(whole > CUTS, "only {whole} moments");
            continue;
        }
        let finished = cut_short(whole * (cut - 1) / CUTS, accept).await;
        // This takes the write lock, so whatever was in flight has settled.
        other.forget_reads().await?;
        let decided = other.proposal("home", number).await?.unwrap().decision;
        let made = if decided.is_some() { 2 } else { 0 };
        assert_eq!(desk.count().await?, made, "cut {cut} of {whole}");
        kept += made;
        if finished.is_some() {
            assert_eq!(made, 2);
        }
        let (starts, today) = (starts(), today());
        let again = other.accept_proposal(named("yes"), number, &starts, &today);
        assert!(!matches!(again.await?.unwrap(), Tapped::Refused(_)));
        assert_eq!(desk.count().await?, 2, "cut {cut} of {whole}");
    }
    assert!(kept < 2 * CUTS, "no cut came before the end");
    Ok(())
}

/// Number 9 had no lists.
#[tokio::test]
async fn data_of_number_9_gets_the_lists() -> Result<()> {
    let mut desk = Desk::open().await?;
    let before = "DROP TABLE proposal_tasks; DROP TABLE proposal_decisions; DROP TABLE proposals;
        PRAGMA user_version = 9;";
    sqlx::raw_sql(before).execute(&desk.raw).await?;
    let lead = desk.lead().await?;
    desk.restart().await?;
    let version = sqlx::query_scalar("PRAGMA user_version");
    let version: i64 = version.fetch_one(&desk.raw).await?;
    assert!(version > 9, "an Orchard of number 9 would open this");
    let number = desk.sends(&lead, "c1", &example()).await?;
    done(desk.accepts(tap(), number).await?.unwrap());
    Ok(())
}
