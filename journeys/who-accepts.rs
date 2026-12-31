// Guards rights, tap, data: who accepts is what the owner set on screen, and the record keeps it
// Runs with: rights
// In Orchard: yes
//! The owner sets who accepts each phase of a workflow in a project, and takes it back. What
//! the Lead may do with it is in `lead-accepts.rs`. The owner may always decide themselves.

#[allow(dead_code)] // Each journey uses its own part of it.
mod desk;

use desk::{Desk, done, tap};
use orchard_core::{
    AccountKind,
    accept::{Misfit, Need, Who},
};
use orchard_store::{
    Accepts, Refusal, SeenSetting, SetNow, SetPhase, SetWhoAccepts, Tapped, WhoAcceptsView,
};
use sqlx::Result;

const WORKFLOW: &str = "engineering/build-a-change";
/// What each task of [`Desk`] keeps.
const SAME: &str = "{}";
const EDITED: &str = r#"{"edited":true}"#;

/// The three phases, of which the last is the review. The Lead accepts it on `needs`.
fn choices(needs: &[Need]) -> Vec<SetPhase> {
    let choice = |phase: &str, who, needs: &[Need]| SetPhase {
        read_only: phase != "Implement",
        is_review: phase == "Review",
        designs: false,
        accepts: Accepts {
            phase: phase.into(),
            who,
            needs: needs.to_vec(),
        },
    };
    vec![
        choice("Implement", Who::Owner, &[]),
        choice("Verify", Who::Owner, &[]),
        choice("Review", Who::LeadWhenSure, needs),
    ]
}

fn setting<'a>(snapshot: &'a str, phases: &'a [SetPhase]) -> SetWhoAccepts<'a> {
    SetWhoAccepts {
        fingerprint: snapshot,
        workflow: WORKFLOW,
        snapshot,
        phases,
        lead: Some("codex"),
    }
}

fn seen(number: i64, ended: bool) -> Option<SeenSetting> {
    Some(SeenSetting { number, ended })
}

async fn with_lead() -> Result<Desk> {
    let desk = Desk::open().await?;
    let lead = (desk.store).set_lead(tap(), &desk.project, Some("codex"), true, None, None);
    done(lead.await?);
    Ok(desk)
}

/// The number of the setting that counts for each phase of the task, and who accepts there.
async fn counts(desk: &Desk, task: &str) -> Result<Vec<Option<(i64, Who)>>> {
    let mut all = vec![];
    for (phase, ..) in desk.phases(task).await? {
        let found = desk.store.accepts("home", &phase).await?;
        all.push(found.map(|one| (one.number, one.accepts.who)));
    }
    Ok(all)
}

#[tokio::test]
async fn a_setting_counts_as_it_was_on_screen_until_it_is_taken_back() -> Result<()> {
    let mut desk = with_lead().await?;
    let project = desk.project.clone();
    let task = desk.task("Louder").await?;
    assert_eq!(counts(&desk, &task).await?, [None; 3], "nobody set it");

    let all = choices(&Need::ALL);
    let (first, set) = (tap(), setting(SAME, &all));
    let now = desk.store.set_who_accepts(first, &project, set, None);
    assert_eq!(done(now.await?), SetNow::Set(1));
    let again = desk.store.set_who_accepts(first, &project, set, None);
    assert!(matches!(again.await?, Tapped::Repeat(_)));
    let owner = Some((1, Who::Owner));
    let lead = Some((1, Who::LeadWhenSure));
    desk.restart().await?;
    assert_eq!(counts(&desk, &task).await?, [owner, owner, lead]);

    // A screen from before the first one, one for no project, and one that fits no workflow.
    let late = desk.store.set_who_accepts(tap(), &project, set, None);
    assert_eq!(late.await?, Tapped::Refused(Refusal::Outdated));
    let nowhere = desk.store.set_who_accepts(tap(), "other", set, None);
    assert_eq!(nowhere.await?, Tapped::Refused(Refusal::Missing));
    let no_review = [SetPhase {
        is_review: false,
        ..all[2].clone()
    }];
    let misfit = setting(SAME, &no_review);
    let misfit = desk
        .store
        .set_who_accepts(tap(), &project, misfit, seen(1, false));
    let expected = SetNow::Misfit(Misfit::NoReviewBefore(0));
    assert_eq!(done(misfit.await?), expected);
    assert_eq!(counts(&desk, &task).await?, [owner, owner, lead]);

    // The file changed since the task began, so the new setting is not for this task.
    let fewer = choices(&[Need::ChecksPassed]);
    let edited = setting(EDITED, &fewer);
    let edited = desk
        .store
        .set_who_accepts(tap(), &project, edited, seen(1, false));
    assert_eq!(done(edited.await?), SetNow::Set(2));
    assert_eq!(counts(&desk, &task).await?, [None; 3]);
    let [view] = &desk.store.who_accepts("home", &project).await?[..] else {
        panic!("not one")
    };
    let expected = WhoAcceptsView {
        number: 2,
        workflow: WORKFLOW.into(),
        snapshot: EDITED.into(),
        phases: fewer.into_iter().map(|one| one.accepts).collect(),
        lead: Some("codex".into()),
        by: "drew".into(),
        at: view.at.clone(),
        ended_at: None,
    };
    assert_eq!(*view, expected);

    let back = |numbers| desk.store.take_back_who_accepts(tap(), &project, numbers);
    assert_eq!(back(&[2, 1]).await?, Tapped::Refused(Refusal::Outdated));
    let newest = async || -> Result<_> {
        let all = desk.store.who_accepts("home", &project).await?;
        let all = all
            .into_iter()
            .map(|one| (one.number, one.ended_at.is_some()));
        Ok(all.collect::<Vec<_>>())
    };
    assert_eq!(newest().await?, [(2, false)]);
    done(back(&[2]).await?);
    assert_eq!(back(&[2]).await?, Tapped::Refused(Refusal::Outdated));
    assert_eq!(newest().await?, [(2, true)]);
    assert_eq!(counts(&desk, &task).await?, [None; 3]);

    // Screens from before it was taken back, also from before it was ever set, bring nothing back.
    for was in [None, seen(1, false), seen(1, true), seen(2, false)] {
        let late = desk.store.set_who_accepts(tap(), &project, set, was);
        assert_eq!(late.await?, Tapped::Refused(Refusal::Outdated), "{was:?}");
    }
    // The same right given again is another one.
    let new = desk
        .store
        .set_who_accepts(tap(), &project, set, seen(2, true));
    assert_eq!(done(new.await?), SetNow::Set(3));
    let lead = Some((3, Who::LeadWhenSure));
    assert_eq!(counts(&desk, &task).await?[2], lead);
    Ok(())
}

