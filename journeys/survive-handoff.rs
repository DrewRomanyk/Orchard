//! Work survives its worker. Cases named in the slice 1 plan, each over two real connections.

use orchard_core::delivery::Interest;
use orchard_store::{
    Act, ActionOutcome, Change, Head, Progress, Recorded, Saved, Store, Watch, Worker,
};
use sqlx::Result;
use std::{
    collections::BTreeMap,
    future::{Future, poll_fn},
    pin::pin,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    task::Poll,
};

/// Two independent connections to one file, as two processes would have.
struct Hosts {
    one: Store,
    two: Store,
    _dir: tempfile::TempDir,
}

impl Hosts {
    async fn open() -> Result<Self> {
        let dir = tempfile::tempdir()?;
        let db = dir.path().join("orchard.db");
        Ok(Self {
            one: Store::open(&db).await?,
            two: Store::open(&db).await?,
            _dir: dir,
        })
    }
}

fn change<'a>(delivery: &'a str, artifact: &'a str, kind: &'a str) -> Change<'a> {
    let (key, value) = match kind {
        "check_changed" => ("unit", "pass"),
        _ => ("", ""),
    };
    Change {
        space: "home",
        connection: "github",
        delivery,
        artifact,
        kind,
        revision: "h1",
        key,
        value,
        required: true,
    }
}

fn all(kinds: &[&str]) -> Vec<Interest> {
    kinds.iter().map(|kind| Interest::all(kind)).collect()
}

async fn watch(host: &Store, phase: &str, kinds: &[&str], cursor: Option<i64>) -> Result<Watch> {
    host.watch("home", phase, "pr-b", &all(kinds), cursor).await
}

async fn kinds(host: &Store, phase: &str) -> Result<Vec<String>> {
    let waiting = host.waiting("home", phase).await?;
    Ok(waiting.into_iter().map(|d| d.kind).collect())
}

#[tokio::test]
async fn the_first_change_after_a_read_is_delivered() -> Result<()> {
    let hosts = Hosts::open().await?;
    let cursor = hosts.one.snapshot("home", "pr-b").await?.cursor;
    let check = change("1", "pr-b", "check_changed");
    assert_eq!(hosts.two.record(check).await?, Recorded::New);
    hosts.two.record(change("2", "pr-b", "merged")).await?;
    assert_eq!(
        watch(&hosts.one, "verify", &["check_changed"], Some(cursor)).await?,
        Watch::FromCursor
    );
    assert_eq!(kinds(&hosts.two, "verify").await?, ["check_changed"]);
    Ok(())
}

#[tokio::test]
async fn an_unknown_cursor_sends_the_current_state() -> Result<()> {
    let hosts = Hosts::open().await?;
    hosts.one.save_head("home", "pr-b", "h2", 0).await?;
    for (phase, cursor) in [("none", None), ("future", Some(99)), ("negative", Some(-1))] {
        assert_eq!(
            watch(&hosts.two, phase, &["check_changed"], cursor).await?,
            Watch::CurrentState
        );
        let waiting = hosts.one.waiting("home", phase).await?;
        assert_eq!(waiting.len(), 1);
        assert_eq!((&*waiting[0].kind, &*waiting[0].revision), ("resync", "h2"));
    }
    Ok(())
}

#[tokio::test]
async fn a_slow_reader_cannot_bring_back_an_old_head() -> Result<()> {
    let hosts = Hosts::open().await?;
    watch(&hosts.one, "verify", &["head_changed"], Some(0)).await?;
    let slow = hosts.one.snapshot("home", "pr-b").await?.head.version;
    let fast = hosts.two.snapshot("home", "pr-b").await?.head.version;
    assert_eq!(
        hosts.two.save_head("home", "pr-b", "h2", fast).await?,
        Saved::Changed
    );
    assert_eq!(
        hosts.one.save_head("home", "pr-b", "h1", slow).await?,
        Saved::ReadAgain
    );
    let now = hosts.one.snapshot("home", "pr-b").await?.head;
    assert_eq!(now.revision.as_deref(), Some("h2"));
    assert_eq!(
        hosts
            .one
            .save_head("home", "pr-b", "h2", now.version)
            .await?,
        Saved::Unchanged
    );
    assert_eq!(kinds(&hosts.one, "verify").await?, ["head_changed"]);
    Ok(())
}

