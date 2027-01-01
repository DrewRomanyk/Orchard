// Guards rights, tap, data: nothing starts by itself in a paused project, also after a crash
// Runs with: rights, start
// In Orchard: yes
//! The owner pauses a project, and nothing in it starts by itself until it goes on, except for tasks
//! that they choose. Each case runs over real connections to one SQLite file. The Host, its Leads and
//! workers are stand-ins.

#[allow(dead_code)] // Each journey uses its own part of it.
mod cuts;
#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;
#[allow(dead_code)] // Each journey uses its own part of it.
mod outside;

use std::time::Duration;

use cuts::cut_short;
use desk::*;
use orchard_core::{AccountKind, Budget, RoutePolicy, handoff::Blocked, lead::Skip, phase::Status};
use orchard_store::{
    Answered, Asks, Begins, ByItself, Choice, ENDED_BY_PAUSE, Ending, First, Handed, LeadShown,
    LeadStarted, Order, PauseShown, PauseView, Refusal, Running, Saving, Shown, StartsByItself,
    StartsShown, Store, TalkShown, Tap, Tapped, ToStart, Word, Worker,
};
use sqlx::Result;
use tokio::time::sleep;

const PAUSED: Refusal = Refusal::Handoff(Blocked::Paused);
const OLD: Tapped<()> = Tapped::Refused(Refusal::Outdated);

/// What the page has for the tap on "Go on".
fn list(starts: &[ToStart]) -> Vec<(String, i64)> {
    let starts = starts.iter();
    starts
        .map(|one| (one.phase.clone(), one.approval))
        .collect()
}

trait Pauses {
    async fn stands(&self) -> Result<PauseView>;
    async fn pause(&self, running: Running<'_>) -> Result<Tapped<Vec<Worker>>>;
    async fn go_on(&self) -> Result<Tapped<()>>;
    async fn held(&self) -> Result<Vec<ToStart>>;
    /// The phase that the Host would start, although nothing said that it may.
    async fn starts(&self, task: &str, position: usize) -> Result<Option<Refusal>>;
    async fn turn_lead_on(&self) -> Result<()>;
    async fn start_lead(&self) -> Result<LeadStarted>;
    /// It handled nothing and ends normally.
    async fn finish_lead(&self, lead: &Worker) -> Result<()>;
    /// The owner gives a question to the Lead that works with this generation, or starts one with 0.
    async fn give(&self, question: &str, works: i64, pause: i64) -> Result<Tapped<Option<Handed>>>;
    /// The task goes on, or is held again, as its page shows it now.
    async fn choose(&self, task: &str) -> Result<Tapped<()>>;
    async fn hold(&self, task: &str) -> Result<Tapped<Vec<Worker>>>;
    async fn with(&self, question: &str) -> Result<(bool, Option<String>)>;
}

impl Pauses for Desk {
    async fn stands(&self) -> Result<PauseView> {
        let mut projects = self.store.projects("home").await?.into_iter();
        Ok(projects.find(|p| p.id == self.project).unwrap().pause)
    }

    async fn pause(&self, running: Running<'_>) -> Result<Tapped<Vec<Worker>>> {
        let newest = self.stands().await?.number;
        self.store
            .pause(tap(), &self.project, newest, running)
            .await
    }

    async fn go_on(&self) -> Result<Tapped<()>> {
        let (open, starts) = (self.stands().await?.open(), list(&self.held().await?));
        let go_on = self.store.go_on(tap(), &self.project, open, &starts);
        go_on.await
    }

    async fn held(&self) -> Result<Vec<ToStart>> {
        self.store
            .starts_when_it_goes_on("home", &self.project)
            .await
    }

    async fn starts(&self, task: &str, position: usize) -> Result<Option<Refusal>> {
        let phase = self.phases(task).await?.remove(position).0;
        let start = (self.store).start_approved("home", &phase, "base", order(), Some("drew"));
        Ok(start.await?.err())
    }

    async fn turn_lead_on(&self) -> Result<()> {
        done(self.store.set_balanced(tap(), "codex", true, false).await?);
        let lead = (self.store).set_lead(tap(), &self.project, Some("codex"), true, None, None);
        done(lead.await?);
        Ok(())
    }

    async fn start_lead(&self) -> Result<LeadStarted> {
        let Order { policy, reach, .. } = order();
        let start = (self.store).start_lead("home", &self.project, "base", policy, reach);
        start.await
    }

    async fn finish_lead(&self, lead: &Worker) -> Result<()> {
        let saving = Saving {
            after: 0,
            files: "notes",
            note: "",
            handled: &[],
        };
        self.store.finish_lead(lead, saving).await?;
        self.store.confirm_stopped(lead).await?;
        Ok(())
    }

    async fn give(&self, question: &str, works: i64, pause: i64) -> Result<Tapped<Option<Handed>>> {
        let version = self.store.request("home", question).await?.unwrap().version;
        let shown = LeadShown {
            generation: works,
            working: works > 0,
            ..LeadShown::default()
        };
        let order = Order {
            pause: PauseShown {
                number: pause,
                pace: 0,
            },
            ..order()
        };
        let give = (self.store).ask_lead(tap(), question, version, shown, "base", order);
        give.await
    }

    async fn choose(&self, task: &str) -> Result<Tapped<()>> {
        let shown = self.sees(task).await?;
        self.store.choose_task(tap(), task, shown).await
    }

    async fn hold(&self, task: &str) -> Result<Tapped<Vec<Worker>>> {
        let shown = self.sees(task).await?;
        self.store.hold_task(tap(), task, shown, &[], &[]).await
    }

