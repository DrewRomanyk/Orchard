//! Whether a finished task fits together with the branch that its pull request is for. GitHub says
//! so only after the tap that nobody can take back.

use std::time::Instant;

use orchard_runner::Commit;
use tokio::time::timeout;

use super::{Orchard, fault, lock, merges::COMPARING, runner};

/// What git said about three commits. It cannot change.
#[derive(Clone)]
pub struct Fits {
    /// The branch has all of this work already.
    pub has_it: bool,
    /// The files that somebody has to bring together by hand.
    pub conflicts: Vec<String>,
}

/// Where a task started, its files, and the branch that they are for. Without a start, git looks where both
/// went apart.
#[derive(Clone, PartialEq, Eq)]
pub struct Sides {
    pub parent: Option<Commit>,
    pub files: Commit,
    pub there: Commit,
}

impl Orchard {
    /// `None` if git could not tell, or not in time. Then nobody knows, and nothing waits for it.
    pub(super) async fn fits(&self, project: &str, sides: Sides) -> Option<Fits> {
        let known = lock(&self.fits).get(project).cloned();
        if let Some((_, fits)) = known.filter(|(of, _)| *of == sides) {
            return Some(fits);
        }
        let limit = fault::patience().unwrap_or(COMPARING);
        let of = sides.clone();
        let ask = async {
            let copy = self.copy_of(project).await?;
            let work = move || {
                let Sides {
                    parent,
                    files,
                    there,
                } = &of;
                let began = Instant::now();
                let has_it = copy.has_the_work(limit, there, files)?;
                if has_it {
                    // That alone decides, so it does not wait for the second answer.
                    let conflicts = Vec::new();
                    return Ok(Fits { has_it, conflicts });
                }
                let left = limit.saturating_sub(began.elapsed());
                let conflicts = copy.conflicts(left, parent.as_ref(), there, files)?;
                Ok(Fits { has_it, conflicts })
            };
            runner(work).await
        };
        // The copy can be busy as well.
        let fits = match timeout(limit, ask).await {
            Ok(Ok(fits)) => fits,
            Ok(Err(why)) => {
                eprintln!(
                    "Whether work fits {} is not known: {}",
                    sides.there, why.message
                );
                return None;
            }
            Err(_) => return None,
        };
        // Only the last one of each project, so this never grows.
        lock(&self.fits).insert(project.into(), (sides, fits.clone()));
        Some(fits)
    }
}