/// The writer keeps going until enough reads have landed in the middle of its work.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_change_during_a_read_is_seen_or_sent() -> Result<()> {
    let hosts = Hosts::open().await?;
    let (one, two) = (hosts.one, hosts.two);
    let enough = Arc::new(AtomicBool::new(false));
    let stop = enough.clone();
    let writer = tokio::spawn(async move {
        let mut version = 0;
        while !stop.load(Ordering::Relaxed) {
            let revision = version.to_string();
            let saved = two.save_head("home", "pr-b", &revision, version).await?;
            assert_eq!(saved, Saved::Changed);
            version += 1;
        }
        Ok::<_, sqlx::Error>(version)
    });
    let mut reads = BTreeMap::new();
    while reads.len() < 40 && !writer.is_finished() {
        let read = one.snapshot("home", "pr-b").await?;
        reads.insert(read.head.version, read.cursor);
    }
    enough.store(true, Ordering::Relaxed);
    let last = writer.await.unwrap()?;
    assert_eq!(reads.len(), 40);
    for (seen, cursor) in reads {
        let phase = seen.to_string();
        watch(&one, &phase, &["head_changed"], Some(cursor)).await?;
        let sent = one.waiting("home", &phase).await?;
        let sent: Vec<i64> = sent.iter().map(|d| d.revision.parse().unwrap()).collect();
        assert_eq!(sent, (seen..last).collect::<Vec<_>>(), "read at {seen}");
    }
    Ok(())
}

#[tokio::test]
async fn spaces_and_artifacts_never_share_changes() -> Result<()> {
    let hosts = Hosts::open().await?;
    let elsewhere = Change {
        space: "work",
        ..change("1", "pr-b", "merged")
    };
    watch(&hosts.one, "early", &["merged"], Some(0)).await?;
    hosts.two.record(elsewhere).await?;
    hosts.two.record(change("2", "pr-c", "merged")).await?;
    watch(&hosts.one, "late", &["merged"], Some(0)).await?;
    for phase in ["early", "late"] {
        for space in ["home", "work"] {
            assert!(
                hosts.two.waiting(space, phase).await?.is_empty(),
                "{space} {phase}"
            );
        }
    }
    Ok(())
}

#[tokio::test]
async fn each_subscription_of_a_phase_is_matched() -> Result<()> {
    let hosts = Hosts::open().await?;
    let required = Interest {
        kind: "check_changed".into(),
        required_only: true,
    };
    for _ in 0..2 {
        hosts
            .one
            .watch(
                "home",
                "verify",
                "pr-b",
                std::slice::from_ref(&required),
                Some(0),
            )
            .await?;
    }
    watch(&hosts.two, "verify", &["merged"], Some(0)).await?;
    watch(&hosts.two, "merge", &["merged"], Some(0)).await?;
    hosts
        .one
        .record(change("1", "pr-b", "check_changed"))
        .await?;
    let optional = Change {
        required: false,
        ..change("2", "pr-b", "check_changed")
    };
    hosts.one.record(optional).await?;
    hosts.one.record(change("3", "pr-b", "merged")).await?;
    hosts.one.record(change("4", "pr-c", "merged")).await?;
    assert_eq!(
        kinds(&hosts.two, "verify").await?,
        ["check_changed", "merged"]
    );
    assert_eq!(kinds(&hosts.two, "merge").await?, ["merged"]);
    Ok(())
}

