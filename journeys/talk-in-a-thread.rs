// Guards rights, tap, data: only the owner's taps start an agent in a thread
// Runs with: rights
// In Orchard: yes
//! The owner talks with an agent in a thread, which belongs to no project. Only their taps start it,
//! every message gets its answer or waits for a tap, and nothing of a project is touched. Each case
//! runs over real connections to one SQLite file. The Host and its agents are stand-ins.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use desk::*;
use orchard_core::{AccountKind, Budget, RunFor, handoff::Blocked};
use orchard_store::{
    Aim, Asks, Away, Became, Began, Begins, Ending, Finds, Folder, FolderRead, Handed, Interrupted,
    Interrupting, LeadSaid, LeadStatus, NO_RESET, NewFolder, Now, Order, Over, Process, Progress,
    Reach, ReadAt, Refusal, Reported, Role, Saving, TalkShown, TalkState, TalkView, Tapped,
    ThreadForLead, ThreadPlace, ThreadView, Until, UpTo, WishedIn, Word, Worker,
};
use sqlx::Result;

const OLD: Tapped<Option<Handed>> = Tapped::Refused(Refusal::Outdated);

/// A thread that reads no folder.
const EMPTY: Finds<'_> = Finds {
    base: "empty",
    reads: None,
};

/// An account whose tool has the owner's own logins.
fn free() -> Order<'static> {
    Order {
        reach: Reach::OwnLogins,
        ..order()
    }
}

/// What the page shows of a thread when the owner writes.
fn shown(thread: &ThreadView) -> TalkShown {
    TalkShown {
        generation: thread.run.generation,
        working: thread.status == LeadStatus::Working,
        newest: thread.newest,
        mark: 0,
    }
}

trait Threads {
    async fn begin(&self, says: &str, order: Order<'_>) -> Result<(String, Worker)>;
    async fn thread(&self, id: &str) -> Result<ThreadView>;
    /// The owner writes, or sends nothing new, as the page shows it now.
    async fn write(&self, id: &str, says: Option<&str>) -> Result<Tapped<Option<Handed>>>;
    /// The agent reads everything and answers the last message.
    async fn answers(&self, worker: &Worker, says: &str) -> Result<LeadSaid>;
    async fn finishes(&self, worker: &Worker) -> Result<Progress>;
    /// Nothing of a run is left.
    async fn is_gone(&self, worker: &Worker) -> Result<()>;
    async fn says(&self, id: &str) -> Result<Vec<(String, Option<TalkState>)>>;
}

impl Threads for Desk {
    async fn begin(&self, says: &str, order: Order<'_>) -> Result<(String, Worker)> {
        let (id, handed) = done(
            self.store
                .start_thread(tap(), says, None, "empty", order)
                .await?,
        );
        Ok((id, handed.worker))
    }

    async fn thread(&self, id: &str) -> Result<ThreadView> {
        Ok(self.store.thread("home", id).await?.unwrap())
    }

    async fn write(&self, id: &str, says: Option<&str>) -> Result<Tapped<Option<Handed>>> {
        let shown = shown(&self.thread(id).await?);
        let wrote = (self.store).write_in_thread(tap(), id, says, shown, EMPTY, order());
        wrote.await
    }

    async fn answers(&self, worker: &Worker, says: &str) -> Result<LeadSaid> {
        let talk = self.store.talk_for_lead(worker, 20).await?.unwrap();
        let last = talk.lines.last().unwrap().seq;
        self.store.reply_to_owner(worker, says, last, says).await
    }

    async fn finishes(&self, worker: &Worker) -> Result<Progress> {
        let after = self.store.standing(worker).await?.unwrap().after;
        let saving = Saving {
            after,
            files: "empty",
            handled: &[],
            note: "",
        };
        self.store.finish_lead(worker, saving).await
    }

    async fn is_gone(&self, worker: &Worker) -> Result<()> {
        assert!(self.store.confirm_stopped(worker).await?);
        self.store.set_aside(worker, None).await?;
        Ok(())
    }

    async fn says(&self, id: &str) -> Result<Vec<(String, Option<TalkState>)>> {
        let lines = self.store.thread_before("home", id, None, 50).await?;
        Ok(lines.into_iter().map(|one| (one.says, one.state)).collect())
    }
}

#[tokio::test]
async fn the_owner_writes_and_each_message_is_answered_by_a_run_that_reads_it_all() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let (projects, tasks) = (store.projects("home").await?, store.tasks("home").await?);
    let cursor = store.changes("home", None).await?.cursor;
    let (id, first) = desk
        .begin(" Why is the build slow?\nIt was fast. ", order())
        .await?;
    let view = desk.thread(&id).await?;
    assert_eq!(view.begins, "Why is the build slow?");
    assert_eq!(
        (view.status, view.waits),
        (LeadStatus::Working, Some(view.at))
    );
    let standing = store.standing(&first).await?.unwrap();
    assert_eq!(
        (standing.is_for, standing.read_only),
        (RunFor::Thread, true)
    );
    assert!(store.admit(&first, &format!("{:064}", 1)).await?);
    let admitted = store.admitted(&format!("{:064}", 1)).await?;
    assert_eq!(admitted, Some((first.clone(), Role::Thread)));

    // It reads the message, and cannot end without an answer.
    let talk = store.talk_for_lead(&first, 20).await?.unwrap();
    assert_eq!(talk.lines.len(), 1);
    assert_eq!(talk.lines[0].state, Some(TalkState::WithLead));
    assert_eq!(desk.finishes(&first).await?, Progress::OwnerWaits);
    assert!(matches!(
        desk.answers(&first, "No cache.").await?,
        LeadSaid::Kept(_)
    ));
    assert!(matches!(desk.finishes(&first).await?, Progress::Saved(_)));
    let view = desk.thread(&id).await?;
    assert_eq!((view.status, view.waits), (LeadStatus::Idle, None));
    // Until nothing of it is left, no other one starts.
    assert!(view.is_ending);
    let early = desk.write(&id, Some("And now?")).await?;
    assert_eq!(early, Refusal::Handoff(Blocked::NotStopped).into());
    desk.is_gone(&first).await?;
    assert!(!desk.thread(&id).await?.is_ending);
    assert_eq!(
        desk.says(&id).await?.len(),
        2,
        "the refused one is not kept"
    );

    let second = done(desk.write(&id, Some("And now?")).await?)
        .unwrap()
        .worker;
    assert_eq!((&second.phase, second.generation), (&first.phase, 2));
    let talk = store.talk_for_lead(&second, 20).await?.unwrap();
    let read: Vec<_> = talk.lines.iter().map(|one| &*one.says).collect();
    let all = [
        "Why is the build slow?\nIt was fast.",
        "No cache.",
        "And now?",
    ];
    assert_eq!(read, all);
    assert!(
        store.talk_for_lead(&first, 20).await?.is_none(),
        "it is over"
    );

