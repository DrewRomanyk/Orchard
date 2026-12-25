//! Work survives its worker. Cases named in the slice 1 plan, each over two real connections.

mod older_store;
#[allow(dead_code)] // Each journey uses its own part of it.
mod outside;

use older_store::Host;
use orchard_core::{
    Budget, ExecutionRoute, RoutePolicy, Subscription,
    handoff::{Asker, Blocked},
};
use orchard_store::{
    Progress,
    Reach::{HostOnly, OwnLogins},
    Replaced, Worker,
};
use outside::{draft, news};
use sqlx::Result;
use std::{
    future::{Future, poll_fn},
    pin::pin,
    task::Poll,
};

/// Two independent connections to one file, as two processes would have.
struct Hosts {
    one: Host,
    two: Host,
    _dir: tempfile::TempDir,
}

impl Hosts {
    async fn open() -> Result<Self> {
        let dir = tempfile::tempdir()?;
        let db = dir.path().join("orchard.db");
        Ok(Self {
            one: Host::open(&db).await?,
            two: Host::open(&db).await?,
            _dir: dir,
        })
    }
}

/// What waits for the next worker of a phase.
async fn waiting(host: &Host, space: &str, phase: &str) -> Result<usize> {
    Ok(news(host, space, phase).await?.waiting.len())
}

#[tokio::test]
async fn two_schedulers_start_one_worker() -> Result<()> {
    let hosts = Hosts::open().await?;
    hosts.one.ready("home", "verify").await?;
    let (a, b) = tokio::try_join!(
        hosts.one.start("home", "verify", HostOnly),
        hosts.two.start("home", "verify", HostOnly)
    )?;
    assert!(a.is_some() != b.is_some(), "{a:?} {b:?}");
    for (space, phase) in [("home", "merge"), ("work", "verify")] {
        assert!(hosts.one.start(space, phase, HostOnly).await?.is_some());
    }
    Ok(())
}

#[tokio::test]
async fn a_fence_stops_the_worker_at_once_and_keeps_its_messages() -> Result<()> {
    let hosts = Hosts::open().await?;
    let (worker, ids) = busy(&hosts.one, "verify").await?;
    assert_eq!(
        (ids.len(), waiting(&hosts.two, "home", "verify").await?),
        (1, 0)
    );

    let never = Worker {
        generation: 7,
        ..worker.clone()
    };
    assert!(!hosts.two.fence(&never).await?);
    assert_eq!(hosts.one.lease(&never, on(CLAUDE)).await?, None);
    let again = hosts.one.lease(&worker, on(CLAUDE)).await?.unwrap();
    assert_eq!(again.ids, ids);

    assert!(hosts.two.fence(&worker).await?);
    assert!(!hosts.one.fence(&worker).await?);
    draft(&hosts.one, "home", "verify").await?;
    assert_eq!(hosts.one.lease(&worker, on(CLAUDE)).await?, None);
    assert_eq!(waiting(&hosts.two, "home", "verify").await?, 2);
    assert_eq!(hosts.one.start("home", "verify", HostOnly).await?, None);
    Ok(())
}

/// A worker holding one message, about something that only its phase follows.
async fn busy(host: &Host, phase: &str) -> Result<(Worker, Vec<i64>)> {
    host.ready("home", phase).await?;
    draft(host, "home", phase).await?;
    let worker = host.start("home", phase, HostOnly).await?.unwrap();
    let ids = host.lease(&worker, on(CLAUDE)).await?.unwrap().ids;
    Ok((worker, ids))
}

/// Drop the work after it has paused `pauses` times, as a crash would. `None` if it was cut short.
async fn cut_short<T>(pauses: usize, work: impl Future<Output = T>) -> Option<T> {
    let mut work = pin!(work);
    let mut left = pauses;
    poll_fn(|cx| match work.as_mut().poll(cx) {
        Poll::Ready(value) => Poll::Ready(Some(value)),
        Poll::Pending if left == 0 => Poll::Ready(None),
        Poll::Pending => {
            left -= 1;
            Poll::Pending
        }
    })
    .await
}

