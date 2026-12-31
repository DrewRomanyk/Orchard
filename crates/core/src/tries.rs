//! What Orchard sends back to an agent by itself after a no, and when it asks the owner instead. How
//! often belongs to the owner's yes, see [`crate::beforehand`] and decision 003.

/// The most that one yes can allow, and what the page offers first.
pub const MOST: i64 = 3;

/// A no is what a try answers. Only these two are one. A limit, a refusal, a stop, a crash or a closed
/// Orchard says nothing about the work.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum No {
    Checks(Vec<Failed>),
    /// The agent ended without a result or a question.
    NoResult,
}

/// A required check with the attempt that failed, on the commit of the result.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Failed {
    pub name: String,
    /// 0 for one of the pull request. Without an output nobody knows then what it said.
    pub attempt: i64,
    pub output: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Check {
    Open,
    Passed,
    Failed(Failed),
    /// Stopped, skipped, or nobody knows. The owner looks at that.
    NoAnswer,
}

/// How the newest run of a phase ended.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Ended {
    /// With a result that nobody decided, and its required checks.
    Result(Vec<Check>),
    NoResult,
    /// Anything else, also if it still works.
    Otherwise,
}

#[derive(Clone, Copy, Debug)]
pub struct Standing<'a> {
    /// The number of the yes, and how many of them all its phases used together.
    pub allowed: i64,
    pub used: i64,
    pub ended: &'a Ended,
    /// No later phase changes files. An earlier one can save a failing test on purpose.
    pub last_to_change: bool,
    /// What the tries of this phase under this yes were for, oldest first. Those that the owner undid,
    /// because they opened earlier work again, only count as used.
    pub before: &'a [No],
    /// The last of them changed a file, or the phase only reads.
    pub changed: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Next {
    /// No try is about this, so it is as without a number.
    Nothing,
    /// Its checks have not all ended, and a try can follow.
    Later,
    Again(No),
    /// With what failed now.
    Owner(Because, No),
}

/// Why the owner has it although a try could answer it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Because {
    UsedUp,
    /// This check failed before with the same words.
    SameWords(String),
    NoChange,
}

pub fn next(at: Standing<'_>) -> Next {
    if at.allowed <= 0 {
        return Next::Nothing;
    }
    let left = at.used < at.allowed;
    let no = match at.ended {
        Ended::Otherwise => return Next::Nothing,
        Ended::NoResult => No::NoResult,
        Ended::Result(_) if !at.last_to_change => return Next::Nothing,
        Ended::Result(checks) => {
            if checks.contains(&Check::Open) {
                return if left { Next::Later } else { Next::Nothing };
            }
            let failed = checks.iter().filter_map(|check| match check {
                Check::Failed(failed) => Some(failed.clone()),
                _ => None,
            });
            let failed: Vec<_> = failed.collect();
            if failed.is_empty() || checks.contains(&Check::NoAnswer) {
                return Next::Nothing;
            }
            No::Checks(failed)
        }
    };
    if !left {
        return Next::Owner(Because::UsedUp, no);
    }
    // One that had to end with a result did what it was for, also without another file.
    let was_told = match (at.before.last(), &no) {
        (None, _) | (Some(No::NoResult), No::Checks(_)) => false,
        (Some(_), _) => true,
    };
    if was_told && !at.changed {
        return Next::Owner(Because::NoChange, no);
    }
    if let No::Checks(failed) = &no
        && let Some(again) = failed.iter().find(|now| failed_alike(at.before, now))
    {
        let same = Because::SameWords(again.name.clone());
        return Next::Owner(same, no);
    }
    Next::Again(no)
}

fn failed_alike(before: &[No], now: &Failed) -> bool {
    if now.attempt == 0 && now.output.is_empty() {
        return false;
    }
    let earlier = before.iter().filter_map(|no| match no {
        No::Checks(failed) => Some(failed),
        No::NoResult => None,
    });
    let mut earlier = earlier.flatten().filter(|one| one.name == now.name);
    earlier.any(|one| words(&one.output) == words(&now.output))
}

/// Without numbers and paths, because times, lines and scratch folders differ in every run. A repeat
/// that this misses costs one more try.
fn words(output: &str) -> Vec<String> {
    let words = output.split_whitespace();
    let words = words.filter(|word| !word.contains(['/', '\\']));
    let words = words.map(|word| word.chars().filter(|c| !c.is_numeric()).collect::<String>());
    words.filter(|word| !word.is_empty()).collect()
}

