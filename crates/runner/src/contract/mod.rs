//! The contract between Orchard and whatever runs agents, as `contracts/runner` describes it.
//! Nothing uses it yet. See decision 008 for the steps.

mod answers;
mod requests;
mod rules;
mod words;

pub use answers::*;
pub use requests::*;
pub use rules::Talk;
pub use words::*;

use crate::error::Result;

/// Something that starts agents. Each method is one call of the contract.
///
/// **One call at a time owns a run.** Reading the notes in `files`, deciding, writing them and
/// acting belong together, across all processes. A call that cannot get hold of the run within a
/// moment says that it does not know. One that was given up must not change anything afterwards.
///
/// What goes wrong is part of each answer, so only `describe` can fail. A runner that does not
/// know what happened says so and never guesses.
pub trait Runner: Send + Sync {
    /// An error means that no account is ready now.
    fn describe(&self) -> Result<Description>;
    /// Starts no agent. Each demand is met or refused.
    fn prepare(&self, ask: &Prepare) -> Prepared;
    /// Starts the agent. The first call for a run wins, whoever asks again.
    fn go(&self, ask: &Run) -> Started;
    fn look(&self, ask: &Look) -> Looked;
    /// Closes the run for good.
    fn stop(&self, ask: &Run) -> Left;

    /// This one and the next two are optional. Orchard calls them only for an account that lists
    /// them. `Outdated` says that nothing happened.
    fn hint(&self, _: &Hint) -> Settled {
        Settled::Outdated {}
    }
    fn decide(&self, _: &Decide) -> Settled {
        Settled::Outdated {}
    }
    fn answer(&self, _: &Reply) -> Settled {
        Settled::Outdated {}
    }
}

/// Gives a request to the runner in this process. A separate program does the same with one line.
pub fn ask(runner: &dyn Runner, request: &Request) -> Result<Answer> {
    Ok(match request {
        Request::Describe {} => Answer::Describe(runner.describe()?),
        Request::Prepare(ask) => Answer::Prepare(runner.prepare(ask)),
        Request::Go(ask) => Answer::Go(runner.go(ask)),
        Request::Look(ask) => Answer::Look(runner.look(ask)),
        Request::Stop(ask) => Answer::Stop(runner.stop(ask)),
        Request::Hint(ask) => Answer::Hint(runner.hint(ask)),
        Request::Decide(ask) => Answer::Decide(runner.decide(ask)),
        Request::Answer(ask) => Answer::Answer(runner.answer(ask)),
    })
}
