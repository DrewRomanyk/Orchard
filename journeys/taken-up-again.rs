//! The owner puts work aside and takes it up again. That starts nothing, whatever they had allowed before, and
//! the next agent reads once what came meanwhile. Each case runs over real connections to one SQLite file.
//! The Host, the letters and the agents are stand-ins.

mod cuts;
#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;
#[allow(dead_code)] // Each journey uses its own part of it.
mod outside;

use std::collections::BTreeSet;

use cuts::{Cuts, cut_short};
use desk::*;
use orchard_core::phase::Status;
use orchard_store::{
    Aim, Batch, Completing, LeadStarted, LinkIds, Refusal, Saving, Store, TakingUp, Tap, Tapped,
    Waiting, WaitsFor, Worker,
};
use outside::Letter;
use sqlx::Result;

const DROPPED: &str = "You dropped the task meanwhile.";
const WENT_ON: &str = "You went on without this phase meanwhile.";

/// An agent that ended its run to wait until its letter is signed.
struct Waits {
    task: String,
    phase: String,
    run: Worker,
    letter: LinkIds,
}

impl Waits {
    async fn begin(desk: &Desk, task: String, position: usize) -> Result<Self> {
        let store = &desk.store;
        let run = done(desk.start(&task, position).await?).worker;
        let letter = outside::followed(store, "home", &run.phase, &Letter::default()).await?;
        let on = [WaitsFor {
            artifact: letter.artifact.clone(),
            reading: 1,
            events: vec!["signed".into()],
        }];
        let saving = Saving {
            after: 0,
            files: "base",
            note: "",
            handled: &[],
        };
        assert_eq!(
            store.wait_for(&run, saving, &on, 7, 1).await?,
            Waiting::Began
        );
        store.confirm_stopped(&run).await?;
        Ok(Self {
            task,
            phase: run.phase.clone(),
            run,
            letter,
        })
    }

    async fn is_signed(&self, store: &Store) -> Result<()> {
        let signed = Letter {
            signed: true,
            ..Letter::default()
        };
        let news = outside::see(store, "home", &self.letter.artifact, 2, &signed).await?;
        assert_eq!(news, 1);
        Ok(())
    }

    /// Nobody goes on by itself, also not a Host that found the phase before.
    async fn rests(&self, store: &Store, why: &str) -> Result<()> {
        host_looks(store).await?;
        assert_eq!(store.to_continue("home").await?, []);
        let went = store.continue_awaited(&self.run, order()).await?;
        assert_eq!(went.unwrap_err(), Refusal::Outdated);
        let wait = store.news_waits("home", Some(&self.task)).await?.remove(0);
        assert_eq!(wait.why.as_deref(), Some(why));
        Ok(())
    }

    /// The owner starts the phase, and that agent hears the news. The one after it does not.
    async fn is_told_once(&self, desk: &Desk) -> Result<()> {
        let store = &desk.store;
        let phases = desk.phases(&self.task).await?;
        let at = phases.iter().position(|one| one.0 == self.phase).unwrap();
        assert_eq!(phases[at].1, Status::Continue, "it asks the owner");
        let next = done(desk.start(&self.task, at).await?).worker;
        let batch = store.lease(&next, order().policy).await?.unwrap();
        assert_eq!(events(&batch), ["signed"]);
        assert!(!batch.news[0].seen_before);
        let saving = Saving {
            after: 1,
            files: "base",
            note: "",
            handled: &batch.ids,
        };
        store.finish(&next, saving, "", &[], None).await?;
        store.confirm_stopped(&next).await?;
        let left = store.news_of_task("home", &self.task).await?.remove(0);
        assert_eq!((left.waiting.len(), left.given.len()), (0, 0));
        Ok(())
    }
}

fn events(batch: &Batch) -> Vec<&str> {
    batch.news.iter().map(|one| &*one.news.event).collect()
}

/// The Host looks at the clock, long after any news came.
async fn host_looks(store: &Store) -> Result<Vec<String>> {
    let kinds = BTreeSet::from(["letter".to_owned()]);
    store.end_waits("home", &kinds, 60_000).await
}

/// On its account agents may start by themselves.
async fn free() -> Result<Desk> {
    let desk = Desk::open().await?;
    let balanced = desk.store.set_balanced(tap(), "codex", true, false);
    done(balanced.await?);
    Ok(desk)
}

