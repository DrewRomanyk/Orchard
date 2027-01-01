// Guards rights, tap, data: a wait never lets a step start too early, and what was approved starts once
// Runs with: slow data, start
// In Orchard: yes
//! What a step waits for is kept, said once, and never lets it start too early. Each case runs over
//! real connections to one SQLite file. The repository, the flag service and workers are stand-ins.

mod cuts;
#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use std::{collections::BTreeMap, os::unix::process::ExitStatusExt, path::Path};

use cuts::{Cuts, cut_short};
use desk::*;
use orchard_core::{
    AccountKind, Budget, RunFor,
    handoff::Blocked,
    phase::{Blocker, Status},
    point::{NotTheirs, Point, Reading, Source, Stage},
    wait::{Refused, Step, Wait},
};
use orchard_store::{
    Asks, ByItself, Choice, CouldWait, Ending, GoesOn, GoesOnView, Impossible, LeadSaid, LeadShown,
    LeadStarted, List, NO_RESET, NewWait, Order, PauseShown, Plan, Planned, Progress, Proposed,
    Receiver, Refusal, Report, Rest, Role, Saving, Says, Speaker, StartsByItself, StartsShown,
    Store, Taken, TalkShown, TalkState, Tapped, TaskSummary, Undoes, WaitView, Word, Worker,
};
use serde_json::Value;
use sqlx::{ConnectOptions, Connection, Result, sqlite::SqliteConnectOptions};

/// A list reads much less of each task than its page does, and says the same.
#[tokio::test]
async fn a_list_says_what_was_waited_for_and_who_worked_last() -> Result<()> {
    let desk = Desk::open().await?;
    let (older, open) = (desk.ready("Older").await?, desk.ready("Open").await?);
    let task = desk.ready("Update now").await?;
    let later = NewWait {
        step: Step::Merging,
        ..until(&older, Point::Done)
    };
    let waits = [on(&older), later, on(&open)];
    done(desk.set(&task, None, &waits).await?.unwrap());
    let line = async |id: &str| -> Result<_> {
        let mut all = desk.store.task_lines("home", None).await?;
        for one in &all {
            let whole = desk.store.task("home", &one.id).await?.unwrap();
            assert_eq!(*one, whole.summary.line());
        }
        all.retain(|one| one.id == id);
        Ok(all.remove(0))
    };
    let before = line(&task).await?;
    assert_eq!((before.followed.len(), before.waits.len()), (0, 3));
    assert_eq!(line(&older).await?.agent, None);

    desk.accept_all(&older).await?;
    desk.merged(&older, true).await?;
    let after = line(&task).await?;
    assert_eq!(after.followed, [&*older], "once, for two points");
    assert!(after.waits.iter().all(|(on, ..)| *on == open));
    assert_eq!(line(&older).await?.agent.as_deref(), Some("codex"));
    Ok(())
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
    // Each wait by itself, and nothing about what is there already.
    let each = desk.plan(&update).await?.waits.into_iter();
    let each: Vec<_> = each.map(|wait| wait.says).collect();
    assert_eq!(each, [says, None]);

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
    let ahead = async || -> Result<bool> {
        let view = desk.store.task("home", &update).await?.unwrap();
        Ok(view.phases[0].went_ahead)
    };
    assert!(!ahead().await?);
    done(desk.say(&older, Point::Merged, false).await?.unwrap());
    assert!(ahead().await?);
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

/// The day that Orchard learns to look, everything that was merged long ago is there at once.
#[tokio::test]
async fn the_first_look_tells_of_old_merges_in_one_line() -> Result<()> {
    let desk = Desk::open().await?;
    // A new project has nothing from before.
    assert!(desk.store.has_looked("home", &desk.project).await?);
    sqlx::query("DELETE FROM first_looks")
        .execute(&desk.raw)
        .await?;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    let (c, waiter) = (desk.ready("C").await?, desk.ready("Waiter").await?);
    done(desk.set(&waiter, None, &[on(&a)]).await?.unwrap());
    for task in [&a, &b, &c] {
        desk.accept_all(task).await?;
    }
    let mut seen = 0;
    desk.news(&mut seen).await?;
    let store = &desk.store;
    let accepted = store.accepted_commits("home", &desk.project).await?;
    let tasks: Vec<_> = accepted.iter().map(|one| one.task.clone()).collect();
    assert_eq!(tasks, [a.clone(), b.clone(), c.clone()]);
    assert!(!store.has_looked("home", &desk.project).await?);
    for one in &accepted[..2] {
        let report = Report {
            first: true,
            ..repository(&one.task, &one.result, true)
        };
        assert_eq!(store.report(report).await?, Taken::New);
    }
    store
        .end_first_look("home", &desk.project, &tasks[..2])
        .await?;
    store
        .end_first_look("home", &desk.project, &tasks[..2])
        .await?;
    let expected = [
        "Nothing holds Implement of “Waiter” back any more.",
        "Orchard looked at main of Orchard for the first time. 2 accepted tasks are merged already.",
    ];
    assert_eq!(desk.news(&mut seen).await?, expected);
    assert_eq!(desk.plan(&a).await?.stage, Stage::Done);
    // From here on each one is news.
    assert!(store.has_looked("home", &desk.project).await?);
    desk.merged(&c, true).await?;
    assert_eq!(desk.news(&mut seen).await?, ["“C” is merged."]);
    Ok(())
}

/// The Host reads the repository again after every start. That is one write for all of them, and only
/// what changed is more than that.
#[tokio::test]
async fn reading_the_same_again_moves_no_task_and_says_nothing() -> Result<()> {
    let mut desk = Desk::open().await?;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    let (c, waiter) = (desk.ready("C").await?, desk.ready("Waiter").await?);
    done(desk.set(&waiter, None, &[on(&a)]).await?.unwrap());
    let mut results = Vec::new();
    for task in [&a, &b, &c] {
        results.push(desk.accept_all(task).await?);
    }
    desk.merged(&a, true).await?;
    desk.merged(&b, true).await?;
    let times = "UPDATE changes SET at='2026-01-01' WHERE task<>''";
    sqlx::query(times).execute(&desk.raw).await?;
    desk.restart().await?;
    assert_eq!(
        desk.phases(&waiter).await?[0].1,
        Status::Blocked(Blocker::OtherTask)
    );
    let mut seen = 0;
    desk.news(&mut seen).await?;
    let cursor = desk.store.changes("home", None).await?.cursor;

    // A as before, B not any more, and C was never merged.
    let says = [(&a, true), (&b, false), (&c, false)];
    let reports = says.iter().zip(&results);
    let reports = reports.map(|((task, reached), result)| repository(task, result, *reached));
    let others = desk.store.read_again(reports.collect()).await?;
    let others: Vec<_> = others.iter().map(|one| one.task).collect();
    assert_eq!(others, [&*b]);
    assert_eq!(desk.phases(&waiter).await?[0].1, Status::Ready);
    assert_eq!(desk.news(&mut seen).await?, Vec::<String>::new());
    let mut told = desk.store.changes("home", Some(cursor)).await?.tasks;
    told.sort();
    let mut both = [a.clone(), waiter.clone()];
    both.sort();
    assert_eq!(told, both, "the pages hear of it");
    for task in desk.store.task_lines("home", None).await? {
        assert_eq!(task.updated_at, "2026-01-01", "{}", task.title);
    }
    Ok(())
}

/// After a squash nobody sees the commit, and the owner says that it is merged.
#[tokio::test]
async fn a_merge_that_only_the_owner_knows_is_marked_for_whoever_builds_on_it() -> Result<()> {
    let desk = Desk::open().await?;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    let waits = [on(&a), until(&a, Point::Accepted)];
    done(desk.set(&b, None, &waits[..1]).await?.unwrap());
    let marked = async || -> Result<bool> { Ok(desk.plan(&b).await?.waits[0].not_in_base) };
    desk.accept_all(&a).await?;
    assert!(!marked().await?, "it is not merged at all");
    done(desk.say(&a, Point::Merged, true).await?.unwrap());
    assert!(marked().await?);
    done(desk.set(&b, None, &waits[1..]).await?.unwrap());
    assert!(!marked().await?, "nobody has to merge that");
    done(desk.set(&b, None, &waits[..1]).await?.unwrap());
    assert!(marked().await?);
    desk.merged(&a, true).await?;
    assert!(!marked().await?);

    // Of several changes the branch needs every one.
    let c = desk.ready("C").await?;
    desk.another_change(&c).await?;
    let mut results = vec![];
    for position in 0..6 {
        results.push(desk.accept(&c, position).await?);
    }
    done(desk.set(&b, None, &[on(&c)]).await?.unwrap());
    desk.store.report(repository(&c, &results[5], true)).await?;
    let newest = desk.plan(&c).await?.words;
    let says = Says {
        result: Some(&results[2]),
        flag: None,
        newest: newest.iter().map(|word| word.at).max().unwrap_or(0),
        point: Point::Merged,
        reached: true,
        note: "",
    };
    done(desk.store.say(tap(), &c, says).await?.unwrap());
    assert!(marked().await?);
    desk.store.report(repository(&c, &results[2], true)).await?;
    assert!(!marked().await?);
    Ok(())
}

/// Such as a command that only reads, or a second Host that finds the first one and ends.
/// Two tasks from one list, and nobody taps in between except to accept.
#[tokio::test]
async fn what_the_owner_approved_starts_by_itself_and_only_once() -> Result<()> {
    let desk = Desk::open().await?;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    done(desk.set(&b, None, &[on(&a)]).await?.unwrap());
    done(desk.by_itself(&a, &[0, 1, 2]).await?);
    done(desk.by_itself(&b, &[0]).await?);
    let says = async |task: &str| -> Result<Option<String>> {
        Ok(desk.plan(task).await?.starts.map(|one| one.says))
    };
    let words = "Implement starts by itself with Codex once “A” is merged.";
    assert_eq!(says(&b).await?.as_deref(), Some(words));
    for name in PHASES {
        let mut started = desk.start_approved().await?;
        let (phase, handed) = started.pop().unwrap();
        assert_eq!((&*phase, started.len()), (name, 0));
        assert!(desk.start_approved().await?.is_empty(), "it runs already");
        desk.finish(&handed).await?;
    }
    assert_eq!(says(&a).await?, None, "all of it has started");
    assert!(
        desk.start_approved().await?.is_empty(),
        "nobody saw a merge"
    );
    desk.merged(&a, true).await?;
    let (phase, handed) = desk.start_approved().await?.pop().unwrap();
    assert_eq!(phase, "Implement");

    // It ended badly. That was the one start.
    desk.store.fence(&handed.worker).await?;
    desk.store.confirm_stopped(&handed.worker).await?;
    assert!(desk.start_approved().await?.is_empty());
    assert_eq!(
        desk.by_itself(&b, &[0]).await?,
        Tapped::Refused(Refusal::Outdated),
        "a phase that had a worker needs the owner"
    );
    Ok(())
}

/// Most tools do not say when their limit is over. It holds all the same, for an hour.
#[tokio::test]
async fn nothing_starts_by_itself_on_an_account_at_its_limit() -> Result<()> {
    let desk = Desk::open().await?;
    let (runs, next) = (desk.ready("Runs").await?, desk.ready("Next").await?);
    done(desk.by_itself(&next, &[0]).await?);
    let worker = done(desk.start(&runs, 0).await?).worker;
    desk.store.lease(&worker, order().policy).await?;
    let before = desk.store.to_start("home").await?;
    assert!(!before[0].limited);
    let limit = Some(NO_RESET);
    desk.store
        .end_run(&worker, Ending::Failed, "Limit.", limit)
        .await?;
    desk.store.confirm_stopped(&worker).await?;
    let one = desk.store.to_start("home").await?.remove(0);
    assert_eq!((&one.task, one.limited), (&next, true));
    // Also for a Host that asked before the limit was known.
    let late = desk
        .store
        .start_approved("home", &one.phase, "base", order(), Some("drew"));
    let no = Refusal::Handoff(Blocked::Denied);
    assert_eq!(late.await?.unwrap_err(), no);
    let hour = "UPDATE runs SET ended_at='2026-01-01T00:00:00Z'";
    sqlx::query(hour).execute(&desk.raw).await?;
    assert_eq!(desk.start_approved().await?.len(), 1);
    Ok(())
}

/// “Answer and continue” is the right to exactly one run, of what was on screen.
#[tokio::test]
async fn a_change_ends_what_an_answer_lets_go_on() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let goes_on = async |task: &str| -> Result<Option<GoesOnView>> {
        Ok(desk.plan(task).await?.goes_on.pop().map(|(_, one)| one))
    };
    let mut tasks = Vec::new();
    for title in [
        "Taken back",
        "Dropped",
        "Design",
        "Waits",
        "Reopened",
        "Another worker",
        "Another person",
        "Stays",
    ] {
        let task = desk.ready(title).await?;
        // Reopening an earlier phase leaves nothing of the later one.
        let position = usize::from(title == "Reopened");
        if position == 1 {
            desk.accept(&task, 0).await?;
        }
        let worker = done(desk.start(&task, position).await?).worker;
        store.runs_for(&worker, "drew").await?;
        let question = desk.asks(&worker).await?;
        let version = 1;
        let choice = Choice {
            request: &question,
            version,
            publication: 1,
            wording: 1,
            response: None,
            note: "There.",
        };
        let receiver = Receiver {
            generation: 1,
            working: false,
            outdates: None,
        };
        let from = desk.starts_from().await?;
        let on = |account, asks, plan| GoesOn {
            account,
            asks,
            plan,
            newest: 1,
            pause: PauseShown::default(),
            without: None,
            starts_from: &from,
        };
        let high = Asks {
            model: None,
            effort: Some("high".into()),
        };
        // Never with anything else than what stood there. Then nothing is recorded either.
        for wrong in [
            on("other", &Asks::NOTHING, 0),
            on("codex", &high, 0),
            on("codex", &Asks::NOTHING, 7),
            GoesOn {
                newest: 2,
                ..on("codex", &Asks::NOTHING, 0)
            },
            GoesOn {
                pause: PauseShown { number: 1, pace: 0 },
                ..on("codex", &Asks::NOTHING, 0)
            },
            // Such as a page that never read the project.
            GoesOn {
                starts_from: "",
                ..on("codex", &Asks::NOTHING, 0)
            },
        ] {
            let late = store
                .answer_and_go_on(tap(), &[choice], receiver, wrong)
                .await?;
            assert_eq!(late, Tapped::Refused(Refusal::Outdated), "{wrong:?}");
        }
        let on = on("codex", &Asks::NOTHING, 0);
        let same = named(title);
        done(
            store
                .answer_and_go_on(same, &[choice], receiver, on)
                .await?,
        );
        let again = store
            .answer_and_go_on(same, &[choice], receiver, on)
            .await?;
        assert_eq!(again, Tapped::Repeat(question.clone()));
        let number = goes_on(&task).await?.unwrap().number;
        let phase = desk.phases(&task).await?.remove(position).0;
        tasks.push((task, number, phase));
    }
    assert_eq!(store.to_start("home").await?.len(), 8);
    let [
        back,
        dropped,
        design,
        waits,
        reopened,
        worker,
        person,
        stays,
    ] = &tasks[..]
    else {
        unreachable!()
    };
    let late = store.ask_first(tap(), &back.0, back.1 + 100).await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));
    done(store.ask_first(tap(), &back.0, back.1).await?);
    desk.drop(&dropped.0).await?;
    desk.take_up(&dropped.0).await?;
    done(store.revise(tap(), &design.0, "Another", 1).await?);
    done(desk.set(&waits.0, Some("flag"), &[]).await?.unwrap());
    let result = desk.phases(&reopened.0).await?.remove(0).3.unwrap();
    let view = store.task("home", &reopened.0).await?.unwrap();
    let save = view.phases[1].save.as_ref().unwrap().number;
    let undoes = Undoes {
        publication: 1,
        saves: &[(reopened.2.clone(), save)],
        ..Undoes::default()
    };
    done(store.reopen(tap(), &result, undoes, "Again").await?);
    // The owner did not wait for it.
    let run = done(desk.start(&worker.0, 0).await?).worker;
    assert_eq!(goes_on(&worker.0).await?, None, "used up");
    store.fence(&run).await?;
    store.confirm_stopped(&run).await?;
    let start = async |(task, _, phase): &(String, i64, String), who| {
        let plan = desk.plan(task).await?.version;
        let order = Order { plan, ..order() };
        store.start_approved("home", phase, "", order, who).await
    };
    let ask = Refusal::Handoff(Blocked::AskOwner);
    assert_eq!(
        start(person, Some("somebody else")).await?.unwrap_err(),
        ask
    );

    let left = store.to_start("home").await?;
    let left: Vec<_> = left.iter().map(|one| &one.task).collect();
    assert_eq!(left, [&stays.0]);
    for one in [back, dropped, design, waits, reopened, worker, person] {
        assert_eq!(start(one, Some("drew")).await?.unwrap_err(), ask);
    }
    for one in [back, dropped, design, waits, person] {
        assert!(goes_on(&one.0).await?.unwrap().ended.is_some());
    }
    assert_eq!(
        start(stays, Some("drew")).await?.unwrap().worker.generation,
        2
    );
    assert_eq!(start(stays, Some("drew")).await?.unwrap_err(), ask, "once");
    assert!(store.to_start("home").await?.is_empty());
    Ok(())
}

