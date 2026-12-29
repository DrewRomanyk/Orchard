//! What the checks of a pull request say about the commit that Orchard sent there. They count beside the
//! project's own ones, see decision 012.

use crate::artifact::{Value, Values};

/// How a kind says how the checks stand. Orchard knows no name of any place, so the kind tells apart what
/// is no yes for different reasons. Each of the last four is unknown, and never empty, if the kind did not
/// see all of them.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChecksOf {
    /// A choice that says how all of them stand together.
    pub field: String,
    /// Its value if there is no check at all.
    pub none: String,
    /// How many are at work or wait for their turn.
    pub running: String,
    /// The names of those that said no to the work.
    pub failed: String,
    /// The names of those that ended without a yes or a no, such as one that was cancelled, ran out of
    /// time or wants something from a person.
    pub stopped: String,
    /// The names of those that did not run for this commit: skipped, or demanded and never there.
    pub not_run: String,
}

/// One reading of exactly the commit that was sent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Said {
    /// Nobody could read it, or not all of it. That is no answer.
    Unknown,
    Running,
    Failed(String),
    Stopped(String),
    /// Nothing runs, nothing failed, and these did not run. Empty if there is no check at all.
    NotRun(String),
    Passed,
}

impl ChecksOf {
    pub fn said(&self, now: &Values) -> Said {
        let names = |field: &String| match now.get(field) {
            Some(Value::Text(names)) => Some(names.trim()),
            _ => None,
        };
        let running = match now.get(&self.running) {
            Some(Value::Number(n)) => Some(*n),
            _ => None,
        };
        // One repair answers all that failed, so it waits for the others.
        if running.is_some_and(|running| running > 0.0) {
            return Said::Running;
        }
        // Whoever said no said it, also if nobody sees all the others.
        if let Some(failed) = names(&self.failed).filter(|failed| !failed.is_empty()) {
            return Said::Failed(failed.into());
        }
        let all = (
            running,
            names(&self.failed),
            names(&self.stopped),
            names(&self.not_run),
            now.get(&self.field),
        );
        let (Some(_), Some(_), Some(stopped), Some(not_run), Some(Value::Text(stand))) = all else {
            return Said::Unknown;
        };
        if !stopped.is_empty() {
            Said::Stopped(stopped.into())
        } else if !not_run.is_empty() || *stand == self.none {
            Said::NotRun(not_run.into())
        } else {
            Said::Passed
        }
    }
}

