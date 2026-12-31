// Guards rights, data: words that were taken back reach nobody, and none arrive twice
// Runs with: any
// In Orchard: yes
//! What becomes of the owner's words to an agent, and until when they can change them or take them
//! back: in a thread, with a project's Lead and with whoever works on a task. Each case runs over real
//! connections to one SQLite file. The Host and its agents are stand-ins.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use desk::*;
use orchard_store::{
    AboutKind, Aim, Approve, ChangesShown, Decide, Ending, Fate, FateState, Finds, Handed,
    LeadStatus, MessageAbout, MessageView, NewWords, Order, OwnWords, Progress, Receiver, Refusal,
    Saving, Store, TalkShown, TalkView, Tapped, UpTo, Verdict, Word, Worker,
};
use sqlx::Result;

const EMPTY: Finds<'_> = Finds {
    base: "empty",
    reads: None,
};

fn to_waits(fate: &Fate) -> (FateState, bool, bool) {
    (fate.state, fate.may_change, fate.may_take_back)
}

const WAITS: (FateState, bool, bool) = (FateState::Waits, true, true);

struct InThread {
    desk: Desk,
    id: String,
    agent: Worker,
}

impl InThread {
    async fn begin(says: &str) -> Result<Self> {
        let desk = Desk::open().await?;
        let start = (desk.store).start_thread(tap(), says, None, "empty", order());
        let (id, handed) = done(start.await?);
        Ok(Self {
            desk,
            id,
            agent: handed.worker,
        })
    }

    async fn write(&self, tap: orchard_store::Tap<'_>, says: Option<&str>) -> Result<i64> {
        self.write_as(tap, says, self.shown().await?).await?;
        Ok(self.shown().await?.newest)
    }

    async fn write_as(
        &self,
        tap: orchard_store::Tap<'_>,
        says: Option<&str>,
        shown: TalkShown,
    ) -> Result<Tapped<Option<Handed>>> {
        let store = &self.desk.store;
        (store.write_in_thread(tap, &self.id, says, shown, EMPTY, order())).await
    }

    async fn shown(&self) -> Result<TalkShown> {
        let view = self.desk.store.thread("home", &self.id).await?.unwrap();
        Ok(TalkShown {
            generation: view.run.generation,
            working: view.status == LeadStatus::Working,
            newest: view.newest,
            mark: 0,
        })
    }

    fn change<'a>(&'a self, message: i64, was: &'a str, says: Option<&'a str>) -> NewWords<'a> {
        NewWords {
            of: OwnWords::Thread(&self.id),
            message,
            was,
            says,
        }
    }

    async fn changes(&self, message: i64, was: &str, says: Option<&str>) -> Result<Tapped<()>> {
        let change = self.change(message, was, says);
        self.desk.store.change_words(tap(), change).await
    }

    async fn line(&self, seq: i64) -> Result<TalkView> {
        let lines = (self.desk.store).thread_before("home", &self.id, None, 50);
        let line = lines.await?.into_iter().find(|line| line.seq == seq);
        Ok(line.unwrap())
    }

    async fn fate(&self, seq: i64) -> Result<Fate> {
        Ok(self.line(seq).await?.fate.unwrap())
    }

    /// What the agent reads now.
    async fn reads(&self, agent: &Worker) -> Result<Vec<String>> {
        let talk = self.desk.store.talk_for_lead(agent, 20).await?.unwrap();
        assert_eq!(talk.left_out, 0);
        Ok(talk.lines.into_iter().map(|line| line.says).collect())
    }
}

/// An agent gets the last wording and only that. From then on nothing changes any more.
#[tokio::test]
async fn words_can_change_until_an_agent_gets_them() -> Result<()> {
    let thread = InThread::begin("Why is it slow?").await?;
    let first = thread.shown().await?.newest;
    let second = thread.write(tap(), Some("Look at the cash.")).await?;
    assert_eq!(to_waits(&thread.fate(second).await?), WAITS);
    assert_eq!(thread.fate(second).await?.at, None);

    let wrong = [
        (second, "Something else", Some("New"), Refusal::Outdated),
        (second, "Look at the cash.", Some(" "), Refusal::NoteNeeded),
        (99, "Look at the cash.", Some("New"), Refusal::Missing),
    ];
    for (message, was, says, why) in wrong {
        let refused = thread.changes(message, was, says).await?;
        assert_eq!(refused, why.into(), "{message} {was}");
    }
    let once = named("once");
    let change = thread.change(second, "Look at the cash.", Some(" Look at the cache. "));
    let store = &thread.desk.store;
    let cursor = store.changes("home", None).await?.cursor;
    done(store.change_words(once, change).await?);
    assert_eq!(
        store.change_words(once, change).await?,
        Tapped::Repeat(thread.id.clone())
    );
    let other = thread.change(second, "Look at the cash.", Some("Another"));
    let other = store.change_words(once, other).await?;
    assert_eq!(other, Refusal::Conflict.into());
    let told = store.changes("home", Some(cursor)).await?.threads;
    assert!(told.contains(&thread.id), "every open page hears of it");
    // A page that still shows the first wording decides nothing.
    let late = thread.changes(second, "Look at the cash.", None).await?;
    assert_eq!(late, Refusal::Outdated.into());

    let read = thread.reads(&thread.agent).await?;
    assert_eq!(read, ["Why is it slow?", "Look at the cache."]);
    let got = thread.fate(second).await?;
    assert_eq!(to_waits(&got), (FateState::Got, false, false));
    let at = got.at.expect("it says when");
    for (message, was) in [(first, "Why is it slow?"), (second, "Look at the cache.")] {
        for says in [Some("New"), None] {
            let refused = thread.changes(message, was, says).await?;
            assert_eq!(refused, Refusal::AlreadyGiven.into(), "{message} {says:?}");
        }
    }
    // It asks again and gets the same, and the time stays the one when it got it first.
    assert_eq!(thread.reads(&thread.agent).await?, read);
    assert_eq!(thread.fate(second).await?.at, Some(at));
    let reply = store.reply_to_owner(&thread.agent, "a", second, "The cache.");
    reply.await?;
    let read = thread.fate(second).await?;
    assert_eq!(to_waits(&read), (FateState::Read, false, false));
    let refused = thread.changes(second, "Look at the cache.", None).await?;
    assert_eq!(refused, Refusal::AlreadyGiven.into());
    Ok(())
}