impl No {
    /// For the owner, after "Try 2 of 3:".
    pub fn words(&self) -> String {
        match self {
            Self::NoResult => "the agent ended without a result".into(),
            Self::Checks(failed) => {
                let names: Vec<_> = failed.iter().map(|one| &*one.name).collect();
                match names.split_last() {
                    Some((last, [])) => format!("{last} failed"),
                    Some((last, rest)) => format!("{} and {last} failed", rest.join(", ")),
                    None => "a check failed".into(),
                }
            }
        }
    }
}

impl Because {
    /// Why the owner has it. `allowed` is the number of the yes.
    pub fn words(&self, no: &No, allowed: i64) -> String {
        let failed = capital(&no.words());
        match self {
            Self::UsedUp if allowed == 1 => format!("{failed}, and the one try is used up."),
            Self::UsedUp if allowed == 2 => format!("{failed}, and both tries are used up."),
            Self::UsedUp => format!("{failed}, and all {allowed} tries are used up."),
            Self::SameWords(name) => {
                format!("{name} failed twice with the same words, so Orchard does not try again.")
            }
            Self::NoChange => {
                format!("{failed}. The last try changed no file, so Orchard does not try again.")
            }
        }
    }
}

pub fn capital(words: &str) -> String {
    let mut rest = words.chars();
    let first = rest.next().into_iter().flat_map(char::to_uppercase);
    first.chain(rest).collect()
}

