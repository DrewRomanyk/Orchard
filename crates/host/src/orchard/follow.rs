//! How the pull requests stand that Orchard opened. It asks GitHub about each by its number until
//! that was merged, and merges nothing itself. Whether the work is in the base branch is still read
//! from the repository, see `merges.rs`. GitHub only says which commit to look for after a squash.
//! See decision 014.

use std::{
    collections::{BTreeMap, BTreeSet},
    time::{Duration, Instant},
};

use orchard_store::{ProjectView, SendingState, SendingView, Stood};
use tokio::time::timeout;

use super::{Orchard, Reply, SPACE, lock, runner, sending::opened, upstream::pause};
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
    fn turn(&self, stood: Stood, wanted: Instant, now: Instant, please: bool) -> Turn {
        if self.began >= wanted {
            return if self.silent { Turn::Stop } else { Turn::Rest };
        }
        let mut pause = pause(self.failed, please);
        if stood == Stood::Closed && !please {
            pause = pause.max(CLOSED);
        }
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
            orchard.ask_pull_requests(&project, Some(&about)).await;
        };
        let _ = timeout(PATIENCE, self.spawn(ask)).await;
    }

    /// Asks about those of some tasks at once, or else about all whose turn it is.
    pub(super) async fn ask_pull_requests(&self, project: &str, about: Option<&BTreeSet<Id>>) {
        let wanted = Instant::now();
        let turn = self.reading(&format!("{project} pull requests"));
        let _turn = turn.lock().await;
        let Ok(all) = self.store.open_sendings(SPACE, project).await else {
            return;
        };
        // Nobody asks about the others any more, so why that failed says nothing now.
        lock(&self.followed).retain(|id, followed| {
            followed.project != project || all.iter().any(|(_, one)| one.id == *id)
        });
        let ours = all
            .into_iter()
            .filter(|(task, _)| about.is_none_or(|about| about.contains(task)));
        for (_, one) in ours {
            let SendingState::Opened { stood, .. } = one.state else {
                continue;
            };
            let known = lock(&self.followed).get(&one.id).cloned();
            let now = Instant::now();
            let turn = |known: &Followed| known.turn(stood, wanted, now, about.is_some());
            match known.as_ref().map_or(Turn::Ask, turn) {
                Turn::Ask => {}
                Turn::Rest => continue,
                Turn::Stop => return,
            }
            let answer = self.how_it_stands(&one).await;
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
                return;
            }
        }
    }

    /// Why nobody knows how some stand now, by the ID of the record.
    pub(super) fn unasked(&self) -> BTreeMap<String, String> {
        let followed = lock(&self.followed);
        let all = followed.iter();
        all.filter_map(|(id, one)| Some((id.clone(), one.problem.clone()?)))
            .collect()
    }

    /// The inner error is an answer that says nothing about this one.
    async fn how_it_stands(&self, one: &SendingView) -> Reply<Result<SendingState, String>> {
        let SendingState::Opened { number, .. } = one.state else {
            return Ok(Ok(one.state.clone()));
        };
        let request = self.request(one)?;
        let number = u64::try_from(number).unwrap_or_default();
        Ok(runner(move || request.stands(number)).await?.map(opened))
    }
}

#[test]
fn a_question_waits_its_turn() {
    let start = Instant::now();
    let after = |seconds| start + Duration::from_secs(seconds);
    let turn = |failed, silent, stood, wanted, now, please| {
        let known = Followed {
            project: "p1".into(),
            began: start,
            failed,
            silent,
            problem: None,
        };
        known.turn(stood, after(wanted), after(now), please)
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
        for (please, rests) in [(false, by_itself), (true, for_a_tap)] {
            let at = |now| turn(failed, false, stood, 1, now, please);
            assert_eq!(at(rests.max(1)), Turn::Ask, "{failed} {stood:?} {please}");
            if rests > 0 {
                assert_eq!(at(rests - 1), Turn::Rest, "{failed} {stood:?} {please}");
            }
        }
    }
    // It was asked while they waited, however long that took.
    assert_eq!(turn(0, false, Stood::Open, 0, 40, true), Turn::Rest);
    assert_eq!(turn(1, true, Stood::Open, 0, 40, true), Turn::Stop);
}