/// How often a step was cut short, and after how many pauses the next one is.
///
/// On a busy computer the database can answer before anybody asks again, and then a step has too few
/// pauses. So the cuts begin again from the first pause until there are enough.
#[derive(Default)]
struct Cuts {
    made: usize,
    pauses: usize,
}

impl Cuts {
    /// How often a test tries before it fails.
    const TRIES: usize = 200;

    /// True once there are enough and the step also came to its end.
    fn enough(&mut self, finished: bool) -> bool {
        if finished {
            self.pauses = 0;
            return self.made >= 5;
        }
        self.made += 1;
        self.pauses += 1;
        false
    }
}

#[tokio::test]
async fn a_worker_cannot_handle_another_phases_message() -> Result<()> {
    let hosts = Hosts::open().await?;
    let (a, _) = busy(&hosts.one, "a").await?;
    draft(&hosts.one, "home", "a").await?;
    let own = hosts.one.lease(&a, on(CLAUDE)).await?.unwrap().ids;
    let (b, ids) = busy(&hosts.one, "b").await?;
    assert_eq!((own.len(), ids.len()), (2, 1));
    // The first IDs in the last two are its own, and still nothing of them may count.
    for wrong in [&ids[..], &[999], &[own[0], ids[0]], &[own[0], own[1], 999]] {
        assert_eq!(
            hosts.two.save(&a, 0, "x", wrong).await?,
            Progress::NotHanded
        );
        assert_eq!(hosts.two.latest_save("home", "a").await?, None);
        assert_eq!(hosts.two.lease(&a, on(CLAUDE)).await?.unwrap().ids, own);
    }
    assert_eq!(hosts.two.save(&a, 0, "x", &own).await?, Progress::Saved(1));
    assert_eq!(
        take_all(&hosts.one, &a).await?,
        0,
        "each of them is handled"
    );
    assert_eq!(hosts.two.lease(&b, on(CLAUDE)).await?.unwrap().ids, ids);
    Ok(())
}

#[tokio::test]
async fn a_crash_while_saving_leaves_all_or_nothing() -> Result<()> {
    let hosts = Hosts::open().await?;
    let mut cuts = Cuts::default();
    for one in 0..Cuts::TRIES {
        let (phase, pauses) = (format!("p{one}"), cuts.pauses);
        let (worker, ids) = busy(&hosts.one, &phase).await?;
        let finished = cut_short(pauses, hosts.one.save(&worker, 0, "x", &ids)).await;
        // Leasing takes the write lock, so whatever was in flight has now settled.
        let left = hosts.two.lease(&worker, on(CLAUDE)).await?.unwrap().ids;
        let saved = hosts.two.latest_save("home", &phase).await?.is_some();
        assert_eq!(saved, left.is_empty(), "cut after {pauses} pauses");
        let again = hosts.two.save(&worker, 0, "x", &ids).await?;
        assert_eq!(again, Progress::Saved(1), "cut after {pauses} pauses");
        if cuts.enough(finished.is_some()) {
            return Ok(());
        }
    }
    panic!("only {} of {} were cut short", cuts.made, Cuts::TRIES);
}

#[tokio::test]
async fn a_late_or_repeated_save_cannot_undo_a_newer_one() -> Result<()> {
    let hosts = Hosts::open().await?;
    let (worker, ids) = busy(&hosts.one, "verify").await?;
    let save = |after, files, handled| hosts.one.save(&worker, after, files, handled);
    assert_eq!(save(0, "before", &[]).await?, Progress::Saved(1));
    assert_eq!(save(1, "after", &ids).await?, Progress::Saved(2));

    assert_eq!(save(0, "before", &[]).await?, Progress::Saved(1));
    assert_eq!(save(1, "after", &ids).await?, Progress::Saved(2));
    for (after, files, handled) in [
        (0, "different", &[][..]),
        (0, "before", &ids),
        (1, "after", &[]),
        (3, "skipped one", &[]),
        (-1, "before", &[]),
        (i64::MAX, "before", &[]),
        (i64::MIN, "before", &[]),
    ] {
        assert_eq!(save(after, files, handled).await?, Progress::OutOfOrder);
    }
    assert_eq!(save(2, "again", &ids).await?, Progress::NotHanded);
    let latest = hosts.two.latest_save("home", "verify").await?;
    assert_eq!(latest, Some((2, "after".into())));
    assert_eq!(
        hosts.two.lease(&worker, on(CLAUDE)).await?.unwrap().ids,
        [0_i64; 0]
    );

    hosts.two.fence(&worker).await?;
    assert_eq!(save(2, "too late", &[]).await?, Progress::Fenced);
    Ok(())
}

