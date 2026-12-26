//! The owner removes a project from the list and brings it back. Nothing of it is deleted, and until
//! it is back nothing in it starts or changes. Each case runs over real connections to one SQLite
//! file. The Host, its Lead and workers are stand-ins.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use std::collections::BTreeSet;

use desk::*;
use orchard_core::{handoff::Blocked, lead::Skip, phase::Status};
use orchard_store::{
    Ending, Finished, Left, NewDraft, NewSending, PauseShown, Progress, Refusal, Removing, Running,
    Saving, SeenRemoving, SendingState, Stood, Store, TakingUp, Tap, Tapped, There, UpstreamView,
    Worker,
};
use sqlx::Result;

const REMOVED: Refusal = Refusal::ProjectRemoved;
const PAUSED: Refusal = Refusal::Handoff(Blocked::Paused);

/// What the page sends back when the owner taps "Remove it".
#[derive(Clone)]
struct Card {
    newest: i64,
    stops: Vec<(String, i64)>,
    open_tasks: i64,
    pull_requests: Vec<(String, i64)>,
    waited_for_by: Vec<String>,
}

impl Card {
    fn of(shown: &Removing) -> Self {
        let runs = shown.running.iter();
        let requests = shown.pull_requests.iter();
        let waiters = shown.waited_for_by.iter();
        Self {
            newest: shown.newest,
            stops: runs
                .map(|one| (one.phase.clone(), one.generation))
                .collect(),
            open_tasks: shown.open_tasks,
            pull_requests: requests.map(|one| (one.task.clone(), one.number)).collect(),
            waited_for_by: waiters.map(|(id, _)| id.clone()).collect(),
        }
    }

    fn seen(&self) -> SeenRemoving<'_> {
        SeenRemoving {
            newest: self.newest,
            stops: &self.stops,
            open_tasks: self.open_tasks,
            pull_requests: &self.pull_requests,
            waited_for_by: &self.waited_for_by,
        }
    }
}

trait Removals {
    async fn card(&self) -> Result<Card>;
    async fn remove_as(&self, tap: Tap<'_>, card: &Card) -> Result<Tapped<Vec<Worker>>>;
    async fn remove(&self) -> Result<Vec<Worker>>;
    async fn bring_back(&self) -> Result<()>;
    /// The names of the listed projects, and of the ones that were removed.
    async fn lists(&self) -> Result<(usize, usize)>;
    /// Another project in the same Orchard. The cases go on with the first one.
    async fn elsewhere(&mut self) -> Result<String>;
    async fn in_project<T>(&mut self, project: &str, work: impl AsyncFn(&Desk) -> T) -> T;
    async fn sends(&self, task: &str) -> Result<(String, i64)>;
}

impl Removals for Desk {
    async fn card(&self) -> Result<Card> {
        Ok(Card::of(&self.store.removing("home", &self.project).await?))
    }

    async fn remove_as(&self, tap: Tap<'_>, card: &Card) -> Result<Tapped<Vec<Worker>>> {
        self.store
            .remove_project(tap, &self.project, card.seen())
            .await
    }

    async fn remove(&self) -> Result<Vec<Worker>> {
        Ok(done(self.remove_as(tap(), &self.card().await?).await?))
    }

    async fn bring_back(&self) -> Result<()> {
        let removed = self.store.removed_projects("home").await?;
        let own = removed.iter().find(|one| one.id == self.project).unwrap();
        done(
            (self.store)
                .bring_project_back(tap(), &own.id, own.pause)
                .await?,
        );
        Ok(())
    }

    async fn lists(&self) -> Result<(usize, usize)> {
        let listed = self.store.projects("home").await?;
        Ok((
            listed.len(),
            self.store.removed_projects("home").await?.len(),
        ))
    }

    async fn elsewhere(&mut self) -> Result<String> {
        new_project(&self.store).await
    }

    async fn in_project<T>(&mut self, project: &str, work: impl AsyncFn(&Desk) -> T) -> T {
        let own = std::mem::replace(&mut self.project, project.to_owned());
        let made = work(self).await;
        self.project = own;
        made
    }

