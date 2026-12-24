//! The owner pauses a project, and nothing in it starts by itself until it goes on, except for tasks
//! that they choose. Each case runs over real connections to one SQLite file. The Host, its Leads and
//! workers are stand-ins.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use desk::*;
use orchard_core::{AccountKind, Budget, RoutePolicy, handoff::Blocked, lead::Skip, phase::Status};
use orchard_store::{
    Answered, ByItself, Change, Choice, Ending, Handed, LeadShown, LeadStarted, Order, PauseView,
    Refusal, Running, Saving, StartsByItself, StartsShown, Store, Tap, Tapped, ToStart, Who,
    Worker,
};
use sqlx::Result;

const PAUSED: Refusal = Refusal::Handoff(Blocked::Paused);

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

    async fn with(&self, question: &str) -> Result<(bool, Option<String>)> {
        let asked = self.store.request("home", question).await?.unwrap();
        Ok((asked.with_lead, asked.owner_because))
    }
}

/// With the owner, because the project is paused.
fn held_back() -> (bool, Option<String>) {
    (false, Some(Skip::Paused.words().into()))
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
    assert_eq!(desk.stands().await?, paused);
    done(desk.go_on().await?);
    let ended = PauseView {
        number: paused.number,
        now: None,
    };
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
    let phases = [desk.phases(&approved).await?.remove(0).0];
    let starts = StartsByItself {
        starts: ByItself {
            account: "claude",
            phases: &phases,
            policy,
            signed_in: Some("drew"),
            before: StartsShown::default(),
        },
        publication: 1,
        newest: 1,
        plan: 0,
    };
    // The approval is saved also during a pause, and holds back until the end of it.
    done(desk.pause(Running::MayFinish).await?);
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
    assert_eq!(start(&phases[0], Some("ana")).await?.unwrap_err(), ask);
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
    let mut stopped = done(desk.pause(Running::Stop(&all)).await?);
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

/// Everything is for it as if nobody had paused.
#[tokio::test]
async fn a_chosen_task_goes_on_until_it_is_held_again() -> Result<()> {
    let mut desk = Desk::open().await?;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    for task in [&a, &b] {
        done(desk.by_itself(task, &[0, 1, 2]).await?);
    }
    const OLD: Tapped<()> = Tapped::Refused(Refusal::Outdated);
    assert_eq!(desk.store.choose_task(tap(), &a, 0).await?, OLD, "no pause");
    done(desk.pause(Running::MayFinish).await?);
    let pause = desk.stands().await?.open();
    assert_eq!(desk.store.choose_task(tap(), &a, pause + 1).await?, OLD);
    done(desk.store.choose_task(tap(), &a, pause).await?);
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

    done(store.hold_task(tap(), &a, pause).await?);
    assert_eq!(store.hold_task(tap(), &a, pause).await?, OLD, "it is held");
    desk.finish(&second).await?;
    assert!(desk.start_approved().await?.is_empty());
    assert_eq!(desk.held().await?.len(), 2);

    // The next pause holds everything again, and a page from before it chooses nothing.
    done(store.choose_task(tap(), &a, pause).await?);
    done(desk.go_on().await?);
    done(desk.pause(Running::MayFinish).await?);
    assert_eq!(desk.stands().await?.now.unwrap().goes_on, [""; 0]);
    assert_eq!(store.choose_task(tap(), &a, pause).await?, OLD);
    assert_eq!(store.go_on(tap(), &desk.project, pause, &[]).await?, OLD);
    let twice = store.pause(tap(), &desk.project, pause, Running::MayFinish);
    assert_eq!(twice.await?, Tapped::Refused(Refusal::Outdated));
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
    let pause = desk.stands().await?.open();
    // As from a page that was open before the pause, or before there were any.
    let old = start(tap(), 0).await?;
    assert_eq!(old, Tapped::Refused(Refusal::Outdated));
    assert_eq!(desk.phases(&a).await?[0].1, Status::Ready);
    let handed = done(start(named("start"), pause).await?);
    let again = start(named("start"), pause).await?;
    assert_eq!(again, Tapped::Repeat(phase.clone()));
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
    done(store.hold_task(tap(), &b, pause).await?);
    done(desk.start(&b, 0).await?);
    let mut both = [a, b];
    both.sort();
    assert_eq!(desk.stands().await?.now.unwrap().goes_on, both);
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

    let pause = desk.stands().await?.open();
    for (task, _) in &workers[2..] {
        done(desk.store.choose_task(tap(), task, pause).await?);
    }
    let held = desk.asks(&workers[3].1).await?;
    assert_eq!(desk.with(&held).await?, LEAD);
    done(desk.store.hold_task(tap(), &workers[3].0, pause).await?);
    assert_eq!(desk.with(&held).await?, held_back());
    let chosen = desk.asks(&workers[2].1).await?;
    assert_eq!(desk.with(&chosen).await?, LEAD);
    assert!(matches!(desk.start_lead().await?, LeadStarted::New(_)));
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
    let dropped = desk.ready("Dropped").await?;
    let resting = desk.ask(&dropped).await?;
    desk.drop(&dropped).await?;
    done(desk.pause(Running::MayFinish).await?);
    desk.take_up(&dropped).await?;
    assert_eq!(desk.with(&taken).await?, LEAD);
    assert_eq!(desk.with(&untaken).await?, held_back());

    // The owner gives it one with a tap, which the pause leaves alone.
    let version = store.request("home", &untaken).await?.unwrap().version;
    let shown = LeadShown {
        generation: lead.generation,
        working: true,
        ..LeadShown::default()
    };
    let ask = store.ask_lead(tap(), &untaken, version, shown, "base", order());
    assert_eq!(done(ask.await?), None, "it works already");
    store.lease(&lead, policy).await?;
    assert_eq!(desk.with(&untaken).await?, LEAD);
    assert_eq!(desk.with(&resting).await?, held_back());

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

/// A question that the owner gave to a Lead is no right to start one later.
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
    let version = store.request("home", &second).await?.unwrap().version;
    let shown = LeadShown {
        generation: 1,
        working: true,
        ..LeadShown::default()
    };
    let ask = store.ask_lead(tap(), &second, version, shown, "base", order());
    done(ask.await?);
    done(store.take(tap(), &first, 1).await?);
    let saving = Saving {
        after: 0,
        files: "notes",
        note: "",
        handled: &[],
    };
    store.finish_lead(&lead, saving).await?;
    store.confirm_stopped(&lead).await?;
    assert_eq!(desk.with(&second).await?, LEAD);
    let skipped = LeadStarted::Skipped(Skip::Paused);
    assert_eq!(desk.start_lead().await?, skipped);
    assert_eq!(desk.with(&second).await?, held_back());
    Ok(())
}

/// Comments of people whom the owner chose do not start anything either.
#[tokio::test]
async fn a_comment_of_a_chosen_person_waits() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let policy = order().policy;
    let task = desk.ready("Commented").await?;
    let worker = done(desk.start(&task, 0).await?).worker;
    let choose = store.choose("home", "github", Who::Account("sam"));
    choose.await?;
    let comment = Change {
        space: "home",
        connection: "github",
        delivery: "1",
        artifact: "pr",
        kind: "comment_added",
        revision: "c1",
        key: "",
        value: "Softer",
        required: false,
        author: "sam",
    };
    store.record(comment).await?;
    let held = "INSERT INTO deliveries(space,phase,seq,state)
        SELECT 'home', ?, max(seq), 'held' FROM events";
    let held = sqlx::query(held).bind(&worker.phase);
    held.execute(&desk.raw).await?;
    let ready = async || store.sends_itself("home", &worker.phase, policy).await;
    assert_eq!(ready().await?.len(), 1);
    done(desk.pause(Running::MayFinish).await?);
    assert!(ready().await?.is_empty());
    let batch = store.lease(&worker, policy).await?.unwrap();
    assert!(batch.ids.is_empty());
    // The owner sends it with a tap, or lets the task go on.
    let pause = desk.stands().await?.open();
    done(store.choose_task(tap(), &task, pause).await?);
    let ready = ready().await?;
    assert_eq!(ready.len(), 1);
    done(store.hold_task(tap(), &task, pause).await?);
    let sent = store.send_shown("home", &worker.phase, &ready, policy);
    assert_eq!(sent.await?, 1);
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
    let before = "DROP VIEW held_tasks; DROP TABLE going_on; DROP TABLE pauses;
        PRAGMA user_version = 17;";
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