    async fn with(&self, question: &str) -> Result<(bool, Option<String>)> {
        let asked = self.store.request("home", question).await?.unwrap();
        Ok((asked.with_lead, asked.owner_because))
    }
}

/// With the owner, because the project is paused.
fn held_back() -> (bool, Option<String>) {
    (false, Some(Skip::Paused.words().into()))
}

/// With the owner, because the Lead that they gave it to ended without it.
fn left() -> (bool, Option<String>) {
    (false, Some(Skip::NotHandled.words().into()))
}

/// With the owner, because they put its task aside before a Lead read it, and taking it up starts nothing.
fn dropped() -> (bool, Option<String>) {
    (false, Some("You dropped the task meanwhile.".into()))
}

const LEAD: (bool, Option<String>) = (true, None);

#[tokio::test]
async fn a_paused_project_starts_nothing_over_a_restart_until_it_goes_on() -> Result<()> {
    let mut desk = Desk::open().await?;
    let task = desk.ready("Approved").await?;
    let approval = done(desk.by_itself(&task, &[0, 1]).await?);
    assert_eq!(desk.store.to_start("home").await?.len(), 1);
    assert!(desk.held().await?.is_empty(), "no pause holds it");
    // Another project never notices.
    let own = std::mem::replace(&mut desk.project, new_project(&desk.store).await?);
    let elsewhere = desk.ready("Elsewhere").await?;
    done(desk.by_itself(&elsewhere, &[0]).await?);
    desk.project = own;

    assert_eq!(done(desk.pause(Running::MayFinish).await?), []);
    let paused = desk.stands().await?;
    let now = paused.now.clone().unwrap();
    assert_eq!((&*now.by, &now.goes_on), ("drew", &vec![]));
    assert!(now.at > 0);
    for _ in 0..2 {
        assert_eq!(desk.stands().await?, paused);
        let free = desk.store.to_start("home").await?;
        assert_eq!(free.len(), 1);
        assert_eq!(free[0].task, elsewhere);
        // Also if a Host asked before the pause and starts after it.
        assert_eq!(desk.starts(&task, 0).await?, Some(PAUSED));
        let held = desk.held().await?;
        assert_eq!((&held[0].task, held[0].approval), (&task, approval));
        assert_eq!((&*held[0].account, held.len()), ("codex", 1));
        desk.restart().await?;
    }

    // The owner can approve more meanwhile, and it waits too.
    let later = desk.ready("Later").await?;
    done(desk.by_itself(&later, &[0]).await?);
    assert_eq!(desk.starts(&later, 0).await?, Some(PAUSED));

    // The tap is for the list on screen. What came in since is no part of it.
    let old = list(&held_of(&desk, &task).await?);
    let store = &desk.store;
    let go_on = store.go_on(tap(), &desk.project, paused.number, &old);
    assert_eq!(go_on.await?, Tapped::Refused(Refusal::Outdated));
    let (now, other) = (list(&desk.held().await?), paused.number + 1);
    let go_on = store.go_on(tap(), &desk.project, other, &now);
    assert_eq!(go_on.await?, OLD, "another pause");
    assert_eq!(desk.stands().await?, paused);
    done(desk.go_on().await?);
    let ended = PauseView {
        number: paused.number,
        now: None,
    };
    assert_eq!(desk.stands().await?, ended);
    // A page from before that pause knows nothing of what the owner did since.
    let late = desk
        .store
        .pause(tap(), &desk.project, 0, Running::MayFinish);
    assert_eq!(late.await?, Tapped::Refused(Refusal::Outdated));
    assert_eq!(desk.stands().await?, ended);
    let mut started = Vec::new();
    for _ in 0..2 {
        let handed = desk.start_approved().await?;
        started.extend(handed.into_iter().map(|(name, _)| name));
    }
    assert_eq!(started, ["Implement"; 3], "each once");
    Ok(())
}

async fn held_of(desk: &Desk, task: &str) -> Result<Vec<ToStart>> {
    let mut held = desk.held().await?;
    held.retain(|one| one.task == task);
    Ok(held)
}

/// On a Claude plan the end of a pause covers nothing. Only the owner's own approval does.
#[tokio::test]
async fn going_on_starts_only_what_was_approved_on_a_claude_plan() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let claude = AccountKind::Claude;
    store
        .save_account("home", "claude", "Claude", claude)
        .await?;
    let budget = store.set_budget(tap(), "claude", Budget::NoLimit, Budget::NotSet);
    done(budget.await?);
    let policy = RoutePolicy {
        route: claude.route(),
        ..order().policy
    };
    let (approved, ready) = (desk.ready("Approved").await?, desk.ready("Ready").await?);
    let phases = [(desk.phases(&approved).await?.remove(0).0, 0)];
    // The approval is saved also during a pause, and holds back until the end of it.
    done(desk.pause(Running::MayFinish).await?);
    let from = desk.starts_from().await?;
    let starts = StartsByItself {
        starts: ByItself {
            agents: &[],
            account: "claude",
            phases: &phases,
            policy,
            signed_in: Some("drew"),
            asks: &Asks::NOTHING,
            before: StartsShown::default(),
            pause: desk.sees(&approved).await?,
            keep: false,
            starts_from: &from,
            tries: 0,
            checks_accept: None,
            request_checks: false,
        },
        publication: 1,
        newest: 1,
        plan: 0,
    };
    done(store.start_by_itself(tap(), &approved, starts).await?);
    assert!(store.to_start("home").await?.is_empty());
    let held = desk.held().await?;
    assert_eq!((held.len(), &held[0].task), (1, &approved), "not the other");
    done(desk.go_on().await?);

    let order = Order {
        account: "claude",
        policy,
        ..order()
    };
    let only = desk.phases(&ready).await?.remove(0).0;
    let start = |phase, who| store.start_approved("home", phase, "base", order, who);
    let ask = Refusal::Handoff(Blocked::AskOwner);
    assert_eq!(start(&only, Some("drew")).await?.unwrap_err(), ask);
    assert_eq!(store.to_start("home").await?.len(), 1);
    // Somebody else signed in meanwhile. The approval was not for them.
    assert_eq!(start(&phases[0].0, Some("ana")).await?.unwrap_err(), ask);
    assert!(store.to_start("home").await?.is_empty());
    Ok(())
}