    /// All of the task is accepted, and the owner sends it. It has not arrived yet.
    async fn sends(&self, task: &str) -> Result<(String, i64)> {
        let place = UpstreamView {
            host: "github.com".into(),
            repository: "tide/timer".into(),
            branch: "main".into(),
        };
        let set = (self.store).set_upstream(tap(), &self.project, Some(&place), None);
        done(set.await?);
        let new = NewSending {
            result: self.accept_all(task).await?,
            host: "github.com".into(),
            repository: "tide/timer".into(),
            public: false,
            internal: false,
            base: "main".into(),
            branch: "orchard/x".into(),
            parent: "base".into(),
            files: "base".into(),
            author: "Kim <kim@example.com>".into(),
            title: "Alarms".into(),
            text: String::new(),
            credit: "Made with Orchard".into(),
            at: 1,
            commit: "sent".into(),
            onto: None,
            joined: None,
        };
        let sending = done(self.store.send(tap(), task, &new, None).await?);
        Ok((sending.id, sending.tries))
    }
}

/// The one in the issue: two workers are at it, and it is brought back a day later.
#[tokio::test]
async fn a_removed_project_is_gone_until_it_is_brought_back_paused() -> Result<()> {
    let mut desk = Desk::open().await?;
    let other = desk.elsewhere().await?;
    let there = desk.in_project(&other, async |desk| desk.ready("Elsewhere").await);
    let there = there.await?;
    let (a, b) = (desk.ready("A").await?, desk.ready("B").await?);
    let first = done(desk.start(&a, 0).await?);
    let second = done(desk.start(&b, 0).await?);
    let waits = desk.ready("Approved").await?;
    done(desk.by_itself(&waits, &[0, 1]).await?);
    assert_eq!(desk.store.to_start("home").await?.len(), 1);
    // One of them saved something, and the other one has a question for the owner.
    let saving = Saving {
        after: 0,
        files: "half",
        note: "Half of it",
        handled: &[],
    };
    desk.store.lease(&first.worker, order().policy).await?;
    let saved = desk.store.save(&first.worker, saving).await?;
    assert_eq!(saved, Progress::Saved(1));

    let shown = desk.store.removing("home", &desk.project).await?;
    assert_eq!((shown.running.len(), shown.open_tasks), (2, 3));
    assert!(shown.pull_requests.is_empty() && shown.waited_for_by.is_empty());
    let mut stopped = desk.remove().await?;
    stopped.sort_by(|a, b| a.phase.cmp(&b.phase));
    let mut both = vec![first.worker.clone(), second.worker.clone()];
    both.sort_by(|a, b| a.phase.cmp(&b.phase));
    assert_eq!(stopped, both);
    for worker in &both {
        (desk.store).end_run(worker, Ending::Lost, "", None).await?;
        desk.store.confirm_stopped(worker).await?;
    }

    for _ in 0..2 {
        assert_eq!(desk.lists().await?, (1, 1));
        let removed = desk.store.removed_projects("home").await?.remove(0);
        assert_eq!((&*removed.id, removed.open_tasks), (&*desk.project, 3));
        assert_eq!((&*removed.repo, &*removed.by), ("/repo", "drew"));
        let inbox = desk.store.inbox("home").await?;
        assert!(inbox.tasks.iter().all(|task| task.project == other));
        assert_eq!(inbox.paused, [""; 0]);
        assert!(desk.store.to_start("home").await?.is_empty());
        assert!(desk.store.leads_to_start("home").await?.is_empty());
        let phase = desk.phases(&waits).await?.remove(0).0;
        let start = (desk.store).start_approved("home", &phase, "base", order(), Some("drew"));
        assert_eq!(start.await?.err(), Some(PAUSED));
        // A link to one of its tasks still finds it, and says why nothing can be done there.
        assert!(desk.plan(&a).await?.removed);
        assert!(!desk.plan(&there).await?.removed);
        desk.restart().await?;
    }

    desk.bring_back().await?;
    assert_eq!(desk.lists().await?, (2, 0));
    let view = desk.store.projects("home").await?;
    let view = view.into_iter().find(|one| one.id == desk.project).unwrap();
    assert!(view.pause.now.is_some(), "it came back paused");
    assert!(desk.store.to_start("home").await?.is_empty());
    let held = (desk.store)
        .starts_when_it_goes_on("home", &desk.project)
        .await?;
    assert_eq!((held.len(), &held[0].task), (1, &waits));
    for task in [&a, &b] {
        assert_eq!(desk.phases(task).await?[0].1, Status::Stopped);
    }
    // The next worker goes on from what was saved.
    let again = done(desk.start(&a, 0).await?);
    assert_eq!((again.after, &*again.files), (1, "half"));

    let list = [(held[0].phase.clone(), held[0].approval)];
    let go_on = (desk.store).go_on(tap(), &desk.project, view.pause.number, &list);
    done(go_on.await?);
    assert_eq!(desk.store.to_start("home").await?.len(), 1);
    Ok(())
}

/// Every kind of thing that a tap can be about. That each tap names what it is about is for the
/// next case, and the whole program makes every tap in `what-is-told.rs`.
#[tokio::test]
async fn a_page_from_before_the_removal_changes_nothing() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let task = desk.ready("Alarms").await?;
    let phase = desk.phases(&task).await?.remove(0).0;
    let delivered = done(desk.start(&task, 0).await?);
    let result = desk.propose(&delivered).await?;
    let asks = desk.ready("Asks").await?;
    let question = desk.ask(&asks).await?;
    let dropped = desk.ready("Dropped").await?;
    desk.drop(&dropped).await?;
    let seen = desk.sees(&task).await?;
    done(
        (store)
            .pause(tap(), &desk.project, 0, Running::MayFinish)
            .await?,
    );
    let pause = PauseShown {
        number: desk.sees(&task).await?.number,
        ..seen
    };
    desk.remove().await?;

