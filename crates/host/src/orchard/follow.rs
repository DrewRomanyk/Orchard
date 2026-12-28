//! How the pull requests stand that Orchard opened. It asks GitHub about each by its number until
//! that was merged, and merges nothing itself. Whether the work is in the base branch is still read
//! from the repository, see `merges.rs`. GitHub only says which commit to look for after a squash.
//! See decision 014.

use std::{
    collections::{BTreeMap, BTreeSet},
    time::{Duration, Instant},
};

use orchard_store::{NewSending, ProjectView, SendingState, Stood};
use tokio::time::timeout;

use super::{
    Orchard, Reply, SPACE, lock, runner,
    sending::opened,
    upstream::{Wants, pause},
};
use crate::types::Id;

/// How long a start waits for all of them.
const PATIENCE: Duration = Duration::from_secs(5);
/// Somebody can open a closed one again, but seldom does.
const CLOSED: Duration = Duration::from_secs(600);

/// How asking about one went since the Host started.
#[derive(Clone)]
pub struct Followed {
    project: String,
    began: Instant,
    failed: u32,
    /// There was no answer at all, so the others would get none either.
    silent: bool,
    /// Why nobody knows how it stands now. Of a row of failures the first one, because `gh` can
    /// say it a little different each time.
    problem: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
enum Turn {
    Ask,
    Rest,
    /// Neither this one nor the others.
    Stop,
}

impl Followed {
    /// What to do at `now` for somebody who came at `wanted`. Everybody who waited takes the first
    /// answer to a question that was asked after they came.
    fn turn(&self, stood: Stood, wanted: Instant, now: Instant, wants: Wants) -> Turn {
        if self.began >= wanted {
            return if self.silent { Turn::Stop } else { Turn::Rest };
        }
        let pause = match (wants, stood) {
            (Wants::Anew, _) => Duration::ZERO,
            (Wants::InTurn, Stood::Closed) => pause(self.failed, false).max(CLOSED),
            (wants, _) => pause(self.failed, wants == Wants::JustNow),
        };
        if now.duration_since(self.began) < pause {
            Turn::Rest
        } else {
            Turn::Ask
        }
    }
}

impl Orchard {
    /// Asks right before a start about those of the tasks in `about`, and goes on without an answer
    /// after a while.
    pub(super) async fn ask_pull_requests_now(&self, project: &ProjectView, about: BTreeSet<Id>) {
        let project = project.id.clone();
        let ask = |orchard: Self| async move {
            let about = Some(&about);
            orchard
                .ask_pull_requests(&project, about, Wants::JustNow)
                .await;
        };
        let _ = timeout(PATIENCE, self.spawn(ask)).await;
    }

    /// Something is different at these artifacts. If one of them is what Orchard sent for a task, it
    /// can be merged now, and nobody waits for the look once a minute to hear of that.
    pub(super) fn follow_soon(&self, artifacts: Vec<String>) {
        self.spawn(|orchard| async move {
            if let Err(refusal) = orchard.follow_now(&artifacts).await {
                eprintln!(
                    "Orchard could not see whether it is merged: {}",
                    refusal.message
                );
            }
        });
    }

    async fn follow_now(&self, artifacts: &[String]) -> Reply<()> {
        let mut by_project: BTreeMap<String, BTreeSet<Id>> = BTreeMap::new();
        for artifact in artifacts {
            for (project, task) in self.store.sent_as(SPACE, artifact).await? {
                by_project.entry(project).or_default().insert(task);
            }
        }
        if by_project.is_empty() {
            return Ok(());
        }
        for project in self.store.projects(SPACE).await? {
            let Some(tasks) = by_project.get(&project.id) else {
                continue;
            };
            let asked = self.ask_pull_requests(&project.id, Some(tasks), Wants::Anew);
            if asked.await {
                self.ask_upstream(&project, Wants::Anew).await;
                self.look_for_merges(&project).await;
            }
        }
        Ok(())
    }