/// Nobody recorded whom the run worked for that asked, as in every run from before number 52. If the way
/// there names somebody now, that can be another payer. So the answer counts, and nothing goes on.
#[tokio::test]
async fn an_answer_to_a_run_for_nobody_known_lets_nothing_go_on() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let task = desk.ready("A").await?;
    let worker = done(desk.start(&task, 0).await?).worker;
    let question = desk.asks(&worker).await?;
    let choice = Choice {
        request: &question,
        version: 1,
        publication: 1,
        wording: 1,
        response: None,
        note: "There.",
    };
    let receiver = Receiver {
        generation: 1,
        working: false,
        outdates: None,
    };
    let from = desk.starts_from().await?;
    let on = GoesOn {
        account: "codex",
        asks: &Asks::NOTHING,
        plan: 0,
        newest: 1,
        pause: PauseShown::default(),
        without: None,
        starts_from: &from,
    };
    done(
        store
            .answer_and_go_on(tap(), &[choice], receiver, on)
            .await?,
    );
    let who = Some("another gateway");
    let start = store.start_approved("home", &worker.phase, "", order(), who);
    let ask = Refusal::Handoff(Blocked::AskOwner);
    assert_eq!(start.await?.unwrap_err(), ask);
    let answered = store.request("home", &question).await?.unwrap();
    assert!(answered.decision.is_some(), "the answer is kept");
    Ok(())
}

/// The owner sees that its worker ended, and still continues it with a tap of its own.
#[tokio::test]
async fn an_approval_names_no_phase_that_had_a_worker() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let task = desk.ready("Alarms").await?;
    let worker = done(desk.start(&task, 0).await?).worker;
    store.fence(&worker).await?;
    store.confirm_stopped(&worker).await?;
    let from = desk.starts_from().await?;
    let approve = async |at: usize, ran: i64| {
        let phase = &desk.phases(&task).await?[at];
        assert_eq!(phase.2, ran);
        let plan = desk.plan(&task).await?;
        // Everything is as the page shows it.
        let starts = StartsByItself {
            starts: ByItself {
                agents: &[],
                account: "codex",
                phases: &[(phase.0.clone(), ran)],
                policy: order().policy,
                signed_in: Some("drew"),
                before: plan.starts_shown,
                asks: &Asks::NOTHING,
                pause: desk.sees(&task).await?,
                keep: false,
                starts_from: &from,
                tries: 0,
                checks_accept: None,
                request_checks: false,
            },
            publication: 1,
            newest: 1,
            plan: plan.version,
        };
        store.start_by_itself(tap(), &task, starts).await
    };
    let ended = approve(0, 1).await?;
    assert_eq!(ended, Tapped::Refused(Refusal::Outdated));
    done(approve(1, 0).await?);
    assert!(store.to_start("home").await?.is_empty());
    Ok(())
}

/// Whatever changes, the owner is asked again and reads why.
#[tokio::test]
async fn a_change_ends_what_would_start_by_itself() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let claude = AccountKind::Claude;
    store
        .save_account("home", "other", "Claude", claude)
        .await?;
    let first = desk.ready("First").await?;
    desk.accept_all(&first).await?;
    desk.merged(&first, true).await?;
    let mut tasks = Vec::new();
    for title in [
        "Taken back",
        "Dropped",
        "Design",
        "Waits",
        "Account",
        "Stays",
    ] {
        let task = desk.ready(title).await?;
        let positions: &[usize] = if title == "Account" { &[0, 1] } else { &[0] };
        let number = done(desk.by_itself(&task, positions).await?);
        tasks.push((task, number));
    }
    assert_eq!(store.to_start("home").await?.len(), 6);

    let [taken_back, dropped, design, waits, account, stays] = &tasks[..] else {
        unreachable!()
    };
    let old = store
        .ask_first(tap(), &taken_back.0, taken_back.1 + 100)
        .await?;
    assert_eq!(old, Tapped::Refused(Refusal::Outdated));
    done(store.ask_first(tap(), &taken_back.0, taken_back.1).await?);
    desk.drop(&dropped.0).await?;
    desk.take_up(&dropped.0).await?;
    done(store.revise(tap(), &design.0, "Another", 1).await?);
    // Also a wait that is over already.
    done(desk.set(&waits.0, None, &[on(&first)]).await?.unwrap());
    let phase = desk.phases(&account.0).await?.remove(0).0;
    let elsewhere = Order {
        account: "other",
        ..order()
    };
    done(
        store
            .start(tap(), &phase, "base", &[], &[], elsewhere)
            .await?,
    );

    let left = store.to_start("home").await?;
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].task, stays.0);
    let why = [
        (taken_back, "you took that back"),
        (dropped, "it was dropped"),
        (design, "its brief changed"),
        (waits, "its flag or what it waits for changed"),
        (
            account,
            "Implement stopped automatic starts. The Codex account changed.",
        ),
    ];
    for ((task, _), why) in why {
        let starts = desk.plan(task).await?.starts.unwrap();
        let says = if task == &account.0 {
            why.to_owned()
        } else {
            format!("It does not start by itself any more, because {why}.")
        };
        assert_eq!((starts.ended.is_some(), starts.says), (true, says));
        // A Host that had asked a moment before gets nothing either.
        let phase = desk.phases(task).await?.remove(0).0;
        let plan = desk.plan(task).await?.version;
        let order = Order { plan, ..order() };
        let late = store
            .start_approved("home", &phase, "base", order, Some("drew"))
            .await?;
        assert_eq!(late.unwrap_err(), Refusal::Handoff(Blocked::AskOwner));
    }

    // Two pages showed that nothing starts by itself. The tap of one comes after the other one
    // was taken back, and it brings nothing back.
    let none = StartsShown::default();
    let held = StartsShown {
        number: taken_back.1,
        holds: true,
    };
    for before in [none, held] {
        let late = desk.by_itself_after(&taken_back.0, &[0], before).await?;
        assert_eq!(late, Tapped::Refused(Refusal::Outdated), "{before:?}");
    }
    // Nor does a late tap take back a newer one.
    let newer = done(desk.by_itself(&taken_back.0, &[0]).await?);
    let late = store.ask_first(tap(), &taken_back.0, taken_back.1).await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));
    done(store.ask_first(tap(), &taken_back.0, newer).await?);

    // Nor does anything start on another account, or on one without a decision about money.
    let phase = &left[0].phase;
    let late = store
        .start_approved("home", phase, "base", elsewhere, Some("drew"))
        .await?;
    assert_eq!(late.unwrap_err(), Refusal::Handoff(Blocked::AskOwner));
    let mut order = order();
    order.policy.budget = Budget::NotSet;
    let late = store
        .start_approved("home", phase, "base", order, Some("drew"))
        .await?;
    assert_eq!(late.unwrap_err(), Refusal::Handoff(Blocked::Denied));
    assert_eq!(desk.start_approved().await?.len(), 1);

    // The owner says it again, and that counts.
    let plan = desk.plan(&waits.0).await?.version;
    assert!(plan > 0);
    done(desk.by_itself(&waits.0, &[0]).await?);
    assert_eq!(desk.start_approved().await?.len(), 1);
    Ok(())
}

#[tokio::test]
async fn another_program_that_opens_the_data_changes_nothing() -> Result<()> {
    let desk = Desk::open().await?;
    let (older, update) = (desk.ready("A").await?, desk.ready("B").await?);
    done(desk.set(&update, None, &[on(&older)]).await?.unwrap());
    desk.accept_all(&older).await?;
    desk.merged(&older, true).await?;
    let before = desk.store.plans("home").await?;
    Store::open(&desk.file).await?.close().await;
    assert_eq!(desk.store.plans("home").await?, before);
    assert_eq!(desk.phases(&update).await?[0].1, Status::Ready);
    Ok(())
}

/// A Lead hears what happened since its last finished run. A run that dies heard nothing.
#[tokio::test]
async fn news_is_told_to_the_lead_once_and_never_starts_it() -> Result<()> {
    let mut desk = Desk::open().await?;
    // The same happens in another project.
    let own = desk.project;
    desk.project = new_project(&desk.store).await?;
    desk.accept_all(&desk.ready("Elsewhere").await?).await?;
    desk.project = own;
    let mut read = 0;
    assert!(!desk.news(&mut read).await?.is_empty());

    let store = &desk.store;
    done(store.set_balanced(tap(), "codex", true, false).await?);
    let lead = store.set_lead(tap(), &desk.project, Some("codex"), true, None, None);
    done(lead.await?);
    let asks = desk.ready("Asks").await?;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    done(desk.set(&b, None, &[on(&a)]).await?.unwrap());
    desk.accept_all(&a).await?;
    desk.merged(&a, true).await?;
    let order = order();
    let start = || store.start_lead("home", &desk.project, "base", order.policy, order.reach);
    assert_eq!(start().await?, LeadStarted::NothingWaits);

    let news = async |lead: &Worker, limit| -> Result<(Vec<String>, i64)> {
        let (news, left_out) = store.news_for_lead(lead, limit).await?.expect("it runs");
        Ok((news.into_iter().map(|one| one.says).collect(), left_out))
    };
    let all = desk.news(&mut read).await?;
    let last = all.last().unwrap();
    assert_eq!(last, "“A” is merged. That frees Implement of “B”.");
    assert!(all.len() > 1);
    let question = desk.ask(&asks).await?;
    let LeadStarted::New(first) = start().await? else {
        panic!("no Lead")
    };
    store.lease(&first.worker, order.policy).await?;
    let older = all.len() as i64 - 1;
    assert_eq!(news(&first.worker, 1).await?, (vec![last.clone()], older));
    assert_eq!(news(&first.worker, 30).await?, (all.clone(), 0), "again");
    store.end_run(&first.worker, Ending::Lost, "", None).await?;
    store.confirm_stopped(&first.worker).await?;
    assert_eq!(store.news_for_lead(&first.worker, 30).await?, None);

    // The owner has the question now and asks the Lead again.
    let ask = async |generation| -> Result<Worker> {
        let version = store.request("home", &question).await?.unwrap().version;
        let shown = LeadShown {
            generation,
            ..LeadShown::default()
        };
        let asked = store.ask_lead(tap(), &question, version, shown, "base", order);
        let run = done(asked.await?).expect("a new run").worker;
        store.lease(&run, order.policy).await?;
        Ok(run)
    };
    let second = ask(1).await?;
    assert_eq!(news(&second, 30).await?, (all, 0), "the first one died");
    desk.merged(&a, false).await?;
    let saving = Saving {
        after: 0,
        files: "notes",
        note: "",
        handled: &[],
    };
    let saved = store.finish_lead(&second, saving).await?;
    assert_eq!(saved, Progress::Saved(1));
    store.confirm_stopped(&second).await?;

    // What came after its last look is for the next one.
    let undone = "“A” is not merged any more. Implement of “B” waits again.";
    assert_eq!(news(&ask(2).await?, 30).await?, (vec![undone.into()], 0));
    Ok(())
}