    let no = Tapped::Refused(REMOVED);
    assert_eq!(desk.decide(store, tap(), &result).await?, no);
    assert_eq!(
        store.revise(tap(), &task, "Another", 1).await?.err(),
        REMOVED
    );
    assert_eq!(store.take(tap(), &question, 1).await?, no);
    assert_eq!(store.choose_task(tap(), &asks, pause).await?, no);
    assert_eq!(store.hold_task(tap(), &asks, pause).await?, no);
    assert_eq!(store.grant(tap(), &phase, "push").await?, no);
    let up = TakingUp {
        publication: 1,
        ..TakingUp::default()
    };
    assert_eq!(store.take_up(tap(), &dropped, up).await?, no);
    assert_eq!(desk.new_task("New", None).await?.err(), REMOVED);
    let go_on = store.go_on(tap(), &desk.project, pause.number, &[]);
    assert_eq!(go_on.await?, no);
    let lead = store.set_lead(tap(), &desk.project, Some("codex"), true, None, None);
    assert_eq!(lead.await?.err(), REMOVED);
    let start = (store)
        .start(tap(), &phase, "base", &[], &[], order())
        .await?;
    assert_eq!(start.err(), REMOVED);

    // What was delivered in time is there, and waits for the owner again.
    desk.bring_back().await?;
    let inbox = store.inbox("home").await?;
    let found = inbox.tasks.iter().find(|one| one.id == task).unwrap();
    assert_eq!(found.phases[0].status, Status::Result);
    done(desk.decide(store, tap(), &result).await?);
    Ok(())
}

trait Why {
    fn err(self) -> Refusal;
}

impl<T: std::fmt::Debug> Why for Tapped<T> {
    fn err(self) -> Refusal {
        match self {
            Tapped::Refused(why) => why,
            other => panic!("{other:?}"),
        }
    }
}

/// The taps that a removed project does not refuse, and why.
const STILL: &[(&str, &str)] = &[
    ("create_project", "about no project that is there"),
    ("bring_project_back", "ends it"),
    ("stop", "a worker can be stopped at any time"),
    ("decline_proposal", "asks after its project, see below"),
    ("accept_proposal", "asks after its project, see below"),
    ("let_draft", "about a connected tool"),
    (
        "draft_tap",
        "a text for the owner, which can become a task elsewhere",
    ),
    ("allow_reader", "about a connected tool"),
    ("take_back_reader", "about a connected tool"),
    ("start_thread", "a thread belongs to no project"),
    ("write_in_thread", "a thread belongs to no project"),
    ("put_away", "a thread belongs to no project"),
    ("set_budget", "about an account"),
    ("set_balanced", "about an account"),
    ("set_starts", "about an account"),
];