    // Nothing of this is about a project, and the page hears which thread it is.
    let changes = store.changes("home", Some(cursor)).await?;
    assert!(!changes.everything && changes.projects.is_empty() && changes.tasks.is_empty());
    assert!(changes.threads.iter().all(|one| *one == id) && !changes.threads.is_empty());
    assert_eq!(store.projects("home").await?, projects);
    assert_eq!(store.tasks("home").await?, tasks);
    Ok(())
}

#[tokio::test]
async fn what_the_owner_writes_meanwhile_is_read_first_or_waits_for_a_tap() -> Result<()> {
    let desk = Desk::open().await?;
    let (id, first) = desk.begin("One", order()).await?;
    assert!(matches!(
        desk.answers(&first, "First").await?,
        LeadSaid::Kept(_)
    ));
    // It starts nothing, and the agent has to read it before it can end.
    assert_eq!(done(desk.write(&id, Some("Two")).await?), None);
    assert_eq!(desk.finishes(&first).await?, Progress::OwnerWaits);
    let nothing = desk.write(&id, None).await?;
    assert_eq!(nothing, Refusal::NoteNeeded.into(), "it is at work");

    // It ends early all the same. Then nothing starts by itself.
    let stopped = desk.store.stop(tap(), &first.phase, 1).await?;
    assert_eq!(stopped, Tapped::Done(first.clone()));
    desk.store
        .end_run(&first, Ending::Stopped, "", None)
        .await?;
    desk.is_gone(&first).await?;
    let view = desk.thread(&id).await?;
    assert_eq!(view.status, LeadStatus::Stopped);
    assert!(view.waits.is_some());
    let states: Vec<_> = desk.says(&id).await?.into_iter().map(|one| one.1).collect();
    let (answered, waits) = (Some(TalkState::Answered), Some(TalkState::Waits));
    assert_eq!(states, [answered, None, waits]);

    // A tap without another word starts the run for it, and once.
    let once = named("once");
    let shown = shown(&view);
    let wrote = async || {
        let wrote = (desk.store).write_in_thread(once, &id, None, shown, EMPTY, order());
        wrote.await
    };
    assert_eq!(done(wrote().await?).unwrap().worker.generation, 2);
    assert_eq!(wrote().await?, Tapped::Repeat(id.clone()));
    assert_eq!(desk.thread(&id).await?.run.generation, 2);
    // Another page still shows the run before.
    let old = (desk.store).write_in_thread(tap(), &id, Some("Three"), shown, EMPTY, order());
    assert_eq!(old.await?, OLD);
    assert_eq!(desk.says(&id).await?.len(), 3);
    Ok(())
}

/// It has 15 minutes to read the owner's message, and 30 in all once it did.
#[tokio::test]
async fn a_run_has_as_much_time_as_one_of_a_lead() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let began = async |worker: &Worker, minutes: i64| -> Result<()> {
        sqlx::query(
            "UPDATE runs SET started_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-'||?||' minutes')
            WHERE phase=?",
        )
        .bind(minutes)
        .bind(&worker.phase)
        .execute(&desk.raw)
        .await?;
        Ok(())
    };
    let (one, never_read) = desk.begin("One", order()).await?;
    began(&never_read, 14).await?;
    assert_eq!(store.hand_up_overdue("home").await?, []);
    let (_, has_read) = desk.begin("Two", order()).await?;
    began(&has_read, 14).await?;
    store.talk_for_lead(&has_read, 20).await?.unwrap();
    // The owner writes to it before Orchard looks again. It is over, so the page has to be read anew.
    began(&never_read, 16).await?;
    assert_eq!(desk.write(&one, Some("More")).await?, OLD);
    assert_eq!(desk.thread(&one).await?.status, LeadStatus::Stopped);
    assert_eq!(desk.says(&one).await?.len(), 1);
    let ended = store.hand_up_overdue("home").await?;
    assert_eq!(ended, std::slice::from_ref(&never_read));
    store
        .end_run(&never_read, Ending::Stopped, "", None)
        .await?;
    // The other one read its message at minute 14, so it has until minute 30.
    let left: i64 = sqlx::query_scalar("SELECT at-unixepoch() FROM run_deadlines WHERE phase=?")
        .bind(&has_read.phase)
        .fetch_one(&desk.raw)
        .await?;
    assert!((15 * 60..=16 * 60).contains(&left), "{left}");
    sqlx::query("UPDATE run_deadlines SET at=unixepoch() WHERE phase=?")
        .bind(&has_read.phase)
        .execute(&desk.raw)
        .await?;
    let late = store.reply_to_owner(&has_read, "a", 2, "Two.").await?;
    assert_eq!(late, LeadSaid::Fenced);
    assert_eq!(store.hand_up_overdue("home").await?, [has_read]);
    Ok(())
}

/// It can guess the number of a message, or a run before it can have had it.
#[tokio::test]
async fn an_agent_answers_only_what_it_was_given() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let (id, first) = desk.begin("One", order()).await?;
    let one = store.talk_for_lead(&first, 20).await?.unwrap().lines[0].seq;
    done(desk.write(&id, Some("Two")).await?);
    let two = desk.thread(&id).await?.newest;
    let unread = store.reply_to_owner(&first, "a", two, "Both.").await?;
    assert_eq!(unread, LeadSaid::NotAsked);
    let said = store.reply_to_owner(&first, "b", one, "First.").await?;
    assert!(matches!(said, LeadSaid::Kept(_)));
    // Another word about the same message is fine, and the other one still waits.
    let said = store.reply_to_owner(&first, "c", one, "More.").await?;
    assert!(matches!(said, LeadSaid::Kept(_)));
    assert_eq!(desk.finishes(&first).await?, Progress::OwnerWaits);
    assert!(desk.thread(&id).await?.waits.is_some());

    // The first run gets it and dies. The next one has to read it as well.
    store.talk_for_lead(&first, 20).await?.unwrap();
    store.end_run(&first, Ending::Lost, "", None).await?;
    desk.is_gone(&first).await?;
    let second = done(desk.write(&id, None).await?).unwrap().worker;
    let unread = store.reply_to_owner(&second, "a", two, "Two.").await?;
    assert_eq!(unread, LeadSaid::NotAsked);
    store.talk_for_lead(&second, 20).await?.unwrap();
    let said = store.reply_to_owner(&second, "b", two, "Two.").await?;
    assert!(matches!(said, LeadSaid::Kept(_)));
    assert!(matches!(desk.finishes(&second).await?, Progress::Saved(_)));
    Ok(())
}