#[tokio::test]
async fn workers_finish_or_stop_as_the_owner_chose_with_the_tap() -> Result<()> {
    let mut desk = Desk::open().await?;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    done(desk.by_itself(&a, &[0, 1]).await?);
    let (_, first) = desk.start_approved().await?.remove(0);
    done(desk.pause(Running::MayFinish).await?);
    // It goes on as before, also after a restart, and nothing follows it.
    desk.restart().await?;
    let result = desk.propose(&first).await?;
    done(desk.decide(&desk.store, tap(), &result).await?);
    assert_eq!(desk.phases(&a).await?[1].1, Status::Ready);
    assert!(desk.start_approved().await?.is_empty());
    assert_eq!(desk.held().await?.len(), 1);
    done(desk.go_on().await?);

    let (_, second) = desk.start_approved().await?.remove(0);
    let other = done(desk.start(&b, 0).await?);
    let shown = |worker: &Worker| (worker.phase.clone(), worker.generation);
    let seen = [shown(&second.worker)];
    let stands = desk.stands().await?;
    let refused = desk.pause(Running::Stop(&seen)).await?;
    assert_eq!(
        refused,
        Tapped::Refused(Refusal::Outdated),
        "B was not shown"
    );
    assert_eq!(desk.stands().await?, stands);
    assert_eq!(desk.phases(&a).await?[1].1, Status::Working);
    // One that ended by itself since is no reason to ask again.
    let ended = ("p999".to_owned(), 1);
    let all = [shown(&other.worker), shown(&second.worker), ended];
    let own = std::mem::replace(&mut desk.project, new_project(&desk.store).await?);
    let elsewhere = desk.ready("Elsewhere").await?;
    let untouched = done(desk.start(&elsewhere, 0).await?).worker;
    desk.project = own;
    let mut stopped = done(desk.pause(Running::Stop(&all)).await?);
    let still = desk.store.holder("home", &untouched.phase).await?;
    assert_eq!(still, Some(untouched));
    assert_eq!(desk.phases(&elsewhere).await?[0].1, Status::Working);
    stopped.sort_by(|a, b| a.phase.cmp(&b.phase));
    let mut both = vec![second.worker.clone(), other.worker.clone()];
    both.sort_by(|a, b| a.phase.cmp(&b.phase));
    assert_eq!(stopped, both);
    for worker in &both {
        assert_eq!(desk.store.lease(worker, order().policy).await?, None);
        (desk.store).end_run(worker, Ending::Lost, "", None).await?;
        desk.store.confirm_stopped(worker).await?;
    }
    // No approval covers another worker, so going on starts neither of them.
    assert!(desk.held().await?.is_empty());
    done(desk.go_on().await?);
    assert!(desk.start_approved().await?.is_empty());
    assert_eq!(desk.phases(&b).await?[0].1, Status::Stopped);
    Ok(())
}

/// The Host says which ones did not begin. Only those that still stand there end.
#[tokio::test]
async fn what_did_not_begin_ends_with_the_pause_and_the_rest_finishes() -> Result<()> {
    let desk = Desk::open().await?;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    let works = done(desk.start(&a, 0).await?).worker;
    let waits = done(desk.start(&b, 0).await?).worker;
    let shown = |worker: &Worker| (worker.phase.clone(), worker.generation);
    // One that ended by itself since, whose phase has another worker now.
    let older = (works.phase.clone(), works.generation + 1);
    let ended = done(
        desk.pause(Running::MayFinishBut {
            waits: &[shown(&waits), older],
            shown: &[shown(&waits)],
        })
        .await?,
    );
    assert_eq!(ended, std::slice::from_ref(&waits));
    assert_eq!(desk.store.lease(&waits, order().policy).await?, None);
    assert_eq!(desk.phases(&a).await?[0].1, Status::Working);
    desk.store
        .end_run(&waits, Ending::Stopped, "", None)
        .await?;
    desk.store.confirm_stopped(&waits).await?;
    assert_eq!(desk.phases(&b).await?[0].1, Status::Stopped);

    // Held again, only what belongs to that task ends.
    done(desk.choose(&a).await?);
    let sees = desk.sees(&a).await?;
    let all = [shown(&works), shown(&waits)];
    let held = desk.store.hold_task(tap(), &a, sees, &all, &all).await?;
    assert_eq!(done(held), [works]);
    Ok(())
}

/// The Host learns only after the pause that a run has to wait before anything of it is made. So it asks
/// once more before that begins. What the owner started in the pause goes on.
#[tokio::test]
async fn what_waits_only_after_the_pause_does_not_begin_in_it() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    // It starts only when the owner gives it a question.
    let lead = store.set_lead(tap(), &desk.project, Some("codex"), false, None, None);
    done(lead.await?);
    let task = desk.ready("Paused").await?;
    let early = done(desk.start(&task, 0).await?).worker;
    // An answer that the owner gave the Lead by hand.
    let question = desk.ask(&desk.ready("Asks").await?).await?;
    let lead = done(desk.give(&question, 0, 0).await?).unwrap().worker;
    // Two times in one millisecond would be the same.
    sleep(Duration::from_millis(5)).await;
    assert_eq!(store.begins_now(&early).await?, Begins::Now, "no pause yet");
    assert_eq!(store.begins_now(&lead).await?, Begins::Now, "no pause yet");
    sleep(Duration::from_millis(5)).await;
    done(desk.pause(Running::MayFinish).await?);
    assert_eq!(desk.with(&question).await?, LEAD, "it is at work");
    let end = async |worker: &Worker| -> Result<()> {
        assert_eq!(store.begins_now(worker).await?, Begins::Paused);
        assert!(!store.admit(worker, "token").await?);
        // Nobody has to say anything more before the owner can read why.
        let run: (String, String, bool) = sqlx::query_as(
            "SELECT ending, detail, EXISTS (SELECT 1 FROM log_lines l WHERE l.phase=r.phase
                AND l.generation=r.generation AND l.text=r.detail)
            FROM runs r WHERE phase=? AND generation=?",
        )
        .bind(&worker.phase)
        .bind(worker.generation)
        .fetch_one(&desk.raw)
        .await?;
        assert_eq!(run, ("stopped".into(), ENDED_BY_PAUSE.into(), true));
        assert_eq!(store.begins_now(worker).await?, Begins::No, "it is over");
        assert!(!store.end_run(worker, Ending::Stopped, "", None).await?);
        store.confirm_stopped(worker).await?;
        Ok(())
    };
    end(&early).await?;
    end(&lead).await?;
    assert_eq!(desk.phases(&task).await?[0].1, Status::Stopped);
    assert_eq!(desk.with(&question).await?, held_back());

    sleep(Duration::from_millis(5)).await;
    let version = store.request("home", &question).await?.unwrap().version;
    let shown = LeadShown {
        generation: lead.generation,
        ..LeadShown::default()
    };
    let mut in_pause = order();
    in_pause.pause.number = desk.stands().await?.number;
    let give = store.ask_lead(tap(), &question, version, shown, "base", in_pause);
    let lead = done(give.await?).unwrap().worker;
    let late = done(desk.start(&task, 0).await?).worker;
    for worker in [&lead, &late] {
        assert_eq!(store.begins_now(worker).await?, Begins::Now, "in the pause");
    }
    done(desk.hold(&task).await?);
    end(&late).await?;
    assert_eq!(store.begins_now(&lead).await?, Begins::Now);
    Ok(())
}