/// The owner's tap starts the Lead, also on a Claude plan. A message that is left over starts nothing,
/// and what both wrote outlives every run.
#[tokio::test]
async fn the_owner_and_the_lead_write_to_each_other_across_its_runs() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let project = &desk.project;
    let claude = AccountKind::Claude;
    store
        .save_account("home", "claude", "Claude", claude)
        .await?;
    let budget = store.set_budget(tap(), "claude", Budget::NoLimit, Budget::NotSet);
    done(budget.await?);
    let mut order = Order {
        account: "claude",
        reach: orchard_store::Reach::OwnLogins,
        ..order()
    };
    order.policy.route = claude.route();
    order.policy.balanced = false;
    let write = |tap, says: Option<&'static str>, shown| {
        let says = says.map(Word::from);
        store.write_to_lead(tap, project, says, shown, "base", order)
    };
    let nothing = TalkShown::default();
    let no_lead = write(tap(), Some("Hello?"), nothing).await?;
    assert_eq!(no_lead, Tapped::Refused(Refusal::NoLead));
    done(
        store
            .set_lead(tap(), project, Some("claude"), false, None, None)
            .await?,
    );

    // Only what was on screen, and never without a word.
    let old = TalkShown {
        newest: 1,
        ..nothing
    };
    let refused = write(tap(), Some("Yes, do that."), old).await?;
    assert_eq!(refused, Tapped::Refused(Refusal::Outdated));
    let other = Order {
        account: "codex",
        ..order
    };
    let refused = store.write_to_lead(tap(), project, Some("Hm".into()), nothing, "base", other);
    assert_eq!(refused.await?, Tapped::Refused(Refusal::Outdated));
    let refused = write(tap(), Some("  "), nothing).await?;
    assert_eq!(refused, Tapped::Refused(Refusal::NoteNeeded));

    let first = write(named("w1"), Some("What is left?"), nothing).await?;
    let first = done(first).expect("a new run").worker;
    let again = write(named("w1"), Some("What is left?"), nothing).await?;
    assert_eq!(again, Tapped::Repeat(project.clone()));

    let talk = async || -> Result<Vec<(String, Option<TalkState>)>> {
        let talk = store.talk_before("home", project, None, 9).await?;
        Ok(talk.into_iter().map(|one| (one.says, one.state)).collect())
    };
    let is = |says: &str, state| (says.to_owned(), state);
    let has = Some(TalkState::WithLead);
    let waits = Some(TalkState::Waits);
    let answered = Some(TalkState::Answered);
    assert_eq!(talk().await?, [is("What is left?", waits)], "not read yet");
    let unread = store.reply_to_owner(&first, "c0", 2, "Hello.").await?;
    assert_eq!(unread, LeadSaid::NotAsked);
    let saving = |after| Saving {
        after,
        files: "notes",
        note: "",
        handled: &[],
    };
    let silent = store.finish_lead(&first, saving(0)).await?;
    assert_eq!(silent, Progress::OwnerWaits, "it did not even look");
    store.talk_for_lead(&first, 9).await?.unwrap();
    assert_eq!(talk().await?, [is("What is left?", has)]);
    let silent = store.finish_lead(&first, saving(0)).await?;
    assert_eq!(silent, Progress::OwnerWaits);
    let said = store.reply_to_owner(&first, "c1", 1, "Two tasks.").await?;
    assert_eq!(said, LeadSaid::Kept(2));
    let said = store.reply_to_owner(&first, "c1", 1, "Two tasks.").await?;
    assert_eq!(said, LeadSaid::Kept(2), "the same call again");

    // It is at work, so nothing starts. What it writes before it looks again does not answer this.
    let shown = |generation, working, newest| TalkShown {
        generation,
        working,
        newest,
        mark: 0,
    };
    assert_eq!(
        done(write(tap(), Some("Which?"), shown(1, true, 2)).await?),
        None
    );
    let before = [is("What is left?", answered), is("Two tasks.", None)];
    assert_eq!(
        talk().await?,
        [&before[..], &[is("Which?", waits)]].concat()
    );
    let unread = store.reply_to_owner(&first, "c0", 3, "Both.").await?;
    assert_eq!(unread, LeadSaid::NotAsked, "it never got that one");
    let more = store.reply_to_owner(&first, "c2", 1, "Both small.").await?;
    assert_eq!(more, LeadSaid::Kept(4));
    assert_eq!(talk().await?[2], is("Which?", waits));
    // Orchard sent it, and nobody knows whether it arrived. The Lead still answers the first one.
    store.talk_for_lead(&first, 9).await?.unwrap();
    assert_eq!(talk().await?[2], is("Which?", has));
    let more = store
        .reply_to_owner(&first, "c3", 1, "One is urgent.")
        .await?;
    assert_eq!(more, LeadSaid::Kept(5));
    assert_eq!(talk().await?[2], is("Which?", has));
    let silent = store.finish_lead(&first, saving(0)).await?;
    assert_eq!(silent, Progress::OwnerWaits);

    // It dies, and only a tap starts one again. The owner reads that once a tap can.
    let none: Vec<(String, String)> = vec![];
    assert_eq!(store.leads_to_start("home").await?, none, "at work");
    let lost = store.end_run(&first, Ending::Lost, "", None);
    lost.await?;
    assert_eq!(store.leads_to_start("home").await?, none, "still stops");
    store.confirm_stopped(&first).await?;
    let waiting = store.leads_to_start("home").await?;
    let projects: Vec<_> = waiting.iter().map(|(project, _)| project).collect();
    assert_eq!(projects, [project]);
    let start = store.start_lead("home", project, "base", order.policy, order.reach);
    assert_eq!(start.await?, LeadStarted::NothingWaits);
    let second = write(tap(), None, shown(1, false, 5)).await?;
    let second = done(second).unwrap().worker;
    let read = store.talk_for_lead(&second, 1).await?.unwrap();
    assert_eq!(
        (read.lines.len(), read.left_out, read.more),
        (2, 3, 0),
        "the last one and the one without an answer"
    );
    assert_eq!(talk().await?[2], is("Which?", has));

    // A question that was with it for too long goes to the owner, who still gets their answer.
    let question = desk.ask(&desk.ready("Asks too").await?).await?;
    let on_screen = LeadShown {
        generation: 2,
        working: true,
        ..LeadShown::default()
    };
    done(
        store
            .ask_lead(tap(), &question, 1, on_screen, "base", order)
            .await?,
    );
    store.lease(&second, order.policy).await?;
    sqlx::query("UPDATE requests SET lead_deadline=unixepoch()-1")
        .execute(&desk.raw)
        .await?;
    let said = store
        .reply_to_owner(&second, "c1", 3, "Both alarms.")
        .await?;
    assert_eq!(said, LeadSaid::Kept(6));
    let question = store.request("home", &question).await?.unwrap();
    assert!(!question.with_lead);
    let all = [
        is("Which?", answered),
        is("Both small.", None),
        is("One is urgent.", None),
        is("Both alarms.", None),
    ];
    assert_eq!(talk().await?, [&before[..], &all].concat());
    Ok(())
}

/// A Lead can fail to answer for ever. After its last word it may stop, and the message stays. It
/// starts nothing, although this Lead may start by itself for a question.
#[tokio::test]
async fn a_lead_that_wrote_all_it_may_can_finish() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    done(store.set_balanced(tap(), "codex", true, false).await?);
    let lead = store.set_lead(tap(), &desk.project, Some("codex"), true, None, None);
    done(lead.await?);
    let write = async |says, shown| {
        store
            .write_to_lead(
                tap(),
                &desk.project,
                Some(Word::from(says)),
                shown,
                "base",
                order(),
            )
            .await
    };
    let lead = done(write("What is left?", TalkShown::default()).await?);
    let lead = lead.unwrap().worker;
    store.talk_for_lead(&lead, 9).await?;
    for n in 0..10 {
        let said = store
            .reply_to_owner(&lead, &format!("c{n}"), 1, "More.")
            .await;
        assert_eq!(said?, LeadSaid::Kept(n + 2));
    }
    let shown = TalkShown {
        generation: 1,
        working: true,
        newest: 11,
        mark: 0,
    };
    assert_eq!(done(write("And now?", shown).await?), None);
    store.talk_for_lead(&lead, 9).await?;
    let said = store.reply_to_owner(&lead, "c10", 12, "More.").await?;
    assert_eq!(said, LeadSaid::TooMany);
    let saving = Saving {
        after: 0,
        files: "notes",
        note: "",
        handled: &[],
    };
    let ended = store.finish_lead(&lead, saving).await?;
    assert_eq!(ended, Progress::Saved(1));
    let talk = store.talk_before("home", &desk.project, None, 1).await?;
    assert_eq!(talk.last().unwrap().state, Some(TalkState::Waits));
    store.confirm_stopped(&lead).await?;
    let order = order();
    let start = store.start_lead("home", &desk.project, "base", order.policy, order.reach);
    assert_eq!(start.await?, LeadStarted::NothingWaits);
    Ok(())
}

/// However much waits, a Lead can read all of it, the oldest first.
#[tokio::test]
async fn a_pile_of_messages_is_read_in_parts() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    done(store.set_balanced(tap(), "codex", true, false).await?);
    let lead = store.set_lead(tap(), &desk.project, Some("codex"), false, None, None);
    done(lead.await?);
    let mut lead = None;
    for n in 0..25 {
        let shown = TalkShown {
            generation: n.min(1),
            working: n > 0,
            newest: n,
            mark: 0,
        };
        let says = (n + 1).to_string();
        let write = store.write_to_lead(
            tap(),
            &desk.project,
            Some((&*says).into()),
            shown,
            "base",
            order(),
        );
        lead = done(write.await?).or(lead);
    }
    let lead = lead.unwrap().worker;
    let read = async || -> Result<(Vec<i64>, i64, i64)> {
        let read = store.talk_for_lead(&lead, 3).await?.unwrap();
        let numbers = read.lines.iter().map(|line| line.seq).collect();
        Ok((numbers, read.left_out, read.more))
    };
    assert_eq!(read().await?, ((1..=20).collect(), 0, 5));
    let said = store.reply_to_owner(&lead, "c", 20, "So far.").await?;
    assert_eq!(said, LeadSaid::Kept(26));
    assert_eq!(read().await?, ((21..=26).collect(), 20, 0));
    Ok(())
}

/// The owner's messages, as a Lead reads them, and the lines across them.
async fn read_as(desk: &Desk, lead: &Worker) -> Result<(Vec<String>, i64)> {
    let read = desk.store.talk_for_lead(lead, 20).await?.unwrap();
    let says = read.lines.into_iter().map(|line| line.says).collect();
    Ok((says, read.left_out))
}