/// What was taken back reaches nobody, holds back nobody and does not come back, also not with the tap
/// that wrote it.
#[tokio::test]
async fn words_that_were_taken_back_reach_nobody() -> Result<()> {
    let thread = InThread::begin("Why is it slow?").await?;
    let store = &thread.desk.store;
    let first = thread.shown().await?.newest;
    let kept = thread.changes(first, "Why is it slow?", None).await?;
    assert_eq!(kept, Refusal::ThreadBegins.into(), "or it would be empty");
    let begins = to_waits(&thread.fate(first).await?);
    assert_eq!(begins, (FateState::Waits, true, false));
    done(
        thread
            .changes(first, "Why is it slow?", Some("Why so slow?"))
            .await?,
    );
    thread.reads(&thread.agent).await?;
    let reply = store.reply_to_owner(&thread.agent, "a", first, "The cache.");
    reply.await?;

    let (shown, once) = (thread.shown().await?, named("words"));
    let wrote = thread.write_as(once, Some("My secret"), shown).await?;
    assert_eq!(done(wrote), None);
    let second = thread.shown().await?.newest;
    let after = store.standing(&thread.agent).await?.unwrap().after;
    let saving = Saving {
        after,
        files: "empty",
        handled: &[],
        note: "",
    };
    let held = store.finish_lead(&thread.agent, saving).await?;
    assert_eq!(held, Progress::OwnerWaits);
    done(thread.changes(second, "My secret", None).await?);
    let twice = thread.changes(second, "", None).await?;
    assert_eq!(twice, Refusal::Outdated.into());

    // The page keeps its place, so what the owner writes next is about what they see.
    let line = thread.line(second).await?;
    assert_eq!(line.says, "");
    let gone = to_waits(line.fate.as_ref().unwrap());
    assert_eq!(gone, (FateState::TakenBack, false, false));
    assert_eq!(thread.shown().await?.newest, second);
    let again = thread.write_as(once, Some("My secret"), shown).await?;
    assert_eq!(again, Tapped::Repeat(thread.id.clone()));
    let view = store.thread("home", &thread.id).await?.unwrap();
    assert_eq!(view.waits, None, "it asks for no tap");
    let read = thread.reads(&thread.agent).await?;
    assert_eq!(read, ["Why so slow?", "The cache."]);
    let answered = store.reply_to_owner(&thread.agent, "b", second, "Hm.");
    assert_eq!(answered.await?, orchard_store::LeadSaid::NotAsked);
    let saved = store.finish_lead(&thread.agent, saving).await?;
    assert!(matches!(saved, Progress::Saved(_)), "{saved:?}");
    Ok(())
}