/// Everything is for it as if nobody had paused.
#[tokio::test]
async fn a_chosen_task_goes_on_until_it_is_held_again() -> Result<()> {
    let mut desk = Desk::open().await?;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    for task in [&a, &b] {
        done(desk.by_itself(task, &[0, 1, 2]).await?);
    }
    assert_eq!(desk.choose(&a).await?, OLD, "no pause");
    done(desk.pause(Running::MayFinish).await?);
    let pause = desk.stands().await?.open();
    done(desk.choose(&a).await?);
    assert_eq!(
        desk.stands().await?.now.unwrap().goes_on,
        std::slice::from_ref(&a)
    );
    desk.restart().await?;
    let store = &desk.store;
    let (phase, first) = desk.start_approved().await?.remove(0);
    assert_eq!(phase, "Implement");
    assert_eq!(desk.held().await?.len(), 1, "only B");
    desk.finish(&first).await?;
    let (phase, second) = desk.start_approved().await?.remove(0);
    assert_eq!(phase, "Verify", "no other tap for the next phase");

    done(desk.hold(&a).await?);
    assert!(
        matches!(desk.hold(&a).await?, Tapped::Refused(Refusal::Outdated)),
        "it is held"
    );
    desk.finish(&second).await?;
    assert!(desk.start_approved().await?.is_empty());
    assert_eq!(desk.held().await?.len(), 2);

    // The next pause holds everything again, and a page from before it chooses nothing.
    done(desk.choose(&a).await?);
    let before = desk.sees(&a).await?;
    done(desk.go_on().await?);
    done(desk.pause(Running::MayFinish).await?);
    assert_eq!(desk.stands().await?.now.unwrap().goes_on, [""; 0]);
    assert_eq!(store.choose_task(tap(), &a, before).await?, OLD);
    assert_eq!(store.go_on(tap(), &desk.project, pause, &[]).await?, OLD);
    let twice = store.pause(tap(), &desk.project, pause, Running::MayFinish);
    assert_eq!(twice.await?, Tapped::Refused(Refusal::Outdated));
    Ok(())
}

/// Two pages show the same task. What the owner said on one of them is news for the other.
#[tokio::test]
async fn a_page_that_missed_what_was_said_about_a_task_lets_nothing_go() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    let run = done(desk.start(&b, 0).await?).worker;
    store.fence(&run).await?;
    store.confirm_stopped(&run).await?;
    done(desk.pause(Running::MayFinish).await?);
    let phase = desk.phases(&a).await?.remove(0).0;
    let start = async |tap: Tap<'static>, pause| -> Result<Tapped<Handed>> {
        let order = Order { pause, ..order() };
        store.start(tap, &phase, "base", &[], &[], order).await
    };
    let resume = async |pause| -> Result<Tapped<Handed>> {
        let shown = Shown {
            generation: 1,
            base: "base",
            save: 0,
            set_aside: None,
            earlier: &[],
            waiting: &[],
            newer: None,
            joins: None,
            design: None,
        };
        let order = Order { pause, ..order() };
        store.resume(tap(), &run.phase, shown, order).await
    };
    const LATE: Tapped<Handed> = Tapped::Refused(Refusal::Outdated);

    // Chosen and held again elsewhere.
    let (seen_a, seen_b) = (desk.sees(&a).await?, desk.sees(&b).await?);
    done(store.choose_task(named("choose"), &a, seen_a).await?);
    done(desk.choose(&b).await?);
    let chosen = desk.sees(&a).await?;
    done(desk.hold(&a).await?);
    done(desk.hold(&b).await?);
    assert_eq!(store.choose_task(tap(), &a, seen_a).await?, OLD);
    let again = store.choose_task(named("choose"), &a, seen_a).await?;
    assert_eq!(again, Tapped::Repeat(a.clone()), "known, and does nothing");
    assert_eq!(start(tap(), seen_a).await?, LATE);
    assert_eq!(resume(seen_b).await?, LATE);
    assert_eq!(desk.stands().await?.now.unwrap().goes_on, [""; 0]);
    // The other way round.
    done(desk.choose(&a).await?);
    let held = store.hold_task(tap(), &a, chosen, &[], &[]).await?;
    assert_eq!(held, Tapped::Refused(Refusal::Outdated));
    assert_eq!(
        desk.stands().await?.now.unwrap().goes_on,
        std::slice::from_ref(&a)
    );
    done(desk.hold(&a).await?);

    // To let it go on is also to let go of what starts by itself.
    let seen = desk.sees(&a).await?;
    let number = done(desk.by_itself(&a, &[0, 1]).await?);
    assert_eq!(store.choose_task(tap(), &a, seen).await?, OLD);
    assert_eq!(start(tap(), seen).await?, LATE);
    let seen = desk.sees(&a).await?;
    done(store.ask_first(tap(), &a, number).await?);
    assert_eq!(store.choose_task(tap(), &a, seen).await?, OLD);

    // What happened to another task is no news for this one, and its own start ends an approval for
    // another account without being refused for that.
    let (claude, kind) = ("claude", AccountKind::StandIn);
    store.save_account("home", claude, "Other", kind).await?;
    let budget = store.set_budget(tap(), claude, Budget::NoLimit, Budget::NotSet);
    done(budget.await?);
    done(desk.by_itself(&a, &[0, 1]).await?);
    let seen = desk.sees(&a).await?;
    done(desk.choose(&b).await?);
    let other = Order {
        account: claude,
        pause: seen,
        policy: RoutePolicy {
            route: kind.route(),
            ..order().policy
        },
        ..order()
    };
    let started = store.start(tap(), &phase, "base", &[], &[], other).await?;
    done(started);
    assert!(desk.plan(&a).await?.starts.unwrap().ended.is_some());

    // Without a pause nobody has to know any of that.
    done(desk.go_on().await?);
    let no_pause = PauseShown::default();
    done(resume(no_pause).await?);
    Ok(())
}