#[tokio::test]
async fn after_a_bad_end_the_owner_goes_on_also_on_another_account() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let claude = AccountKind::Claude;
    store.save_account("home", "other", "Other", claude).await?;
    let budget = store.set_budget(tap(), "other", Budget::NoLimit, Budget::NotSet);
    done(budget.await?);
    let (id, first) = desk.begin("One", free()).await?;
    let limited = store.end_run(&first, Ending::Failed, "Limit", Some(NO_RESET));
    assert!(limited.await?);
    desk.is_gone(&first).await?;
    let view = desk.thread(&id).await?;
    assert_eq!(view.status, LeadStatus::Stopped);
    let asks = Asks {
        model: Some("large".into()),
        effort: None,
    };
    let other = Order {
        account: "other",
        asks: &asks,
        ..order()
    };
    let write = async |shown| {
        let wrote = store.write_in_thread(tap(), &id, None, shown, EMPTY, other);
        wrote.await
    };
    done(write(shown(&view)).await?).unwrap();
    let view = desk.thread(&id).await?;
    assert_eq!(
        (&*view.run.account, &view.run.asks, view.run.generation),
        ("other", &asks, 2)
    );
    // Whoever writes to the agent at work names the account that gets the words.
    let says = Some("A word for the first one only.");
    let write = async |order| {
        let wrote = store.write_in_thread(tap(), &id, says, shown(&view), EMPTY, order);
        wrote.await
    };
    assert_eq!(write(order()).await?, OLD);
    assert_eq!(desk.says(&id).await?.len(), 1);
    assert_eq!(done(write(other).await?), None);
    Ok(())
}

#[tokio::test]
async fn a_start_needs_words_and_an_account_that_may_and_comes_once() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let start = async |tap, says, order| store.start_thread(tap, says, None, "empty", order).await;
    let nothing = start(tap(), " \n", order()).await?;
    assert_eq!(nothing, Refusal::NoteNeeded.into());
    let unknown = Order {
        account: "nobody",
        ..order()
    };
    assert_eq!(start(tap(), "One", unknown).await?, Refusal::Missing.into());
    let mut denied = order();
    denied.policy.budget = Budget::Spent;
    let refused = start(tap(), "One", denied).await?;
    assert_eq!(refused, Refusal::Handoff(Blocked::Denied).into());
    assert_eq!(store.threads("home").await?, []);

    let (id, _) = done(start(named("once"), "One", order()).await?);
    assert_eq!(
        start(named("once"), "One", order()).await?,
        Tapped::Repeat(id.clone())
    );
    let other = start(named("once"), "Two", order()).await?;
    assert_eq!(other, Refusal::Conflict.into());
    let (second, _) = desk.begin("Two", order()).await?;
    let ids = async || -> Result<Vec<String>> {
        let threads = store.threads("home").await?;
        Ok(threads.into_iter().map(|one| one.id).collect())
    };
    assert_eq!(ids().await?, [second.clone(), id.clone()]);
    done(desk.write(&id, Some("More")).await?);
    assert_eq!(ids().await?, [id, second], "the newest message comes first");
    assert_eq!(store.thread("away", "h1").await?, None);
    Ok(())
}

/// A thread is no way around what a project or another thread allows.
#[tokio::test]
async fn a_thread_reaches_neither_a_project_nor_another_thread() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let lead = store.set_lead(tap(), &desk.project, Some("codex"), false, None, None);
    done(lead.await?);
    let to_lead = store.write_to_lead(
        tap(),
        &desk.project,
        Some("Plan it.".into()),
        TalkShown::default(),
        "base",
        order(),
    );
    let lead = done(to_lead.await?).unwrap().worker;
    let (one, first) = desk.begin("One", order()).await?;
    let (other, second) = desk.begin("Two", order()).await?;
    let theirs = store.talk_for_lead(&second, 20).await?.unwrap().lines[0].seq;
    let across = store.reply_to_owner(&first, "call", theirs, "Yes").await?;
    assert_eq!(across, LeadSaid::NotAsked);
    // The numbers of the two tables can be the same, and still each finds only its own.
    let asked = store.talk_for_lead(&lead, 20).await?.unwrap();
    assert_eq!(asked.lines.len(), 1);
    assert!(matches!(
        desk.answers(&first, "Mine").await?,
        LeadSaid::Kept(_)
    ));
    let project = store.talk_before("home", &desk.project, None, 50).await?;
    assert_eq!(project, asked.lines);
    assert_eq!(desk.says(&other).await?.len(), 1);
    assert_eq!(desk.says(&one).await?.len(), 2);
    assert_eq!(desk.says(&desk.project).await?, []);
    // Feedback is shown with a project, so nobody would see one from here.
    let told = store.keep_feedback(&first, "call", "{}").await?;
    assert_eq!(told, Reported::WrongRole);
    // Orchard goes on with a thread only through its own tap.
    let phase = store
        .start(tap(), &first.phase, "base", &[], &[], order())
        .await;
    assert!(!matches!(phase, Ok(Tapped::Done(_))), "{phase:?}");
    Ok(())
}

/// It counts on every device, and only for what was on screen there.
#[tokio::test]
async fn an_answer_is_unread_until_the_owner_had_it_on_screen() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let unread = async |id: &str| -> Result<bool> { Ok(desk.thread(id).await?.unread) };
    let (id, first) = desk.begin("One", order()).await?;
    let (other, second) = desk.begin("Two", order()).await?;
    assert!(!unread(&id).await?, "these are the owner's own words");
    desk.answers(&first, "First").await?;
    desk.answers(&second, "Other").await?;
    assert!(unread(&id).await?);
    let on_screen = desk.thread(&id).await?.newest;
    done(desk.write(&id, Some("More")).await?);
    desk.answers(&first, "Second").await?;
    let newest = desk.thread(&id).await?.newest;
    // What came meanwhile was not on that screen.
    assert!(store.see_thread("home", &id, on_screen, None).await?);
    assert!(unread(&id).await?);
    let cursor = store.changes("home", None).await?.cursor;
    assert!(store.see_thread("home", &id, newest, None).await?);
    assert!(!unread(&id).await?);
    assert!(unread(&other).await?, "the other one was not looked at");
    let changes = store.changes("home", Some(cursor)).await?;
    assert_eq!(
        (&changes.threads, changes.everything),
        (&vec![id.clone()], false)
    );
    // A page that is behind takes nothing back, and tells nobody anything.
    assert!(store.see_thread("home", &id, on_screen, None).await?);
    assert!(!unread(&id).await?);
    let changes = store.changes("home", Some(changes.cursor)).await?;
    assert_eq!(changes.threads, Vec::<String>::new());
    // One that comes later is new, whatever a page said before.
    assert!(store.see_thread("home", &id, i64::MAX, None).await?);
    done(desk.write(&id, Some("And?")).await?);
    desk.answers(&first, "Third").await?;
    assert!(unread(&id).await?);
    assert!(!store.see_thread("home", "h9", 1, None).await?);
    assert!(!store.see_thread("away", &id, newest, None).await?);
    Ok(())
}