/// The next Lead gets nothing of what stands above the line, except what still has no answer. The
/// owner keeps all of it. Nothing starts, and one at work is stopped only if the owner saw it there.
#[tokio::test]
async fn the_owner_lets_the_lead_begin_anew() -> Result<()> {
    let desk = Desk::open().await?;
    let (store, project) = (&desk.store, &desk.project);
    done(store.set_balanced(tap(), "codex", true, false).await?);
    let nothing = TalkShown::default();
    let refused = store.refresh_lead(tap(), project, nothing).await?;
    assert_eq!(refused, Tapped::Refused(Refusal::NoLead));
    let lead = store.set_lead(tap(), project, Some("codex"), true, None, None);
    done(lead.await?);
    let refused = store.refresh_lead(tap(), project, nothing).await?;
    assert_eq!(refused, Tapped::Refused(Refusal::Outdated), "no word yet");

    let write = async |says: &'static str, shown| {
        let wrote = store.write_to_lead(tap(), project, Some(says.into()), shown, "base", order());
        wrote.await
    };
    let starts = async || {
        let order = order();
        let start = store.start_lead("home", project, "base", order.policy, order.reach);
        start.await
    };
    let newest = async || -> Result<(i64, Vec<orchard_store::Mark>)> {
        let last = (store.talk_before("home", project, None, 1).await?.pop()).unwrap();
        Ok((last.seq, last.marks))
    };
    let first = done(write("Which first?", nothing).await?).unwrap().worker;
    assert_eq!(read_as(&desk, &first).await?.0, ["Which first?"]);
    store.reply_to_owner(&first, "c1", 1, "Alarms.").await?;
    let asked = desk.ask(&desk.ready("Asks").await?).await?;
    store.lease(&first, order().policy).await?;
    let at_work = TalkShown {
        generation: 1,
        working: true,
        newest: 2,
        mark: 0,
    };
    done(write("And then?", at_work).await?);

    // Only what was on screen, and one at work only with a word about it.
    let now = TalkShown {
        newest: 3,
        ..at_work
    };
    for old in [
        TalkShown {
            generation: 2,
            ..now
        },
        TalkShown {
            working: false,
            ..now
        },
        TalkShown { newest: 2, ..now },
        TalkShown { mark: 1, ..now },
    ] {
        let refused = store.refresh_lead(tap(), project, old).await?;
        assert_eq!(refused, Tapped::Refused(Refusal::Outdated), "{old:?}");
    }
    let stopped = store.refresh_lead(named("fresh"), project, now).await?;
    assert_eq!(done(stopped).as_ref(), Some(&first));
    let again = store.refresh_lead(named("fresh"), project, now).await?;
    assert_eq!(again, Tapped::Repeat(project.clone()));
    let late = store
        .reply_to_owner(&first, "c2", 3, "Quiet hours.")
        .await?;
    assert_ne!(late, LeadSaid::Kept(4), "it is cut off");
    // As after Stop: the question is the owner's, and only their tap starts a Lead for the message.
    let ended = store.end_run(&first, Ending::Stopped, "You stopped it.", None);
    assert!(ended.await?);
    store.confirm_stopped(&first).await?;
    let question = store.request("home", &asked).await?.unwrap();
    assert!(!question.with_lead);
    assert_eq!(starts().await?, LeadStarted::NothingWaits);
    let (last, marks) = newest().await?;
    assert_eq!((last, marks.len(), marks[0].ended), (3, 1, Some(1)));
    assert_eq!(marks[0].what, orchard_store::MarkKind::Refreshed);
    assert_eq!(
        store.talk_before("home", project, None, 9).await?.len(),
        3,
        "all of it stays for the owner"
    );

    // Whoever did not see the line does not know what the Lead gets.
    let idle = TalkShown {
        working: false,
        ..now
    };
    let blind = write("Go on.", idle).await?;
    assert_eq!(blind, Tapped::Refused(Refusal::Outdated));
    let seen = TalkShown {
        mark: marks[0].number,
        ..idle
    };
    let refused = store.refresh_lead(tap(), project, seen).await?;
    let nothing_new = Tapped::Refused(Refusal::Outdated);
    assert_eq!(refused, nothing_new, "nothing was said since");
    let second = done(write("Go on.", seen).await?).unwrap().worker;
    let (says, left_out) = read_as(&desk, &second).await?;
    assert_eq!(says, ["And then?", "Go on."], "the one without an answer");
    assert_eq!(left_out, 2);
    store.reply_to_owner(&second, "c1", 4, "Both.").await?;
    let ended = Saving {
        after: 0,
        files: "notes",
        note: "",
        handled: &[],
    };
    assert_eq!(store.finish_lead(&second, ended).await?, Progress::Saved(1));
    store.confirm_stopped(&second).await?;

    // One that rests is only told apart, and the line is no reason to start it.
    let rests = TalkShown {
        generation: 2,
        newest: 5,
        ..nothing
    };
    assert_eq!(done(store.refresh_lead(tap(), project, rests).await?), None);
    assert_eq!(starts().await?, LeadStarted::NothingWaits);
    let (_, marks) = newest().await?;
    let seen = TalkShown {
        mark: marks[0].number,
        ..rests
    };
    let third = done(write("Fresh?", seen).await?).unwrap().worker;
    assert_eq!(read_as(&desk, &third).await?, (vec!["Fresh?".into()], 5));
    Ok(())
}

/// Between two messages one line says whom the owner chose, however often they changed their mind.
#[tokio::test]
async fn another_lead_is_one_line_across_the_conversation() -> Result<()> {
    let desk = Desk::open().await?;
    let (store, project) = (&desk.store, &desk.project);
    for account in ["codex", "other"] {
        if account == "other" {
            let kind = AccountKind::Codex;
            store.save_account("home", account, account, kind).await?;
            let budget = store.set_budget(tap(), account, Budget::NoLimit, Budget::NotSet);
            done(budget.await?);
        }
    }
    let was = std::cell::RefCell::new(None::<(&str, Asks)>);
    let choose = async |now: Option<&'static str>, model: Option<&str>, working| -> Result<()> {
        let asks = Asks {
            model: model.map(str::to_owned),
            effort: None,
        };
        let before = was.borrow().clone();
        fn setting<'a>(of: &'a (&'a str, Asks)) -> orchard_store::LeadSetting<'a> {
            orchard_store::LeadSetting {
                known_as: None,
                account: of.0,
                starts_itself: false,
                asks: &of.1,
            }
        }
        let next = now.map(|account| (account, asks));
        let chose = store.choose_lead(
            tap(),
            project,
            next.as_ref().map(setting),
            before.as_ref().map(setting),
            working,
        );
        done(chose.await?);
        *was.borrow_mut() = next;
        Ok(())
    };
    type Line = (Option<String>, Option<String>, Option<i64>);
    let marks = async || -> Result<Vec<Line>> {
        // One that waits comes along, however few are asked for.
        let last = (store.talk_before("home", project, None, 1).await?.pop()).unwrap();
        let name = |lead: Option<orchard_store::MarkedLead>| {
            lead.map(|lead| lead.account + &lead.model.map_or(String::new(), |m| format!(" {m}")))
        };
        let all = last.marks.into_iter();
        Ok(all
            .map(|one| (name(one.was), name(one.now), one.ended))
            .collect())
    };
    let is = |was: Option<&str>, now: Option<&str>, ended| {
        (was.map(str::to_owned), now.map(str::to_owned), ended)
    };
    choose(Some("codex"), None, None).await?;
    choose(Some("other"), None, None).await?;
    choose(Some("codex"), None, None).await?;
    let nothing = TalkShown::default();
    let wrote = store.write_to_lead(
        tap(),
        project,
        Some("Hello".into()),
        nothing,
        "base",
        order(),
    );
    let lead = done(wrote.await?).unwrap().worker;
    assert_eq!(marks().await?, [], "there was nothing to divide");

    choose(Some("codex"), Some("large"), Some(1)).await?;
    assert_eq!(
        marks().await?,
        [is(Some("codex"), Some("codex large"), None)]
    );
    let seen = store.changes("home", None).await?.cursor;
    choose(Some("codex"), None, Some(1)).await?;
    assert_eq!(marks().await?, [], "it is what it was");
    let told = store.changes("home", Some(seen)).await?.projects;
    assert_eq!(
        told,
        std::slice::from_ref(project),
        "another page still shows the line"
    );
    // It is at work, so another account stops it, and that is said also if they come back.
    choose(Some("other"), None, Some(1)).await?;
    choose(None, None, None).await?;
    assert_eq!(marks().await?, [is(Some("codex"), None, Some(1))]);
    choose(Some("codex"), None, None).await?;
    assert_eq!(marks().await?, [is(Some("codex"), Some("codex"), Some(1))]);

    // A tap names the last line that was on screen.
    store.confirm_stopped(&lead).await?;
    let blind = TalkShown {
        generation: 1,
        newest: 1,
        ..nothing
    };
    let wrote = store.write_to_lead(tap(), project, Some("Go on".into()), blind, "base", order());
    assert_eq!(wrote.await?, Tapped::Refused(Refusal::Outdated));
    let last = (store.talk_before("home", project, None, 1).await?.pop()).unwrap();
    let seen = TalkShown {
        mark: last.marks[0].number,
        ..blind
    };
    let wrote = store.write_to_lead(tap(), project, Some("Go on".into()), seen, "base", order());
    let lead = done(wrote.await?).unwrap().worker;
    // Another agent goes on with the same conversation.
    assert_eq!(read_as(&desk, &lead).await?.0, ["Hello", "Go on"]);
    assert_eq!(marks().await?, []);
    Ok(())
}

/// What the owner had before them goes with their words, and only into the project that it is in.
#[tokio::test]
async fn a_message_says_what_it_is_about() -> Result<()> {
    let desk = Desk::open().await?;
    let (store, project) = (&desk.store, &desk.project);
    done(store.set_balanced(tap(), "codex", true, false).await?);
    let lead = store.set_lead(tap(), project, Some("codex"), false, None, None);
    done(lead.await?);
    let about = |task: &str| orchard_store::MessageAbout {
        kind: orchard_store::AboutKind::Question,
        task: task.into(),
        thing: Some("q1".into()),
        says: "Question: Ring louder?".into(),
    };
    let write_in = async |project: &str, tap, says, about: &orchard_store::MessageAbout| {
        let word = Word {
            about: Some(about),
            ..Word::from(says)
        };
        let shown = TalkShown::default();
        let wrote = store.write_to_lead(tap, project, Some(word), shown, "base", order());
        wrote.await
    };
    let write = async |tap, says, about: &_| write_in(project, tap, says, about).await;
    let gone = about("gone");
    let refused = write(tap(), "Yes?", &gone).await?;
    assert_eq!(refused, Tapped::Refused(Refusal::Missing));
    assert_eq!(store.talk_before("home", project, None, 9).await?, []);
    let one = about(&desk.ready("Alarms").await?);
    let elsewhere = new_project(store).await?;
    let lead = store.set_lead(tap(), &elsewhere, Some("codex"), false, None, None);
    done(lead.await?);
    let refused = write_in(&elsewhere, tap(), "Yes?", &one).await?;
    assert_eq!(refused, Tapped::Refused(Refusal::Missing));
    assert_eq!(
        write(tap(), " ", &one).await?,
        Tapped::Refused(Refusal::NoteNeeded)
    );
    let lead = done(write(named("w"), "Yes?", &one).await?).unwrap().worker;
    // The same tap is about the same thing.
    let other = orchard_store::MessageAbout {
        says: "Question: Ring?".into(),
        ..one.clone()
    };
    let reused = write(named("w"), "Yes?", &other).await?;
    assert_eq!(reused, Tapped::Refused(Refusal::Conflict));
    let read = store.talk_for_lead(&lead, 9).await?.unwrap();
    assert_eq!(read.lines[0].about.as_ref(), Some(&one));
    let shown = store.talk_before("home", project, None, 9).await?.remove(0);
    assert_eq!((shown.says.as_str(), shown.about), ("Yes?", Some(one)));
    Ok(())
}

/// Number 8 had no conversation with the Lead.
#[tokio::test]
async fn data_of_number_8_gets_the_conversation_with_the_lead() -> Result<()> {
    let mut desk = Desk::open().await?;
    let lead = (desk.store).set_lead(tap(), &desk.project, Some("codex"), false, None, None);
    done(lead.await?);
    let before = "DROP TABLE lead_messages; PRAGMA user_version = 8;";
    sqlx::raw_sql(before).execute(&desk.raw).await?;
    desk.restart().await?;
    let version = sqlx::query_scalar("PRAGMA user_version");
    let version: i64 = version.fetch_one(&desk.raw).await?;
    assert!(version > 8, "an Orchard of number 8 would open this");
    let shown = TalkShown::default();
    let wrote = (desk.store).write_to_lead(
        tap(),
        &desk.project,
        Some("Hello".into()),
        shown,
        "base",
        order(),
    );
    assert!(done(wrote.await?).is_some());
    Ok(())
}

/// A Lead that started for a question has nothing to answer the owner.
#[tokio::test]
async fn a_lead_writes_to_the_owner_only_when_they_wrote() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    done(store.set_balanced(tap(), "codex", true, false).await?);
    let lead = store.set_lead(tap(), &desk.project, Some("codex"), true, None, None);
    done(lead.await?);
    desk.ask(&desk.ready("Asks").await?).await?;
    let order = order();
    let start = store.start_lead("home", &desk.project, "base", order.policy, order.reach);
    let LeadStarted::New(lead) = start.await? else {
        panic!("no Lead")
    };
    let said = store.reply_to_owner(&lead.worker, "c", 1, "Hello.").await?;
    assert_eq!(said, LeadSaid::NotAsked);
    Ok(())
}

/// Before number 4, a merge that was only read again moved its task up. The old rule goes.
#[tokio::test]
async fn data_from_before_gets_the_new_rule_about_reading_again() -> Result<()> {
    let mut desk = Desk::open().await?;
    let before = "DROP VIEW ran_on;
        DROP TABLE plugin_runs; DROP TABLE plugin_accounts; DROP TABLE plugins;
        DROP TRIGGER words_read;
        DROP TRIGGER words_update;
        CREATE TRIGGER words_update AFTER UPDATE OF fresh, on_for ON words BEGIN
            INSERT INTO changes (space, task) VALUES (new.space, new.task);
        END;
        PRAGMA user_version = 3;";
    sqlx::raw_sql(before).execute(&desk.raw).await?;
    desk.restart().await?;
    let task = desk.ready("A").await?;
    desk.accept_all(&task).await?;
    desk.merged(&task, true).await?;
    let times = "UPDATE changes SET at='2026-01-01' WHERE task<>''";
    sqlx::query(times).execute(&desk.raw).await?;
    desk.restart().await?;
    desk.merged(&task, true).await?;
    let lines = desk.store.task_lines("home", None).await?;
    assert_eq!(lines[0].updated_at, "2026-01-01");
    Ok(())
}