fn on(route: ExecutionRoute) -> RoutePolicy {
    RoutePolicy {
        route,
        source_allowed: true,
        provider_allowed: true,
        data_allowed: true,
        grant_active: true,
        budget: Budget::Left,
        balanced: true,
    }
}

const CLAUDE: ExecutionRoute = ExecutionRoute::PersonalSubscription(Subscription::Claude);
const CHATGPT: ExecutionRoute = ExecutionRoute::PersonalSubscription(Subscription::ChatGpt);

async fn replace(host: &Host, old: &Worker) -> Result<Replaced> {
    host.replace(old, Asker::Owner, on(CLAUDE), HostOnly).await
}

fn new_worker(replaced: Replaced) -> Worker {
    match replaced {
        Replaced::By(worker, _) => worker,
        other => panic!("not replaced: {other:?}"),
    }
}

#[tokio::test]
async fn a_message_that_lands_during_a_blocked_handoff_reaches_the_next_worker() -> Result<()> {
    let hosts = Hosts::open().await?;
    hosts.one.ready("home", "verify").await?;
    draft(&hosts.one, "home", "verify").await?;
    let old = hosts.one.start("home", "verify", OwnLogins).await?.unwrap();
    let ids = hosts.one.lease(&old, on(CLAUDE)).await?.unwrap().ids;
    assert_eq!(replace(&hosts.two, &old).await?, Replaced::NotFenced);
    hosts.two.fence(&old).await?;
    let blocked = Replaced::Blocked(Blocked::NotStopped);
    assert_eq!(replace(&hosts.two, &old).await?, blocked);
    draft(&hosts.one, "home", "verify").await?;
    assert_eq!(hosts.one.lease(&old, on(CLAUDE)).await?, None);

    hosts.two.confirm_stopped(&old).await?;
    hosts.two.confirm_reviewed(&old, "drew").await?;
    let new = new_worker(replace(&hosts.two, &old).await?);
    let batch = hosts.one.lease(&new, on(CLAUDE)).await?.unwrap();
    assert_eq!((batch.ids[0], batch.ids.len()), (ids[0], 2));
    let seen: Vec<_> = batch.news.iter().map(|one| one.seen_before).collect();
    assert_eq!(seen, [true, false], "the last one may have acted on it");

    assert_eq!(hosts.one.save(&old, 0, "x", &ids).await?, Progress::Fenced);
    assert!(!hosts.one.fence(&old).await?);
    assert_eq!(hosts.one.lease(&new, on(CLAUDE)).await?, Some(batch));
    Ok(())
}

#[tokio::test]
async fn two_schedulers_replace_a_worker_once() -> Result<()> {
    let hosts = Hosts::open().await?;
    let (old, _) = busy(&hosts.one, "verify").await?;
    busy(&hosts.one, "merge").await?;
    hosts.one.ready("work", "verify").await?;
    draft(&hosts.one, "work", "verify").await?;
    let work = hosts.one.start("work", "verify", HostOnly).await?.unwrap();
    hosts.one.lease(&work, on(CLAUDE)).await?;
    hosts.one.fence(&old).await?;
    let (a, b) = tokio::try_join!(replace(&hosts.one, &old), replace(&hosts.two, &old))?;
    assert!(
        matches!(
            (&a, &b),
            (Replaced::By(..), Replaced::NotFenced) | (Replaced::NotFenced, Replaced::By(..))
        ),
        "{a:?} {b:?}"
    );
    assert_eq!(hosts.one.start("home", "verify", HostOnly).await?, None);
    for (space, phase, moved) in [
        ("home", "verify", 1),
        ("home", "merge", 0),
        ("work", "verify", 0),
    ] {
        let waiting = waiting(&hosts.two, space, phase).await?;
        assert_eq!(waiting, moved, "{space} {phase}");
    }
    Ok(())
}