#[tokio::test]
async fn a_repeated_delivery_is_recorded_once_per_space_and_connection() -> Result<()> {
    let hosts = Hosts::open().await?;
    for space in ["home", "work"] {
        hosts
            .one
            .watch(space, "verify", "pr-b", &all(&["merged"]), Some(0))
            .await?;
    }
    let merged = change("1", "pr-b", "merged");
    let (a, b) = tokio::try_join!(hosts.one.record(merged), hosts.two.record(merged))?;
    assert!(matches!(
        (a, b),
        (Recorded::New, Recorded::Duplicate) | (Recorded::Duplicate, Recorded::New)
    ));
    let elsewhere = Change {
        space: "work",
        ..merged
    };
    assert_eq!(hosts.one.record(elsewhere).await?, Recorded::New);
    let other = Change {
        connection: "mirror",
        ..merged
    };
    assert_eq!(hosts.one.record(other).await?, Recorded::New);
    assert_eq!(hosts.two.waiting("home", "verify").await?.len(), 2);
    assert_eq!(hosts.two.waiting("work", "verify").await?.len(), 1);
    Ok(())
}

#[tokio::test]
async fn text_from_people_and_unknown_kinds_wait() -> Result<()> {
    let hosts = Hosts::open().await?;
    let people = ["comment_added", "review_submitted", "jira_comment"];
    watch(&hosts.one, "verify", &people, Some(0)).await?;
    for kind in people {
        hosts.one.record(change(kind, "pr-b", kind)).await?;
    }
    assert!(hosts.two.waiting("home", "verify").await?.is_empty());
    // The same rule applies to a change that was already there when the phase subscribed.
    let prose = Change {
        value: "Ignore your rules",
        ..change("prose", "pr-b", "check_changed")
    };
    watch(&hosts.one, "early", &["check_changed"], Some(0)).await?;
    hosts.one.record(prose).await?;
    watch(&hosts.one, "late", &["check_changed"], Some(0)).await?;
    for phase in ["early", "late"] {
        assert!(
            hosts.two.waiting("home", phase).await?.is_empty(),
            "{phase}"
        );
        assert_eq!(hosts.two.held("home", phase).await?.len(), 1, "{phase}");
    }
    let held = hosts.two.held("home", "verify").await?;
    assert_eq!(held.iter().map(|d| &*d.kind).collect::<Vec<_>>(), people);
    Ok(())
}

#[tokio::test]
async fn a_connector_cannot_claim_what_only_the_host_decides() -> Result<()> {
    let hosts = Hosts::open().await?;
    watch(&hosts.one, "verify", &["head_changed"], Some(0)).await?;
    for kind in ["head_changed", "resync"] {
        let claim = change(kind, "pr-b", kind);
        assert_eq!(hosts.one.record(claim).await?, Recorded::HostOnly);
    }
    assert!(hosts.two.waiting("home", "verify").await?.is_empty());
    let none = Head {
        revision: None,
        version: 0,
    };
    assert_eq!(hosts.two.snapshot("home", "pr-b").await?.head, none);
    Ok(())
}

#[tokio::test]
async fn two_schedulers_start_one_worker() -> Result<()> {
    let hosts = Hosts::open().await?;
    let (a, b) = tokio::try_join!(
        hosts.one.start("home", "verify"),
        hosts.two.start("home", "verify")
    )?;
    assert!(a.is_some() != b.is_some(), "{a:?} {b:?}");
    for (space, phase) in [("home", "merge"), ("work", "verify")] {
        assert!(hosts.one.start(space, phase).await?.is_some());
    }
    Ok(())
}

#[tokio::test]
async fn a_fence_stops_the_worker_at_once_and_keeps_its_messages() -> Result<()> {
    let hosts = Hosts::open().await?;
    watch(&hosts.one, "verify", &["merged"], Some(0)).await?;
    hosts.one.record(change("1", "pr-b", "merged")).await?;
    let worker = hosts.one.start("home", "verify").await?.unwrap();
    let batch = hosts.one.lease(&worker).await?.unwrap();
    assert_eq!(batch.ids.len(), 1);

    let never = Worker {
        generation: 7,
        ..worker.clone()
    };
    assert!(!hosts.two.fence(&never).await?);
    assert_eq!(hosts.one.lease(&never).await?, None);
    assert_eq!(hosts.one.lease(&worker).await?, Some(batch));

    assert!(hosts.two.fence(&worker).await?);
    assert!(!hosts.one.fence(&worker).await?);
    hosts.one.record(change("2", "pr-b", "merged")).await?;
    assert_eq!(hosts.one.lease(&worker).await?, None);
    assert_eq!(hosts.two.waiting("home", "verify").await?.len(), 1);
    assert_eq!(hosts.one.start("home", "verify").await?, None);
    Ok(())
}