/// An agent that got a message can end before it says anything about it. Then nobody knows whether it
/// read it, and that is what the page says. The next one gets it again, and only a tap starts that one.
#[tokio::test]
async fn nobody_says_that_an_agent_read_what_it_only_got() -> Result<()> {
    let thread = InThread::begin("One").await?;
    let first = thread.shown().await?.newest;
    thread.reads(&thread.agent).await?;
    let second = thread.write(tap(), Some("Two")).await?;
    let got = thread.fate(first).await?;
    // Until its end is proven, nobody says that it has ended or that another one gets this.
    let store = &thread.desk.store;
    assert!(
        store
            .end_run(&thread.agent, Ending::Failed, "", None)
            .await?
    );
    let may_work = thread.fate(first).await?;
    assert_eq!(to_waits(&may_work), (FateState::MayWork, false, false));
    assert_eq!(may_work.at, got.at);
    assert_eq!(
        to_waits(&thread.fate(second).await?),
        WAITS,
        "it never got it"
    );
    assert!(store.confirm_stopped(&thread.agent).await?);
    store.set_aside(&thread.agent, None).await?;

    let unsure = thread.fate(first).await?;
    assert_eq!(to_waits(&unsure), (FateState::Unsure, false, false));
    assert_eq!(unsure.at, got.at);
    let refused = thread.changes(first, "One", Some("Other")).await?;
    assert_eq!(refused, Refusal::AlreadyGiven.into(), "it can have read it");
    assert_eq!(to_waits(&thread.fate(second).await?), WAITS);
    assert_eq!(thread.shown().await?.generation, 1, "nothing started");

    // The owner can still change what nobody got, and it is for the next one.
    done(thread.changes(second, "Two", Some("Two or three")).await?);
    let shown = thread.shown().await?;
    let next = done(thread.write_as(tap(), None, shown).await?).unwrap();
    let read = thread.reads(&next.worker).await?;
    assert_eq!(read, ["One", "Two or three"]);
    let again = thread.fate(first).await?;
    assert_eq!(again.state, FateState::Got);
    assert!(again.at >= got.at, "the time of the last one that got it");
    Ok(())
}

/// Only the newest messages say how they stand, so these reach back to the first one that waits.
#[tokio::test]
async fn a_message_that_waits_is_among_the_newest_however_many_came_after_it() -> Result<()> {
    let thread = InThread::begin("One").await?;
    let store = &thread.desk.store;
    thread.reads(&thread.agent).await?;
    let first = thread.shown().await?.newest;
    let answer = store.reply_to_owner(&thread.agent, "a", first, "Yes");
    answer.await?;
    let waits = thread.write(tap(), Some("Two")).await?;
    for _ in 0..4 {
        let seq = thread.write(tap(), Some("Never mind")).await?;
        done(thread.changes(seq, "Never mind", None).await?);
    }
    let lines = async |before| store.thread_before("home", &thread.id, before, 2).await;
    let newest = lines(None).await?;
    assert_eq!((newest.len(), newest[0].seq), (5, waits));
    assert_eq!(to_waits(newest[0].fate.as_ref().unwrap()), WAITS);
    assert_eq!(lines(Some(waits)).await?.len(), 2, "older ones by the page");
    done(thread.changes(waits, "Two", None).await?);
    assert_eq!(lines(None).await?.len(), 2);
    Ok(())
}

/// A thread that came with a message goes back together with it.
#[tokio::test]
async fn a_message_to_the_lead_goes_back_with_the_thread_it_handed_over() -> Result<()> {
    let thread = InThread::begin("Why is it slow?").await?;
    let store = &thread.desk.store;
    let project = &thread.desk.project;
    let lead = store.set_lead(tap(), project, Some("codex"), false, None, None);
    done(lead.await?);
    let aim = Aim {
        name: "Quiet nights",
        goal: "",
        reached_when: "",
        wanted_by: None,
    };
    let initiative = done(store.create_initiative(tap(), project, aim).await?);
    let about = MessageAbout {
        kind: AboutKind::Task,
        task: thread.desk.ready("Bells").await?,
        thing: None,
        says: "Task: Bells".into(),
    };
    let write = async |says, with: Option<UpTo<'_>>, shown| {
        // All or none, because only the second message has them.
        let word = Word {
            says,
            thread: with,
            about: with.map(|_| &about),
            initiative: with.map(|_| &*initiative),
            aim: None,
            draft: None,
        };
        let wrote = store.write_to_lead(tap(), project, Some(word), shown, "base", order());
        wrote.await
    };
    let up_to = UpTo {
        thread: &thread.id,
        newest: thread.shown().await?.newest,
    };
    let lead = done(write("Plan it", None, TalkShown::default()).await?).unwrap();
    let one = store.talk_before("home", project, None, 9).await?[0].seq;
    let shown = TalkShown {
        generation: lead.worker.generation,
        working: true,
        newest: one,
        mark: 0,
    };
    done(write("Do this", Some(up_to), shown).await?);
    let two = store.talk_before("home", project, None, 9).await?[1].seq;
    let change = |message, was, says| NewWords {
        of: OwnWords::Lead(project),
        message,
        was,
        says,
    };
    // Each talk knows only its own.
    let other = NewWords {
        of: OwnWords::Lead("elsewhere"),
        ..change(two, "Do this", None)
    };
    let missing = store.change_words(tap(), other).await?;
    assert_eq!(missing, Refusal::Missing.into());
    let handed = async || store.thread("home", &thread.id).await;
    assert_eq!(handed().await?.unwrap().handed_to.len(), 1);
    let line = &store.talk_before("home", project, None, 9).await?[1];
    assert!(line.initiative.is_some());
    assert_eq!(line.about.as_ref(), Some(&about));
    let taken = store.change_words(tap(), change(two, "Do this", None));
    done(taken.await?);
    assert!(handed().await?.unwrap().handed_to.is_empty());
    let line = &store.talk_before("home", project, None, 9).await?[1];
    assert_eq!((&*line.says, &line.thread), ("", &None));
    assert_eq!(line.initiative, None, "nobody wants anything there");
    assert_eq!(line.about, None, "no words are left that are about it");
    let change = store.change_words(tap(), change(one, "Plan it", Some("Plan it well")));
    done(change.await?);
    let talk = store.talk_for_lead(&lead.worker, 20).await?.unwrap();
    assert!(talk.threads.is_empty());
    let says: Vec<_> = talk.lines.iter().map(|line| &*line.says).collect();
    assert_eq!(says, ["Plan it well"], "also the first one can change");
    Ok(())
}