/// Whoever adds a tap says what it touches. If that is no project, it needs a reason here.
#[test]
fn only_what_is_about_no_project_is_not_refused() {
    let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/src");
    let mut free = BTreeSet::new();
    for file in std::fs::read_dir(folder).unwrap() {
        let path = file.unwrap().path();
        // Accounts and plugins are not part of a project.
        if path.ends_with("plugins.rs") {
            continue;
        }
        let text = std::fs::read_to_string(&path).unwrap_or_default();
        for method in text.split(" async fn ").skip(1) {
            if method.contains("Touches::NoWork)") {
                let name = method.split(['(', '<']).next().unwrap();
                free.insert(name.to_owned());
            }
        }
    }
    let known: BTreeSet<_> = STILL.iter().map(|(name, _)| (*name).to_owned()).collect();
    assert_eq!(free, known);
}

#[tokio::test]
async fn a_card_that_is_out_of_date_removes_nothing() -> Result<()> {
    let mut desk = Desk::open().await?;
    let sent = desk.ready("Sent").await?;
    let on = desk.sends(&sent).await?;
    let opened = SendingState::Opened {
        number: 7,
        as_sent: true,
        stood: Stood::Open,
        merged_as: None,
    };
    let there = There {
        branch: Some(true),
        request: Some(true),
    };
    (desk.store)
        .sent("home", (&on.0, on.1), &opened, there)
        .await?;
    let own = desk.ready("Alarms").await?;
    let other = desk.elsewhere().await?;
    let waits = [self::on(&own)];
    let waiter = desk.in_project(&other, async |desk| {
        let waiter = desk.ready("Waits").await?;
        done(
            desk.store
                .set_plan(tap(), &waiter, plan(0, &waits))
                .await?
                .unwrap(),
        );
        Ok::<_, sqlx::Error>(waiter)
    });
    let waiter = waiter.await?;
    let worker = done(desk.start(&own, 0).await?).worker;
    let card = desk.card().await?;
    assert_eq!(card.stops, [(worker.phase.clone(), worker.generation)]);
    assert_eq!(card.pull_requests, [(sent.clone(), 7)]);
    assert_eq!(card.waited_for_by, std::slice::from_ref(&waiter));

    type Change = fn(&mut Card);
    let changes: [(&str, Change); 5] = [
        ("newest", |card| card.newest += 1),
        ("stops", |card| card.stops.clear()),
        ("open tasks", |card| card.open_tasks += 1),
        ("pull requests", |card| card.pull_requests[0].1 = 8),
        ("waiters", |card| card.waited_for_by.clear()),
    ];
    for (what, change) in changes {
        let mut old = card.clone();
        change(&mut old);
        let said = desk.remove_as(tap(), &old).await?;
        assert_eq!(said, Tapped::Refused(Refusal::Outdated), "{what}");
        assert_eq!(desk.lists().await?, (2, 0), "{what}");
        assert_eq!(desk.phases(&own).await?[0].1, Status::Working, "{what}");
    }
    // A worker that ended by itself since is no reason to ask again.
    let mut ended = card.clone();
    ended.stops.push(("p999".into(), 1));
    let stopped = done(desk.remove_as(tap(), &ended).await?);
    assert_eq!(stopped, [worker]);

    // The one that waits goes on waiting, says why, and the owner can take the wait away.
    let plan_now = desk.plan(&waiter).await?;
    let says = format!("{:?}", plan_now.waits);
    assert!(
        says.contains("“Alarms” was removed from the list."),
        "{says}"
    );
    let free = plan(plan_now.version, &[]);
    done(desk.store.set_plan(tap(), &waiter, free).await?.unwrap());
    // GitHub is asked about the pull request again once the project is back.
    desk.bring_back().await?;
    assert_eq!(
        (desk.store)
            .open_sendings("home", &desk.project)
            .await?
            .len(),
        1
    );
    Ok(())
}

#[tokio::test]
async fn half_a_pull_request_is_finished_or_left_first() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("Alarms").await?;
    let on = desk.sends(&task).await?;
    let refused = Tapped::Refused(Refusal::HalfSent("Alarms".into()));
    assert_eq!(desk.remove_as(tap(), &desk.card().await?).await?, refused);
    let half = SendingState::Half {
        why: "GitHub did not answer.".into(),
        seen: String::new(),
    };
    let there = There {
        branch: Some(true),
        request: Some(false),
    };
    (desk.store)
        .sent("home", (&on.0, on.1), &half, there)
        .await?;
    let shown = desk.store.removing("home", &desk.project).await?;
    assert_eq!(shown.half_sent, [(task.clone(), "Alarms".to_owned())]);
    assert_eq!(desk.remove_as(tap(), &desk.card().await?).await?, refused);
    assert_eq!(desk.lists().await?, (1, 0));

    let was = desk.store.half_sendings("home").await?.remove(0).1;
    let leave = (desk.store).leave_sending(tap(), &task, (&on.0, on.1), Some(&was));
    done(leave.await?);
    desk.remove().await?;
    assert_eq!(desk.lists().await?, (0, 1));
    Ok(())
}