/// The owner's own start works as always, if they knew of the pause. Then the task goes on.
#[tokio::test]
async fn a_start_of_the_owner_lets_its_task_go_on() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    let phase = desk.phases(&a).await?.remove(0).0;
    let start = async |tap: Tap<'static>, pause| -> Result<Tapped<Handed>> {
        let order = Order { pause, ..order() };
        store.start(tap, &phase, "base", &[], &[], order).await
    };
    done(desk.pause(Running::MayFinish).await?);
    let pause = desk.sees(&a).await?;
    // As from a page that was open before the pause, or before there were any.
    let old = start(tap(), PauseShown::default()).await?;
    assert_eq!(old, Tapped::Refused(Refusal::Outdated));
    assert_eq!(desk.phases(&a).await?[0].1, Status::Ready);
    let handed = done(start(named("start"), pause).await?);
    assert!(!store.launch_terms(&handed.worker).await?.paused);
    let again = start(named("start"), pause).await?;
    assert_eq!(again, Tapped::Repeat(phase.clone()));
    let unlike = start(named("start"), PauseShown::default()).await?;
    assert_eq!(unlike, Tapped::Refused(Refusal::Conflict));
    assert_eq!(
        desk.stands().await?.now.unwrap().goes_on,
        std::slice::from_ref(&a)
    );
    assert!(store.start_taps("home", &a).await?.len() == 1);
    // What the owner decides needs no number, and holds nothing up.
    desk.finish(&handed).await?;

    // Continue is a start too.
    let run = done(desk.start(&b, 0).await?).worker;
    store.fence(&run).await?;
    store.confirm_stopped(&run).await?;
    done(desk.hold(&b).await?);
    done(desk.start(&b, 0).await?);
    let mut both = [a, b];
    both.sort();
    assert_eq!(desk.stands().await?.now.unwrap().goes_on, both);
    Ok(())
}

/// What a tap on Start answers is found again in every form that it is stored in.
#[tokio::test]
async fn each_start_and_continue_of_the_owner_is_found_again() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let high = Asks {
        model: None,
        effort: Some("high".into()),
    };
    for (paused, keep, asks) in [
        (false, false, &Asks::NOTHING),
        (false, true, &Asks::NOTHING),
        (false, false, &high),
        (false, true, &high),
        (true, true, &high),
        (true, true, &Asks::NOTHING),
    ] {
        let task = desk.ready("Alarms").await?;
        if paused {
            desk.pause(Running::MayFinish).await?;
        }
        let phase = desk.phases(&task).await?.remove(0).0;
        let order = Order {
            pause: desk.sees(&task).await?,
            asks,
            ..order()
        };
        let handed = match keep {
            true => {
                let first = First {
                    base: "base",
                    earlier: &[],
                    waiting: &[],
                    keep: true,
                    design: None,
                };
                store.start_first(tap(), &phase, first, order).await?
            }
            false => store.start(tap(), &phase, "base", &[], &[], order).await?,
        };
        let run = done(handed).worker;
        store.fence(&run).await?;
        store.confirm_stopped(&run).await?;
        let shown = Shown {
            generation: 1,
            base: "base",
            save: 0,
            set_aside: None,
            earlier: &[],
            waiting: &[],
            newer: None,
            joins: None,
            design: None,
        };
        let order = Order {
            pause: desk.sees(&task).await?,
            asks,
            ..order
        };
        done(store.resume(tap(), &phase, shown, order).await?);
        let taps = store.start_taps("home", &task).await?;
        let taps: Vec<_> = taps
            .iter()
            .map(|tap| (&*tap.phase, &*tap.base, tap.plan))
            .collect();
        let both = [(&*phase, "base", 0), (&*phase, "base", 0)];
        assert_eq!(taps, both, "{paused} {keep} {asks:?}");
    }
    Ok(())
}

#[tokio::test]
async fn a_question_of_a_paused_task_wakes_no_lead() -> Result<()> {
    let mut desk = Desk::open().await?;
    desk.turn_lead_on().await?;
    let mut workers = Vec::new();
    for title in ["Before", "During", "Chosen", "Held"] {
        let task = desk.ready(title).await?;
        workers.push((task.clone(), done(desk.start(&task, 0).await?).worker));
    }
    let before = desk.asks(&workers[0].1).await?;
    assert_eq!(desk.with(&before).await?, LEAD);
    done(desk.pause(Running::MayFinish).await?);
    // No Lead took it yet, and none starts for it any more.
    assert_eq!(desk.with(&before).await?, held_back());
    let during = desk.asks(&workers[1].1).await?;
    assert_eq!(desk.with(&during).await?, held_back());
    desk.restart().await?;
    assert_eq!(desk.start_lead().await?, LeadStarted::NothingWaits);

    for (task, _) in &workers[2..] {
        done(desk.choose(task).await?);
    }
    let held = desk.asks(&workers[3].1).await?;
    assert_eq!(desk.with(&held).await?, LEAD);
    done(desk.hold(&workers[3].0).await?);
    assert_eq!(desk.with(&held).await?, held_back());
    let chosen = desk.asks(&workers[2].1).await?;
    assert_eq!(desk.with(&chosen).await?, LEAD);
    // It came after the Host found nothing to start for, and so asked nobody.
    let none = desk.store.start_no_lead("home", &desk.project).await?;
    assert_eq!((none, desk.with(&chosen).await?), (LeadStarted::Busy, LEAD));
    assert!(matches!(desk.start_lead().await?, LeadStarted::New(_)));
    Ok(())
}

/// An account that is paid by use needs the owner's two yeses and no pause. Without the account, an
/// approval that waits for the end of the pause is gone for good.
#[tokio::test]
async fn a_yes_for_an_account_that_is_paid_by_use_ends_no_pause() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let codex = AccountKind::Codex;
    let know = async || {
        let known = store.know_account("home", "codex", "Codex", codex, false, Some("a"));
        known.await
    };
    let allow = async || {
        let all = store.accounts("home").await?;
        let shown = all
            .into_iter()
            .find(|one| one.id == "codex")
            .unwrap()
            .by_use
            .unwrap();
        let allow = store.set_starts(tap(), "codex", true, &shown);
        done(allow.await?);
        Ok::<_, sqlx::Error>(())
    };
    know().await?;
    let lead = store.set_lead(tap(), &desk.project, Some("codex"), true, None, None);
    done(lead.await?);
    let asking = desk.ready("Asks").await?;
    let worker = done(desk.start(&asking, 0).await?).worker;
    let approved = desk.ready("Approved").await?;
    done(desk.by_itself(&approved, &[0]).await?);
    done(desk.pause(Running::MayFinish).await?);
    allow().await?;
    let question = desk.asks(&worker).await?;
    assert_eq!(desk.with(&question).await?, held_back());
    assert_eq!(desk.start_lead().await?, LeadStarted::NothingWaits);
    assert_eq!(desk.starts(&approved, 0).await?, Some(PAUSED));

    let seen = list(&desk.held().await?);
    assert_eq!(seen.len(), 1);
    store.forget_by_use("home", "by-use-", &[]).await?;
    know().await?;
    allow().await?;
    let budget = store.set_budget(tap(), "codex", Budget::NoLimit, Budget::NotSet);
    done(budget.await?);
    let old = store.go_on(tap(), &desk.project, 1, &seen);
    assert_eq!(old.await?, OLD, "the page still showed it");
    assert!(desk.held().await?.is_empty());
    done(desk.go_on().await?);
    assert!(store.to_start("home").await?.is_empty());
    let ask = Refusal::Handoff(Blocked::AskOwner);
    assert_eq!(desk.starts(&approved, 0).await?, Some(ask));
    Ok(())
}

