// Guards rights, tap, data: a lost answer approves nothing twice
// Runs with: rights
// In Orchard: yes
use orchard_store::{Approval, Outcome, Store};
use std::collections::HashSet;

const APPROVAL: Approval<'static> = Approval {
    space: "home",
    task: "recent",
    revision: 7,
    actor: "owner",
    command: "from-cli",
};

#[tokio::test]
async fn lost_client_and_runner_replies_preserve_one_action_identity() -> sqlx::Result<()> {
    let dir = tempfile::tempdir()?;
    let db = dir.path().join("orchard.db");
    let host = Store::open(&db).await?;
    host.advance_design("home", "recent", 7).await?;
    let Outcome::Created(id) = host.approve_implementation(APPROVAL).await? else {
        panic!("approval failed")
    };
    host.close().await;

    let host = Store::open(&db).await?;
    assert_eq!(
        host.approve_implementation(APPROVAL).await?,
        Outcome::Replay(id)
    );
    assert_eq!(
        host.approve_implementation(Approval {
            actor: "other",
            ..APPROVAL
        })
        .await?,
        Outcome::CommandConflict
    );
    let mut simulated_runner = HashSet::new();
    assert_eq!(host.pending("home").await?, vec![id]);
    simulated_runner.insert(id);
    host.close().await;

    let host = Store::open(&db).await?;
    assert_eq!(host.pending("home").await?, vec![id]);
    assert!(!simulated_runner.insert(id));
    assert!(!host.acknowledge("work", id).await?);
    assert!(host.acknowledge("home", id).await?);
    assert!(host.pending("home").await?.is_empty());
    Ok(())
}

#[tokio::test]
async fn concurrent_clients_with_distinct_commands_get_one_pending_request() -> sqlx::Result<()> {
    let dir = tempfile::tempdir()?;
    let db = dir.path().join("orchard.db");
    let a = Store::open(&db).await?;
    let b = Store::open(&db).await?;
    a.advance_design("home", "recent", 7).await?;
    let (first, second) = tokio::try_join!(
        a.approve_implementation(APPROVAL),
        b.approve_implementation(Approval {
            command: "from-web",
            ..APPROVAL
        })
    )?;
    use Outcome::{AlreadyApproved, Created};
    assert!(matches!(
        (first, second),
        (Created(_), AlreadyApproved) | (AlreadyApproved, Created(_))
    ));
    assert_eq!(a.pending("home").await?.len(), 1);
    Ok(())
}

#[tokio::test]
async fn new_design_invalidates_pending_work_only_in_its_own_space() -> sqlx::Result<()> {
    let dir = tempfile::tempdir()?;
    let host = Store::open(&dir.path().join("orchard.db")).await?;
    for space in ["home", "work"] {
        host.advance_design(space, "recent", 7).await?;
        host.approve_implementation(Approval { space, ..APPROVAL })
            .await?;
    }
    assert!(host.advance_design("home", "recent", 8).await?);
    assert!(!host.advance_design("home", "recent", 7).await?);
    assert!(host.pending("home").await?.is_empty());
    assert_eq!(host.pending("work").await?.len(), 1);
    assert_eq!(
        host.approve_implementation(Approval {
            command: "late",
            ..APPROVAL
        })
        .await?,
        Outcome::StaleOrMissing
    );
    assert_eq!(
        host.approve_implementation(Approval {
            revision: 8,
            ..APPROVAL
        })
        .await?,
        Outcome::CommandConflict
    );
    assert!(matches!(
        host.approve_implementation(Approval {
            revision: 8,
            command: "approved-8",
            ..APPROVAL
        })
        .await?,
        Outcome::Created(_)
    ));
    Ok(())
}

#[tokio::test]
async fn replaying_a_receipt_cannot_reactivate_superseded_or_finished_work() -> sqlx::Result<()> {
    let dir = tempfile::tempdir()?;
    let db = dir.path().join("orchard.db");
    let host = Store::open(&db).await?;
    host.advance_design("home", "recent", 7).await?;
    let Outcome::Created(old_id) = host.approve_implementation(APPROVAL).await? else {
        panic!("initial approval failed")
    };
    host.advance_design("home", "recent", 8).await?;
    let current = Approval {
        revision: 8,
        command: "approve-current",
        ..APPROVAL
    };
    let Outcome::Created(current_id) = host.approve_implementation(current).await? else {
        panic!("new revision was not approved independently")
    };
    host.close().await;

    let host = Store::open(&db).await?;
    assert_eq!(
        host.approve_implementation(APPROVAL).await?,
        Outcome::Replay(old_id)
    );
    assert_eq!(host.pending("home").await?, vec![current_id]);
    assert!(host.acknowledge("home", current_id).await?);
    assert!(!host.acknowledge("home", current_id).await?);
    assert_eq!(
        host.approve_implementation(current).await?,
        Outcome::Replay(current_id)
    );
    assert!(host.pending("home").await?.is_empty());
    Ok(())
}

#[tokio::test]
async fn future_revision_needs_approval_after_the_design_arrives() -> sqlx::Result<()> {
    let dir = tempfile::tempdir()?;
    let host = Store::open(&dir.path().join("orchard.db")).await?;
    let future = Approval {
        revision: 8,
        ..APPROVAL
    };
    host.advance_design("home", "recent", 7).await?;
    assert_eq!(
        host.approve_implementation(future).await?,
        Outcome::StaleOrMissing
    );
    host.advance_design("home", "recent", 8).await?;
    assert!(host.pending("home").await?.is_empty());
    let Outcome::Created(id) = host.approve_implementation(future).await? else {
        panic!("approval of the current revision failed")
    };
    assert_eq!(host.pending("home").await?, vec![id]);
    Ok(())
}