/// Data from before has a view that calls everything in a thread a change of the whole space. Its
/// number does not matter, because a build that was never merged can have written it.
#[tokio::test]
async fn data_from_before_threads_names_the_thread_too() -> Result<()> {
    let mut desk = Desk::open().await?;
    let (kept, _) = desk.begin("Kept", order()).await?;
    let older = "DROP VIEW phase_owners; CREATE VIEW phase_owners AS SELECT space, id AS phase,
        iif(task IS NULL, coalesce(project, ''), '') AS project, coalesce(task, '') AS task
        FROM phases;";
    sqlx::raw_sql(older).execute(&desk.raw).await?;
    desk.restart().await?;
    let store = &desk.store;
    assert_eq!(store.threads("home").await?[0].id, kept);
    let cursor = store.changes("home", None).await?.cursor;
    let (id, _) = desk.begin("One", order()).await?;
    let changes = store.changes("home", Some(cursor)).await?;
    assert!(!changes.everything && changes.projects.is_empty());
    assert!(changes.threads.contains(&id) && !changes.threads.contains(&kept));
    Ok(())
}

/// The folder stays the one from the start. Each run has the commit that it got, and so has its answer.
#[tokio::test]
async fn a_thread_reads_one_folder_and_each_answer_keeps_its_commit() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let at = |commit: &str| ReadAt {
        branch: "main".into(),
        commit: commit.into(),
    };
    let bells = |commit| FolderRead {
        folder: Folder {
            path: "/bells".into(),
            git: "/bells/.git".into(),
        },
        at: at(commit),
    };
    let once = tap();
    let start = async |sent, reads: &FolderRead| {
        let folder = Some(NewFolder { sent, reads });
        let begun = store.start_thread(once, "What is this?", folder, "empty", order());
        begun.await
    };
    let (id, handed) = done(start("/link", &bells("one")).await?);
    // The same tap again, when nobody can look at the folder: still that thread, as it began.
    let mut again = bells("one");
    again.folder.path = "/gone".into();
    again.at.branch.clear();
    assert_eq!(start("/link", &again).await?, Tapped::Repeat(id.clone()));
    // Another folder can be of the same repository, and at the same commit.
    for (sent, commit) in [("/link", "two"), ("/bells", "one")] {
        let other = start(sent, &bells(commit)).await?;
        assert_eq!(other, Tapped::Refused(Refusal::Conflict), "{sent} {commit}");
    }
    assert_eq!(desk.thread(&id).await?.reads, Some(bells("one")));
    let standing = store.standing(&handed.worker).await?.unwrap();
    assert_eq!(standing.reads, Some(bells("one")));
    desk.answers(&handed.worker, "A bell").await?;
    desk.finishes(&handed.worker).await?;
    desk.is_gone(&handed.worker).await?;

    // Without the folder it would answer as if it had read it.
    let view = desk.thread(&id).await?;
    let says = Some("And now?");
    let write = async |finds| {
        let wrote = store.write_in_thread(tap(), &id, says, shown(&view), finds, order());
        wrote.await
    };
    assert_eq!(write(EMPTY).await?, OLD);
    let two = at("two");
    let reads = Some(&two);
    let finds = Finds { reads, ..EMPTY };
    let next = done(write(finds).await?).unwrap();
    desk.answers(&next.worker, "Two bells").await?;
    assert_eq!(desk.thread(&id).await?.reads, Some(bells("two")));
    let talk = store.thread_before("home", &id, None, 50).await?;
    let read: Vec<_> = talk.into_iter().map(|one| one.read).collect();
    assert_eq!(read, [None, Some(at("one")), None, Some(at("two"))]);

    // Nor does a folder come to a thread that began without one.
    let (other, worker) = desk.begin("Two", order()).await?;
    desk.answers(&worker, "Yes").await?;
    desk.finishes(&worker).await?;
    desk.is_gone(&worker).await?;
    let view = desk.thread(&other).await?;
    let wrote = store.write_in_thread(tap(), &other, says, shown(&view), finds, order());
    assert_eq!(wrote.await?, OLD);
    Ok(())
}

/// Orchard may clear its copy of a folder only while no run has it.
#[tokio::test]
async fn a_folder_is_in_use_until_nothing_of_its_last_run_is_left() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let reads = |git: &str| FolderRead {
        folder: Folder {
            path: "/bells".into(),
            git: git.into(),
        },
        at: ReadAt {
            branch: "main".into(),
            commit: "one".into(),
        },
    };
    let start = async |git: &str| {
        let reads = reads(git);
        let folder = Some(NewFolder {
            sent: "/bells",
            reads: &reads,
        });
        let begun = store.start_thread(tap(), "What is this?", folder, "empty", order());
        Ok::<_, sqlx::Error>(done(begun.await?).1.worker)
    };
    let used = async || {
        let all = store.folders_used("home").await?.into_iter();
        Ok::<_, sqlx::Error>(
            all.map(|one| (one.folder.git, one.in_use))
                .collect::<Vec<_>>(),
        )
    };
    let (bells, other) = ("/bells/.git".to_owned(), "/other/.git".to_owned());
    desk.begin("Without a folder", order()).await?;
    assert_eq!(used().await?, []);
    let (one, two) = (start(&bells).await?, start(&bells).await?);
    let third = start(&other).await?;
    for worker in [&one, &third] {
        desk.answers(worker, "A bell").await?;
        desk.finishes(worker).await?;
    }
    assert_eq!(
        used().await?,
        [(bells.clone(), true), (other.clone(), true)]
    );
    // It said that it is done, but its process and its folder can still be there.
    store.end_run(&third, Ending::Finished, "", None).await?;
    assert_eq!(used().await?[1], (other.clone(), true));
    desk.is_gone(&third).await?;
    assert_eq!(
        used().await?,
        [(bells.clone(), true), (other.clone(), false)]
    );
    for worker in [&one, &two] {
        store.end_run(worker, Ending::Finished, "", None).await?;
        desk.is_gone(worker).await?;
        assert_eq!(used().await?[0], (bells.clone(), worker == &one));
    }
    Ok(())
}