/// A task whose phases after the first one only read, with that one accepted.
async fn reads_at_the_end(desk: &Desk, title: &str) -> Result<String> {
    let task = desk.ready(title).await?;
    let reads = sqlx::query("UPDATE phases SET read_only=1 WHERE task=? AND position>1");
    reads.bind(&task).execute(&desk.raw).await?;
    desk.accept(&task, 0).await?;
    Ok(task)
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Signed {
    BeforeTheDrop,
    WhileDropped,
    Afterwards,
}

#[tokio::test]
async fn a_task_that_is_taken_up_again_starts_no_agent_and_loses_no_news() -> Result<()> {
    for signed in [
        Signed::BeforeTheDrop,
        Signed::WhileDropped,
        Signed::Afterwards,
    ] {
        let desk = free().await?;
        let store = &desk.store;
        let waits = Waits::begin(&desk, desk.ready("A").await?, 0).await?;
        if signed == Signed::BeforeTheDrop {
            waits.is_signed(store).await?;
            host_looks(store).await?;
            assert_eq!(store.to_continue("home").await?.len(), 1, "it would go on");
        }
        desk.drop(&waits.task).await?;
        if signed == Signed::WhileDropped {
            waits.is_signed(store).await?;
            host_looks(store).await?;
        }
        assert_eq!(store.to_continue("home").await?, []);
        desk.take_up(&waits.task).await?;
        if signed == Signed::Afterwards {
            waits.is_signed(store).await?;
        }
        waits.rests(store, DROPPED).await?;
        waits.is_told_once(&desk).await?;
    }
    Ok(())
}

/// What the next agent waits for is the owner's newer word, so it goes on by itself again.
#[tokio::test]
async fn an_agent_that_the_owner_started_since_may_wait_and_go_on() -> Result<()> {
    let desk = free().await?;
    let store = &desk.store;
    let other = Waits::begin(&desk, desk.ready("Other").await?, 0).await?;
    let task = desk.ready("A").await?;
    let first = done(desk.start(&task, 0).await?).worker;
    desk.drop(&task).await?;
    store.confirm_stopped(&first).await?;
    desk.take_up(&task).await?;
    let waits = Waits::begin(&desk, task, 0).await?;
    waits.is_signed(store).await?;
    // Another task that nobody dropped is not touched by any of it.
    other.is_signed(store).await?;
    host_looks(store).await?;
    let ready = store.to_continue("home").await?.into_iter();
    let ready: BTreeSet<_> = ready.map(|one| one.task).collect();
    assert_eq!(ready, BTreeSet::from([other.task, waits.task.clone()]));

    // It goes on. That its news came stays true, whatever happens to the task afterwards.
    store.continue_awaited(&waits.run, order()).await?.unwrap();
    desk.drop(&waits.task).await?;
    desk.take_up(&waits.task).await?;
    let came = sqlx::query_scalar::<_, bool>("SELECT by_news FROM news_waits WHERE phase=?");
    assert_eq!(came.bind(&waits.phase).fetch_all(&desk.raw).await?, [true]);
    Ok(())
}

#[tokio::test]
async fn a_crash_while_a_task_is_taken_up_starts_nothing_and_loses_nothing() -> Result<()> {
    let take_up = async |store: &Store, tap: Tap<'_>, task: &str| {
        let shown = TakingUp {
            publication: 1,
            ..TakingUp::default()
        };
        let up = store.take_up(tap, task, shown).await?;
        assert!(!matches!(up, Tapped::Refused(_)), "{up:?}");
        Ok::<_, sqlx::Error>(())
    };
    let mut cuts = Cuts::default();
    for _ in 0..Cuts::TRIES {
        let pauses = cuts.pauses;
        let mut desk = free().await?;
        let waits = Waits::begin(&desk, desk.ready("A").await?, 0).await?;
        waits.is_signed(&desk.store).await?;
        host_looks(&desk.store).await?;
        desk.drop(&waits.task).await?;
        let once = named("take up");
        let cut = cut_short(pauses, take_up(&desk.store, once, &waits.task));
        let finished = cut.await.transpose()?.is_some();
        desk.restart().await?;
        assert_eq!(
            desk.store.to_continue("home").await?,
            [],
            "after {pauses} pauses"
        );
        if cuts.enough(finished) {
            return Ok(());
        }
        // The page sends the same tap again.
        take_up(&desk.store, once, &waits.task).await?;
        waits.rests(&desk.store, DROPPED).await?;
        waits.is_told_once(&desk).await?;
    }
    panic!("only {} of {} were cut short", cuts.made, Cuts::TRIES)
}