/// A Lead gets a whole thread with a message, also what no agent of the thread got yet.
#[tokio::test]
async fn words_that_a_lead_read_with_their_thread_stay() -> Result<()> {
    let thread = InThread::begin("Why is it slow?").await?;
    let store = &thread.desk.store;
    let project = &thread.desk.project;
    let lead = store.set_lead(tap(), project, Some("codex"), false, None, None);
    done(lead.await?);
    let second = thread.write(tap(), Some("Only at night")).await?;
    let third = thread.write(tap(), Some("Never mind")).await?;
    let with = UpTo {
        thread: &thread.id,
        newest: second,
    };
    let word = Word {
        says: "Plan it",
        thread: Some(with),
        about: None,
        initiative: None,
        aim: None,
        draft: None,
    };
    let shown = TalkShown::default();
    let wrote = store.write_to_lead(tap(), project, Some(word), shown, "base", order());
    let lead = done(wrote.await?).unwrap();
    assert_eq!(to_waits(&thread.fate(second).await?), WAITS);
    let read = store.talk_for_lead(&lead.worker, 20).await?.unwrap();
    assert_eq!(read.threads[0].lines.len(), 2);
    for (seq, was) in [(second - 1, "Why is it slow?"), (second, "Only at night")] {
        let refused = thread.changes(seq, was, Some("Other words")).await?;
        assert_eq!(refused, Refusal::AlreadyGiven.into());
    }
    let refused = thread.changes(second, "Only at night", None).await?;
    assert_eq!(refused, Refusal::AlreadyGiven.into());
    // The agent of the thread did not get it, and the Lead did not get the last one.
    let fate = thread.fate(second).await?;
    assert_eq!(to_waits(&fate), (FateState::Waits, false, false));
    done(thread.changes(third, "Never mind", None).await?);
    Ok(())
}

/// A thread that is too long for the Lead comes without its oldest messages.
#[tokio::test]
async fn words_that_a_lead_had_no_room_for_can_still_change() -> Result<()> {
    let thread = InThread::begin("Why is it slow?").await?;
    let store = &thread.desk.store;
    let project = &thread.desk.project;
    let lead = store.set_lead(tap(), project, Some("codex"), false, None, None);
    done(lead.await?);
    let short = thread.write(tap(), Some("Only at night")).await?;
    let long = "x".repeat(4000);
    let mut newest = short;
    for _ in 0..15 {
        newest = thread.write(tap(), Some(&long)).await?;
    }
    let word = Word {
        says: "Plan it",
        thread: Some(UpTo {
            thread: &thread.id,
            newest,
        }),
        about: None,
        initiative: None,
        aim: None,
        draft: None,
    };
    let shown = TalkShown::default();
    let wrote = store.write_to_lead(tap(), project, Some(word), shown, "base", order());
    let lead = done(wrote.await?).unwrap();
    let read = store.talk_for_lead(&lead.worker, 20).await?.unwrap();
    let oldest = read.threads[0].lines[0].seq;
    assert!(read.threads[0].left_out >= 2 && oldest > short);
    let refused = thread.changes(oldest, &long, None).await?;
    assert_eq!(refused, Refusal::AlreadyGiven.into());
    done(thread.changes(short, "Only at night", None).await?);
    Ok(())
}

struct OnTask {
    desk: Desk,
    task: String,
    phase: String,
}

impl OnTask {
    async fn begin() -> Result<Self> {
        let desk = Desk::open().await?;
        let task = desk.ready("Bells").await?;
        let phase = desk.phases(&task).await?[0].0.clone();
        Ok(Self { desk, task, phase })
    }

    async fn note(&self, says: &str, generation: i64, working: bool) -> Result<i64> {
        self.note_at(0, says, generation, working).await
    }

    /// To `phase`, which is the step at this place.
    async fn note_at(&self, at: usize, says: &str, generation: i64, working: bool) -> Result<i64> {
        let receiver = Receiver {
            generation,
            working,
            outdates: None,
        };
        done((self.desk.store.note(tap(), &self.phase, says, 1, receiver)).await?);
        let view = self.desk.store.task("home", &self.task).await?.unwrap();
        Ok(view.phases[at].waiting.last().unwrap().id)
    }

    /// Those that wait, and those that were handled.
    async fn messages(&self) -> Result<(Vec<MessageView>, Vec<MessageView>)> {
        let view = self.desk.store.task("home", &self.task).await?.unwrap();
        let phase = view.phases.into_iter().next().unwrap();
        Ok((phase.waiting, phase.taken_up))
    }