/// What the owner approved with number 46 is still once for each phase, also the one that ran before.
#[tokio::test]
async fn data_of_number_46_keeps_what_was_approved() -> Result<()> {
    let mut desk = Desk::open().await?;
    let task = desk.ready("A").await?;
    done(desk.by_itself(&task, &[0, 1]).await?);
    assert_eq!(desk.start_approved().await?.len(), 1);
    let before = "DROP TRIGGER projects_agent; ALTER TABLE projects DROP COLUMN agent_account;
        ALTER TABLE projects DROP COLUMN agent_model; ALTER TABLE projects DROP COLUMN agent_effort;
        ALTER TABLE beforehand DROP COLUMN answers;
        ALTER TABLE beforehand DROP COLUMN without; ALTER TABLE runs DROP COLUMN signed_in;
        ALTER TABLE beforehand_phases DROP COLUMN follows; PRAGMA user_version = 46;";
    sqlx::raw_sql(before).execute(&desk.raw).await?;
    desk.restart().await?;
    let build = desk.phases(&task).await?.remove(0).0;
    let run = Worker {
        space: "home".into(),
        phase: build,
        generation: 1,
    };
    desk.store.fence(&run).await?;
    desk.store.confirm_stopped(&run).await?;
    assert!(desk.store.to_start("home").await?.is_empty(), "it ran once");
    let handed = done(desk.start(&task, 0).await?);
    desk.finish(&handed).await?;
    let next = desk.phases(&task).await?.remove(1).0;
    let left = desk.store.to_start("home").await?;
    assert_eq!(
        left.iter().map(|one| &one.phase).collect::<Vec<_>>(),
        [&next]
    );
    Ok(())
}

/// Every version before this one ignores the number, so it only helps from now on.
#[tokio::test]
async fn data_of_a_newer_orchard_is_left_alone() -> Result<()> {
    let desk = Desk::open().await?;
    let version = sqlx::query_scalar("PRAGMA user_version");
    let version: i64 = version.fetch_one(&desk.raw).await?;
    assert!(version > 0);
    let newer = format!(
        "PRAGMA user_version = {}; DROP TABLE news_tasks",
        version + 1
    );
    sqlx::raw_sql(&newer).execute(&desk.raw).await?;
    let Err(why) = Store::open(&desk.file).await else {
        panic!("it opened")
    };
    let why = why.to_string();
    assert!(why.contains("A newer Orchard"), "{why}");
    let left = desk.added().await?;
    assert!(
        left.iter().all(|one| !one.contains("news_tasks")),
        "it changed the data"
    );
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

    for empty in ["", " "] {
        assert_eq!(
            desk.set(&b, Some(empty), &[]).await?,
            Err(Impossible::EmptyFlag)
        );
    }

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

/// What the page offers is what the Host would take.
#[tokio::test]
async fn the_owner_reads_which_tasks_cannot_be_waited_for() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("Task").await?;
    let (there, circle) = (desk.ready("There").await?, desk.ready("Circle").await?);
    let (dropped, free) = (desk.ready("Dropped").await?, desk.ready("Free").await?);
    done(desk.set(&task, None, &[on(&there)]).await?.unwrap());
    for one in [&circle, &dropped] {
        done(desk.set(one, None, &[on(&task)]).await?.unwrap());
    }
    desk.drop(&dropped).await?;
    let could = async || desk.store.could_wait("home", &task).await;
    let now = could().await?.unwrap();
    assert_eq!(now.step, Step::Phase(1));
    let why = |id: &str| now.not.iter().find(|(on, _)| on == id).map(|(_, why)| why);
    assert!(matches!(why(&there), Some(Refused::Repeated(_))));
    assert!(matches!(why(&circle), Some(Refused::Circle(_))));
    assert_eq!((now.not.len(), why(&free)), (2, None));
    for (id, _) in &now.not {
        let refused = desk.set(&task, None, &[on(&there), on(id)]).await?;
        assert!(matches!(refused, Err(Impossible::Wait(_))), "{refused:?}");
    }

    // One that only reads is never merged. So it is waited for until it is accepted, which its
    // merging does not hold up.
    let merging = NewWait {
        step: Step::Merging,
        ..on(&task)
    };
    done(desk.set(&free, None, &[merging]).await?.unwrap());
    let holds = |could: Option<CouldWait>| could.unwrap().not.iter().any(|(id, _)| *id == free);
    assert!(holds(could().await?));
    sqlx::query(
        "INSERT INTO reviews(space,task,host,scope,name,version,base,read_at,whose)
        VALUES ('home',?1,'github.com','tide/timer','12',?1,'start',0,'others_copy')",
    )
    .bind(&free)
    .execute(&desk.raw)
    .await?;
    assert!(!holds(could().await?));

    // All of its phases are there, so only its merging can still wait.
    done(desk.set(&task, None, &[]).await?.unwrap());
    desk.accept_all(&task).await?;
    assert_eq!(could().await?.unwrap().step, Step::Merging);
    assert_eq!(desk.store.could_wait("elsewhere", &task).await?, None);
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

    // Once another task waits for a flag, only the owner names another one, also for a draft.
    let e = desk.task("E").await?;
    let named = store.plan(&lead, &e, flag(0, "old", &[])).await?;
    assert_eq!(named, Planned::Set(1));
    let waits = [until(&e, Point::FlagEveryone)];
    done(desk.set(&d, Some("own"), &waits).await?.unwrap());
    let renamed = store.plan(&lead, &e, flag(1, "new", &[])).await?;
    assert_eq!(renamed, Planned::OwnerDecides);
    done(desk.set(&e, Some("new"), &[]).await?.unwrap());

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
            points: &[(Point::FlagSome, true), (Point::FlagSome, false)],
            ..on_for("all")
        },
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
    let mut cuts = Cuts::default();
    for _ in 0..Cuts::TRIES {
        let pauses = cuts.pauses;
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
        if cuts.enough(finished.is_some()) {
            return Ok(());
        }
    }
    panic!("only {} of {} were cut short", cuts.made, Cuts::TRIES)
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
        assert!(
            was["approved"] != true || task["approved"] == true,
            "{name}"
        );
        if was["approved"] != true && task["approved"] == true {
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
        match (was["dropped"] == true, task["dropped"] == true) {
            (false, true) => drop(self.desk.drop(id).await?),
            (true, false) => self.desk.take_up(id).await?,
            _ => {}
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
                for (name, points) in event["reads"].as_object().into_iter().flatten() {
                    let plans = play.desk.store.plans("home").await?;
                    let waits = plans.values().flat_map(|plan| &plan.waits);
                    for wait in waits.filter(|wait| wait.wait.on == play.ids[name]) {
                        let is = wait.reads == Reading::Dropped;
                        let mut points = points.as_object().unwrap().iter();
                        let known = points.find(|(at, _)| point(at) == wait.wait.until);
                        assert_eq!(is, known.unwrap().1 == "dropped", "{about}");
                    }
                }
                for (name, stage) in event["stage"].as_object().into_iter().flatten() {
                    let is = play.desk.plan(&play.ids[name]).await?.stage;
                    let expected = match stage.as_str().unwrap() {
                        "on_its_way" => Stage::OnItsWay,
                        "done" => Stage::Done,
                        "dropped" => Stage::Dropped,
                        other => panic!("no stage {other}"),
                    };
                    assert_eq!(is, expected, "{about}");
                }
            }
            played += 1;
        }
    }
    assert_eq!(played, 2 * all["news"].as_array().unwrap().len());
    Ok(())
}

/// What this version added to the database.
const ADDED: [&str; 21] = [
    "TABLE first_looks",
    "VIEW resting_questions",
    "TRIGGER workers_stopped",
    "TRIGGER drops_insert",
    "TRIGGER drops_update",
    "TRIGGER plans_done",
    "TRIGGER initiatives_insert",
    "TRIGGER initiatives_update",
    "TRIGGER members_insert",
    "TRIGGER members_delete",
    "TABLE members",
    "TABLE drops",
    "TABLE initiatives",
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
        let mut setup = self.raw.begin().await?;
        for one in ADDED {
            let drop = format!("DROP {one}");
            sqlx::query(&drop).execute(&mut *setup).await?;
        }
        // This one was there before and said less. What it says does not matter here.
        sqlx::raw_sql(
            "DROP VIEW IF EXISTS lead_queue;
             CREATE VIEW lead_queue AS SELECT 'old' AS space;
             PRAGMA user_version = 0;",
        )
        .execute(&mut *setup)
        .await?;
        setup.commit().await
    }

    /// The statements that this version added, in the order in which they ran.
    async fn added(&self) -> Result<Vec<String>> {
        added_at(&mut *self.raw.acquire().await?).await
    }
}

async fn added_at(raw: &mut sqlx::SqliteConnection) -> Result<Vec<String>> {
    let names = ADDED.map(|one| one.split(' ').nth(1).unwrap());
    sqlx::query_scalar(
        "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL
            AND (name IN (SELECT value FROM json_each(?1))
                OR (type='index' AND tbl_name IN (SELECT value FROM json_each(?1))))
            ORDER BY rowid",
    )
    .bind(serde_json::to_string(&names).unwrap())
    .fetch_all(raw)
    .await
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

    let added = desk.added().await?;
    let version = "SELECT user_version FROM pragma_user_version";
    let now: i64 = sqlx::query_scalar(version).fetch_one(&desk.raw).await?;
    let mut stops = [0, 0];
    for pauses in 0..400 {
        desk.as_before().await?;
        let opened = cut_short(pauses, Store::open(&desk.file))
            .await
            .transpose()?;
        // The upgrade is there as a whole or not at all.
        // Both from one moment, because the upgrade can still end after its caller went away.
        let mut look = desk.raw.begin().await?;
        let there = added_at(&mut look).await?;
        let number: i64 = sqlx::query_scalar(version).fetch_one(&mut *look).await?;
        drop(look);
        let whole = number == now;
        assert!(whole || number == 0, "{number} after {pauses} pauses");
        assert_eq!(
            there,
            if whole { &added[..] } else { &[] },
            "after {pauses} pauses"
        );
        stops[usize::from(whole)] += 1;
        let ended = opened.is_some();
        if let Some(opened) = opened {
            opened.close().await;
        }
        desk.restart().await?;
        assert_eq!(desk.added().await?, added);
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
            assert_eq!(plan, expected, "after {pauses} pauses");
        }
        if ended {
            break;
        }
    }
    assert!(stops[0] > 3 && stops[1] > 0, "{stops:?}");
    let queue = "SELECT sql FROM sqlite_master WHERE name='lead_queue'";
    let queue: String = sqlx::query_scalar(queue).fetch_one(&desk.raw).await?;
    assert!(
        queue.contains("drops"),
        "the old view is still there: {queue}"
    );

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
    assert_eq!(news, ["“Designed” is approved."]);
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

    // The page reads them in parts, from either end.
    let all = desk.store.news_after("home", 0, 1000).await?;
    let after = desk.store.news_after("home", all[0].seq, 2);
    assert_eq!(after.await?, all[1..3]);
    let before = desk.store.news_before("home", Some(all[3].seq), 2);
    assert_eq!(before.await?, all[1..3]);
    let newest = desk.store.news_before("home", None, 2);
    assert_eq!(newest.await?, all[all.len() - 2..]);
    Ok(())
}

/// Gives data the table of phases in which each had a project, and the number of a version.
async fn with_older_phases(
    file: &Path,
    made: &BTreeMap<String, String>,
    number: i64,
) -> Result<()> {
    let table = made["phases"].replace("project TEXT,", "project TEXT NOT NULL,");
    let table = table.replace(",\n    CHECK (project IS NOT NULL OR task IS NULL)", "");
    let owners = "CREATE VIEW phase_owners AS SELECT space, id AS phase,
        iif(task IS NULL, project, '') AS project, coalesce(task, '') AS task FROM phases";
    assert!(table != made["phases"]);
    let options = SqliteConnectOptions::new().filename(file);
    let options = options
        .foreign_keys(false)
        .pragma("legacy_alter_table", "ON");
    let mut one = options.connect().await?;
    sqlx::raw_sql(&format!(
        "DROP INDEX one_lead; DROP VIEW phase_owners;
        ALTER TABLE phases RENAME TO newer; {table}; INSERT INTO phases SELECT * FROM newer;
        DROP TABLE newer; {}; {owners}; PRAGMA user_version = {number};",
        made["one_lead"]
    ))
    .execute(&mut one)
    .await?;
    one.close().await
}

#[tokio::test]
async fn rebuilding_phases_cannot_break_a_reference_that_was_valid_before() -> Result<()> {
    let desk = Desk::open().await?;
    desk.ready("Designed").await?;
    let (version, _, mut made) = whole(&desk.file).await?;
    let reference = "FOREIGN KEY (space, task, project) REFERENCES tasks (space, id, project),";
    made.insert("phases".into(), made["phases"].replace(reference, ""));
    with_older_phases(&desk.file, &made, version - 1).await?;
    let lost = sqlx::query("UPDATE phases SET task='gone' WHERE task IS NOT NULL")
        .execute(&desk.raw)
        .await?;
    assert!(lost.rows_affected() > 0);
    let broken: i64 = sqlx::query_scalar("SELECT count(*) FROM pragma_foreign_key_check")
        .fetch_one(&desk.raw)
        .await?;
    assert_eq!(broken, 0);
    let before = whole(&desk.file).await?;
    let error = Store::open(&desk.file).await.err().unwrap().to_string();
    assert!(
        error.contains("in `phases` would lose what it refers to in `tasks`"),
        "{error}"
    );
    assert_eq!(whole(&desk.file).await?, before);
    Ok(())
}