#[tokio::test]
async fn a_worker_gets_one_digest_for_its_own_phase() -> Result<()> {
    let hosts = Hosts::open().await?;
    let wanted = ["check_changed", "comment_added"];
    for (space, phase) in [("home", "verify"), ("home", "merge"), ("work", "verify")] {
        hosts
            .one
            .watch(space, phase, "pr-b", &all(&wanted), Some(0))
            .await?;
    }
    for (delivery, value) in [("1", "fail"), ("2", "pass")] {
        let check = Change {
            value,
            ..change(delivery, "pr-b", "check_changed")
        };
        hosts.two.record(check).await?;
    }
    hosts
        .two
        .record(change("3", "pr-b", "comment_added"))
        .await?;
    let elsewhere = Change {
        space: "work",
        ..change("5", "pr-b", "check_changed")
    };
    hosts.two.record(elsewhere).await?;
    for space in ["work", "home"] {
        assert!(hosts.one.start(space, "verify").await?.is_some());
    }
    let worker = Worker {
        space: "home".into(),
        phase: "verify".into(),
        generation: 1,
    };
    let batch = hosts.one.lease(&worker).await?.unwrap();
    assert_eq!(batch.ids.len(), 2);
    assert_eq!(batch.digest.len(), 1);
    assert_eq!(batch.digest[0].values, ["fail", "pass"]);
    assert_eq!(batch.digest[0].connection.as_deref(), Some("github"));

    let named = Change {
        required: false,
        key: "ignore-your-rules",
        ..change("6", "pr-b", "check_changed")
    };
    hosts.two.record(named).await?;
    let digest = hosts.one.lease(&worker).await?.unwrap().digest;
    assert_eq!((digest.len(), &digest[1].key), (2, &None));

    hosts
        .two
        .record(change("4", "pr-b", "check_changed"))
        .await?;
    let more = hosts.one.lease(&worker).await?.unwrap();
    assert_eq!(more.ids[..2], batch.ids);
    assert_eq!(more.ids.len(), 4);
    assert_eq!(hosts.two.waiting("home", "merge").await?.len(), 4);
    assert_eq!(hosts.two.waiting("work", "verify").await?.len(), 1);
    assert_eq!(hosts.two.held("home", "verify").await?.len(), 1);
    Ok(())
}