/// The right is for the account that the owner had on screen.
#[tokio::test]
async fn a_right_for_the_lead_names_its_account() -> Result<()> {
    let desk = Desk::open().await?;
    let project = &desk.project;
    let all = choices(&Need::ALL);
    let set = |lead| {
        let set = SetWhoAccepts {
            lead,
            ..setting(SAME, &all)
        };
        desk.store.set_who_accepts(tap(), project, set, None)
    };
    assert_eq!(set(None).await?, Tapped::Refused(Refusal::NoLead));
    let lead = (desk.store).set_lead(tap(), project, Some("codex"), true, None, None);
    done(lead.await?);
    for other in [None, Some("another")] {
        assert_eq!(set(other).await?, Tapped::Refused(Refusal::Outdated));
    }
    assert_eq!(done(set(Some("codex")).await?), SetNow::Set(1));
    Ok(())
}

/// It ends in the step in which the project gets another Lead or none, and stays ended when the same
/// account leads again. What the owner accepts themselves stays.
#[tokio::test]
async fn a_right_for_the_lead_ends_with_it_for_good() -> Result<()> {
    let desk = with_lead().await?;
    let (store, project) = (&desk.store, &desk.project);
    (store.save_account("home", "other", "Other", AccountKind::Codex)).await?;
    let task = desk.task("Louder").await?;
    let all = choices(&Need::ALL);
    let own = SetWhoAccepts {
        workflow: "engineering/another",
        lead: None,
        phases: &all[..2],
        ..setting(EDITED, &all)
    };
    done(store.set_who_accepts(tap(), project, own, None).await?);
    let lead = async |account, itself, was: Option<(&str, bool)>| {
        let lead = store.set_lead(tap(), project, account, itself, was, None);
        lead.await.map(done)
    };
    let ended = async || -> Result<_> {
        let all = store.who_accepts("home", project).await?;
        Ok(all
            .iter()
            .map(|one| one.ended_at.is_some())
            .collect::<Vec<_>>())
    };
    let mut was = None;
    for between in [None, Some("other")] {
        let set = store.set_who_accepts(tap(), project, setting(SAME, &all), was);
        let SetNow::Set(number) = done(set.await?) else {
            panic!("not set")
        };
        was = seen(number, true);
        // Another setting of the same Lead takes nothing away.
        lead(Some("codex"), false, Some(("codex", true))).await?;
        lead(Some("codex"), true, Some(("codex", false))).await?;
        assert_eq!(ended().await?, [false, false]);
        assert_eq!(
            counts(&desk, &task).await?[2],
            Some((number, Who::LeadWhenSure))
        );

        lead(between, true, Some(("codex", true))).await?;
        assert_eq!(ended().await?, [false, true], "{between:?}");
        lead(Some("codex"), true, between.map(|it| (it, true))).await?;
        assert_eq!(ended().await?, [false, true], "{between:?}");
        assert_eq!(counts(&desk, &task).await?, [None; 3]);
        // The same account and the same number, on a screen from before it ended.
        let on = seen(number, false);
        let late = store.set_who_accepts(tap(), project, setting(SAME, &all), on);
        assert_eq!(late.await?, Tapped::Refused(Refusal::Outdated));
    }
    Ok(())
}

#[tokio::test]
async fn the_owner_still_decides_and_the_record_says_what_counted() -> Result<()> {
    let desk = with_lead().await?;
    let task = desk.ready("Louder").await?;
    desk.accept(&task, 0).await?;
    let all = choices(&[]);
    let set = setting(SAME, &all);
    let set = desk.store.set_who_accepts(tap(), &desk.project, set, None);
    assert_eq!(done(set.await?), SetNow::Set(1));

    desk.accept(&task, 1).await?;
    let handed = done(desk.start(&task, 2).await?);
    desk.store
        .lease(&handed.worker, desk::order().policy)
        .await?;
    let result = desk.propose(&handed).await?;
    let last = async || -> Result<_> { Ok(desk.phases(&task).await?.pop().unwrap()) };
    assert_eq!(last().await?.1, orchard_core::phase::Status::Result);
    done(desk.decide(&desk.store, tap(), &result).await?);
    assert_eq!(last().await?.3, Some(result));

    let back = (desk.store).take_back_who_accepts(tap(), &desk.project, &[1]);
    done(back.await?);
    let kept: Vec<(String, String, Option<i64>)> =
        sqlx::query_as("SELECT role, permission, setting FROM result_decisions ORDER BY rowid")
            .fetch_all(&desk.raw)
            .await?;
    let own = |setting| ("owner".to_owned(), "own_tap".to_owned(), setting);
    assert_eq!(kept, [own(None), own(Some(1)), own(Some(1))]);
    Ok(())
}