/// Not a case of its own. The next one runs it as a program that dies in the middle.
#[tokio::test]
#[ignore = "the next case runs it"]
async fn opens_what_it_is_given() -> Result<()> {
    if let Some(file) = std::env::var_os("ORCHARD_OPENS") {
        Store::open(Path::new(&file)).await?.close().await;
    }
    Ok(())
}

#[tokio::test]
async fn the_phases_move_to_their_new_table_as_a_whole_or_not_at_all() -> Result<()> {
    let desk = Desk::open().await?;
    let lead = (desk.store).set_lead(tap(), &desk.project, Some("codex"), false, None, None);
    done(lead.await?);
    desk.task("Designed").await?;
    let begun = desk.ready("Begun").await?;
    desk.accept(&begun, 0).await?;
    done(desk.start(&begun, 1).await?);
    let accepted = desk.ready("Accepted").await?;
    desk.accept_all(&accepted).await?;
    // Nothing here may be what a new column would have by itself.
    sqlx::raw_sql(
        "UPDATE phases SET purpose='Why', proof='How', read_only=1, skills='[\"one\"]',
        redo_after=rowid, review=1 WHERE rowid%2=1",
    )
    .execute(&desk.raw)
    .await?;
    let kept = "SELECT count(*) FROM phases WHERE review=1 AND redo_after>0 AND task IS NOT NULL";
    let kept: i64 = sqlx::query_scalar(kept).fetch_one(&desk.raw).await?;
    assert!(kept > 3, "{kept}");
    let new = whole(&desk.file).await?;
    assert!(new.1["phases"].len() > 9 && new.1["runs"].len() > 3 && new.1["results"].len() > 3);
    with_older_phases(&desk.file, &new.2, new.0 - 1).await?;
    let old = whole(&desk.file).await?;
    assert_eq!((old.0, &old.1), (new.0 - 1, &new.1));

    let steps = [
        ("phases renamed", false),
        ("phases made", false),
        ("phases copied", false),
        ("phases dropped", false),
        ("phases checked", false),
        ("upgraded", false),
        ("committed", true),
    ];
    let dir = tempfile::tempdir()?;
    for (step, is_over) in steps {
        let file = dir.path().join(step);
        let mut from = SqliteConnectOptions::new()
            .filename(&desk.file)
            .connect()
            .await?;
        sqlx::query("VACUUM INTO ?")
            .bind(file.to_str())
            .execute(&mut from)
            .await?;
        from.close().await?;
        let died = std::process::Command::new(std::env::current_exe()?)
            .args(["--ignored", "--exact", "opens_what_it_is_given"])
            .env("ORCHARD_OPENS", &file)
            .env("ORCHARD_DIE_AT", step)
            .output()?;
        assert_eq!(died.status.signal(), Some(9), "{step}: {died:?}");
        assert_eq!(
            whole(&file).await?,
            *if is_over { &new } else { &old },
            "{step}"
        );
        // The next start does it.
        Store::open(&file).await?.close().await;
        assert_eq!(whole(&file).await?, new, "after {step}");
    }

    // A build that was never merged can have used the number. The table says what it needs.
    with_older_phases(&desk.file, &new.2, new.0).await?;
    Store::open(&desk.file).await?.close().await;
    assert_eq!(whole(&desk.file).await?, new);

    // A reference that was broken before is no reason not to start, and stays as it is.
    with_older_phases(&desk.file, &new.2, new.0 - 1).await?;
    let mut one = SqliteConnectOptions::new()
        .filename(&desk.file)
        .foreign_keys(false)
        .connect()
        .await?;
    sqlx::query("UPDATE workers SET phase='gone' WHERE rowid=(SELECT max(rowid) FROM workers)")
        .execute(&mut one)
        .await?;
    let broken = "SELECT count(*) FROM pragma_foreign_key_check";
    let before: i64 = sqlx::query_scalar(broken).fetch_one(&mut one).await?;
    Store::open(&desk.file).await?.close().await;
    let after: i64 = sqlx::query_scalar(broken).fetch_one(&mut one).await?;
    assert!(before > 0 && before == after, "{before}, {after}");

    // It would forget a column that it does not know, so nothing happens.
    with_older_phases(&desk.file, &new.2, new.0 - 1).await?;
    sqlx::query("ALTER TABLE phases ADD COLUMN color TEXT NOT NULL DEFAULT 'red'")
        .execute(&mut one)
        .await?;
    let refused = Store::open(&desk.file).await.err().unwrap().to_string();
    assert!(refused.contains("`color`"), "{refused}");
    let red = "SELECT count(*) FROM phases WHERE color='red'";
    let red: i64 = sqlx::query_scalar(red).fetch_one(&mut one).await?;
    assert_eq!(red, new.1["phases"].len() as i64);
    let number: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&mut one)
        .await?;
    assert_eq!(number, new.0 - 1);
    one.close().await
}

/// Whatever it is for, nobody takes it for a Lead. The journey `talk-in-a-thread` has the threads.
#[tokio::test]
async fn a_run_can_be_for_neither_a_task_nor_a_lead() -> Result<()> {
    let desk = Desk::open().await?;
    let lead = (desk.store).set_lead(tap(), &desk.project, Some("codex"), false, None, None);
    done(lead.await?);
    let phase = |id: &str, project: &str, task: &str, position: i64| {
        format!(
            "INSERT INTO phases(space,id,project,task,position,name,purpose,proof,read_only,skills)
            VALUES ('home','{id}',{project},{task},{position},'','','',0,'[]')"
        )
    };
    for id in ["one", "two"] {
        sqlx::query(&phase(id, "NULL", "NULL", 0))
            .execute(&desk.raw)
            .await?;
    }
    let task = desk.task("Volume").await?;
    let (projects, tasks) = (
        desk.store.projects("home").await?,
        desk.store.tasks("home").await?,
    );
    let homeless = phase("three", "NULL", &format!("'{task}'"), 9);
    let homeless = homeless.replace("skills)", "skills,line)");
    let homeless = homeless.replace("'[]')", &format!("'[]','{task}-1')"));
    let refused = sqlx::query(&homeless).execute(&desk.raw).await.unwrap_err();
    assert!(refused.to_string().contains("CHECK"), "{refused}");

    let before: i64 = sqlx::query_scalar("SELECT max(seq) FROM changes")
        .fetch_one(&desk.raw)
        .await?;
    sqlx::raw_sql(
        "INSERT INTO workers(space,phase,generation,state,automatic,own_logins)
        VALUES ('home','one',1,'active',0,0);
        INSERT INTO runs(space,phase,generation,account,publication,base)
        VALUES ('home','one',1,'codex',0,'base');
        INSERT INTO worker_sessions(hash,space,phase,generation)
        VALUES (printf('%064d',1),'home','one',1);",
    )
    .execute(&desk.raw)
    .await?;
    let worker = Worker {
        space: "home".into(),
        phase: "one".into(),
        generation: 1,
    };
    let store = &desk.store;
    let standing = store.standing(&worker).await?.unwrap();
    assert_eq!(standing.is_for, RunFor::Thread);
    assert_eq!(store.place("home", "two").await?, Some(RunFor::Thread));
    let found = store.admitted(&format!("{:064}", 1)).await?;
    assert_eq!(found, Some((worker.clone(), Role::Thread)));
    // It is a change of the whole space.
    let changes = "SELECT DISTINCT space, project, task FROM changes WHERE seq>?";
    let changes: Vec<(String, String, String)> = sqlx::query_as(changes)
        .bind(before)
        .fetch_all(&desk.raw)
        .await?;
    assert_eq!(changes, [("home".into(), String::new(), String::new())]);

    // Nothing makes a result for it, but the triggers can bear one.
    sqlx::raw_sql(
        "INSERT INTO saves(space,phase,number,generation,files,handled,note)
        VALUES ('home','one',9,1,'files','','');
        INSERT INTO results(space,id,phase,generation,publication,save,files,summary,gaps)
        VALUES ('home','r','one',1,1,9,'files','','[]');
        UPDATE results SET superseded=1 WHERE id='r'; DELETE FROM results WHERE id='r';
        DELETE FROM saves WHERE phase='one';",
    )
    .execute(&desk.raw)
    .await?;

    // What only a Lead does is refused. It ends in the same way, but gives nobody's questions away.
    let list = List {
        why: String::new(),
        tasks: vec![],
    };
    let none = BTreeMap::new();
    let proposed = store.propose(&worker, "call", None, &list, &none).await?;
    assert_eq!(proposed, Proposed::WrongRole);
    let saving = Saving {
        after: 0,
        files: "notes",
        handled: &[],
        note: "",
    };
    let finished = store.finish_lead(&worker, saving).await?;
    assert!(matches!(finished, Progress::Saved(_)), "{finished:?}");
    assert_eq!(store.projects("home").await?, projects);
    assert_eq!(store.tasks("home").await?, tasks);
    Ok(())
}