    async fn change(&self, id: i64, was: &str, says: Option<&str>) -> Result<Tapped<()>> {
        self.change_under(1, id, was, says).await
    }

    /// From a page that shows this approval.
    async fn change_under(
        &self,
        publication: i64,
        id: i64,
        was: &str,
        says: Option<&str>,
    ) -> Result<Tapped<()>> {
        let change = NewWords {
            of: OwnWords::Note {
                phase: &self.phase,
                publication,
            },
            message: id,
            was,
            says,
        };
        self.desk.store.change_words(tap(), change).await
    }

    async fn fate(&self) -> Result<(FateState, bool, bool)> {
        let (waiting, taken) = self.messages().await?;
        let one = waiting.first().or(taken.first()).unwrap();
        Ok(to_waits(one.fate.as_ref().unwrap()))
    }

    async fn gets(&self, worker: &Worker) -> Result<Vec<String>> {
        let batch = self.desk.store.lease(worker, order().policy).await?;
        let messages = batch.unwrap().messages.into_iter();
        Ok(messages.map(|message| message.value).collect())
    }
}

fn save(handled: &[i64], after: i64) -> Saving<'_> {
    Saving {
        after,
        files: "files",
        note: "",
        handled,
    }
}

#[tokio::test]
async fn a_note_can_change_until_the_worker_gets_it() -> Result<()> {
    let on = OnTask::begin().await?;
    let store = &on.desk.store;
    let worker = done(on.desk.start(&on.task, 0).await?).worker;
    let id = on.note("Louder", 1, true).await?;
    assert_eq!(on.fate().await?, WAITS);
    let cursor = store.changes("home", None).await?.cursor;
    done(on.change(id, "Louder", Some("Softer")).await?);
    let told = store.changes("home", Some(cursor)).await?.tasks;
    assert!(told.contains(&on.task), "every open page hears of it");
    let refused = on.change(id, "Louder", None).await?;
    assert_eq!(refused, Refusal::Outdated.into());
    // A tap that starts a worker names what was on screen, so other words need another name.
    let new = on.messages().await?.0[0].id;
    assert_ne!(new, id);
    let first = id;
    let id = new;
    let second = on.note("And twice", 1, true).await?;
    done(on.change(second, "And twice", None).await?);
    let refused = on.change(second, "And twice", Some("Back")).await?;
    assert_eq!(refused, Refusal::Outdated.into(), "it is gone for good");

    // It keeps its place and its time, so a correction that came later still comes after it.
    let later = on.note("No, just as it is", 1, true).await?;
    let before = on.messages().await?.0[0].at.clone();
    done(on.change(id, "Softer", Some("softer")).await?);
    let waits = on.messages().await?.0;
    assert_eq!((&*waits[0].text, &waits[0].at), ("softer", &before));
    assert_eq!((waits[0].first, waits[1].id), (Some(first), later));
    done(on.change(waits[0].id, "softer", Some("Softer")).await?);
    done(on.change(later, "No, just as it is", None).await?);
    let last = &on.messages().await?.0[0];
    assert_eq!(last.first, Some(first));
    let id = last.id;

    assert_eq!(on.gets(&worker).await?, ["Softer"]);
    assert_eq!(on.fate().await?, (FateState::Got, false, false));
    for says in [Some("Louder"), None] {
        let refused = on.change(id, "Softer", says).await?;
        assert_eq!(refused, Refusal::AlreadyGiven.into());
    }
    let saved = store.save(&worker, save(&[id], 0)).await?;
    assert_eq!(saved, Progress::Saved(1));
    let (waiting, taken) = on.messages().await?;
    assert!(waiting.is_empty());
    let fate = taken[0].fate.as_ref().unwrap();
    assert_eq!(fate.state, FateState::Read);
    assert!(fate.at.is_some());
    Ok(())
}

/// A worker cannot end while it did not get a note. One that was taken back holds back nobody.
#[tokio::test]
async fn a_note_that_was_taken_back_holds_back_no_result() -> Result<()> {
    let on = OnTask::begin().await?;
    let store = &on.desk.store;
    let worker = done(on.desk.start(&on.task, 0).await?).worker;
    let id = on.note("Louder", 1, true).await?;
    let ends = async || store.finish(&worker, save(&[], 0), "Done", &[], None).await;
    let held = ends().await?;
    assert!(
        matches!(&held, orchard_store::Finished::NotSaved(Progress::Unread)),
        "{held:?}"
    );
    done(on.change(id, "Louder", None).await?);
    let ended = ends().await?;
    assert!(
        matches!(&ended, orchard_store::Finished::Proposed(_)),
        "{ended:?}"
    );
    Ok(())
}