/// A Lead at work may finish what it took. The rest is the owner's, except what they gave it.
#[tokio::test]
async fn a_lead_that_works_answers_what_it_took_before_the_pause() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let policy = order().policy;
    desk.turn_lead_on().await?;
    let taken = desk.ask(&desk.ready("Taken").await?).await?;
    let LeadStarted::New(lead) = desk.start_lead().await? else {
        panic!("no Lead")
    };
    let lead = lead.worker;
    store.lease(&lead, policy).await?;
    let untaken = desk.ask(&desk.ready("Untaken").await?).await?;
    // The first one is dropped during the pause and taken up again, so it was in no queue then.
    let put_aside = desk.ready("Dropped").await?;
    let resting = desk.ask(&put_aside).await?;
    desk.drop(&put_aside).await?;
    done(desk.pause(Running::MayFinish).await?);
    desk.take_up(&put_aside).await?;
    assert_eq!(desk.with(&taken).await?, LEAD);
    assert_eq!(desk.with(&untaken).await?, held_back());

    // The owner gives it one with a tap, which the pause leaves alone.
    let given = desk.give(&untaken, lead.generation, 0).await?;
    assert_eq!(done(given), None, "it works already");
    store.lease(&lead, policy).await?;
    assert_eq!(desk.with(&untaken).await?, LEAD);
    assert_eq!(desk.with(&resting).await?, dropped());

    let asked = store.request("home", &taken).await?.unwrap();
    let choice = Choice {
        request: &taken,
        version: asked.version,
        publication: 1,
        wording: 1,
        response: Some(&asked.worded.responses[0]),
        note: "",
    };
    let answered = store.interpret(&lead, choice, "The design", policy).await?;
    assert!(matches!(answered, Answered::Recorded(_)), "{answered:?}");

    // Stopped with the next pause, it leaves everything to the owner at once.
    done(desk.go_on().await?);
    let working = [(lead.phase.clone(), lead.generation)];
    let stopped = done(desk.pause(Running::Stop(&working)).await?);
    assert_eq!(stopped, [lead]);
    assert_eq!(desk.with(&untaken).await?, held_back());
    Ok(())
}

/// A question that the owner gave to a Lead is no right to start one later. A chosen task's is one.
#[tokio::test]
async fn no_lead_starts_for_what_an_earlier_one_left() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    desk.turn_lead_on().await?;
    let first = desk.ask(&desk.ready("First").await?).await?;
    let LeadStarted::New(lead) = desk.start_lead().await? else {
        panic!("no Lead")
    };
    let lead = lead.worker;
    store.lease(&lead, order().policy).await?;
    let asks = done(desk.start(&desk.ready("Second").await?, 0).await?);
    done(desk.pause(Running::MayFinish).await?);
    let second = desk.asks(&asks.worker).await?;
    done(desk.give(&second, 1, 0).await?);
    done(store.take(tap(), &first, 1).await?);
    let chosen = desk.ready("Chosen").await?;
    let asks = done(desk.start(&chosen, 0).await?);
    let third = desk.asks(&asks.worker).await?;
    assert_eq!(desk.with(&second).await?, LEAD);
    desk.finish_lead(&lead).await?;
    assert_eq!(desk.with(&second).await?, left());
    // It starts for the one of the chosen task and gets no other.
    let LeadStarted::New(next) = desk.start_lead().await? else {
        panic!("no Lead")
    };
    store.lease(&next.worker, order().policy).await?;
    assert_eq!(desk.with(&third).await?, LEAD);
    assert_eq!(desk.with(&second).await?, left());
    Ok(())
}

/// The end of a pause is no right to start one either, and the owner reads no list of Leads.
#[tokio::test]
async fn going_on_wakes_no_lead_for_a_question_that_it_was_only_given() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    desk.turn_lead_on().await?;
    let first = desk.ask(&desk.ready("First").await?).await?;
    let LeadStarted::New(lead) = desk.start_lead().await? else {
        panic!("no Lead")
    };
    let lead = lead.worker;
    store.lease(&lead, order().policy).await?;
    let itself = desk.ready("By itself").await?;
    done(desk.by_itself(&itself, &[0]).await?);
    let (_, handed) = desk.start_approved().await?.remove(0);
    done(desk.pause(Running::MayFinish).await?);
    let asked = desk.asks(&handed.worker).await?;
    let theirs = Some(Skip::NotTheirRun.words().to_owned());
    assert_eq!(desk.with(&asked).await?, (false, theirs));
    done(desk.give(&asked, 1, 0).await?);
    done(store.take(tap(), &first, 1).await?);
    // The task is dropped and comes back after that Lead, so its end did not give it to the owner.
    let put_aside = desk.ready("Dropped").await?;
    let asks = done(desk.start(&put_aside, 0).await?);
    done(desk.hold(&put_aside).await?);
    let resting = desk.asks(&asks.worker).await?;
    assert_eq!(desk.with(&resting).await?, held_back());
    done(desk.give(&resting, 1, 0).await?);
    desk.drop(&put_aside).await?;
    desk.finish_lead(&lead).await?;
    assert_eq!(desk.with(&asked).await?, left());
    done(desk.go_on().await?);
    assert_eq!(desk.start_lead().await?, LeadStarted::NothingWaits);
    desk.take_up(&put_aside).await?;
    assert_eq!(desk.start_lead().await?, LeadStarted::NothingWaits);
    assert_eq!(desk.with(&resting).await?, dropped());
    Ok(())
}