/// The owner looks after a task's worker, however long it takes. A run in a thread ends like a
/// Lead's.
#[tokio::test]
async fn a_lead_and_a_thread_end_when_their_time_is_up_and_a_worker_does_not() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let lead = store.set_lead(tap(), &desk.project, Some("codex"), false, None, None);
    done(lead.await?);
    let (shown, says) = (TalkShown::default(), Some("Plan it."));
    let wrote = store.write_to_lead(
        tap(),
        &desk.project,
        says.map(Word::from),
        shown,
        "base",
        order(),
    );
    let lead = done(wrote.await?).unwrap().worker;
    let begun = done(desk.start(&desk.ready("Volume").await?, 0).await?);
    let thread = store.start_thread(tap(), "Why?", None, "base", order());
    let thread = done(thread.await?).1.worker;
    sqlx::raw_sql(
        "UPDATE runs SET started_at='2000-01-01T00:00:00.000Z'; DELETE FROM run_deadlines;",
    )
    .execute(&desk.raw)
    .await?;
    let mut ended = store.hand_up_overdue("home").await?;
    ended.sort_by(|a, b| a.phase.cmp(&b.phase));
    let mut both = [lead, thread];
    both.sort_by(|a, b| a.phase.cmp(&b.phase));
    assert_eq!(ended, both);
    for one in &both {
        assert!(!store.is_active(one).await?);
    }
    assert!(store.is_active(&begun.worker).await?);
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
        turned > 15 && were_done > 150,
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
        for turn in 0..80 {
            let task = tasks[pick.below(tasks.len())].clone();
            let before = desk.turns().await?;
            let plan = desk.plan(&task).await?;
            let result = desk.result(&task).await?;
            let mut asked = None;
            match (pick.below(12), result) {
                // Not dropped for long, or nothing else would happen.
                (what, _) if what > 5 && plan.dropped.is_some() => desk.take_up(&task).await?,
                // The next phase, if nothing holds it.
                (0..=2, None) => {
                    let phases = desk.phases(&task).await?;
                    let next = phases.iter().position(|phase| phase.1 != Status::Done);
                    if plan.dropped.is_some() {
                        let dropped = Tapped::Refused(Refusal::Dropped);
                        assert_eq!(desk.start(&task, next.unwrap()).await?, dropped);
                    } else if let Tapped::Done(handed) = desk.start(&task, next.unwrap()).await? {
                        desk.finish(&handed).await?;
                    }
                }
                (4, Some(_)) if plan.dropped.is_none() => desk.take_back(&task).await?,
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
                (11, _) if pick.below(2) == 0 => drop(desk.drop(&task).await?),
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
            let news = desk.store.news_after("home", seen, 1000).await?;
            seen = news.last().map_or(seen, |last| last.seq);
            assert!(news.len() <= 1, "{about}: {news:?}");
            let plans = desk.store.plans("home").await?;
            // The list reads less than a single task does, and says the same.
            let all = desk.store.tasks("home").await?;
            let lines: Vec<_> = all.iter().map(TaskSummary::line).collect();
            assert_eq!(desk.store.task_lines("home", None).await?, lines, "{about}");
            for plan in plans.values() {
                let missing: Vec<_> = plan.waits.iter().filter_map(|w| w.says.as_ref()).collect();
                if let (Some(says), [only]) = (&plan.says, &missing[..]) {
                    assert_eq!(says, *only, "{about}: one wait says what the step says");
                }
            }
            for (id, (step, free, version)) in desk.turns().await? {
                if step.is_some() {
                    assert_eq!(free, plans[&id].says.is_none(), "{about}: {id}");
                }
                let same = before
                    .get(&id)
                    .filter(|was| was.0 == step && was.2 == version);
                let flipped = same.is_some_and(|was| was.1 != free);
                let named = news.iter().any(|news| news.tasks.contains(&id));
                // Dropping a task is also news for a step that now waits in vain.
                let never =
                    |wait: &WaitView| wait.wait.on == task && wait.reads == Reading::Dropped;
                let now_dropped = plan.dropped.is_none() && plans[&task].dropped.is_some();
                let vain = now_dropped && step.is_some() && plans[&id].waits.iter().any(never);
                assert!(
                    id == task || (flipped || vain) == named,
                    "{about}: {id} {news:?}"
                );
                turned += usize::from(flipped);
            }
            for wait in &plans[&watcher].waits {
                let other = &plans[&wait.wait.on];
                if other.stage == Stage::Dropped {
                    // It can have been merged all the same, which frees others.
                    assert!(other.dropped.is_some() && other.done.is_none(), "{about}");
                    continue;
                }
                let is = other.stage == Stage::Done;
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

/// The tool stands for whoever is signed in to it. If that is somebody else, the owner did not
/// approve that they pay.
#[tokio::test]
async fn an_approval_ends_when_somebody_else_is_signed_in() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let task = desk.ready("Alarms").await?;
    done(desk.by_itself(&task, &[0]).await?);
    let phase = desk.phases(&task).await?.remove(0).0;
    // Silence can pass. A different payer ends the approval.
    let held = store
        .start_approved("home", &phase, "base", order(), None)
        .await?;
    assert_eq!(held.unwrap_err(), Refusal::Handoff(Blocked::AskOwner));
    let starts = desk.plan(&task).await?.starts.unwrap();
    assert_eq!(starts.says, "Waits until you are signed in to Codex.");
    assert!(starts.ended.is_none());
    assert!(store.to_start("home").await?.is_empty());
    store
        .observed_person(
            "home",
            order().account,
            orchard_store::SignIn::In(Some("drew".into())),
        )
        .await?;
    assert_eq!(store.to_start("home").await?.len(), 1);
    {
        let who = Some("anna");
        let start = store.start_approved("home", &phase, "base", order(), who);
        let said = start.await?.unwrap_err();
        assert_eq!(said, Refusal::Handoff(Blocked::AskOwner));
        let starts = desk.plan(&task).await?.starts.unwrap();
        let why = "its tool does not say that the same person is signed in";
        assert_eq!(
            starts.says,
            format!("It does not start by itself any more, because {why}.")
        );
        assert!(store.to_start("home").await?.is_empty());
        done(desk.by_itself(&task, &[0]).await?);
    }
    assert_eq!(desk.start_approved().await?.len(), 1);
    Ok(())
}

/// Claude Code can say who is signed in. Without that nobody knows for whom the owner approved it.
#[tokio::test]
async fn nothing_is_approved_beforehand_on_a_tool_that_should_name_somebody() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let task = desk.ready("Alarms").await?;
    done(desk.by_itself(&task, &[0]).await?);
    sqlx::query("UPDATE accounts SET kind='claude'")
        .execute(&desk.raw)
        .await?;
    let nobody = desk.by_itself_as(&task, &[0], None).await?;
    assert_eq!(nobody, Tapped::Refused(Refusal::NobodyNamed));

    // Nor does one start that says nobody.
    sqlx::query("UPDATE beforehand SET signed_in=NULL")
        .execute(&desk.raw)
        .await?;
    let phase = desk.phases(&task).await?.remove(0).0;
    for who in [None, Some("drew")] {
        let start = store.start_approved("home", &phase, "base", order(), who);
        let said = start.await?.unwrap_err();
        assert_eq!(said, Refusal::Handoff(Blocked::AskOwner));
    }
    assert!(store.to_start("home").await?.is_empty());
    Ok(())
}

/// Orchard starts agents only by itself, and the yes was for the agents of a plugin. An older Orchard can still
/// have left one.
#[tokio::test]
async fn nothing_starts_on_an_account_of_a_plugin() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let (task, other) = (desk.ready("Alarms").await?, desk.ready("Bells").await?);
    done(desk.by_itself(&task, &[0]).await?);
    assert_eq!(store.to_start("home").await?.len(), 1);
    sqlx::raw_sql(
        "INSERT INTO plugins(space,id,folder,name) VALUES ('home','t3-code','/a','t3-code');
        INSERT INTO plugin_accounts(space,account,plugin,theirs,pays,reach,shown)
        VALUES ('home','codex','t3-code','codex-abc','chatgpt_plan','own_logins','');",
    )
    .execute(&desk.raw)
    .await?;
    let denied = Refusal::Handoff(Blocked::Denied);
    let phase = desk.phases(&task).await?.remove(0).0;
    let itself = store.start_approved("home", &phase, "base", order(), Some("drew"));
    assert_eq!(itself.await?.unwrap_err(), denied);
    assert_eq!(desk.start(&other, 0).await?, Tapped::Refused(denied));
    for task in [&task, &other] {
        assert_eq!(desk.phases(task).await?[0].2, 0, "no worker");
    }
    Ok(())
}

/// The page shows nothing about an approval any more once all of it has started. A tap from before
/// it is old all the same.
#[tokio::test]
async fn a_late_approval_does_not_count_once_the_newer_one_has_started() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    for taken_back in [true, false] {
        let task = desk.ready("Alarms").await?;
        let first = desk.plan(&task).await?.starts_shown;
        assert_eq!(first, StartsShown::default());
        let number = done(desk.by_itself(&task, &[0]).await?);
        let held = desk.plan(&task).await?.starts_shown;
        if taken_back {
            done(store.ask_first(tap(), &task, number).await?);
        }
        let phase = desk.phases(&task).await?.remove(0).0;
        let start = store.start(tap(), &phase, "base", &[], &[], order());
        done(start.await?);
        let now = desk.plan(&task).await?;
        assert_eq!(now.starts, None, "nothing is left to say");
        let holds = !taken_back;
        assert_eq!(now.starts_shown, StartsShown { number, holds });

        let old = [Some(first), taken_back.then_some(held)];
        for before in old.into_iter().flatten() {
            let late = desk.by_itself_after(&task, &[1], before).await?;
            assert_eq!(late, Tapped::Refused(Refusal::Outdated), "{before:?}");
        }
        done(desk.by_itself(&task, &[1]).await?);
    }
    Ok(())
}

/// Taking it back does not reach a worker that has begun. The owner reads where to stop it.
#[tokio::test]
async fn taking_it_back_too_late_names_the_phase_that_works() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let works = "Implement has already started. Stop it there.";
    for phases in [&[0][..], &[0, 1]] {
        let task = desk.ready("Alarms").await?;
        let number = done(desk.by_itself(&task, phases).await?);
        assert_eq!(desk.start_approved().await?.len(), 1);
        let said = store.ask_first(tap(), &task, number).await?;
        if phases.len() == 1 {
            let phase = "Implement".into();
            assert_eq!(said, Tapped::Refused(Refusal::HasStarted(phase)));
        } else {
            done(said);
            let says = desk.plan(&task).await?.starts.unwrap().says;
            assert!(says.contains("you took that back"), "{says}");
            assert!(says.ends_with(works), "{says}");
        }
    }
    Ok(())
}

#[tokio::test]
async fn only_phases_that_read_and_wait_for_nobody_can_be_left_out() -> Result<()> {
    let desk = Desk::open().await?;
    let rest = async |task: &str| -> Result<_> {
        let mut view = desk.store.task("home", task).await?.unwrap();
        Ok(view.lines.remove(0).rest)
    };
    let writes = desk.ready("Writes").await?;
    desk.accept(&writes, 0).await?;
    assert_eq!(rest(&writes).await?, None, "its last phase changes files");

    let task = async |title| -> Result<_> {
        let task = desk.ready(title).await?;
        let reads = sqlx::query("UPDATE phases SET read_only=1 WHERE task=? AND position>1");
        assert!(reads.bind(&task).execute(&desk.raw).await?.rows_affected() > 0);
        desk.accept(&task, 0).await?;
        Ok(task)
    };
    let asks = task("Asks").await?;
    let shown = rest(&asks).await?.expect("the rest only reads");
    desk.ask_in(&asks, 1).await?;
    assert_eq!(rest(&asks).await?, None, "a question is open");
    let late = desk.store.leave_out(tap(), &asks, &shown).await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));

    let found = task("Found something").await?;
    let shown = rest(&found).await?.expect("the rest only reads");
    desk.propose(&done(desk.start(&found, 1).await?)).await?;
    assert_eq!(rest(&found).await?, None, "a result waits for the owner");
    let late = desk.store.leave_out(tap(), &found, &shown).await?;
    assert_eq!(late, Tapped::Refused(Refusal::Outdated));
    Ok(())
}

#[tokio::test]
async fn what_was_merged_without_its_last_phases_stays_without_them() -> Result<()> {
    let mut desk = Desk::open().await?;
    let task = desk.ready("Merged by hand").await?;
    let reads = sqlx::query("UPDATE phases SET read_only=1 WHERE task=? AND position>1");
    reads.bind(&task).execute(&desk.raw).await?;
    let result = desk.accept(&task, 0).await?;
    let older = sqlx::query("INSERT INTO task_checks VALUES ('home',?,'[[\"old\",[\"old\"]]]')");
    older.bind(&task).execute(&desk.raw).await?;
    let older = async |desk: &Desk| -> Result<usize> {
        Ok(desk.store.projects("home").await?[0].older.len())
    };
    let task_now = async |desk: &Desk| -> Result<_> {
        Ok(desk
            .store
            .task("home", &task)
            .await?
            .unwrap()
            .lines
            .remove(0))
    };
    assert_eq!(older(&desk).await?, 1);
    let rest: Rest = task_now(&desk).await?.rest.unwrap();
    done(desk.store.leave_out(tap(), &task, &rest).await?);
    assert_eq!(older(&desk).await?, 0, "nothing is left to check");

    let left = task_now(&desk).await?.left_out.unwrap();
    let merged = repository(&task, &result, true);
    assert_eq!(desk.store.report(merged).await?, Taken::New);
    let merged = Tapped::Refused(Refusal::AlreadyMerged);
    let back = desk.store.bring_back(tap(), &task, &left.id).await?;
    assert_eq!(back, merged);
    // Also while nobody can read the repository.
    desk.restart().await?;
    let back = desk.store.bring_back(tap(), &task, &left.id).await?;
    assert_eq!(back, merged);

    // Their history was rewritten, so it is not there any more.
    let gone = repository(&task, &result, false);
    desk.store.report(gone).await?;
    done(desk.store.bring_back(tap(), &task, &left.id).await?);
    assert_eq!(older(&desk).await?, 1);
    Ok(())
}

/// The page and the guard for sending ask this, so they say the same as whatever waits for it.
#[tokio::test]
async fn a_no_of_the_owner_holds_whatever_the_base_branch_says_after_it() -> Result<()> {
    let mut desk = Desk::open().await?;
    let task = desk.ready("Squashed").await?;
    let result = desk.accept_all(&task).await?;
    let merged = async |desk: &Desk| -> Result<_> { Ok(desk.plan(&task).await?.merged) };
    assert_eq!(merged(&desk).await?, Vec::<String>::new());
    desk.merged(&task, true).await?;
    assert_eq!(merged(&desk).await?, [&*result]);
    // Also before anybody has read the repository again.
    desk.restart().await?;
    assert_eq!(merged(&desk).await?, [&*result]);

    done(desk.say(&task, Point::Merged, false).await?.unwrap());
    assert_eq!(merged(&desk).await?, Vec::<String>::new());
    desk.merged(&task, false).await?;
    desk.merged(&task, true).await?;
    assert_eq!(merged(&desk).await?, Vec::<String>::new(), "a newer yes");
    done(desk.say(&task, Point::Merged, true).await?.unwrap());
    assert_eq!(merged(&desk).await?, [&*result]);

    desk.take_back(&task).await?;
    assert_eq!(merged(&desk).await?, [&*result], "an earlier result");
    Ok(())
}