/// Between the two runs nothing runs, but the next one gets the same copy and looks at nothing again.
#[tokio::test]
async fn a_folder_is_in_use_while_an_interrupted_agent_is_to_go_on() -> Result<()> {
    for goes_on in [true, false] {
        let desk = Desk::open().await?;
        let store = &desk.store;
        let in_use = async || Ok::<_, sqlx::Error>(store.folders_used("home").await?[0].in_use);
        let reads = FolderRead {
            folder: Folder {
                path: "/bells".into(),
                git: "/bells/.git".into(),
            },
            at: ReadAt {
                branch: "main".into(),
                commit: "one".into(),
            },
        };
        let folder = Some(NewFolder {
            sent: "/bells",
            reads: &reads,
        });
        let begun = store.start_thread(tap(), "What is this?", folder, "empty", order());
        let (id, Handed { worker, .. }) = done(begun.await?);
        let process = Process {
            group: 7,
            started: "then".into(),
        };
        assert!(store.record_process(&worker, &process).await?);
        store.runs_for(&worker, "kim").await?;
        let decides = Now {
            keeps: true,
            lists_models: false,
            person: Some("kim"),
            had: Some("best"),
        };
        let decided = store.decide_agent(&worker, decides, || false).await?;
        assert!(decided.is_some());
        store.name_conversation(&worker, "a talk").await?;
        store.read_its_brief(&worker).await?;

        let policy = order().policy;
        let signed_in = Some("kim");
        let shown = shown(&desk.thread(&id).await?);
        let how = Interrupting { policy, signed_in };
        let words = "Only the small bells.";
        let told = store.interrupt_thread(tap(), &id, words, shown, order(), how);
        assert_eq!(done(told.await?), worker);
        store.end_run(&worker, Ending::Stopped, "", None).await?;
        desk.is_gone(&worker).await?;
        assert!(in_use().await?, "the next run needs the copy");
        if goes_on {
            let now = Interrupted {
                policy,
                reach: Reach::HostOnly,
                signed_in,
                edits: None,
                until: Until::after(std::time::Duration::from_secs(60)),
            };
            let next = store.start_interrupted(&worker, now).await?.unwrap().worker;
            assert!(in_use().await?, "it runs");
            store.end_run(&next, Ending::Stopped, "", None).await?;
            desk.is_gone(&next).await?;
        } else {
            assert!(store.end_interrupt(&worker, Over::TooLate, "").await?);
        }
        assert!(!in_use().await?, "nobody goes on: {goes_on}");
    }
    Ok(())
}

/// Waiting for room is no time of the run. Once anything of it may run, its time is what it is.
#[tokio::test]
async fn the_time_of_a_run_begins_when_it_does() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let (_, worker) = desk.begin("Why?", order()).await?;
    let long_ago = "UPDATE runs SET started_at='2026-01-01T00:00:00.000Z'";
    sqlx::query(long_ago).execute(&desk.raw).await?;
    assert_eq!(store.begins_now(&worker).await?, Begins::Now);
    assert_eq!(store.hand_up_overdue("home").await?, []);

    let process = Process {
        group: 7,
        started: "then".into(),
    };
    assert!(store.record_process(&worker, &process).await?);
    sqlx::query(long_ago).execute(&desk.raw).await?;
    assert_eq!(
        store.begins_now(&worker).await?,
        Begins::No,
        "its agent may run"
    );
    assert_eq!(store.hand_up_overdue("home").await?, [worker]);
    Ok(())
}

/// Both pages say so at once. A thread that is not there leaves no task behind.
#[tokio::test]
async fn a_task_and_the_thread_it_came_from_name_each_other() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let (id, _) = desk.begin("Why is it slow?\nIt was fast.", order()).await?;
    let (other, _) = desk.begin("Two", order()).await?;
    let cursor = store.changes("home", None).await?.cursor;
    let mut became = Vec::new();
    for title in ["Cache it", "Measure it"] {
        let task = desk.new_task(title, Some(Began::Thread(&id))).await?;
        became.push(Became {
            task: done(task),
            title: title.into(),
        });
    }
    let changes = store.changes("home", Some(cursor)).await?;
    assert!(changes.threads.contains(&id) && !changes.threads.contains(&other));
    assert_eq!(desk.thread(&id).await?.became, became);
    assert_eq!(desk.thread(&other).await?.became, []);
    let task = store.task("home", &became[0].task).await?.unwrap();
    let from = task.came_from.unwrap();
    assert_eq!((from.thread, &*from.begins), (id, "Why is it slow?"));

    let gone = desk.new_task("Three", Some(Began::Thread("h99"))).await?;
    assert_eq!(gone, Refusal::Missing.into());
    assert_eq!(store.task_lines("home", None).await?.len(), 2);
    let plain = desk.task("Four").await?;
    let plain = store.task("home", &plain).await?.unwrap();
    assert_eq!(plain.came_from, None);
    Ok(())
}

/// The Lead gets what the owner had on screen, and nothing that came after it.
#[tokio::test]
async fn a_lead_reads_a_thread_as_far_as_the_owner_handed_it_over() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let project = &desk.project;
    let lead = store.set_lead(tap(), project, Some("codex"), false, None, None);
    done(lead.await?);
    let (id, agent) = desk.begin("Why is it slow?\nIt was fast.", order()).await?;
    desk.answers(&agent, "No cache.").await?;
    let first = desk.thread(&id).await?.newest;
    done(desk.write(&id, Some("Later")).await?);
    let hand = |says, thread, newest| Word {
        says,
        thread: Some(UpTo { thread, newest }),
        about: None,
        initiative: None,
        aim: None,
        draft: None,
    };
    let write = async |tap, word, shown| {
        let wrote = store.write_to_lead(tap, project, Some(word), shown, "base", order());
        wrote.await
    };
    // The words are the wish, so there have to be some. Neither is anything made up of a thread.
    let nothing = TalkShown::default();
    let refused = write(tap(), hand(" ", &id, first), nothing).await?;
    assert_eq!(refused, Refusal::NoteNeeded.into());
    for (thread, newest) in [("h99", first), (&*id, 99)] {
        let refused = write(tap(), hand("Do it", thread, newest), nothing).await?;
        assert_eq!(refused, Refusal::Missing.into());
    }
    assert_eq!(store.talk_before("home", project, None, 9).await?, []);

    let cursor = store.changes("home", None).await?.cursor;
    let done_once = write(named("hand"), hand("Do it", &id, first), nothing).await?;
    let lead = done(done_once).unwrap().worker;
    let again = write(named("hand"), hand("Do it", &id, first), nothing).await?;
    assert!(matches!(again, Tapped::Repeat(_)), "{again:?}");
    let other = write(named("hand"), hand("Do it", &id, first + 1), nothing).await?;
    assert!(matches!(other, Tapped::Refused(_)), "{other:?}");
    assert!(
        (store.changes("home", Some(cursor)).await?.threads).contains(&id),
        "its page says so"
    );
    let handed = desk.thread(&id).await?.handed_to;
    assert_eq!((&handed[0].project, handed[0].newest), (project, first));

    let talk = store.talk_for_lead(&lead, 20).await?.unwrap();
    let with = talk.lines[0].thread.as_ref().unwrap();
    assert_eq!(
        (&with.thread, &*with.begins, with.newest),
        (&id, "Why is it slow?", first)
    );
    let says = |thread: &ThreadForLead| -> Vec<String> {
        thread.lines.iter().map(|one| one.says.clone()).collect()
    };
    let [thread] = &talk.threads[..] else {
        panic!("{:?}", talk.threads)
    };
    assert_eq!(says(thread), ["Why is it slow?\nIt was fast.", "No cache."]);
    // The agent of the thread hears nothing of all this.
    let own = store.talk_for_lead(&agent, 20).await?.unwrap();
    assert!(own.threads.is_empty() && own.lines.iter().all(|one| one.thread.is_none()));

    // Handed over again, it comes once and with what is new. What is too long comes without its start.
    desk.answers(&agent, &"b".repeat(59_999)).await?;
    let newest = desk.thread(&id).await?.newest;
    let shown = TalkShown {
        generation: lead.generation,
        working: true,
        newest: talk.lines[0].seq,
        mark: 0,
    };
    done(write(tap(), hand("With this", &id, newest), shown).await?);
    let talk = store.talk_for_lead(&lead, 20).await?.unwrap();
    assert_eq!(talk.threads.len(), 1);
    assert_eq!(talk.threads[0].lines.len(), 1);
    assert_eq!(talk.threads[0].left_out, 3);
    let handed = desk.thread(&id).await?.handed_to;
    assert_eq!((handed.len(), handed[0].newest), (1, newest));
    Ok(())
}