#[tokio::test]
async fn other_task_cannot_reuse_receipts_or_reactivate_obsolete_work() -> sqlx::Result<()> {
    let dir = tempfile::tempdir()?;
    let host = Store::open(&dir.path().join("orchard.db")).await?;
    let other = Approval {
        task: "search",
        ..APPROVAL
    };
    for task in [APPROVAL.task, other.task] {
        host.advance_design("home", task, 7).await?;
    }
    let Outcome::Created(first) = host.approve_implementation(APPROVAL).await? else {
        panic!("initial approval failed")
    };
    assert_eq!(
        host.approve_implementation(other).await?,
        Outcome::CommandConflict
    );
    let Outcome::Created(second) = host
        .approve_implementation(Approval {
            command: "approve-search",
            ..other
        })
        .await?
    else {
        panic!("independent approval failed")
    };
    assert_eq!(host.pending("home").await?, vec![first, second]);
    host.advance_design("home", "recent", 8).await?;
    assert_eq!(host.pending("home").await?, vec![second]);
    Ok(())
}

#[allow(dead_code)]
mod desk;

use desk::{Desk, done, named, order, tap};
use orchard_store::{Approve, ChangesShown, Order, Refusal, Tap, Tapped};

fn first_design() -> Approve<'static> {
    Approve {
        revision: 1,
        newest: 1,
        publication: 0,
        plan: 0,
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
    }
}

#[tokio::test]
async fn the_same_approval_after_reopening_returns_the_receipt_and_starts_nothing()
-> sqlx::Result<()> {
    let mut desk = Desk::open().await?;
    let task = desk.task("One").await?;
    let request = named("approve");
    let shown = first_design();
    let published = done(desk.store.approve(request, &task, shown).await?);
    assert_eq!(published.number, 1);
    desk.store.close().await;
    desk.store = Store::open(&desk.file).await?;
    let again = desk.store.approve(request, &task, shown).await?;
    assert_eq!(again, Tapped::Repeat(task.clone()));
    let other = Approve { plan: 1, ..shown };
    let conflict = desk.store.approve(request, &task, other).await?;
    assert_eq!(conflict, Tapped::Refused(Refusal::Conflict));
    let counts: (i64, i64, i64) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM publications),
        (SELECT count(*) FROM commands WHERE request='approve'), (SELECT count(*) FROM runs)",
    )
    .fetch_one(&desk.raw)
    .await?;
    assert_eq!(counts, (1, 1, 0));
    Ok(())
}

#[tokio::test]
async fn two_taps_on_one_snapshot_publish_once() -> sqlx::Result<()> {
    let desk = Desk::open().await?;
    let task = desk.task("One").await?;
    let other = Store::open(&desk.file).await?;
    let shown = first_design();
    let answers = tokio::try_join!(
        desk.store.approve(tap(), &task, shown),
        other.approve(tap(), &task, shown)
    )?;
    use Tapped::{Done, Refused};
    assert!(
        matches!(
            answers,
            (Done(_), Refused(Refusal::Outdated)) | (Refused(Refusal::Outdated), Done(_))
        ),
        "{answers:?}"
    );
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM publications")
        .fetch_one(&desk.raw)
        .await?;
    assert_eq!(count, 1);
    Ok(())
}

#[tokio::test]
async fn an_edit_invalidates_only_the_snapshot_in_its_own_space() -> sqlx::Result<()> {
    let desk = Desk::open().await?;
    let task = desk.task("One").await?;
    let away = |request| Tap {
        space: "other",
        ..named(request)
    };
    let project = desk::new_project_in(&desk.store, away("project")).await?;
    let other = done(
        desk.new_task_in(away("task"), &project, "One", None)
            .await?,
    );
    let future = Approve {
        revision: 2,
        newest: 2,
        ..first_design()
    };
    let request = named("approval");
    assert_eq!(
        desk.store.approve(request, &task, future).await?,
        Tapped::Refused(Refusal::Missing)
    );
    assert_eq!(done(desk.store.revise(tap(), &task, "Two", 1).await?), 2);
    assert_eq!(
        desk.store.approve(tap(), &task, first_design()).await?,
        Tapped::Refused(Refusal::Outdated)
    );
    done(desk.store.approve(request, &task, future).await?);
    done(
        desk.store
            .approve(away(request.request), &other, first_design())
            .await?,
    );
    for (tap, task, shown) in [
        (request, task, future),
        (away(request.request), other, first_design()),
    ] {
        assert_eq!(
            desk.store.approve(tap, &task, shown).await?,
            Tapped::Repeat(task)
        );
    }
    Ok(())
}

#[tokio::test]
async fn a_lost_start_reply_and_a_late_approval_cannot_start_another_worker() -> sqlx::Result<()> {
    let desk = Desk::open().await?;
    let task = desk.task("One").await?;
    let request = named("approval");
    done(desk.store.approve(request, &task, first_design()).await?);
    let phase = desk.phases(&task).await?.remove(0).0;
    let order = Order {
        pause: desk.sees(&task).await?,
        ..order()
    };
    let start = || {
        desk.store
            .start(named("start"), &phase, "base", &[], &[], order)
    };
    let worker = done(start().await?);
    assert_eq!(start().await?, Tapped::Repeat(phase.clone()));
    desk.finish(&worker).await?;
    let before = desk.phases(&task).await?;
    assert_eq!(before[0].2, 1);
    assert!(before[0].3.is_some());
    assert_eq!(
        desk.store.approve(request, &task, first_design()).await?,
        Tapped::Repeat(task.clone())
    );
    assert_eq!(start().await?, Tapped::Repeat(phase.clone()));
    assert_eq!(desk.phases(&task).await?, before);
    Ok(())
}