#[tokio::test]
async fn the_next_worker_continues_from_the_last_save() -> Result<()> {
    let hosts = Hosts::open().await?;
    let (first, ids) = busy(&hosts.one, "verify").await?;
    hosts.one.save(&first, 0, "one", &[]).await?;
    hosts.one.save(&first, 1, "two", &ids).await?;
    hosts.one.fence(&first).await?;
    let Replaced::By(second, save) = replace(&hosts.two, &first).await? else {
        panic!("not replaced")
    };
    assert_eq!(save, Some((2, "two".into())));
    assert_eq!(
        hosts.two.lease(&second, on(CLAUDE)).await?.unwrap().ids,
        [0_i64; 0]
    );
    // The same words from another worker are not a repeat of the first one's save.
    let stale = hosts.two.save(&second, 0, "one", &[]).await?;
    assert_eq!(stale, Progress::OutOfOrder);
    let next = hosts.two.save(&second, 2, "three", &[]).await?;
    assert_eq!(next, Progress::Saved(3));
    Ok(())
}

#[tokio::test]
async fn a_worker_with_its_own_logins_is_stopped_and_then_reviewed() -> Result<()> {
    let hosts = Hosts::open().await?;
    let old = hosts.one.start("home", "verify", OwnLogins).await?.unwrap();
    let host = &hosts.two;
    assert!(!host.confirm_stopped(&old).await?, "still active");
    host.fence(&old).await?;
    let blocked = Replaced::Blocked(Blocked::NotStopped);
    assert_eq!(replace(host, &old).await?, blocked);
    assert!(!host.confirm_reviewed(&old, "drew").await?, "too early");
    assert!(host.confirm_stopped(&old).await?);
    let blocked = Replaced::Blocked(Blocked::NotReviewed);
    assert_eq!(replace(host, &old).await?, blocked);
    assert!(host.confirm_reviewed(&old, "drew").await?);
    let by_owner = Asker::Owner;
    let next = host.replace(&old, by_owner, on(CLAUDE), OwnLogins).await?;
    let next = new_worker(next);
    host.fence(&next).await?;
    let blocked = Replaced::Blocked(Blocked::NotStopped);
    assert_eq!(
        replace(host, &next).await?,
        blocked,
        "each worker on its own"
    );
    Ok(())
}

#[tokio::test]
async fn the_host_never_replaces_a_tasks_worker_by_itself() -> Result<()> {
    let hosts = Hosts::open().await?;
    let by_host = async |old: &Worker, policy| {
        hosts.one.fence(old).await?;
        hosts.two.replace(old, Asker::Host, policy, HostOnly).await
    };
    let ask = Replaced::Blocked(Blocked::AskOwner);
    let first = hosts.one.start("home", "verify", HostOnly).await?.unwrap();
    // Not even the first time, on an account where the rule in core would allow it.
    for policy in [on(CLAUDE), on(CHATGPT)] {
        assert_eq!(by_host(&first, policy).await?, ask);
    }
    assert_eq!(
        hosts.one.holder("home", "verify").await?,
        Some(first.clone())
    );
    let second = new_worker(replace(&hosts.one, &first).await?);
    hosts.one.save(&second, 0, "progress", &[]).await?;
    assert_eq!(by_host(&second, on(CHATGPT)).await?, ask, "progress or not");

    let no_budget = RoutePolicy {
        budget: Budget::Spent,
        ..on(CHATGPT)
    };
    let owner = Asker::Owner;
    let no_data = RoutePolicy {
        data_allowed: false,
        ..on(CHATGPT)
    };
    for policy in [no_budget, no_data] {
        let denied = hosts.one.replace(&second, owner, policy, HostOnly).await?;
        assert_eq!(denied, Replaced::Blocked(Blocked::Denied));
    }
    Ok(())
}

