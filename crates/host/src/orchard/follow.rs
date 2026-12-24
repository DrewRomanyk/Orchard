//! How the pull requests stand that Orchard opened. It asks GitHub about each by its number until
//! that was merged, and merges nothing itself. Whether the work is in the base branch is still read
//! from the repository, see `merges.rs`. GitHub only says which commit to look for after a squash.
//! See decision 014.

use std::{
    collections::BTreeMap,
    time::{Duration, Instant},
};

use orchard_store::{ProjectView, SendingState, SendingView, Stood};
use tokio::time::timeout;

use super::{Orchard, Reply, SPACE, lock, runner, sending::opened, upstream::is_due};

/// How long a start waits for all of them.
const PATIENCE: Duration = Duration::from_secs(5);
/// Somebody can open a closed one again, but seldom does.
const CLOSED: Duration = Duration::from_secs(600);

/// How asking about one went since the Host started.
#[derive(Clone, Default)]
pub struct Followed {
    began: Option<Instant>,
    failed: u32,
    /// Why nobody knows how it stands now. Of a row of failures the first one, because `gh` can
    /// say it a little different each time.
    problem: Option<String>,
}

impl Orchard {
    /// Asks right before a start, and goes on without an answer after a while.
    pub(super) async fn ask_pull_requests_now(&self, project: &ProjectView) {
        let project = project.id.clone();
        let ask = |orchard: Self| async move { orchard.ask_pull_requests(&project, true).await };
        let _ = timeout(PATIENCE, self.spawn(ask)).await;
    }

    pub(super) async fn ask_pull_requests(&self, project: &str, now_please: bool) {
        let turn = self.reading(&format!("{project} pull requests"));
        let _turn = turn.lock().await;
        let all = self.store.open_sendings(SPACE, project).await;
        for one in all.unwrap_or_default() {
            let known = lock(&self.followed).get(&one.id).cloned();
            let Followed {
                began,
                failed,
                problem,
            } = known.unwrap_or_default();
            let SendingState::Opened { stood, .. } = one.state else {
                continue;
            };
            let seldom = stood == Stood::Closed && !now_please;
            let rests = seldom && began.is_some_and(|began| began.elapsed() < CLOSED);
            if rests || !is_due(began, failed, now_please) {
                continue;
            }
            let began = Some(Instant::now());
            let answer = self.how_it_stands(&one).await;
            let after = match &answer {
                Ok(_) => Followed {
                    began,
                    ..Followed::default()
                },
                Err(refusal) => Followed {
                    began,
                    failed: failed + 1,
                    problem: problem.clone().or_else(|| Some(refusal.message.clone())),
                },
            };
            let news = after.problem != problem;
            lock(&self.followed).insert(one.id.clone(), after);
            // Nothing of this is stored, so the store cannot tell it.
            if news {
                self.everything_changed();
            }
            match answer {
                Ok(state) => match self.store.stands(SPACE, &one.id, &state).await {
                    Ok(()) => self.changed(),
                    Err(error) => {
                        eprintln!("How a pull request stands could not be written down: {error}");
                    }
                },
                // The next one would only wait as long for the same silence. It has its turn when
                // this one pauses.
                Err(_) => return,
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

    async fn how_it_stands(&self, one: &SendingView) -> Reply<SendingState> {
        let SendingState::Opened { number, .. } = one.state else {
            return Ok(one.state.clone());
        };
        let request = self.request(one)?;
        let number = u64::try_from(number).unwrap_or_default();
        Ok(opened(runner(move || request.stands(number)).await?))
    }
}
