//! What became of an action that only asked for something, and whether it is asked for once more.
//! `contracts/artifact` has the words.

use std::collections::BTreeSet;

use crate::{
    artifact::{Choice, Condition, Field, No, Of, Reading, Test, Value, Values},
    effective::{Again, Later, Part, PartState},
};

const MINUTE: i64 = 60_000;
const LONGEST_PAUSE: i64 = 24 * 60 * MINUTE;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    /// Nobody answered yet.
    Asked,
    /// A run of its part that is new since then is at work.
    Running,
    Happened,
    Failed,
    /// It took too long. That is no failure, and a later answer still counts.
    NoAnswer,
}

impl State {
    pub const ALL: [Self; 5] = [
        Self::Asked,
        Self::Running,
        Self::Happened,
        Self::Failed,
        Self::NoAnswer,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Self::Asked => "asked",
            Self::Running => "running",
            Self::Happened => "happened",
            Self::Failed => "failed",
            Self::NoAnswer => "no_answer",
        }
    }

    /// Nothing else may be asked for meanwhile.
    pub fn is_open(self) -> bool {
        !matches!(self, Self::Happened | Self::Failed)
    }
}

/// Why it failed, or what is known if there was no answer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Why {
    /// Another try would fail as well.
    Real,
    /// A fault of the machines.
    Flaky,
    /// Nobody can tell.
    Unknown,
    /// The source can tell, and no run began.
    Silent,
    /// A run began and never ended.
    Unended,
    /// The run passed, and the change is not there.
    Passed,
}

impl Why {
    pub const ALL: [Self; 6] = [
        Self::Real,
        Self::Flaky,
        Self::Unknown,
        Self::Silent,
        Self::Unended,
        Self::Passed,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Self::Real => "real",
            Self::Flaky => "flaky",
            Self::Unknown => "unknown",
            Self::Silent => "silent",
            Self::Unended => "unended",
            Self::Passed => "passed",
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Request<'a> {
    pub later: &'a Later,
    /// What was there when it was asked for.
    pub version: &'a str,
    /// The runs that were there before, each by the name of its part.
    pub seen: &'a BTreeSet<(String, String)>,
    pub until: i64,
    pub was: State,
    /// What the looks so far said. It stays while nobody can tell more.
    pub known: &'a Known,
}

/// What is known of the runs of a request.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Known {
    pub why: Option<Why>,
    /// The run that tells how it went.
    pub run: Option<Ran>,
    /// Other parts of the same request that failed.
    pub also: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ran {
    pub run: String,
    pub outcome: Option<String>,
    pub link: Option<String>,
}

/// A look that began after the request.
#[derive(Clone, Copy, Debug)]
pub struct Seen<'a> {
    pub reading: &'a Reading,
    pub fields: &'a [Field],
    /// Its runs, the newest one of each name first. `None` if the program could not tell.
    pub parts: Option<&'a [Part]>,
    pub began: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct After {
    pub state: State,
    pub known: Known,
}

pub fn after(request: &Request<'_>, seen: &Seen<'_>) -> After {
    let later = request.later;
    let is_new = |part: &&Part| {
        let run = (part.name.clone(), part.run.clone());
        part.version == request.version && !request.seen.contains(&run)
    };
    let new: Vec<&Part> = seen
        .parts
        .unwrap_or_default()
        .iter()
        .filter(is_new)
        .collect();
    let newest = |name: &str| new.iter().copied().find(|part| part.name == name);
    let values = to_compare(request, seen, &newest);
    let holds = |all: &[Condition]| {
        !all.is_empty() && all.iter().all(|one| one.holds(&values) == Some(true))
    };

    let run = later.part.as_deref().and_then(&newest);
    let runs = (new.iter())
        .any(|part| Some(&part.name) == later.part.as_ref() && part.state == PartState::Running);
    let passed = run.is_some_and(|run| run.state == PartState::Passed);
    let failed = |name: &&String| newest(name).is_some_and(|part| part.state == PartState::Failed);
    let cannot_tell = seen.parts.is_none() && later.parts().next().is_some();
    let (ran, also) = match cannot_tell {
        true => (request.known.run.clone(), request.known.also.clone()),
        false => (
            run.map(Ran::from),
            later.also.iter().filter(failed).cloned().collect(),
        ),
    };

    let happened = match later.happened.is_empty() {
        true => passed,
        false => holds(&later.happened),
    };
    let (state, why) = if happened || holds(&later.instead) {
        (State::Happened, None)
    } else if run.is_some() && !runs && !passed || holds(&later.failed) {
        (State::Failed, Some(cause(later, ran.as_ref(), &also)))
    } else if request.was == State::NoAnswer || seen.began >= request.until {
        let why = match (cannot_tell, runs, passed) {
            (true, ..) => why_unread(request),
            (_, true, _) => Why::Unended,
            (_, _, true) => Why::Passed,
            _ => Why::Silent,
        };
        (State::NoAnswer, Some(why))
    } else if runs || cannot_tell && request.was == State::Running {
        (State::Running, None)
    } else {
        (State::Asked, None)
    };
    let known = Known {
        why,
        run: ran,
        also,
    };
    After { state, known }
}

/// The same for a look that could not read the artifact. `None` if it says nothing new.
pub fn after_unread(request: &Request<'_>, began: i64) -> Option<After> {
    let is_waiting = matches!(request.was, State::Asked | State::Running);
    (is_waiting && began >= request.until).then(|| After {
        state: State::NoAnswer,
        known: Known {
            why: Some(Why::Unknown),
            ..request.known.clone()
        },
    })
}

/// What an earlier look found out at the deadline is still so.
fn why_unread(request: &Request<'_>) -> Why {
    let before = request.known.why.filter(|_| request.was == State::NoAnswer);
    before.unwrap_or(Why::Unknown)
}

impl From<&Part> for Ran {
    fn from(part: &Part) -> Self {
        Self {
            run: part.run.clone(),
            outcome: part.outcome.clone(),
            link: part.link.clone(),
        }
    }
}

/// What the conditions of a request are compared with. After a new version nothing that is about one
/// version says anything about the old one.
fn to_compare<'a>(
    request: &Request<'_>,
    seen: &Seen<'_>,
    newest: &impl Fn(&str) -> Option<&'a Part>,
) -> Values {
    let same = seen.reading.version == request.version;
    let counts = |field: &&Field| same || !field.per_version;
    let fields = seen.fields.iter().filter(counts);
    let mut values: Values = fields
        .filter_map(|field| {
            let value = seen.reading.fields.get(&field.name)?;
            Some((field.name.clone(), value.clone()))
        })
        .collect();
    let later = request.later;
    for condition in later.happened.iter().chain(&later.failed) {
        if let Of::Part(name) = &condition.of
            && seen.parts.is_some()
        {
            let state = newest(name).map_or(PartState::Missing, |part| part.state);
            values.insert(condition.of.key().into(), Value::Text(state.name().into()));
        }
    }
    values
}