/// The owner also gave the held one to the Lead at work, so it stayed there until that one ended.
#[tokio::test]
async fn a_lead_starts_for_the_chosen_task_without_the_question_of_a_held_one() -> Result<()> {
    for held_asks_first in [true, false] {
        let desk = Desk::open().await?;
        let store = &desk.store;
        desk.turn_lead_on().await?;
        let first = desk.ask(&desk.ready("First").await?).await?;
        let LeadStarted::New(lead) = desk.start_lead().await? else {
            panic!("no Lead")
        };
        let lead = lead.worker;
        store.lease(&lead, order().policy).await?;
        done(desk.pause(Running::MayFinish).await?);
        let (held, chosen) = (desk.ready("Held").await?, desk.ready("Chosen").await?);
        let a = done(desk.start(&held, 0).await?).worker;
        let b = done(desk.start(&chosen, 0).await?).worker;
        let early = match held_asks_first {
            true => None,
            false => Some(desk.asks(&b).await?),
        };
        let question = desk.asks(&a).await?;
        done(desk.give(&question, 1, 0).await?);
        done(desk.hold(&held).await?);
        assert_eq!(desk.with(&question).await?, LEAD);
        let other = match early {
            Some(early) => early,
            None => desk.asks(&b).await?,
        };
        done(store.take(tap(), &first, 1).await?);
        desk.finish_lead(&lead).await?;

        let LeadStarted::New(next) = desk.start_lead().await? else {
            panic!("no Lead, held first: {held_asks_first}")
        };
        assert_eq!(desk.with(&question).await?, held_back());
        assert_eq!(desk.with(&other).await?, LEAD);
        let batch = store.lease(&next.worker, order().policy).await?.unwrap();
        assert_eq!(batch.ids.len(), 1, "held first: {held_asks_first}");
    }
    Ok(())
}

/// No other Lead gets what one took, so its end counts for a dropped task too.
#[tokio::test]
async fn a_task_dropped_under_the_lead_leaves_its_question_to_the_owner() -> Result<()> {
    for paused in [true, false] {
        let desk = Desk::open().await?;
        let store = &desk.store;
        desk.turn_lead_on().await?;
        let (task, rests) = (desk.ready("Dropped").await?, desk.ready("Rests").await?);
        let taken = desk.ask(&task).await?;
        let LeadStarted::New(lead) = desk.start_lead().await? else {
            panic!("no Lead")
        };
        let lead = lead.worker;
        store.lease(&lead, order().policy).await?;
        let untaken = desk.ask(&rests).await?;
        desk.drop(&task).await?;
        desk.drop(&rests).await?;
        desk.finish_lead(&lead).await?;
        if paused {
            done(desk.pause(Running::MayFinish).await?);
        }
        desk.take_up(&task).await?;
        assert_eq!(desk.with(&taken).await?, left(), "paused: {paused}");
        assert_eq!(desk.start_lead().await?, LeadStarted::NothingWaits);
        // What no Lead took would start one, so it is the owner's too.
        desk.take_up(&rests).await?;
        assert_eq!(desk.with(&untaken).await?, dropped(), "paused: {paused}");
        assert_eq!(desk.start_lead().await?, LeadStarted::NothingWaits);
    }
    Ok(())
}

/// Nobody would start for it, and it would have 15 minutes.
#[tokio::test]
async fn a_task_taken_up_during_a_pause_leaves_no_question_with_the_lead() -> Result<()> {
    let desk = Desk::open().await?;
    desk.turn_lead_on().await?;
    let task = desk.ready("Dropped").await?;
    let question = desk.ask(&task).await?;
    assert_eq!(desk.with(&question).await?, LEAD);
    desk.drop(&task).await?;
    done(desk.pause(Running::MayFinish).await?);
    desk.take_up(&task).await?;
    assert_eq!(desk.with(&question).await?, dropped());
    Ok(())
}

/// The owner may start the Lead in a paused project, if they knew of the pause.
#[tokio::test]
async fn a_page_from_before_the_pause_starts_no_lead() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    desk.turn_lead_on().await?;
    let question = desk.ask(&desk.ready("Asks").await?).await?;
    done(desk.pause(Running::MayFinish).await?);
    let pause = desk.stands().await?.open();
    let old = Tapped::Refused(Refusal::Outdated);
    assert_eq!(desk.give(&question, 0, 0).await?, old);
    let write = async |says, shown, number| -> Result<Tapped<Option<Handed>>> {
        let order = Order {
            pause: PauseShown { number, pace: 0 },
            ..order()
        };
        let write = store.write_to_lead(
            tap(),
            &desk.project,
            Some(Word::from(says)),
            shown,
            "base",
            order,
        );
        write.await
    };
    let shown = TalkShown::default();
    assert_eq!(write("Look", shown, 0).await?, old);
    let lead = done(write("Look", shown, pause).await?).expect("a Lead");
    // One at work gets it, and nothing starts. So that needs no word about the pause.
    let said = store.talk_before("home", &desk.project, None, 1).await?;
    let shown = TalkShown {
        generation: 1,
        working: true,
        newest: said.last().unwrap().seq,
        mark: 0,
    };
    assert_eq!(done(write("And this", shown, 0).await?), None);
    assert_eq!(done(desk.give(&question, 1, 0).await?), None);
    assert_eq!(lead.worker.generation, 1);
    Ok(())
}

/// Words of people whom the owner chose do not go by themselves either.
#[tokio::test]
async fn words_of_a_chosen_person_wait() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let policy = order().policy;
    // Without that none of them goes by itself on the account, pause or not.
    done(store.set_balanced(tap(), "codex", true, false).await?);
    let task = desk.ready("Commented").await?;
    let worker = done(desk.start(&task, 0).await?).worker;
    done(
        store
            .choose_person(tap(), "letter", Some(("sam", "Sam")), true)
            .await?,
    );
    let letter = outside::link(store, "home", outside::letter("one", &task)).await?;
    let see = async |now, one: &outside::Letter| {
        outside::see(store, "home", &letter.artifact, now, one).await
    };
    let first = outside::Letter::default();
    see(1, &first).await?;
    let one = first.remark("r1", "sam", "Softer");
    see(2, &one).await?;
    done(desk.pause(Running::MayFinish).await?);
    let taken =
        async || -> Result<usize> { Ok(store.lease(&worker, policy).await?.unwrap().ids.len()) };
    assert_eq!(taken().await?, 0);
    // The owner sends it with a tap, or lets the task go on.
    let held = store.news_of_task("home", &task).await?.remove(0).held;
    let held = [held[0].id];
    let sent = store.handle_news(tap(), &letter.link, &held, true);
    done(sent.await?);
    assert_eq!(taken().await?, 1);
    see(3, &one.remark("r2", "sam", "Louder")).await?;
    assert_eq!(taken().await?, 1);
    done(desk.choose(&task).await?);
    assert_eq!(taken().await?, 2);
    Ok(())
}