#[tokio::test]
async fn a_note_that_a_lost_worker_got_goes_to_the_next_one_as_it_was() -> Result<()> {
    let on = OnTask::begin().await?;
    let store = &on.desk.store;
    let worker = done(on.desk.start(&on.task, 0).await?).worker;
    let id = on.note("Louder", 1, true).await?;
    let has_it = async || Ok::<_, sqlx::Error>(on.messages().await?.0[0].has_it);
    assert!(!has_it().await?, "it is on its way");
    on.gets(&worker).await?;
    assert!(has_it().await?);
    assert!(store.end_run(&worker, Ending::Lost, "", None).await?);
    assert!(!has_it().await?, "nobody has it, and the next one gets it");
    assert_eq!(
        on.fate().await?,
        (FateState::MayWork, false, false),
        "nobody else gets it as long as this one may still work"
    );
    assert!(store.confirm_stopped(&worker).await?);
    assert_eq!(on.fate().await?, (FateState::Unsure, false, false));
    store.set_aside(&worker, None).await?;
    let next = done(on.desk.start(&on.task, 0).await?).worker;
    // It waits again, and still nobody knows whether the first one read it.
    assert_eq!(on.fate().await?, (FateState::Unsure, false, false));
    let refused = on.change(id, "Louder", None).await?;
    assert_eq!(refused, Refusal::AlreadyGiven.into());
    assert_eq!(on.gets(&next).await?, ["Louder"]);
    assert_eq!(on.fate().await?, (FateState::Got, false, false));
    Ok(())
}

/// Why a result went back is on record, so the worker reads the same words there.
#[tokio::test]
async fn the_reason_of_a_decision_stays() -> Result<()> {
    let on = OnTask::begin().await?;
    let store = &on.desk.store;
    let worker = done(on.desk.start(&on.task, 0).await?).worker;
    let ended = store.finish(&worker, save(&[], 0), "Done", &[], None);
    let orchard_store::Finished::Proposed(result) = ended.await? else {
        panic!("no result")
    };
    let decide = Decide {
        touched: None,
        result: &result,
        commit: "files",
        publication: 1,
        checks: &[],
        verdict: Verdict::SendBack,
        note: "Too loud",
    };
    done(store.decide(tap(), decide).await?);
    let id = on.messages().await?.0[0].id;
    assert_eq!(on.fate().await?, (FateState::Waits, false, false));
    for says in [Some("Fine"), None] {
        let refused = on.change(id, "Too loud", says).await?;
        assert_eq!(refused, Refusal::Outdated.into());
    }
    Ok(())
}

/// The owner approved again since the note was written. Its new words are from now, so they count, and
/// whoever takes over hears of them. Those of a page that shows the earlier approval change nothing.
#[tokio::test]
async fn other_words_for_a_note_count_under_the_approval_of_now() -> Result<()> {
    let on = OnTask::begin().await?;
    let store = &on.desk.store;
    let steps = on.desk.phases(&on.task).await?;
    sqlx::query("UPDATE phases SET part_of='Build', shares_agent=1 WHERE id IN (?,?)")
        .bind(&steps[0].0)
        .bind(&steps[1].0)
        .execute(&on.desk.raw)
        .await?;
    on.note("Twice", 0, false).await?;
    let id = on.note("Louder", 0, false).await?;
    let gone = on.note("Never mind", 0, false).await?;
    let again = Approve {
        revision: 1,
        newest: 1,
        publication: 1,
        plan: on.desk.plan(&on.task).await?.version,
        accepted: 0,
        closes: &[],
        stops: &[],
        outdates: &[],
        left_out: None,
        review: None,
        starts: None,
        drafts: None,
        optional: &[],
        rollouts: &[],
        changes: ChangesShown::default(),
    };
    done(store.approve(tap(), &on.task, again).await?);
    let refused = on.change(id, "Louder", Some("Softer")).await?;
    assert_eq!(refused, Refusal::Outdated.into());
    done(on.change_under(2, id, "Louder", Some("Softer")).await?);
    done(on.change_under(2, gone, "Never mind", None).await?);
    let starts = async |at: usize| -> Result<Handed> {
        let view = store.task("home", &on.task).await?.unwrap();
        let waits: Vec<_> = view.phases[at].waiting.iter().map(|one| one.id).collect();
        let order = Order {
            publication: 2,
            pause: on.desk.sees(&on.task).await?,
            plan: on.desk.plan(&on.task).await?.version,
            ..order()
        };
        let started = store.start(tap(), &steps[at].0, "base", &[], &waits, order);
        Ok(done(started.await?))
    };
    let begun = starts(0).await?;
    assert_eq!(on.gets(&begun.worker).await?, ["Twice", "Softer"]);
    let result = on.desk.propose(&begun).await?;
    let decide = Decide {
        touched: None,
        result: &result,
        commit: "base",
        publication: 2,
        checks: &[],
        verdict: Verdict::Accept {
            despite_checks: false,
        },
        note: "",
    };
    done(store.decide(tap(), decide).await?);
    let next = starts(1).await?.worker;
    let told = store.told_before(&next).await?;
    let told: Vec<_> = told.iter().map(|(_, one)| &*one.text).collect();
    assert_eq!(
        told,
        ["Softer"],
        "what was said before the approval is over"
    );
    Ok(())
}