#[tokio::test]
async fn each_step_uses_only_its_own_approved_agent() -> Result<()> {
    let mut desk = Desk::open().await?;
    desk.store
        .save_account("home", "other", "Other", AccountKind::Codex)
        .await?;
    done(
        desk.store
            .set_budget(tap(), "other", Budget::NoLimit, Budget::NotSet)
            .await?,
    );
    let task = desk.ready("Quiet hours").await?;
    let all = desk.phases(&task).await?;
    let phases = [(all[0].0.clone(), 0), (all[1].0.clone(), 0)];
    let from = desk.starts_from().await?;
    let mut second = orchard_store::StepAgent {
        same_model: false,
        phase: phases[1].0.clone(),
        account: "other".into(),
        policy: order().policy,
        signed_in: Some("second".into()),
        asks: Asks {
            model: Some("review".into()),
            effort: Some("high".into()),
        },
    };
    let approve = async |agents: &[orchard_store::StepAgent]| {
        desk.store
            .start_by_itself(
                tap(),
                &task,
                StartsByItself {
                    starts: ByItself {
                        checks_accept: None,
                        request_checks: false,
                        agents,
                        account: "codex",
                        phases: &phases,
                        policy: order().policy,
                        signed_in: Some("first"),
                        before: StartsShown::default(),
                        asks: &Asks::NOTHING,
                        pause: PauseShown::default(),
                        keep: false,
                        starts_from: &from,
                        tries: 1,
                    },
                    publication: 1,
                    newest: 1,
                    plan: 0,
                },
            )
            .await
    };
    let late = Tapped::Refused(Refusal::Outdated);
    assert_eq!(approve(&[second.clone(), second.clone()]).await?, late);
    second.phase = all[2].0.clone();
    assert_eq!(approve(std::slice::from_ref(&second)).await?, late);
    second.phase = phases[1].0.clone();
    sqlx::query("UPDATE phases SET part_of='Work',shares_agent=1 WHERE task=? AND position<=2")
        .bind(&task)
        .execute(&desk.raw)
        .await?;
    assert_eq!(approve(std::slice::from_ref(&second)).await?, late);
    sqlx::query("UPDATE phases SET shares_agent=0 WHERE task=?")
        .bind(&task)
        .execute(&desk.raw)
        .await?;
    done(approve(std::slice::from_ref(&second)).await?);
    desk.restart().await?;
    let store = &desk.store;
    let order2 = Order {
        account: "other",
        asks: &second.asks,
        ..order()
    };
    let refused = Refusal::Handoff(Blocked::AskOwner);
    assert_eq!(
        store
            .start_approved("home", &phases[0].0, "base", order2, Some("second"))
            .await?
            .unwrap_err(),
        refused
    );
    let busy = desk.ready("Another task").await?;
    let asks = Asks {
        model: Some("other-model".into()),
        effort: None,
    };
    let limited = done(desk.start_on(&busy, 0, "other", &asks).await?).worker;
    store.runs_for(&limited, "second").await?;
    store.lease(&limited, order().policy).await?;
    store
        .end_run(&limited, Ending::Failed, "Limit.", Some(NO_RESET))
        .await?;
    store.confirm_stopped(&limited).await?;
    assert!(!store.to_start("home").await?[0].limited);
    let built = store
        .start_approved("home", &phases[0].0, "base", order(), Some("first"))
        .await?
        .unwrap();
    let terms = store.launch_terms(&built.worker).await?;
    assert_eq!(terms.exact, Some(true));
    assert_eq!(terms.account, "codex");
    assert_eq!(terms.person.as_deref(), Some("first"));
    assert_eq!(terms.asks, Asks::NOTHING);
    assert!(!terms.limited && !terms.paused && !terms.same && !terms.answer);
    desk.finish(&built).await?;
    let next = store.to_start("home").await?.remove(0);
    assert_eq!(next.account, "other");
    assert_eq!(next.asks, second.asks);
    assert_eq!(next.signed_in, second.signed_in);
    assert!(next.limited);
    assert_eq!(
        store
            .start_approved("home", &next.phase, "base", order2, Some("second"))
            .await?
            .unwrap_err(),
        Refusal::Handoff(Blocked::Denied)
    );
    sqlx::query("UPDATE runs SET ended_at='2026-01-01T00:00:00Z' WHERE phase=?")
        .bind(&limited.phase)
        .execute(&desk.raw)
        .await?;
    assert!(!store.to_start("home").await?[0].limited);
    for wrong in [
        order(),
        Order {
            asks: &Asks::NOTHING,
            ..order2
        },
    ] {
        assert_eq!(
            store
                .start_approved("home", &next.phase, "base", wrong, Some("second"))
                .await?
                .unwrap_err(),
            refused
        );
    }
    assert_eq!(
        store
            .start_approved("home", &next.phase, "base", order2, Some("first"))
            .await?
            .unwrap_err(),
        refused
    );
    assert!(store.to_start("home").await?.is_empty());
    let ended = desk.plan(&task).await?.starts.unwrap();
    assert!(
        ended.says.contains("Verify") && ended.says.contains("Other"),
        "{}",
        ended.says
    );
    Ok(())
}

#[tokio::test]
async fn an_older_same_model_waits_until_the_model_is_known() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("Quiet hours").await?;
    let all = desk.phases(&task).await?;
    let phases = [(all[0].0.clone(), 0)];
    let from = desk.starts_from().await?;
    let agent = orchard_store::StepAgent {
        same_model: true,
        phase: phases[0].0.clone(),
        account: "codex".into(),
        policy: order().policy,
        signed_in: Some("first".into()),
        asks: Asks::NOTHING,
    };
    done(
        desk.store
            .start_by_itself(
                tap(),
                &task,
                StartsByItself {
                    starts: ByItself {
                        checks_accept: None,
                        request_checks: false,
                        agents: &[agent],
                        account: "codex",
                        phases: &phases,
                        policy: order().policy,
                        signed_in: Some("first"),
                        before: StartsShown::default(),
                        asks: &Asks::NOTHING,
                        pause: PauseShown::default(),
                        keep: false,
                        starts_from: &from,
                        tries: 0,
                    },
                    publication: 1,
                    newest: 1,
                    plan: 0,
                },
            )
            .await?,
    );
    let shown = desk.plan(&task).await?.starts.unwrap();
    assert!(shown.waiting);
    assert_eq!(shown.says, "Choose a model for Implement.");
    assert_eq!(shown.same_models, [phases[0].0.clone()]);
    assert!(desk.store.to_start("home").await?.is_empty());
    Ok(())
}

#[tokio::test]
async fn losing_only_a_finished_steps_account_does_not_stop_the_rest() -> Result<()> {
    for (loss, finished) in [
        ("paused", false),
        ("paused", true),
        ("removed", false),
        ("removed", true),
        ("changed", false),
        ("changed", true),
        ("budget", false),
        ("budget", true),
    ] {
        let desk = Desk::open().await?;
        let store = &desk.store;
        store
            .save_account("home", "paid-test", "Second", AccountKind::Codex)
            .await?;
        done(
            store
                .set_budget(tap(), "paid-test", Budget::NoLimit, Budget::NotSet)
                .await?,
        );
        let task = desk.ready("Quiet hours").await?;
        let all = desk.phases(&task).await?;
        let phases = [(all[0].0.clone(), 0), (all[1].0.clone(), 0)];
        let choice = orchard_store::StepAgent {
            same_model: false,
            phase: phases[usize::from(!finished)].0.clone(),
            account: "paid-test".into(),
            policy: order().policy,
            signed_in: Some("second".into()),
            asks: Asks::NOTHING,
        };
        let starts = StartsByItself {
            starts: ByItself {
                checks_accept: None,
                request_checks: false,
                agents: std::slice::from_ref(&choice),
                account: "codex",
                phases: &phases,
                policy: order().policy,
                signed_in: Some("first"),
                before: StartsShown::default(),
                asks: &Asks::NOTHING,
                pause: PauseShown::default(),
                keep: false,
                starts_from: &desk.starts_from().await?,
                tries: 3,
            },
            publication: 1,
            newest: 1,
            plan: 0,
        };
        done(store.start_by_itself(tap(), &task, starts).await?);
        if finished {
            let on = Order {
                account: "paid-test",
                ..order()
            };
            let work = store
                .start_approved("home", &phases[0].0, "base", on, Some("second"))
                .await?
                .unwrap();
            if loss == "paused" {
                store
                    .observed_person("home", "paid-test", orchard_store::SignIn::Out)
                    .await?;
                desk.finish(&work).await?;
                assert_eq!(
                    store.to_start("home").await?.len(),
                    1,
                    "the step no longer needs the account"
                );
                continue;
            }
            desk.finish(&work).await?;
        }
        store
            .observed_person(
                "home",
                "paid-test",
                orchard_store::SignIn::In(Some("second".into())),
            )
            .await?;
        assert!(desk.plan(&task).await?.starts.unwrap().ended.is_none());
        if loss == "paused" {
            store
                .observed_person("home", "paid-test", orchard_store::SignIn::Out)
                .await?;
            store
                .observed_person("home", "paid-test", orchard_store::SignIn::In(None))
                .await?;
            assert!(store.to_start("home").await?.is_empty());
            assert!(
                store
                    .waiting_for_sign_in("home")
                    .await?
                    .contains("paid-test")
            );
            let paused = desk.plan(&task).await?.starts.unwrap();
            assert!(
                paused.ended.is_none()
                    && paused
                        .says
                        .contains("Waits until you are signed in to Second."),
                "{}",
                paused.says
            );
            store
                .observed_person(
                    "home",
                    "paid-test",
                    orchard_store::SignIn::In(Some("second".into())),
                )
                .await?;
            assert_eq!(
                store.to_start("home").await?.len(),
                1,
                "the approved person returned"
            );
            assert!(store.waiting_for_sign_in("home").await?.is_empty());
            continue;
        }
        if loss == "budget" {
            done(
                store
                    .set_budget(tap(), "paid-test", Budget::NotSet, Budget::NoLimit)
                    .await?,
            );
        } else if loss == "removed" {
            store.forget_by_use("home", "paid-", &[]).await?;
        } else {
            store
                .observed_person(
                    "home",
                    "paid-test",
                    orchard_store::SignIn::In(Some("changed".into())),
                )
                .await?;
            store
                .observed_person(
                    "home",
                    "paid-test",
                    orchard_store::SignIn::In(Some("second".into())),
                )
                .await?;
        }
        let start = desk.plan(&task).await?.starts.unwrap();
        assert_eq!(start.ended.is_none(), finished, "{loss}: {}", start.says);
        assert_eq!(store.to_start("home").await?.len(), usize::from(finished));
        if !finished {
            assert!(start.says.contains("Verify") && start.says.contains("Second"));
        }
    }
    Ok(())
}

#[tokio::test]
async fn a_sign_out_waits_for_the_owner_if_the_tool_names_nobody() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    store
        .save_account("home", "reviewer", "Second", AccountKind::Antigravity)
        .await?;
    done(
        store
            .set_budget(tap(), "reviewer", Budget::NoLimit, Budget::NotSet)
            .await?,
    );
    let task = desk.ready("Different reviewers").await?;
    let all = desk.phases(&task).await?;
    let phases = [(all[0].0.clone(), 0), (all[1].0.clone(), 0)];
    let choice = orchard_store::StepAgent {
        same_model: false,
        phase: phases[1].0.clone(),
        account: "reviewer".into(),
        signed_in: None,
        policy: orchard_core::RoutePolicy {
            route: AccountKind::Antigravity.route(),
            ..order().policy
        },
        asks: Asks::NOTHING,
    };
    let starts = StartsByItself {
        starts: ByItself {
            checks_accept: None,
            request_checks: false,
            agents: &[choice],
            account: "codex",
            phases: &phases,
            policy: order().policy,
            signed_in: Some("first"),
            before: StartsShown::default(),
            asks: &Asks::NOTHING,
            pause: PauseShown::default(),
            keep: false,
            starts_from: &desk.starts_from().await?,
            tries: 3,
        },
        publication: 1,
        newest: 1,
        plan: 0,
    };
    done(store.start_by_itself(tap(), &task, starts).await?);
    store
        .observed_person("home", "reviewer", orchard_store::SignIn::Uncertain)
        .await?;
    assert!(desk.plan(&task).await?.starts.unwrap().waiting);
    assert!(store.to_start("home").await?.is_empty());
    store
        .observed_person("home", "reviewer", orchard_store::SignIn::In(None))
        .await?;
    assert!(!desk.plan(&task).await?.starts.unwrap().waiting);
    assert!(desk.plan(&task).await?.starts.unwrap().ended.is_none());
    store
        .observed_person("home", "reviewer", orchard_store::SignIn::Out)
        .await?;
    store
        .observed_person("home", "reviewer", orchard_store::SignIn::In(None))
        .await?;
    let start = desk.plan(&task).await?.starts.unwrap();
    assert!(
        start.ended.is_none() && start.says.contains("Verify") && start.says.contains("approve"),
        "{}",
        start.says
    );
    assert!(store.to_start("home").await?.is_empty());
    Ok(())
}

#[tokio::test]
async fn a_funded_retry_comes_before_an_unfunded_review() -> Result<()> {
    let desk = Desk::open().await?;
    desk.store
        .save_account("home", "other", "Other", AccountKind::Codex)
        .await?;
    let task = desk.ready("Quiet hours").await?;
    let all = desk.phases(&task).await?;
    let phases = [(all[0].0.clone(), 0), (all[1].0.clone(), 0)];
    let from = desk.starts_from().await?;
    let second = orchard_store::StepAgent {
        same_model: false,
        phase: phases[1].0.clone(),
        account: "other".into(),
        policy: order().policy,
        signed_in: Some("second".into()),
        asks: Asks {
            model: Some("review".into()),
            effort: Some("high".into()),
        },
    };
    let approve = async |agents: &[orchard_store::StepAgent]| {
        desk.store
            .start_by_itself(
                tap(),
                &task,
                StartsByItself {
                    starts: ByItself {
                        checks_accept: None,
                        request_checks: false,
                        agents,
                        account: "codex",
                        phases: &phases,
                        policy: order().policy,
                        signed_in: Some("first"),
                        before: StartsShown::default(),
                        asks: &Asks::NOTHING,
                        pause: PauseShown::default(),
                        keep: false,
                        starts_from: &from,
                        tries: 1,
                    },
                    publication: 1,
                    newest: 1,
                    plan: 0,
                },
            )
            .await
    };
    done(approve(std::slice::from_ref(&second)).await?);
    let build = desk
        .store
        .start_approved("home", &phases[0].0, "base", order(), Some("first"))
        .await?
        .unwrap();
    let starts = desk.plan(&task).await?.starts.unwrap();
    let [retry, review] = &starts.upcoming[..] else {
        panic!("{starts:?}")
    };
    assert!(retry.again && retry.may_spend && retry.phase == build.worker.phase);
    assert_eq!(retry.agent.account, "codex");
    assert!(!review.again && !review.may_spend && review.phase == second.phase);
    assert_eq!(review.agent.asks, second.asks);
    assert!(
        starts.says.contains("Verify waits")
            && !starts.says.contains("nothing starts")
            && !starts.says.contains("Verify starts"),
        "{}",
        starts.says
    );
    Ok(())
}