fn cause(later: &Later, run: Option<&Ran>, also: &[String]) -> Why {
    let outcome = run.and_then(|run| run.outcome.as_ref());
    let named = |list: &[String]| {
        outcome
            .into_iter()
            .chain(also)
            .any(|one| list.contains(one))
    };
    if named(&later.real) {
        Why::Real
    } else if named(&later.flaky) {
        Why::Flaky
    } else {
        Why::Unknown
    }
}

/// When it is asked for once more after so many asks for the same version. `None` if that was the last.
pub fn next_try(again: Again, tries: u32, ended: i64) -> Option<i64> {
    (tries < again.tries).then(|| {
        let first = i64::from(again.minutes) * MINUTE;
        let pause = first.saturating_mul(3_i64.saturating_pow(tries.saturating_sub(1)));
        ended + pause.min(LONGEST_PAUSE)
    })
}

/// How the last request for an action went, for whoever wants to ask once more.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Last {
    /// It failed. An open one lets nobody come this far.
    pub failed: bool,
    /// It was for the version that is there now.
    pub same_version: bool,
    /// All asks for this version since the count began.
    pub tries: u32,
    /// How long until the next one, in milliseconds. `None` if Orchard does not ask again by itself.
    pub next_in: Option<i64>,
}

/// What a condition that does not hold means for a next try.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Unmet {
    /// A part is missing or runs, or nobody knows. That passes.
    Passes,
    /// Something else is in the way, such as a failed test.
    Real,
}

/// What is in the way of a next try that is due. `None` if nothing is, or if this rule is not about it,
/// because another one may ask. `impossible` is what keeps the action itself from working.
pub fn in_the_way(
    choice: &Choice,
    no: Option<&No>,
    impossible: Option<&Condition>,
    now: &Values,
) -> Option<Unmet> {
    match (no, impossible) {
        (Some(No::NotTheirs), _) | (None, None) => None,
        (_, Some(condition)) => Some(unmet(condition, now)),
        (Some(No::Condition(which)), _) => Some(unmet(&choice.conditions[*which], now)),
        _ => Some(Unmet::Passes),
    }
}

pub fn unmet(condition: &Condition, now: &Values) -> Unmet {
    let value = now.get(&*condition.of.key());
    let is = |state: PartState| matches!(value, Some(Value::Text(text)) if text == state.name());
    let wants = |state: PartState| matches!(&condition.test, Test::Is(Value::Text(text)) if text == state.name());
    match &condition.of {
        _ if value.is_none() => Unmet::Passes,
        Of::Part(_)
            if is(PartState::Running) || is(PartState::Missing) && !wants(PartState::Missing) =>
        {
            Unmet::Passes
        }
        _ => Unmet::Real,
    }
}

#[cfg(test)]
mod tests;