/// One agent does both steps in one conversation. Still each message is for one of them, and what the first one
/// got without a word about it is there for whoever takes its place.
#[tokio::test]
async fn a_message_stays_with_its_step_also_if_the_steps_share_an_agent() -> Result<()> {
    let mut on = OnTask::begin().await?;
    let steps = on.desk.phases(&on.task).await?;
    let (first, second) = (steps[0].0.clone(), steps[1].0.clone());
    sqlx::query("UPDATE phases SET part_of='Build', shares_agent=1 WHERE id IN (?,?)")
        .bind(&first)
        .bind(&second)
        .execute(&on.desk.raw)
        .await?;
    let begun = done(on.desk.start(&on.task, 0).await?);
    let one = on.note("Louder", 1, true).await?;
    let id = on.note("Twice", 1, true).await?;
    done(on.change(id, "Twice", Some("Three times")).await?);
    done(on.change(one, "Louder", Some("Softer")).await?);
    let gone = on.note("Never mind", 1, true).await?;
    done(on.change(gone, "Never mind", None).await?);

    // The next step has not begun, and what it is told already waits for it.
    on.phase.clone_from(&second);
    let id = on.note_at(1, "Then paint it", 0, false).await?;
    let gone = on.note_at(1, "Then burn it", 0, false).await?;
    assert_eq!(on.gets(&begun.worker).await?, ["Softer", "Three times"]);
    done(
        on.change(id, "Then paint it", Some("Then paint it red"))
            .await?,
    );
    done(on.change(gone, "Then burn it", None).await?);
    assert!(on.gets(&begun.worker).await?.len() == 2, "only its own");

    // At the end of the step a message that nobody got holds it back, so none is left behind.
    on.phase.clone_from(&first);
    let last = on.note("And clean up", 1, true).await?;
    let store = &on.desk.store;
    let ends = store.finish(&begun.worker, save(&[], 0), "Done", &[], None);
    assert!(matches!(
        ends.await?,
        orchard_store::Finished::NotSaved(Progress::Unread)
    ));
    done(on.change(last, "And clean up", None).await?);
    on.desk.finish(&begun).await?;
    let waiting = on.messages().await?.0;
    let states: Vec<_> = (waiting.iter())
        .map(|one| to_waits(one.fate.as_ref().unwrap()))
        .collect();
    assert_eq!(states, [(FateState::Unsure, false, false); 2]);

    // The tap that starts the next step names what waits for it, in the words on screen.
    let refused = on.desk.start(&on.task, 1).await?;
    assert!(matches!(refused, Tapped::Refused(Refusal::Outdated)));
    let view = store.task("home", &on.task).await?.unwrap();
    let waits: Vec<_> = view.phases[1].waiting.iter().map(|one| one.id).collect();
    let order = Order {
        pause: on.desk.sees(&on.task).await?,
        plan: on.desk.plan(&on.task).await?.version,
        ..order()
    };
    let started = store.start(tap(), &second, "base", &[], &waits, order);
    let next = done(started.await?).worker;
    let told = store.told_before(&next).await?;
    let told: Vec<_> = told.iter().map(|(_, one)| &*one.text).collect();
    assert_eq!(told, ["Softer", "Three times"]);
    assert_eq!(on.gets(&next).await?, ["Then paint it red"]);
    let told = store.told_before(&next).await?;
    assert_eq!(told.len(), 2, "its own come only as messages");
    Ok(())
}

/// The owner changes a message in the very moment in which the agent asks for it. Either it gets the
/// new words, or the owner hears that it has the old ones.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_agent_and_the_owner_never_have_different_words() -> Result<()> {
    let thread = InThread::begin("One").await?;
    let on = OnTask::begin().await?;
    let worker = done(on.desk.start(&on.task, 0).await?).worker;
    thread.reads(&thread.agent).await?;
    let others = [&thread.desk, &on.desk].map(|desk| Store::open(&desk.file));
    let [of_thread, of_task] = others;
    let (of_thread, of_task) = (of_thread.await?, of_task.await?);
    let (mut before, mut after) = (0, 0);
    // An agent gets no more than twenty at once that have no answer.
    for round in 0..18 {
        let (old, new) = (format!("old {round}"), format!("new {round}"));
        // Half of them are taken back.
        let says = (round % 2 == 0).then_some(&*new);
        let seq = thread.write(tap(), Some(&old)).await?;
        let id = on.note(&old, 1, true).await?;
        let change = thread.change(seq, &old, says);
        let (changed, read) = tokio::join!(
            of_thread.change_words(tap(), change),
            thread.reads(&thread.agent)
        );
        let of_note = NewWords {
            of: OwnWords::Note {
                phase: &on.phase,
                publication: 1,
            },
            message: id,
            was: &old,
            says,
        };
        let (noted, got) = tokio::join!(of_task.change_words(tap(), of_note), on.gets(&worker));
        for (changed, read) in [(changed?, read?), (noted?, got?)] {
            let has = |words: &str| read.iter().any(|one| one == words);
            match changed {
                Tapped::Done(()) => {
                    assert!(!has(&old), "{read:?}");
                    assert_eq!(has(&new), says.is_some(), "{read:?}");
                    before += 1;
                }
                refused => {
                    assert_eq!(refused, Refusal::AlreadyGiven.into());
                    assert!(has(&old) && !has(&new), "{read:?}");
                    after += 1;
                }
            }
        }
    }
    assert_eq!(before + after, 36);
    Ok(())
}