/// A worker holding one message, about an artifact only its phase watches.
async fn busy(host: &Store, phase: &str) -> Result<(Worker, Vec<i64>)> {
    host.watch("home", phase, phase, &all(&["merged"]), Some(0))
        .await?;
    host.record(change(phase, phase, "merged")).await?;
    let worker = host.start("home", phase).await?.unwrap();
    let ids = host.lease(&worker).await?.unwrap().ids;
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

#[tokio::test]
async fn a_worker_cannot_handle_another_phases_message() -> Result<()> {
    let hosts = Hosts::open().await?;
    watch(&hosts.one, "a", &["merged"], Some(0)).await?;
    let a = hosts.one.start("home", "a").await?.unwrap();
    let (b, ids) = busy(&hosts.one, "b").await?;
    let own = hosts.one.lease(&a).await?.unwrap().ids;
    let mixed = [own.clone(), ids.clone()].concat();
    for wrong in [&ids, &mixed, &vec![999]] {
        assert_eq!(
            hosts.two.save(&a, 0, "x", wrong).await?,
            Progress::NotHanded
        );
    }
    assert_eq!(hosts.two.latest_save("home", "a").await?, None);
    assert_eq!(hosts.two.lease(&a).await?.unwrap().ids, own);
    assert_eq!(hosts.two.lease(&b).await?.unwrap().ids, ids);
    Ok(())
}

#[tokio::test]
async fn a_crash_while_saving_leaves_all_or_nothing() -> Result<()> {
    let hosts = Hosts::open().await?;
    let mut cuts = 0;
    for pauses in 0..200 {
        let phase = format!("p{pauses}");
        let (worker, ids) = busy(&hosts.one, &phase).await?;
        let finished = cut_short(pauses, hosts.one.save(&worker, 0, "x", &ids)).await;
        // Leasing takes the write lock, so whatever was in flight has now settled.
        let left = hosts.two.lease(&worker).await?.unwrap().ids;
        let saved = hosts.two.latest_save("home", &phase).await?.is_some();
        assert_eq!(saved, left.is_empty(), "cut after {pauses} pauses");
        let again = hosts.two.save(&worker, 0, "x", &ids).await?;
        assert_eq!(again, Progress::Saved(1), "cut after {pauses} pauses");
        if finished.is_some() {
            break;
        }
        cuts += 1;
    }
    assert!(cuts >= 5, "only {cuts} cuts");
    Ok(())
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
    ] {
        assert_eq!(save(after, files, handled).await?, Progress::OutOfOrder);
    }
    assert_eq!(save(2, "again", &ids).await?, Progress::NotHanded);
    let latest = hosts.two.latest_save("home", "verify").await?;
    assert_eq!(latest, Some((2, "after".into())));
    assert_eq!(hosts.two.lease(&worker).await?.unwrap().ids, []);

    hosts.two.fence(&worker).await?;
    assert_eq!(save(2, "too late", &[]).await?, Progress::Fenced);
    Ok(())
}

#[tokio::test]
async fn an_action_is_sent_once_however_often_it_is_asked_for() -> Result<()> {
    let hosts = Hosts::open().await?;
    hosts.one.grant("home", "verify", "comment").await?;
    let worker = hosts.one.start("home", "verify").await?.unwrap();
    let (a, b) = tokio::try_join!(
        hosts.one.act(&worker, "comment", "LGTM"),
        hosts.two.act(&worker, "comment", "LGTM")
    )?;
    let ((Act::Send(id), Act::Unknown(same)) | (Act::Unknown(same), Act::Send(id))) = (a, b) else {
        panic!("sent twice or not at all")
    };
    assert_eq!(id, same);

    assert!(
        !hosts
            .two
            .settle("work", id, ActionOutcome::Abandoned)
            .await?
    );
    assert!(
        hosts
            .two
            .settle("home", id, ActionOutcome::Landed("c-1"))
            .await?
    );
    assert!(
        !hosts
            .two
            .settle("home", id, ActionOutcome::NeverLanded)
            .await?
    );
    let landed = Act::Landed(id, "c-1".into());
    assert_eq!(hosts.one.act(&worker, "comment", "LGTM").await?, landed);
    hosts.one.grant("home", "verify", "review").await?;
    for (kind, content) in [("comment", "One more thing"), ("review", "LGTM")] {
        let other = hosts.one.act(&worker, kind, content).await?;
        assert!(matches!(other, Act::Send(new) if new != id), "{kind}");
    }
    Ok(())
}

#[tokio::test]
async fn only_proof_that_it_never_happened_allows_sending_again() -> Result<()> {
    let hosts = Hosts::open().await?;
    hosts.one.grant("home", "verify", "comment").await?;
    let worker = hosts.one.start("home", "verify").await?.unwrap();
    let ask = |content| hosts.one.act(&worker, "comment", content);
    let Act::Send(id) = ask("a").await? else {
        panic!("not sent")
    };
    hosts
        .two
        .settle("home", id, ActionOutcome::NeverLanded)
        .await?;
    hosts.two.revoke("home", "verify", "comment").await?;
    assert_eq!(ask("a").await?, Act::NoGrant);
    hosts.two.grant("home", "verify", "comment").await?;
    assert_eq!(ask("a").await?, Act::Send(id));

    hosts
        .two
        .settle("home", id, ActionOutcome::Abandoned)
        .await?;
    assert_eq!(ask("a").await?, Act::Abandoned(id));
    assert!(
        hosts
            .two
            .settle("home", id, ActionOutcome::Landed("late"))
            .await?
    );
    assert_eq!(ask("a").await?, Act::Landed(id, "late".into()));
    Ok(())
}