/// Completing an initiative drops what is open in it. Opening it again starts nothing, and neither does taking
/// its task up, which opens it too.
#[tokio::test]
async fn an_initiative_that_is_opened_again_starts_no_agent() -> Result<()> {
    for opened_first in [true, false] {
        let desk = free().await?;
        let store = &desk.store;
        let aim = Aim {
            name: "Install in one step",
            goal: "",
            reached_when: "",
            wanted_by: None,
        };
        let it = done(store.create_initiative(tap(), &desk.project, aim).await?);
        let waits = Waits::begin(&desk, desk.ready("A").await?, 0).await?;
        done(store.move_task(tap(), &waits.task, None, Some(&it)).await?);
        waits.is_signed(store).await?;
        host_looks(store).await?;
        let shown = store.initiative("home", &it).await?.unwrap();
        let warning = shown.warning.unwrap();
        let states = |told: std::collections::BTreeMap<String, orchard_store::Told>| {
            let told = told.into_iter();
            told.map(|(task, told)| (task, told.state)).collect()
        };
        let (open, unchecked) = (states(warning.open), states(warning.unchecked));
        let complete = Completing {
            version: shown.version,
            results: &warning.results,
            open: &open,
            unchecked: &unchecked,
            waited_for_by: &warning.waited_for_by,
        };
        done(store.complete(tap(), &it, complete).await?);
        let version = shown.version + 1;
        assert_eq!(store.to_continue("home").await?, []);
        if opened_first {
            done(store.open_initiative(tap(), &it, version).await?);
            host_looks(store).await?;
            assert_eq!(store.to_continue("home").await?, []);
        }
        let shown = TakingUp {
            publication: 1,
            result: None,
            opens: (!opened_first).then_some((&*it, version)),
        };
        done(store.take_up(tap(), &waits.task, shown).await?);
        waits.rests(store, DROPPED).await?;
        waits.is_told_once(&desk).await?;
    }
    Ok(())
}

/// "Review is back. Nothing has started."
#[tokio::test]
async fn a_phase_that_is_brought_back_starts_no_agent_and_loses_no_news() -> Result<()> {
    for signed_before in [true, false] {
        let desk = free().await?;
        let store = &desk.store;
        let task = reads_at_the_end(&desk, "A").await?;
        let waits = Waits::begin(&desk, task, 1).await?;
        if signed_before {
            waits.is_signed(store).await?;
            host_looks(store).await?;
            assert_eq!(store.to_continue("home").await?.len(), 1, "it would go on");
        }
        let rest = store.task("home", &waits.task).await?.unwrap().rest;
        let rest = rest.expect("the rest only reads");
        done(store.leave_out(tap(), &waits.task, &rest).await?);
        let left = store.task("home", &waits.task).await?.unwrap().left_out;
        let left = left.unwrap().id;
        done(store.bring_back(tap(), &waits.task, &left).await?);
        if !signed_before {
            waits.is_signed(store).await?;
        }
        waits.rests(store, WENT_ON).await?;
        waits.is_told_once(&desk).await?;
    }
    Ok(())
}

/// The Lead would start for a question that nobody read yet. One that a Lead has read stays with that one.
#[tokio::test]
async fn a_question_of_a_task_that_is_taken_up_starts_no_lead() -> Result<()> {
    let desk = free().await?;
    let store = &desk.store;
    let lead = store.set_lead(tap(), &desk.project, Some("codex"), true, None, None);
    done(lead.await?);
    let (policy, reach) = (order().policy, order().reach);
    let start = || store.start_lead("home", &desk.project, "base", policy, reach);

    let new = desk.ready("New").await?;
    let question = desk.ask(&new).await?;
    desk.drop(&new).await?;
    desk.take_up(&new).await?;
    let asked = store.request("home", &question).await?.unwrap();
    assert!(!asked.with_lead);
    assert_eq!(asked.owner_because.as_deref(), Some(DROPPED));
    assert_eq!(start().await?, LeadStarted::NothingWaits);

    let read = desk.ready("Read").await?;
    let question = desk.ask(&read).await?;
    let LeadStarted::New(lead) = start().await? else {
        panic!("no Lead")
    };
    let batch = store.lease(&lead.worker, policy).await?.unwrap();
    assert!(batch.messages.iter().any(|line| line.about == question));
    desk.drop(&read).await?;
    desk.take_up(&read).await?;
    assert!(store.request("home", &question).await?.unwrap().with_lead);
    Ok(())
}