/// The next worker can be the one whose end nobody can prove. Whoever got the note is another one, which has
/// ended.
#[tokio::test]
async fn only_whoever_got_a_note_may_still_work_on_it() -> Result<()> {
    let on = OnTask::begin().await?;
    let store = &on.desk.store;
    let first = done(on.desk.start(&on.task, 0).await?).worker;
    on.note("Louder", 1, true).await?;
    on.gets(&first).await?;
    assert!(store.end_run(&first, Ending::Lost, "", None).await?);
    assert!(store.confirm_stopped(&first).await?);
    store.set_aside(&first, None).await?;
    // The times say who got it, and two of them can be the same.
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    let second = done(on.desk.start(&on.task, 0).await?).worker;
    assert!(store.end_run(&second, Ending::Lost, "", None).await?);
    assert_eq!(on.fate().await?, (FateState::Unsure, false, false));
    Ok(())
}

/// Data from before does not say when an agent got a message. Whatever one can have got stays as it is.
#[tokio::test]
async fn data_from_before_claims_neither_that_an_agent_got_a_message_nor_that_none_did()
-> Result<()> {
    let thread = InThread::begin("One").await?;
    let first = thread.shown().await?.newest;
    thread.reads(&thread.agent).await?;
    let second = thread.write(tap(), Some("Two")).await?;
    let task = thread.desk.ready("Bells").await?;
    let phase = thread.desk.phases(&task).await?[0].0.clone();
    let on = OnTask {
        task,
        phase,
        desk: thread.desk,
    };
    let worker = done(on.desk.start(&on.task, 0).await?).worker;
    let got = on.note("Louder", 1, true).await?;
    on.gets(&worker).await?;
    let store = &on.desk.store;
    assert!(store.end_run(&worker, Ending::Lost, "", None).await?);
    assert!(store.confirm_stopped(&worker).await?);
    store.set_aside(&worker, None).await?;
    // This one ends before it asks for anything, so no agent ever gets this note.
    let worker = done(on.desk.start(&on.task, 0).await?).worker;
    let never = on.note("Slower", 2, true).await?;
    assert!(store.end_run(&worker, Ending::Failed, "", None).await?);
    assert!(store.confirm_stopped(&worker).await?);
    store.set_aside(&worker, None).await?;
    let worker = done(on.desk.start(&on.task, 0).await?).worker;
    let new = on.note("Twice", 3, true).await?;
    // The number just below the one that brought this.
    let before =
        "ALTER TABLE deliveries DROP COLUMN given; ALTER TABLE deliveries DROP COLUMN first;
        ALTER TABLE lead_messages DROP COLUMN given;
        ALTER TABLE thread_messages DROP COLUMN given; PRAGMA user_version = 64;";
    sqlx::raw_sql(before).execute(&on.desk.raw).await?;

    let store = Store::open(&on.desk.file).await?;
    let lines = store.thread_before("home", &thread.id, None, 9).await?;
    let of = |seq| {
        let line = lines.iter().find(|line| line.seq == seq).unwrap();
        line.fate.clone().unwrap()
    };
    assert_eq!(to_waits(&of(first)), (FateState::Got, false, false));
    assert_eq!(of(first).at, None, "nobody wrote that down");
    // A Lead can have got it with its thread, and what said so can be deleted with the project.
    assert_eq!(to_waits(&of(second)), (FateState::Waits, false, false));
    let waiting = on.messages().await?.0;
    let of = |id| {
        let note = waiting.iter().find(|note| note.id == id).unwrap();
        to_waits(note.fate.as_ref().unwrap())
    };
    // Both runs ended after the note, and nothing says which of them asked for it.
    assert_eq!(of(got), (FateState::Unknown, false, false));
    assert_eq!(of(never), (FateState::Unknown, false, false));
    // It can be why a result went back. Those notes had no mark then.
    assert_eq!(of(new), (FateState::Waits, false, false));
    on.gets(&worker).await?;
    assert_eq!(on.fate().await?, (FateState::Got, false, false));
    Ok(())
}

/// Threads came some numbers before one could hand them over.
#[tokio::test]
async fn data_from_before_a_thread_could_be_handed_over_opens() -> Result<()> {
    let thread = InThread::begin("One").await?;
    let seq = thread.shown().await?.newest;
    thread.reads(&thread.agent).await?;
    let before = "ALTER TABLE thread_messages DROP COLUMN given; DROP TABLE thread_handovers;
        PRAGMA user_version = 33;";
    sqlx::raw_sql(before).execute(&thread.desk.raw).await?;
    let store = Store::open(&thread.desk.file).await?;
    let line = &store.thread_before("home", &thread.id, None, 9).await?[0];
    let fate = line.fate.as_ref().unwrap();
    assert_eq!((line.seq, fate.state), (seq, FateState::Got));
    Ok(())
}
