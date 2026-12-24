//! The contract between Orchard and whatever runs agents, as `contracts/runner` describes it.
//! The Host ends runs of plugins through it. See decision 008 for the steps.

mod answers;
mod bridge;
mod limit;
mod lines;
mod plan;
mod requests;
mod rules;
mod strict;
mod words;

pub use answers::*;
pub use bridge::Bridge;
pub use limit::Limit;
pub use lines::LONGEST_LINE;
pub(crate) use plan::{is_not_home, stays_out};
pub use requests::*;
pub use rules::{EACH_ASKED, MOST_ASKED, Moment, Talk};
pub use strict::Strict;
pub use words::*;

/// Why a call brought no answer. The runner is at fault or too slow, so the Host shows it as that.
/// It says nothing about the run. An honest runner that does not know something answers so.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NoAnswer {
    /// The limit ran out, or the call was given up.
    TimeUp,
    /// The runner's program could not start, so nobody was asked.
    NotStarted(String),
    /// It ended without an answer.
    Died(String),
    /// A line that is wrong by itself.
    Unreadable(String),
    /// A line that does not fit what was said before.
    Contradiction(&'static str),
}

/// Something that starts agents. Each method is one call of the contract. It blocks, so an
/// asynchronous Host calls it on a thread for that, and gives the limit up when it leaves.
///
/// **One call at a time owns a run.** Reading the notes in `files`, deciding, writing them and
/// acting belong together, across all processes. A call that cannot get hold of the run within a
/// moment says that it does not know. A `look` owns the run only while it reads and never while
/// it waits for news, so that a `stop` gets through.
///
/// **When the limit is over, the call ends** with [`NoAnswer::TimeUp`]. Before that it ends every
/// process that works for it, or that process keeps the run. Nothing of it acts afterwards.
pub trait Runner: Send + Sync {
    fn describe(&self, limit: &Limit) -> Result<Description, NoAnswer>;
    /// Starts no agent. Each demand is met or refused.
    fn prepare(&self, ask: &Prepare, limit: &Limit) -> Result<Prepared, NoAnswer>;
    /// Starts the agent. The first call for a run wins, whoever asks again.
    fn go(&self, ask: &Run, limit: &Limit) -> Result<Started, NoAnswer>;
    fn look(&self, ask: &Look, limit: &Limit) -> Result<Looked, NoAnswer>;
    /// Closes the run for good.
    fn stop(&self, ask: &Run, limit: &Limit) -> Result<Left, NoAnswer>;

    /// This one and the next four are optional. Orchard calls them only for an account that lists
    /// them. `Outdated` says that nothing happened.
    fn hint(&self, _: &Hint, _: &Limit) -> Result<Settled, NoAnswer> {
        Ok(Settled::Outdated)
    }
    fn decide(&self, _: &Decide, _: &Limit) -> Result<Settled, NoAnswer> {
        Ok(Settled::Outdated)
    }
    fn answer(&self, _: &Reply, _: &Limit) -> Result<Settled, NoAnswer> {
        Ok(Settled::Outdated)
    }
    /// What has to be around an agent of this account. Starts nothing and is about no run.
    fn room(&self, _: &RoomFor, _: &Limit) -> Result<Planned, NoAnswer> {
        let why = String::from("It needs no room.");
        let why = why.try_into().map_err(NoAnswer::Unreadable)?;
        Ok(Planned::Refused { why })
    }
    /// Which models the account has. Starts nothing and is about no run.
    fn models(&self, _: &ModelsOf, _: &Limit) -> Result<Listed, NoAnswer> {
        let why = String::from("It does not say which models it has.");
        let why = why.try_into().map_err(NoAnswer::Unreadable)?;
        Ok(Listed::Unknown { why })
    }
}

/// Gives a request to the runner in this process. A separate program does the same with one line.
pub fn ask(runner: &dyn Runner, request: &Request, limit: &Limit) -> Result<Answer, NoAnswer> {
    Ok(match request {
        Request::Describe => Answer::Describe(runner.describe(limit)?),
        Request::Prepare(ask) => Answer::Prepare(runner.prepare(ask, limit)?),
        Request::Go(ask) => Answer::Go(runner.go(ask, limit)?),
        Request::Look(ask) => Answer::Look(runner.look(ask, limit)?),
        Request::Stop(ask) => Answer::Stop(runner.stop(ask, limit)?),
        Request::Hint(ask) => Answer::Hint(runner.hint(ask, limit)?),
        Request::Decide(ask) => Answer::Decide(runner.decide(ask, limit)?),
        Request::Answer(ask) => Answer::Answer(runner.answer(ask, limit)?),
        Request::Room(ask) => Answer::Room(runner.room(ask, limit)?),
        Request::Models(ask) => Answer::Models(runner.models(ask, limit)?),
    })
}

/// Something that takes a request as it is. Each of these is a [`Runner`] too.
pub trait Ask: Send + Sync {
    fn ask(&self, request: &Request, limit: &Limit) -> Result<Answer, NoAnswer>;
}

macro_rules! each_call {
    ($($method:ident($($ask:ident: $of:ty)?) $call:ident -> $told:ty,)*) => {
        impl<T: Ask> Runner for T {
            $(fn $method(&self, $($ask: &$of,)? limit: &Limit) -> Result<$told, NoAnswer> {
                let request = Request::$call$(($ask.clone().into()))?;
                match self.ask(&request, limit)? {
                    Answer::$call(told) => Ok(told),
                    _ => Err(rules::ANOTHER_CALL),
                }
            })*
        }
    };
}

each_call! {
    describe() Describe -> Description,
    prepare(ask: Prepare) Prepare -> Prepared,
    go(ask: Run) Go -> Started,
    look(ask: Look) Look -> Looked,
    stop(ask: Run) Stop -> Left,
    hint(ask: Hint) Hint -> Settled,
    decide(ask: Decide) Decide -> Settled,
    answer(ask: Reply) Answer -> Settled,
    room(ask: RoomFor) Room -> Planned,
    models(ask: ModelsOf) Models -> Listed,
}