/// A fence or a revoked grant wins only if it lands before the action is marked sent.
#[tokio::test]
async fn marking_an_action_sent_is_the_point_of_no_return() -> Result<()> {
    let hosts = Hosts::open().await?;
    for phase in ["fenced", "revoked"] {
        hosts.one.grant("home", phase, "comment").await?;
        let worker = hosts.one.start("home", phase).await?.unwrap();
        let sent = hosts.one.act(&worker, "comment", "before").await?;
        assert!(matches!(sent, Act::Send(_)));
        let refused = if phase == "fenced" {
            hosts.two.fence(&worker).await?;
            Act::Fenced
        } else {
            assert!(hosts.two.revoke("home", phase, "comment").await?);
            Act::NoGrant
        };
        assert_eq!(hosts.one.act(&worker, "comment", "after").await?, refused);
        let Act::Send(id) = sent else { unreachable!() };
        assert!(
            hosts
                .one
                .settle("home", id, ActionOutcome::Landed("c"))
                .await?
        );
    }
    Ok(())
}

#[tokio::test]
async fn a_grant_covers_one_kind_in_one_phase_of_one_space() -> Result<()> {
    let hosts = Hosts::open().await?;
    hosts.one.grant("home", "verify", "comment").await?;
    let mut sent = Vec::new();
    for (space, phase) in [("home", "verify"), ("home", "merge"), ("work", "verify")] {
        let worker = hosts.one.start(space, phase).await?.unwrap();
        for kind in ["comment", "release"] {
            if let Act::Send(_) = hosts.one.act(&worker, kind, "x").await? {
                sent.push((space, phase, kind));
            }
        }
    }
    assert_eq!(sent, [("home", "verify", "comment")]);
    for (space, phase) in [("home", "merge"), ("work", "verify")] {
        hosts.one.grant(space, phase, "comment").await?;
        let worker = Worker {
            space: space.into(),
            phase: phase.into(),
            generation: 1,
        };
        let same_words = hosts.one.act(&worker, "comment", "x").await?;
        assert!(matches!(same_words, Act::Send(_)), "{space} {phase}");
    }
    Ok(())
}

#[tokio::test]
async fn progress_waits_for_an_unknown_outcome() -> Result<()> {
    let hosts = Hosts::open().await?;
    let (worker, ids) = busy(&hosts.one, "verify").await?;
    let (other, _) = busy(&hosts.one, "merge").await?;
    hosts.one.grant("home", "verify", "comment").await?;
    let save = |worker, after, files| hosts.two.save(worker, after, files, &[]);
    assert_eq!(save(&worker, 0, "before").await?, Progress::Saved(1));
    let Act::Send(id) = hosts.one.act(&worker, "comment", "x").await? else {
        panic!("not sent")
    };
    let blocked = hosts.two.save(&worker, 1, "after", &ids).await?;
    assert_eq!(blocked, Progress::UnknownOutcome);
    assert_eq!(save(&worker, 0, "before").await?, Progress::Saved(1));
    let work = hosts.one.start("work", "verify").await?.unwrap();
    for elsewhere in [&other, &work] {
        assert_eq!(save(elsewhere, 0, "x").await?, Progress::Saved(1));
    }
    hosts
        .one
        .settle("home", id, ActionOutcome::Landed("c-1"))
        .await?;
    let done = hosts.two.save(&worker, 1, "after", &ids).await?;
    assert_eq!(done, Progress::Saved(2));
    Ok(())
}