/// The run takes a moment to end. What it calls meanwhile changes nothing, and what it saved stays.
#[tokio::test]
async fn a_worker_and_a_lead_that_are_cut_off_add_nothing_more() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    done(store.set_balanced(tap(), "codex", true, false).await?);
    let lead = store.set_lead(tap(), &desk.project, Some("codex"), true, None, None);
    done(lead.await?);
    let asks = desk.ready("Asks").await?;
    let question = desk.ask(&asks).await?;
    let order = order();
    let lead = store.start_lead("home", &desk.project, "base", order.policy, order.reach);
    let orchard_store::LeadStarted::New(lead) = lead.await? else {
        panic!("no Lead")
    };
    let lead = lead.worker;
    store.lease(&lead, order.policy).await?;
    let task = desk.ready("Alarms").await?;
    let handed = done(desk.start(&task, 0).await?);
    store.lease(&handed.worker, order.policy).await?;
    let saving = |after| Saving {
        after,
        files: "half",
        note: "Half of it",
        handled: &[],
    };
    let saved = store.save(&handed.worker, saving(0)).await?;
    assert_eq!(saved, Progress::Saved(1));

    let mut stopped = desk.remove().await?;
    stopped.sort_by(|a, b| a.phase.cmp(&b.phase));
    assert!(stopped.contains(&lead) && stopped.contains(&handed.worker));
    let late = store
        .finish(&handed.worker, saving(1), "Done", &[], None)
        .await?;
    assert!(matches!(late, Finished::NotSaved(_)), "{late:?}");
    let late = store.save(&handed.worker, saving(1)).await?;
    assert!(!matches!(late, Progress::Saved(_)), "{late:?}");
    assert_eq!(store.lease(&lead, order.policy).await?, None);
    let up = store.pass_up(&lead, &question, 1, "Both fit", None).await?;
    assert!(!matches!(up, orchard_store::Moved::Done(_)), "{up:?}");
    let view = store.task("home", &task).await?.unwrap();
    assert_eq!(view.phases[0].save.as_ref().unwrap().number, 1);
    // No Lead comes for the question, so it is with the owner once the project is back.
    let asked = store.request("home", &question).await?.unwrap();
    let because = Skip::Paused.words();
    assert_eq!(
        (asked.with_lead, asked.owner_because.as_deref()),
        (false, Some(because))
    );
    let none = store.start_lead("home", &desk.project, "base", order.policy, order.reach);
    assert!(!matches!(none.await?, orchard_store::LeadStarted::New(_)));
    Ok(())
}

/// A connected tool does not see the project, so it cannot leave anything for it. What it left
/// before waits for the owner.
#[tokio::test]
async fn a_connected_tool_leaves_nothing_for_a_removed_project() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let token = &*"t".repeat(64);
    let reader = done(store.allow_reader(tap(), "Claude Code", token).await?);
    done(store.let_draft(tap(), &reader, true, 0).await?);
    let new = NewDraft {
        project: &desk.project,
        title: "Bells",
        outcome: "They ring.",
        design: "",
    };
    let left = store.leave_draft("home", token, "a", new).await?;
    assert!(matches!(left, Left::Here { .. }), "{left:?}");
    desk.remove().await?;
    let left = store.leave_draft("home", token, "b", new).await?;
    assert_eq!(left, Left::NoProject);
    assert_eq!(store.drafts("home").await?.len(), 1);
    Ok(())
}