#[tokio::test]
async fn a_crash_during_a_pause_leaves_all_or_nothing() -> Result<()> {
    let (mut before, mut cuts) = (0, 0);
    loop {
        let mut desk = Desk::open().await?;
        let task = desk.ready("Works").await?;
        let worker = done(desk.start(&task, 0).await?).worker;
        let shown = [(worker.phase.clone(), worker.generation)];
        let tap = named("pause");
        let pause = async |store: &Store| {
            let running = Running::Stop(&shown);
            store.pause(tap, &desk.project, 0, running).await
        };
        let whole = cut_short(cuts, pause(&desk.store)).await;
        // Another connection sees what a new Host would.
        let next = Store::open(&desk.file).await?;
        std::mem::replace(&mut desk.store, next).close().await;
        let paused = desk.stands().await?.now.is_some();
        let works = desk.phases(&task).await?[0].1 == Status::Working;
        assert_ne!(paused, works, "after {cuts}");
        if let Some(whole) = whole {
            assert_eq!(done(whole?), [worker]);
            break;
        }
        before += usize::from(!paused);
        // The page sends the same tap again.
        let project = desk.project.clone();
        let again = (desk.store).pause(tap, &project, 0, Running::Stop(&shown));
        match again.await? {
            Tapped::Done(stopped) => assert_eq!((stopped, paused), (vec![worker], false)),
            Tapped::Repeat(about) => assert_eq!((about, paused), (project, true)),
            Tapped::Refused(why) => panic!("{why:?}"),
        }
        cuts += 1;
    }
    assert!(before > 0);
    Ok(())
}

/// Number 17 had no pauses.
#[tokio::test]
async fn data_of_number_17_can_be_paused() -> Result<()> {
    let mut desk = Desk::open().await?;
    let task = desk.ready("Old").await?;
    done(desk.by_itself(&task, &[0]).await?);
    let before = "DROP VIEW task_paces; DROP VIEW held_tasks; DROP TABLE pause_words;
        DROP TABLE pauses; PRAGMA user_version = 17;";
    sqlx::raw_sql(before).execute(&desk.raw).await?;
    desk.restart().await?;
    let version = sqlx::query_scalar("PRAGMA user_version");
    let version: i64 = version.fetch_one(&desk.raw).await?;
    assert!(
        version > 17,
        "an Orchard of number 17 would start what waits"
    );
    assert_eq!(desk.stands().await?, PauseView::default());
    assert_eq!(desk.store.to_start("home").await?.len(), 1);
    done(desk.pause(Running::MayFinish).await?);
    assert!(desk.store.to_start("home").await?.is_empty());
    Ok(())
}

#[tokio::test]
async fn a_wait_reported_after_resume_still_ended_at_the_pause() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("Still waiting").await?;
    let worker = done(desk.start(&task, 0).await?).worker;
    done(desk.pause(Running::MayFinish).await?);
    done(desk.go_on().await?);
    assert_eq!(desk.store.begins_now(&worker).await?, Begins::Paused);
    Ok(())
}

#[tokio::test]
async fn a_hold_still_ends_a_wait_after_the_task_is_chosen_again() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("Chosen").await?;
    done(desk.pause(Running::MayFinish).await?);
    let worker = done(desk.start(&task, 0).await?).worker;
    done(desk.hold(&task).await?);
    done(desk.choose(&task).await?);
    assert_eq!(desk.store.begins_now(&worker).await?, Begins::Paused);
    desk.store.confirm_stopped(&worker).await?;
    let new = done(desk.start(&task, 0).await?).worker;
    assert_eq!(desk.store.begins_now(&new).await?, Begins::Now);
    Ok(())
}

#[tokio::test]
async fn a_lead_and_a_pause_in_the_same_millisecond_keep_their_order() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    done(
        store
            .set_lead(tap(), &desk.project, Some("codex"), false, None, None)
            .await?,
    );
    let question = desk.ask(&desk.ready("Asks").await?).await?;
    let lead = done(desk.give(&question, 0, 0).await?).unwrap().worker;
    done(desk.pause(Running::MayFinish).await?);
    sqlx::query(
        "UPDATE runs SET started_at=strftime('%Y-%m-%dT%H:%M:%fZ',
        (SELECT max(at) FROM pauses)/1000.0,'unixepoch') WHERE phase=?",
    )
    .bind(&lead.phase)
    .execute(&desk.raw)
    .await?;
    assert_eq!(store.begins_now(&lead).await?, Begins::Paused);
    assert_eq!(desk.with(&question).await?, held_back());
    Ok(())
}

#[tokio::test]
async fn an_old_wait_cannot_prove_it_came_after_the_last_pause() -> Result<()> {
    let mut desk = Desk::open().await?;
    let task = desk.ready("Waiting").await?;
    let worker = done(desk.start(&task, 0).await?).worker;
    done(desk.pause(Running::MayFinish).await?);
    done(desk.go_on().await?);
    sqlx::raw_sql("ALTER TABLE workers DROP COLUMN paused_since_start; PRAGMA user_version=72;")
        .execute(&desk.raw)
        .await?;
    desk.restart().await?;
    assert_eq!(desk.store.begins_now(&worker).await?, Begins::Paused);
    Ok(())
}

#[tokio::test]
async fn repeating_a_pause_or_hold_compares_the_waiters_on_screen_only() -> Result<()> {
    for hold in [false, true] {
        let desk = Desk::open().await?;
        let task = desk.ready("Waits").await?;
        if hold {
            done(desk.pause(Running::MayFinish).await?);
        }
        let worker = done(desk.start(&task, 0).await?).worker;
        let seen = [(worker.phase.clone(), worker.generation)];
        let shown = desk.sees(&task).await?;
        let id = tap();
        let send = async |waits: &[(String, i64)], on_screen: &[(String, i64)]| {
            if hold {
                desk.store
                    .hold_task(id, &task, shown, waits, on_screen)
                    .await
            } else {
                let running = Running::MayFinishBut {
                    waits,
                    shown: on_screen,
                };
                desk.store.pause(id, &desk.project, 0, running).await
            }
        };
        assert_eq!(send(&[], &seen).await?, Tapped::Refused(Refusal::Outdated));
        assert_eq!(done(send(&seen, &seen).await?), [worker]);
        assert!(matches!(send(&[], &seen).await?, Tapped::Repeat(_)));
        assert_eq!(send(&[], &[]).await?, Tapped::Refused(Refusal::Conflict));
    }
    Ok(())
}