#[tokio::test]
async fn a_crash_during_a_handoff_leaves_one_worker_and_every_message() -> Result<()> {
    let hosts = Hosts::open().await?;
    let mut cuts = Cuts::default();
    for one in 0..Cuts::TRIES {
        let (phase, pauses) = (format!("p{one}"), cuts.pauses);
        let (old, ids) = busy(&hosts.one, &phase).await?;
        hosts.one.fence(&old).await?;
        let finished = cut_short(pauses, replace(&hosts.one, &old)).await;
        // This either finishes the job or finds that it was already done.
        let new = match replace(&hosts.two, &old).await? {
            Replaced::By(new, _) => new,
            Replaced::NotFenced => Worker {
                generation: old.generation + 1,
                ..old
            },
            other => panic!("{other:?} after {pauses} pauses"),
        };
        let batch = hosts.two.lease(&new, on(CLAUDE)).await?;
        assert_eq!(batch.unwrap().ids, ids, "cut after {pauses} pauses");
        if cuts.enough(finished.is_some()) {
            return Ok(());
        }
    }
    panic!("only {} of {} were cut short", cuts.made, Cuts::TRIES);
}

#[tokio::test]
async fn a_worker_exists_only_if_its_start_was_saved() -> Result<()> {
    let hosts = Hosts::open().await?;
    hosts.one.ready("home", "verify").await?;
    let raw = sqlx::SqlitePool::connect(&format!(
        "sqlite://{}",
        hosts._dir.path().join("orchard.db").display()
    ))
    .await?;
    // The insert succeeds and the commit fails, as it would on a full disk.
    sqlx::raw_sql(
        "CREATE TABLE empty (id INTEGER PRIMARY KEY);
        CREATE TABLE broken (id REFERENCES empty DEFERRABLE INITIALLY DEFERRED);
        CREATE TRIGGER full AFTER INSERT ON workers BEGIN INSERT INTO broken VALUES (1); END",
    )
    .execute(&raw)
    .await?;
    let start = |host| Host::start(host, "home", "verify", HostOnly);
    let failed = start(&hosts.one).await;
    assert!(failed.is_err(), "{failed:?}");
    sqlx::raw_sql("DROP TRIGGER full").execute(&raw).await?;
    assert!(start(&hosts.two).await?.is_some());
    Ok(())
}

async fn take_all(host: &Host, worker: &Worker) -> Result<usize> {
    let batch = host.lease(worker, on(CLAUDE)).await?;
    Ok(batch.unwrap().ids.len())
}

/// A Host can stop after the commit and before it reads the answer.
#[tokio::test]
async fn a_restarted_host_finds_its_worker() -> Result<()> {
    let hosts = Hosts::open().await?;
    let phases = [("home", "verify"), ("home", "merge"), ("work", "verify")];
    for (space, phase) in phases {
        assert_eq!(hosts.two.holder(space, phase).await?, None);
        hosts.one.start(space, phase, HostOnly).await?;
    }
    for (space, phase) in phases {
        let worker = hosts.two.holder(space, phase).await?.unwrap();
        hosts.two.fence(&worker).await?;
        assert_eq!(
            hosts.two.holder(space, phase).await?.as_ref(),
            Some(&worker)
        );
        let next = new_worker(replace(&hosts.two, &worker).await?);
        assert_eq!(hosts.one.holder(space, phase).await?, Some(next));
    }
    Ok(())
}

#[tokio::test]
async fn a_handoff_review_needs_a_name() -> Result<()> {
    let hosts = Hosts::open().await?;
    let old = hosts.one.start("home", "verify", OwnLogins).await?.unwrap();
    hosts.one.fence(&old).await?;
    hosts.one.confirm_stopped(&old).await?;
    for name in ["", " \n"] {
        assert!(hosts.one.confirm_reviewed(&old, name).await.is_err());
    }
    let blocked = Replaced::Blocked(Blocked::NotReviewed);
    assert_eq!(replace(&hosts.two, &old).await?, blocked);
    Ok(())
}