/// An old page can hand over less than before. That takes nothing away from the Lead.
#[tokio::test]
async fn a_thread_handed_over_again_reaches_as_far_as_it_ever_did() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let project = &desk.project;
    let lead = store.set_lead(tap(), project, Some("codex"), false, None, None);
    done(lead.await?);
    let (id, agent) = desk.begin("Why?", order()).await?;
    let early = desk.thread(&id).await?.newest;
    desk.answers(&agent, "No cache.").await?;
    let late = desk.thread(&id).await?.newest;
    let hand = |newest| Word {
        says: "Do it",
        thread: Some(UpTo {
            thread: &id,
            newest,
        }),
        about: None,
        initiative: None,
        aim: None,
        draft: None,
    };
    let shown = TalkShown::default();
    let wrote = store.write_to_lead(tap(), project, Some(hand(late)), shown, "base", order());
    let lead = done(wrote.await?).unwrap().worker;
    let shown = TalkShown {
        generation: lead.generation,
        working: true,
        newest: store.talk_for_lead(&lead, 20).await?.unwrap().lines[0].seq,
        mark: 0,
    };
    let wrote = store.write_to_lead(tap(), project, Some(hand(early)), shown, "base", order());
    done(wrote.await?);
    let talk = store.talk_for_lead(&lead, 20).await?.unwrap();
    let newest = |line: &TalkView| line.thread.as_ref().unwrap().newest;
    let handed: Vec<_> = talk.lines.iter().map(newest).collect();
    assert_eq!(handed, [late, early]);
    let [thread] = &talk.threads[..] else {
        panic!("{:?}", talk.threads)
    };
    assert_eq!((thread.lines.len(), thread.left_out), (2, 0));
    let handed = desk.thread(&id).await?.handed_to;
    assert_eq!((handed.len(), handed[0].newest), (1, late));
    Ok(())
}

/// It takes nothing away but the place in the lists, and nothing new stays hidden.
#[tokio::test]
async fn a_thread_that_was_put_away_comes_back_by_a_tap_or_with_the_next_message() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let (id, agent) = desk.begin("One", order()).await?;
    let (other, _) = desk.begin("Two", order()).await?;
    let settled = Some(Away::Settled);
    let put = async |tap, newest, away| {
        let on_page = TalkShown {
            newest,
            ..shown(&desk.thread(&id).await?)
        };
        store.put_away(tap, &id, on_page, away).await
    };
    let is_away = async || -> Result<bool> { Ok(desk.thread(&id).await?.away.is_some()) };
    let asked = desk.thread(&id).await?.newest;
    assert_eq!(put(tap(), asked, settled).await?, Refusal::Outdated.into());
    desk.answers(&agent, "First").await?;
    desk.finishes(&agent).await?;
    desk.is_gone(&agent).await?;
    assert_eq!(put(tap(), asked, settled).await?, Refusal::Outdated.into());
    let newest = desk.thread(&id).await?.newest;
    let before = desk.thread(&id).await?;

    let cursor = store.changes("home", None).await?.cursor;
    done(put(named("away"), newest, settled).await?);
    assert!(is_away().await?);
    let changes = store.changes("home", Some(cursor)).await?;
    assert_eq!(
        (changes.threads, changes.everything),
        (vec![id.clone()], false)
    );
    assert!(desk.thread(&other).await?.away.is_none());
    done(put(tap(), newest, None).await?);
    assert_eq!(desk.thread(&id).await?, before, "nothing else changed");
    // The first tap arrives once more, and it is an old one.
    let again = put(named("away"), newest, settled).await?;
    assert!(matches!(again, Tapped::Repeat(_)), "{again:?}");
    assert!(!is_away().await?);

    done(put(tap(), newest, settled).await?);
    let next = done(desk.write(&id, Some("Another one")).await?)
        .unwrap()
        .worker;
    assert!(!is_away().await?, "the owner goes on with it");
    // The agent ends without an answer. That can be put away too, and then nothing is lost of it.
    store.end_run(&next, Ending::Lost, "", None).await?;
    desk.is_gone(&next).await?;
    let view = desk.thread(&id).await?;
    done(put(tap(), view.newest, settled).await?);
    assert_eq!(desk.thread(&id).await?.waits, view.waits);
    // A page that shows an earlier run, or this one still at work, does not know how it ended.
    let on_page = shown(&view);
    let (earlier, at_work) = (
        TalkShown {
            generation: on_page.generation - 1,
            ..on_page
        },
        TalkShown {
            working: true,
            ..on_page
        },
    );
    done(put(tap(), view.newest, None).await?);
    for behind in [earlier, at_work] {
        let not = store.put_away(tap(), &id, behind, settled).await?;
        assert_eq!(not, Refusal::Outdated.into(), "{behind:?}");
    }
    let missing = store.put_away(tap(), "h9", on_page, settled).await?;
    assert_eq!(missing, Refusal::Missing.into());
    Ok(())
}

