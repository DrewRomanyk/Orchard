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