/// A check can appear a moment after the push, so what is there at first is not all. In milliseconds, like
/// every time here.
pub const SETTLES: i64 = 60 * 1000;
/// How long nothing may change before a check that is not there counts as one that does not run.
pub const QUIET: i64 = 10 * SETTLES;
/// After this the owner is asked, whatever is still at work or cannot be read.
pub const LONGEST: i64 = 180 * SETTLES;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Stands {
    /// Nothing is there that this could be about.
    NotThere,
    Waits,
    Passed,
    Failed(String),
    /// Nothing says no, and these did not run, see [`Said::NotRun`]. The project's own checks decide.
    NotRun(String),
    /// The owner has to look, for this reason.
    Asks(Why),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Why {
    Stopped(String),
    /// They still ran after [`LONGEST`].
    TooLong,
    /// Nobody could read them for that long.
    Unreadable,
    /// The commit never got there, or something else is there now.
    NotSent,
    /// Nothing that Orchard may ask says how they stand.
    CannotTell,
}

/// `quiet` is how long the readings of this commit say the same, and `since` how long ago it was sent.
pub fn stands(said: &Said, quiet: i64, since: i64) -> Stands {
    match said {
        Said::Failed(names) => Stands::Failed(names.clone()),
        Said::Passed if quiet >= SETTLES => Stands::Passed,
        Said::NotRun(names) if quiet >= QUIET => Stands::NotRun(names.clone()),
        Said::Stopped(names) if quiet >= SETTLES => Stands::Asks(Why::Stopped(names.clone())),
        _ if since < LONGEST => Stands::Waits,
        Said::Unknown => Stands::Asks(Why::Unreadable),
        _ => Stands::Asks(Why::TooLong),
    }
}

impl Stands {
    /// Why nobody but the owner accepts the step now, or `None`.
    pub fn doubt(&self) -> Option<String> {
        match self {
            Self::Failed(names) => Some(format!("Checks of the pull request failed: {names}.")),
            Self::Asks(why) => Some(why.words()),
            Self::NotThere | Self::Waits | Self::Passed | Self::NotRun(_) => None,
        }
    }

    /// For the owner beside a result that nobody decided yet.
    pub fn words(&self) -> Option<String> {
        match self {
            Self::NotThere => None,
            Self::Waits => Some("The checks of the pull request have not all ended.".into()),
            Self::Passed => Some("The checks of the pull request passed.".into()),
            Self::NotRun(names) => Some(did_not_run(names)),
            Self::Failed(_) | Self::Asks(_) => self.doubt(),
        }
    }
}

impl Why {
    /// Shown to the owner beside the result.
    pub fn words(&self) -> String {
        match self {
            Self::Stopped(names) => {
                format!("Checks of the pull request ended without a yes or a no: {names}.")
            }
            Self::TooLong => {
                "The checks of the pull request did not end within three hours.".into()
            }
            Self::Unreadable => {
                "Orchard could not read the checks of the pull request for three hours.".into()
            }
            Self::NotSent => {
                "The pull request does not have this commit, so its checks say nothing about it."
                    .into()
            }
            Self::CannotTell => {
                "Nothing tells Orchard how the checks of the pull request stand.".into()
            }
        }
    }
}

/// What the owner reads beside the step and again at the end.
pub fn did_not_run(names: &str) -> String {
    match names {
        "" => "The pull request has no checks, so the project's own checks decided.".into(),
        names => format!(
            "These checks of the pull request did not run, so the project's own checks decided: {names}."
        ),
    }
}

/// What a yes that lets them count leads to.
pub const REQUEST_CHECKS: &str = "The checks of its pull request count too, on exactly the commit that \
    Orchard sent. If a check of the pull request does not run on a draft, the project's own checks \
    decide, and Orchard names it.";

#[cfg(test)]
mod tests {
    use super::*;

    fn kind() -> ChecksOf {
        let [field, none, running, failed, stopped, not_run] =
            ["checks", "none", "running", "failed", "stopped", "not_run"].map(String::from);
        ChecksOf {
            field,
            none,
            running,
            failed,
            stopped,
            not_run,
        }
    }

    fn reading(stand: &str, running: f64, [failed, stopped, not_run]: [&str; 3]) -> Values {
        let text = |text: &str| Value::Text(text.into());
        Values::from([
            ("checks".into(), text(stand)),
            ("running".into(), Value::Number(running)),
            ("failed".into(), text(failed)),
            ("stopped".into(), text(stopped)),
            ("not_run".into(), text(not_run)),
        ])
    }

    #[test]
    fn a_reading_says_one_thing_and_the_worst_first() {
        let kind = kind();
        for (stand, running, names, said) in [
            ("passed", 0.0, ["", "", ""], Said::Passed),
            // It waits, so that one repair answers all of them.
            ("failed", 1.0, ["unit", "", ""], Said::Running),
            (
                "failed",
                0.0,
                ["unit", "e2e", "lint"],
                Said::Failed("unit".into()),
            ),
            (
                "failed",
                0.0,
                ["", "e2e", "lint"],
                Said::Stopped("e2e".into()),
            ),
            (
                "waiting",
                0.0,
                ["", "", "Linux"],
                Said::NotRun("Linux".into()),
            ),
            ("none", 0.0, ["", "", ""], Said::NotRun(String::new())),
        ] {
            assert_eq!(kind.said(&reading(stand, running, names)), said);
        }
    }

    #[test]
    fn whatever_is_missing_in_a_reading_is_no_answer() {
        let kind = kind();
        let whole = reading("passed", 0.0, ["", "", ""]);
        for field in whole.keys() {
            let mut less = whole.clone();
            less.remove(field);
            assert_eq!(kind.said(&less), Said::Unknown, "{field}");
        }
        assert_eq!(kind.said(&Values::new()), Said::Unknown);
        let no = Values::from([("failed".into(), Value::Text("unit".into()))]);
        assert_eq!(kind.said(&no), Said::Failed("unit".into()), "a no is a no");
    }

    #[test]
    fn what_is_there_right_after_the_push_is_not_all() {
        let not_run = Said::NotRun("Linux".into());
        let stopped = Said::Stopped("e2e".into());
        for (said, long, then) in [
            (Said::Passed, SETTLES, Stands::Passed),
            (not_run, QUIET, Stands::NotRun("Linux".into())),
            (stopped, SETTLES, Stands::Asks(Why::Stopped("e2e".into()))),
        ] {
            assert_eq!(stands(&said, long - 1, long), Stands::Waits, "{said:?}");
            assert_eq!(stands(&said, long, long), then);
        }
        let failed = Said::Failed("unit".into());
        assert_eq!(stands(&failed, 0, 0), Stands::Failed("unit".into()));
    }

    #[test]
    fn nothing_waits_for_good() {
        for (said, why) in [
            (Said::Running, Why::TooLong),
            (Said::Unknown, Why::Unreadable),
        ] {
            assert_eq!(stands(&said, LONGEST, LONGEST - 1), Stands::Waits);
            assert_eq!(stands(&said, 0, LONGEST), Stands::Asks(why));
        }
    }
}