/// What the page needs to group its list, and what makes a thread come back. The time is played.
#[tokio::test]
async fn a_snoozed_thread_comes_back_in_time_or_with_the_next_word() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let (id, agent) = desk.begin("One", order()).await?;
    let (other, second) = desk.begin("Two", order()).await?;
    desk.answers(&second, "Yes").await?;
    desk.finishes(&second).await?;
    desk.is_gone(&second).await?;
    let place = async |now| -> Result<ThreadPlace> { Ok(desk.thread(&id).await?.place(now)) };
    assert_eq!(place(0).await?, ThreadPlace::Working);
    desk.answers(&agent, "First").await?;
    assert_eq!(place(0).await?, ThreadPlace::Working, "it may say more");
    desk.finishes(&agent).await?;
    desk.is_gone(&agent).await?;
    assert_eq!(place(0).await?, ThreadPlace::Yours);

    let on_page = shown(&desk.thread(&id).await?);
    let snooze = Some(Away::Snoozed(100));
    done(
        store
            .put_away(named("snooze"), &id, on_page, snooze)
            .await?,
    );
    assert_eq!(place(99).await?, ThreadPlace::Snoozed(100));
    assert_eq!(place(100).await?, ThreadPlace::Yours, "also before a sweep");
    let running = desk.thread(&id).await?.run.generation;
    let longer = Some(Away::Snoozed(200));
    let beside = shown(&desk.thread(&other).await?);
    done(store.put_away(tap(), &other, beside, longer).await?);
    let cursor = store.changes("home", None).await?.cursor;
    assert!(!store.wake_threads("home", 99).await?);
    assert_eq!(place(99).await?, ThreadPlace::Snoozed(100));
    assert!(store.wake_threads("home", 100).await?);
    assert!(!store.wake_threads("home", 100).await?, "only once");
    let changes = store.changes("home", Some(cursor)).await?;
    assert_eq!(
        changes.threads,
        std::slice::from_ref(&id),
        "open pages hear of it"
    );
    assert_eq!(desk.thread(&other).await?.away, longer, "not over yet");
    done(store.put_away(tap(), &other, beside, None).await?);
    // Somebody sets the clock back. It has been back already.
    assert_eq!(place(5).await?, ThreadPlace::Yours);
    let view = desk.thread(&id).await?;
    assert_eq!(view.run.generation, running, "nothing starts");
    // Newer ones can stand above it, so it says that it is back until a page showed it.
    assert_eq!((view.back, view.unread), (Some(100), true));
    // Neither does a page count that is behind, or one that showed another snooze or none.
    let last = on_page.newest;
    for (newest, back) in [(last - 1, Some(100)), (last, Some(99)), (last, None)] {
        assert!(store.see_thread("home", &id, newest, back).await?);
        assert_eq!(desk.thread(&id).await?.back, Some(100), "{newest} {back:?}");
    }
    assert!(store.see_thread("home", &id, last, Some(100)).await?);
    assert_eq!(desk.thread(&id).await?.back, None);
    assert_eq!(place(5).await?, ThreadPlace::Yours);
    // The tap arrives once more, and it is an old one.
    let again = store
        .put_away(named("snooze"), &id, on_page, snooze)
        .await?;
    assert!(matches!(again, Tapped::Repeat(_)), "{again:?}");
    assert_eq!(place(5).await?, ThreadPlace::Yours);

    // Each choice takes the place of the one before. What is settled waits for no time.
    let put = async |away| store.put_away(tap(), &id, on_page, away).await;
    done(put(snooze).await?);
    done(put(Some(Away::Snoozed(300))).await?);
    assert_eq!(place(200).await?, ThreadPlace::Snoozed(300));
    done(put(Some(Away::Settled)).await?);
    assert!(!store.wake_threads("home", i64::MAX).await?);
    assert_eq!(place(i64::MAX).await?, ThreadPlace::Settled);
    assert_eq!(desk.thread(&other).await?.away, None);

    // The owner writes in it, and the agent ends without a word. That must not stay out of sight.
    done(put(Some(Away::Snoozed(300))).await?);
    let next = done(desk.write(&id, Some("Go on")).await?).unwrap().worker;
    assert_eq!(place(0).await?, ThreadPlace::Working);
    store.end_run(&next, Ending::Lost, "", None).await?;
    desk.is_gone(&next).await?;
    assert_eq!(place(0).await?, ThreadPlace::Yours);
    // They put that away too and ask for another try, which writes no message at all.
    for away in [Away::Snoozed(300), Away::Settled] {
        let on_page = shown(&desk.thread(&id).await?);
        done(store.put_away(tap(), &id, on_page, Some(away)).await?);
        let next = done(desk.write(&id, None).await?).unwrap().worker;
        assert_eq!(place(0).await?, ThreadPlace::Working);
        store.end_run(&next, Ending::Failed, "", None).await?;
        desk.is_gone(&next).await?;
        assert_eq!(place(0).await?, ThreadPlace::Yours, "{away:?}");
        // On another device the page still shows how the run before it ended.
        let late = store.put_away(tap(), &id, on_page, Some(away)).await?;
        assert_eq!(late, Refusal::Outdated.into(), "{away:?}");
    }
    Ok(())
}

/// What the owner had put away is settled now, and what they snooze from then on is kept. But a run
/// that began in it later can have failed, and number 57 said that to nobody.
#[tokio::test]
async fn data_of_number_57_keeps_what_was_put_away() -> Result<()> {
    let mut desk = Desk::open().await?;
    let (id, agent) = desk.begin("One", order()).await?;
    desk.answers(&agent, "First").await?;
    desk.finishes(&agent).await?;
    desk.is_gone(&agent).await?;
    let (failed, agent) = desk.begin("Two", order()).await?;
    desk.store.end_run(&agent, Ending::Failed, "", None).await?;
    desk.is_gone(&agent).await?;
    let next = done(desk.write(&failed, None).await?).unwrap().worker;
    desk.store.end_run(&next, Ending::Failed, "", None).await?;
    desk.is_gone(&next).await?;
    let on_page = shown(&desk.thread(&id).await?);
    let settled = Some(Away::Settled);
    done(desk.store.put_away(tap(), &id, on_page, settled).await?);
    let also = shown(&desk.thread(&failed).await?);
    done(desk.store.put_away(tap(), &failed, also, settled).await?);
    let before = "UPDATE runs SET started_at='2999' WHERE generation=2;
        DROP TRIGGER threads_away_update; ALTER TABLE threads_away DROP COLUMN back;
        ALTER TABLE threads_away DROP COLUMN until; DROP TABLE wished_in;
        PRAGMA user_version = 57;";
    sqlx::raw_sql(before).execute(&desk.raw).await?;
    desk.restart().await?;
    let version = sqlx::query_scalar("PRAGMA user_version");
    let version: i64 = version.fetch_one(&desk.raw).await?;
    assert!(
        version > 57,
        "an Orchard of number 57 would show it as settled"
    );
    assert_eq!(desk.thread(&id).await?.place(0), ThreadPlace::Settled);
    assert_eq!(desk.thread(&failed).await?.place(0), ThreadPlace::Yours);
    let snooze = Some(Away::Snoozed(9));
    done(desk.store.put_away(tap(), &id, on_page, snooze).await?);
    assert_eq!(desk.thread(&id).await?.place(0), ThreadPlace::Snoozed(9));
    Ok(())
}