    /// Asks about those of some tasks, or else about all whose turn it is. The answer is whether one of
    /// them turned out to be merged.
    pub(super) async fn ask_pull_requests(
        &self,
        project: &str,
        about: Option<&BTreeSet<Id>>,
        wants: Wants,
    ) -> bool {
        let mut merged = false;
        let wanted = Instant::now();
        let turn = self.reading(&format!("{project} pull requests"));
        let _turn = turn.lock().await;
        let _held = self.hold_folders(project).await;
        let Ok(all) = self.store.open_sendings(SPACE, project).await else {
            return merged;
        };
        // Nobody asks about the others any more, so why that failed says nothing now.
        lock(&self.followed).retain(|id, followed| {
            followed.project != project || all.iter().any(|(_, one)| one.id == *id)
        });
        let ours = all
            .into_iter()
            .filter(|(task, _)| about.is_none_or(|about| about.contains(task)));
        for (_, one) in ours {
            let SendingState::Opened { stood, number, .. } = one.state else {
                continue;
            };
            let known = lock(&self.followed).get(&one.id).cloned();
            let now = Instant::now();
            let turn = |known: &Followed| known.turn(stood, wanted, now, wants);
            match known.as_ref().map_or(Turn::Ask, turn) {
                Turn::Ask => {}
                Turn::Rest => continue,
                Turn::Stop => return merged,
            }
            // The owner can archive it while the one before is asked about.
            if !self.is_in_use(project).await {
                return merged;
            }
            let answer = self.how_it_stands(&one.what, number).await;
            let silent = answer.is_err();
            let answer = answer.unwrap_or_else(|refusal| Err(refusal.message));
            let (failed, problem) = known.map_or((0, None), |known| (known.failed, known.problem));
            let after = Followed {
                project: project.into(),
                began: now,
                failed: answer.as_ref().map_or(failed + 1, |_| 0),
                silent,
                problem: answer
                    .as_ref()
                    .err()
                    .map(|why| problem.as_ref().unwrap_or(why).clone()),
            };
            let news = after.problem != problem;
            lock(&self.followed).insert(one.id.clone(), after);
            // Nothing of this is stored, so the store cannot tell it.
            if news {
                self.everything_changed();
            }
            if let Ok(state) = answer {
                let is_merged = matches!(
                    &state,
                    SendingState::Opened {
                        stood: Stood::Merged,
                        ..
                    }
                );
                if is_merged {
                    let mut merged = lock(&self.merged_since);
                    merged.entry(one.id.clone()).or_insert_with(Instant::now);
                }
                merged |= is_merged;
                match self.store.stands(SPACE, &one.id, &state).await {
                    Ok(()) => self.changed(),
                    Err(error) => {
                        eprintln!("How a pull request stands could not be written down: {error}");
                    }
                }
            }
            // The next one would only wait as long for the same silence. It has its turn when this
            // one pauses.
            if silent {
                return merged;
            }
        }
        merged
    }

    /// Why nobody knows how some stand now, by the ID of the record.
    pub(super) fn unasked(&self) -> BTreeMap<String, String> {
        let followed = lock(&self.followed);
        let all = followed.iter();
        all.filter_map(|(id, one)| Some((id.clone(), one.problem.clone()?)))
            .collect()
    }

    /// The inner error is an answer that says nothing about this one.
    pub(super) async fn how_it_stands(
        &self,
        what: &NewSending,
        number: i64,
    ) -> Reply<Result<SendingState, String>> {
        let request = self.request(what)?;
        let number = u64::try_from(number).unwrap_or_default();
        Ok(runner(move || request.stands(number)).await?.map(opened))
    }
}

#[test]
fn a_question_waits_its_turn() {
    let start = Instant::now();
    let after = |seconds| start + Duration::from_secs(seconds);
    let turn = |failed, silent, stood, wanted, now, wants| {
        let known = Followed {
            project: "p1".into(),
            began: start,
            failed,
            silent,
            problem: None,
        };
        known.turn(stood, after(wanted), after(now), wants)
    };
    // How long each rests before the look once a minute, and before a tap.
    for (failed, stood, by_itself, for_a_tap) in [
        (0, Stood::Open, 0, 5),
        (1, Stood::Open, 120, 5),
        (3, Stood::Open, 480, 5),
        (9, Stood::Open, 600, 5),
        (0, Stood::Closed, 600, 5),
        (1, Stood::Closed, 600, 5),
    ] {
        for (wants, rests) in [
            (Wants::InTurn, by_itself),
            (Wants::JustNow, for_a_tap),
            (Wants::Anew, 0),
        ] {
            let at = |now| turn(failed, false, stood, 1, now, wants);
            assert_eq!(at(rests.max(1)), Turn::Ask, "{failed} {stood:?} {wants:?}");
            if rests > 0 {
                assert_eq!(at(rests - 1), Turn::Rest, "{failed} {stood:?} {wants:?}");
            }
        }
    }
    // It was asked while they waited, however long that took.
    assert_eq!(
        turn(0, false, Stood::Open, 0, 40, Wants::JustNow),
        Turn::Rest
    );
    assert_eq!(
        turn(1, true, Stood::Open, 0, 40, Wants::JustNow),
        Turn::Stop
    );
}