/// What a yes with tries leads to. `change` is the phase whose checks count, if the yes is for it and it
/// is not over. `left` is more than 0.
pub fn says(change: Option<&str>, left: i64, used: i64) -> String {
    let when = match change {
        Some(phase) => format!("If a check of {phase} fails, or an agent ends without a result,"),
        None => "If an agent ends without a result,".into(),
    };
    let often = match (left, used) {
        (1, 0) => "once at most".into(),
        (1, _) => "once more at most".into(),
        (left, 0) => format!("{left} times at most"),
        (left, _) => format!("{left} more times at most"),
    };
    format!("{when} Orchard sends the work back by itself, {often}.")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn failed(name: &str, output: &str) -> Failed {
        Failed {
            name: name.into(),
            attempt: 1,
            output: output.into(),
        }
    }

    fn checks(output: &str) -> No {
        No::Checks(vec![failed("Unit tests", output)])
    }

    fn result(output: &str) -> Ended {
        Ended::Result(vec![
            Check::Passed,
            Check::Failed(failed("Unit tests", output)),
        ])
    }

    fn at<'a>(ended: &'a Ended, before: &'a [No]) -> Standing<'a> {
        Standing {
            allowed: 3,
            used: before.len() as i64,
            ended,
            last_to_change: true,
            before,
            changed: true,
        }
    }

    #[test]
    fn a_no_goes_back_as_often_as_the_yes_says() {
        let first = result("one");
        assert_eq!(next(at(&first, &[])), Next::Again(checks("one")));
        let end = Ended::NoResult;
        assert_eq!(next(at(&end, &[])), Next::Again(No::NoResult));
        for ended in [&first, &end] {
            let with = |allowed, used| {
                next(Standing {
                    allowed,
                    used,
                    ..at(ended, &[])
                })
            };
            assert_eq!(with(0, 0), Next::Nothing, "today's way");
            assert!(matches!(with(3, 2), Next::Again(_)));
            assert!(matches!(with(3, 3), Next::Owner(Because::UsedUp, _)));
        }
    }

    #[test]
    fn it_waits_until_every_check_has_ended() {
        let checks = |more| Ended::Result(vec![Check::Failed(failed("Unit tests", "one")), more]);
        let open = checks(Check::Open);
        assert_eq!(next(at(&open, &[])), Next::Later);
        let used = Standing {
            used: 3,
            ..at(&open, &[])
        };
        assert_eq!(next(used), Next::Nothing, "nothing can follow");
        // Nobody knows what a stopped one would have said.
        assert_eq!(next(at(&checks(Check::NoAnswer), &[])), Next::Nothing);
        for all in [vec![], vec![Check::Passed]] {
            assert_eq!(next(at(&Ended::Result(all), &[])), Next::Nothing);
        }
    }

    #[test]
    fn a_limit_a_stop_or_a_crash_starts_nothing() {
        assert_eq!(next(at(&Ended::Otherwise, &[])), Next::Nothing);
    }

    #[test]
    fn an_earlier_phase_keeps_its_failing_test() {
        let earlier = |ended| {
            next(Standing {
                last_to_change: false,
                ..at(ended, &[])
            })
        };
        let fails = result("one");
        assert_eq!(earlier(&fails), Next::Nothing);
        assert_eq!(earlier(&Ended::NoResult), Next::Again(No::NoResult));
    }

    #[test]
    fn the_same_words_twice_are_for_the_owner() {
        let before = [checks(
            "Error in /tmp/a1/x.rs line 12: 3 of 40 failed (0.52s)",
        )];
        let same = result("Error in /tmp/b7/x.rs line 14:\n4 of 41 failed (1.07s)");
        let alike = Because::SameWords("Unit tests".into());
        let why = |next| match next {
            Next::Owner(why, _) => Some(why),
            _ => None,
        };
        assert_eq!(why(next(at(&same, &before))), Some(alike.clone()));
        // Also if another one lies between them.
        let longer = [before[0].clone(), checks("Other words")];
        assert_eq!(why(next(at(&same, &longer))), Some(alike));
        let other = result("Other words");
        assert!(matches!(next(at(&other, &before)), Next::Again(_)));
        // Two that said nothing are alike only if Orchard ran them itself.
        for (attempt, again) in [(0, true), (1, false)] {
            let silent = Failed {
                attempt,
                ..failed("Unit tests", "")
            };
            let before = [No::Checks(vec![silent.clone()])];
            let ended = Ended::Result(vec![Check::Failed(silent)]);
            let next = next(at(&ended, &before));
            assert_eq!(matches!(next, Next::Again(_)), again, "{next:?}");
        }
        let lint = [No::Checks(vec![failed("Lint", "Other words")])];
        assert!(matches!(next(at(&other, &lint)), Next::Again(_)));
    }

    #[test]
    fn a_try_that_changed_no_file_is_the_last() {
        let still = |ended, before| {
            next(Standing {
                changed: false,
                ..at(ended, before)
            })
        };
        let (no_result, checks) = ([No::NoResult], [checks("one")]);
        let is_last = |next| matches!(next, Next::Owner(Because::NoChange, _));
        let fails = result("two");
        assert!(is_last(still(&fails, &checks)));
        assert!(is_last(still(&Ended::NoResult, &checks)));
        assert!(is_last(still(&Ended::NoResult, &no_result)));
        // It had to end with a result, and nobody told it about a check yet.
        assert!(matches!(still(&fails, &no_result), Next::Again(_)));
        assert!(matches!(still(&fails, &[]), Next::Again(_)));
    }

    #[test]
    fn it_says_how_often_it_can_still_happen() {
        let first = says(Some("Fix"), 3, 0);
        assert!(first.starts_with("If a check of Fix fails, or an agent ends without a result,"));
        assert!(first.ends_with("by itself, 3 times at most."), "{first}");
        assert!(says(None, 1, 2).starts_with("If an agent ends without a result, Orchard"));
        for (left, used, end) in [
            (1, 0, "once at most."),
            (1, 2, "once more at most."),
            (2, 1, "2 more times at most."),
        ] {
            assert!(says(None, left, used).ends_with(end));
        }
    }

    #[test]
    fn it_names_what_failed() {
        let of = |names: &[&str]| {
            No::Checks(names.iter().map(|name| failed(name, "")).collect()).words()
        };
        assert_eq!(of(&["Unit tests"]), "Unit tests failed");
        assert_eq!(of(&["Types", "Unit tests"]), "Types and Unit tests failed");
        assert_eq!(of(&["A", "B", "C"]), "A, B and C failed");
        let end = Because::UsedUp.words(&No::NoResult, 3);
        let expected = "The agent ended without a result, and all 3 tries are used up.";
        assert_eq!(end, expected);
        let two = Because::UsedUp.words(&No::Checks(vec![failed("Tests", "")]), 2);
        assert_eq!(two, "Tests failed, and both tries are used up.");
    }
}