/// An Orchard from before knows no removed projects. It shows this one paused, and once the owner
/// lets it go on there, it is simply back. Otherwise something hidden would run.
#[tokio::test]
async fn a_pause_that_an_older_orchard_ends_brings_the_project_back() -> Result<()> {
    let mut desk = Desk::open().await?;
    let task = desk.ready("Approved").await?;
    done(desk.by_itself(&task, &[0]).await?);
    desk.remove().await?;
    let older = "UPDATE pauses SET ended_at=at+1, ended_by='drew' WHERE ended_at IS NULL";
    sqlx::raw_sql(older).execute(&desk.raw).await?;
    desk.restart().await?;
    assert_eq!(desk.lists().await?, (1, 0));
    assert_eq!(desk.store.to_start("home").await?.len(), 1);
    // The next removal is another one.
    desk.remove().await?;
    assert_eq!(desk.lists().await?, (0, 1));
    Ok(())
}

/// A project that was paused before, with a task that the owner let go on in that pause.
#[tokio::test]
async fn a_task_that_went_on_in_an_earlier_pause_is_held_too() -> Result<()> {
    let desk = Desk::open().await?;
    let task = desk.ready("Chosen").await?;
    done(desk.by_itself(&task, &[0]).await?);
    done(
        (desk.store)
            .pause(tap(), &desk.project, 0, Running::MayFinish)
            .await?,
    );
    let shown = desk.sees(&task).await?;
    done(desk.store.choose_task(tap(), &task, shown).await?);
    assert_eq!(desk.store.to_start("home").await?.len(), 1);
    desk.remove().await?;
    assert!(desk.store.to_start("home").await?.is_empty());
    desk.bring_back().await?;
    assert!(desk.store.to_start("home").await?.is_empty());
    Ok(())
}

/// The page can send a tap twice, and one that is old names a removal from before.
#[tokio::test]
async fn bringing_back_is_for_the_removal_on_screen() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let card = desk.card().await?;
    let twice = named("remove");
    done(desk.remove_as(twice, &card).await?);
    let again = desk.remove_as(twice, &card).await?;
    assert!(!matches!(again, Tapped::Done(_)), "{again:?}");
    assert_eq!(desk.lists().await?, (0, 1));
    let first = store.removed_projects("home").await?.remove(0).pause;
    let back = named("back");
    done(store.bring_project_back(back, &desk.project, first).await?);
    let again = store.bring_project_back(back, &desk.project, first).await?;
    assert_eq!(again, Tapped::Repeat(desk.project.clone()));
    desk.remove().await?;
    let old = store
        .bring_project_back(tap(), &desk.project, first)
        .await?;
    assert_eq!(old, Tapped::Refused(Refusal::Outdated));
    assert_eq!(desk.lists().await?, (0, 1));
    Ok(())
}

#[tokio::test]
async fn a_crash_during_the_removal_leaves_all_or_nothing() -> Result<()> {
    let (mut before, mut cuts) = (0, 0);
    loop {
        let mut desk = Desk::open().await?;
        let task = desk.ready("Works").await?;
        let worker = done(desk.start(&task, 0).await?).worker;
        let card = desk.card().await?;
        let whole = cut_short(cuts, desk.remove_as(named("remove"), &card)).await;
        // Another connection sees what a new Host would.
        let next = Store::open(&desk.file).await?;
        std::mem::replace(&mut desk.store, next).close().await;
        let removed = desk.lists().await? == (0, 1);
        let works = desk.phases(&task).await?[0].1 == Status::Working;
        let paused = "SELECT count(*) FROM pauses";
        let paused: i64 = sqlx::query_scalar(paused).fetch_one(&desk.raw).await?;
        assert_eq!((works, paused == 0), (!removed, !removed), "after {cuts}");
        if let Some(whole) = whole {
            assert_eq!(done(whole?), [worker]);
            break;
        }
        before += usize::from(!removed);
        cuts += 1;
    }
    assert!(before > 0);
    Ok(())
}

/// Number 40 had no removals.
#[tokio::test]
async fn data_of_number_40_can_be_removed() -> Result<()> {
    let mut desk = Desk::open().await?;
    let before = "DROP VIEW removed_projects; DROP TABLE removals; PRAGMA user_version = 40;";
    sqlx::raw_sql(before).execute(&desk.raw).await?;
    desk.restart().await?;
    let version = sqlx::query_scalar("PRAGMA user_version");
    let version: i64 = version.fetch_one(&desk.raw).await?;
    assert!(version > 40, "an Orchard of number 40 would show it");
    desk.remove().await?;
    assert_eq!(desk.lists().await?, (0, 1));
    Ok(())
}