#[tokio::test]
async fn a_wish_makes_its_initiative_with_the_same_tap_or_nothing() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let project = &desk.project;
    done((store.set_lead(tap(), project, Some("codex"), false, None, None)).await?);
    let calm = Aim {
        name: "Quiet nights",
        goal: "Nobody is woken up.",
        reached_when: "",
        wanted_by: Some("2027-01-30"),
    };
    let wish = |says, aim| Word {
        aim: Some(aim),
        ..Word::from(says)
    };
    let nothing = TalkShown::default();
    let write = async |tap, word, shown| {
        let wrote = store.write_to_lead(tap, project, Some(word), shown, "base", order());
        wrote.await
    };
    let gone = Word {
        draft: Some(9),
        ..wish("Do it", calm)
    };
    // The draft is looked at last, when the message and the initiative are written already.
    for (word, why) in [
        (wish(" ", calm), Refusal::NoteNeeded),
        (gone, Refusal::Outdated),
    ] {
        assert_eq!(write(tap(), word, nothing).await?, why.into());
    }
    assert_eq!(store.initiatives("home").await?, []);
    assert_eq!(store.talk_before("home", project, None, 9).await?, []);

    let lead = done(write(named("wish"), wish("Do it", calm), nothing).await?).unwrap();
    let again = write(named("wish"), wish("Do it", calm), nothing).await?;
    assert!(matches!(again, Tapped::Repeat(_)), "{again:?}");
    let loud = Aim {
        name: "Loud nights",
        ..calm
    };
    for other in [wish("Do it", loud), "Do it".into()] {
        let other = write(named("wish"), other, nothing).await?;
        assert!(matches!(other, Tapped::Refused(_)), "{other:?}");
    }
    let made = store.initiatives("home").await?;
    let its = |one: &orchard_store::InitiativeView| {
        (one.name.clone(), one.goal.clone(), one.wanted_by.clone())
    };
    let calm_nights = (
        "Quiet nights".to_owned(),
        "Nobody is woken up.".to_owned(),
        Some("2027-01-30".to_owned()),
    );
    assert_eq!(made.iter().map(its).collect::<Vec<_>>(), [calm_nights]);
    let talk = store.talk_for_lead(&lead.worker, 20).await?.unwrap();
    assert_eq!(talk.lines.len(), 1);
    let wished = WishedIn {
        initiative: made[0].id.clone(),
        name: "Quiet nights".into(),
    };
    assert_eq!(talk.lines[0].initiative, Some(wished));

    // A Lead at work gets the words later. The initiative is there at once, and nothing else starts.
    let at_work = TalkShown {
        generation: lead.worker.generation,
        working: true,
        newest: talk.lines[0].seq,
        mark: 0,
    };
    let later = write(tap(), wish("And this", loud), at_work).await?;
    assert_eq!(done(later), None);
    assert_eq!(store.initiatives("home").await?.len(), 2);

    // A tap without words starts the Lead for what waits, and an initiative needs some of its own.
    store.end_run(&lead.worker, Ending::Lost, "", None).await?;
    desk.is_gone(&lead.worker).await?;
    let waits = TalkShown {
        working: false,
        newest: at_work.newest + 1,
        ..at_work
    };
    let without = write(tap(), wish(" ", calm), waits).await?;
    assert_eq!(without, Refusal::NoteNeeded.into());
    assert_eq!(store.initiatives("home").await?.len(), 2);
    let started = store.write_to_lead(tap(), project, None, waits, "base", order());
    let next = done(started.await?).unwrap().worker;

    // The page sends a tap whose answer was lost once more, also after the Lead is gone.
    store.end_run(&next, Ending::Lost, "", None).await?;
    desk.is_gone(&next).await?;
    done((store.set_lead(tap(), project, None, false, Some(("codex", false)), None)).await?);
    let again = write(named("wish"), wish("Do it", calm), nothing).await?;
    assert!(matches!(again, Tapped::Repeat(_)), "{again:?}");
    let new = write(tap(), wish("Do it", calm), nothing).await?;
    assert_eq!(new, Refusal::NoLead.into());
    assert_eq!(store.initiatives("home").await?.len(), 2);
    Ok(())
}

/// The owner says with their wish in which initiative they want it. The Lead reads that, and
/// nothing is in it before they accept a task there.
#[tokio::test]
async fn a_wish_names_the_initiative_that_the_owner_chose_for_it() -> Result<()> {
    let desk = Desk::open().await?;
    let store = &desk.store;
    let project = &desk.project;
    done((store.set_lead(tap(), project, Some("codex"), false, None, None)).await?);
    let aim = Aim {
        name: "Quiet nights",
        goal: "",
        reached_when: "",
        wanted_by: None,
    };
    let it = done(store.create_initiative(tap(), project, aim).await?);
    let elsewhere = new_project(store).await?;
    let foreign = done(store.create_initiative(tap(), &elsewhere, aim).await?);
    let wish = |says, initiative| Word {
        says,
        thread: None,
        about: None,
        initiative: Some(initiative),
        aim: None,
        draft: None,
    };
    let nothing = TalkShown::default();
    let write = async |tap, word| {
        let wrote = store.write_to_lead(tap, project, Some(word), nothing, "base", order());
        wrote.await
    };
    for (says, initiative, why) in [
        (" ", &*it, Refusal::NoteNeeded),
        ("Do it", "i99", Refusal::Missing),
        ("Do it", &*foreign, Refusal::Missing),
    ] {
        assert_eq!(write(tap(), wish(says, initiative)).await?, why.into());
    }
    assert_eq!(store.talk_before("home", project, None, 9).await?, []);
    let lead = done(write(named("wish"), wish("Do it", &it)).await?);
    let again = write(named("wish"), wish("Do it", &it)).await?;
    assert!(matches!(again, Tapped::Repeat(_)), "{again:?}");
    let other = write(named("wish"), "Do it".into()).await?;
    assert!(matches!(other, Tapped::Refused(_)), "{other:?}");
    let talk = store.talk_for_lead(&lead.unwrap().worker, 20).await?;
    let wished = talk.unwrap().lines[0].initiative.clone();
    let named = WishedIn {
        initiative: it.clone(),
        name: "Quiet nights".into(),
    };
    assert_eq!(wished, Some(named));
    let view = store.initiative("home", &it).await?.unwrap();
    assert!(view.tasks.is_empty());
    Ok(())
}
