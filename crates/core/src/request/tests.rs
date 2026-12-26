use super::*;
use crate::artifact::Type;

fn word(word: &str) -> Value {
    Value::Text(word.into())
}

fn is(of: Of, value: &str) -> Condition {
    Condition {
        of,
        test: Test::Is(word(value)),
    }
}

fn state(value: &str) -> Condition {
    is(Of::Field("state".into()), value)
}

fn part_is(name: &str, value: &str) -> Condition {
    is(Of::Part(name.into()), value)
}

/// A bot squashes, closes the pull request and reports with a check.
fn by_comment() -> Later {
    Later {
        part: Some("acme/merge".into()),
        also: vec!["acme/smoke".into()],
        happened: vec![state("closed"), part_is("acme/merge", "passed")],
        instead: vec![state("merged")],
        failed: vec![],
        minutes: 60,
        flaky: vec!["timed_out".into(), "acme/smoke".into()],
        real: vec!["action_required".into()],
    }
}

fn run(name: &str, run: &str, state: PartState, outcome: Option<&str>) -> Part {
    Part {
        name: name.into(),
        version: "v1".into(),
        run: run.into(),
        state,
        outcome: outcome.map(Into::into),
        link: Some(format!("https://ci.example/{run}")),
    }
}

struct Case<'a> {
    later: Later,
    was: State,
    version: &'a str,
    fields: Values,
    parts: Option<Vec<Part>>,
    began: i64,
    known: Known,
}

impl Default for Case<'_> {
    fn default() -> Self {
        Self {
            later: by_comment(),
            was: State::Asked,
            version: "v1",
            fields: of("open"),
            parts: Some(vec![]),
            began: 10,
            known: Known::default(),
        }
    }
}

fn of(state: &str) -> Values {
    [("state".to_owned(), word(state))].into()
}

impl Case<'_> {
    fn request<T>(&self, work: impl FnOnce(&Request<'_>) -> T) -> T {
        work(&Request {
            later: &self.later,
            version: "v1",
            seen: &[("acme/merge".to_owned(), "old".to_owned())].into(),
            until: 100,
            was: self.was,
            known: &self.known,
        })
    }

    fn ends(&self) -> After {
        let field = |name: &str, per_version| Field {
            name: name.into(),
            of: Type::Choice,
            per_version,
        };
        let reading = Reading {
            version: self.version.into(),
            fields: self.fields.clone(),
            ..Reading::default()
        };
        let seen = Seen {
            reading: &reading,
            fields: &[field("state", false), field("checks", true)],
            parts: self.parts.as_deref(),
            began: self.began,
        };
        self.request(|request| after(request, &seen))
    }

    fn state(&self) -> State {
        self.ends().state
    }
}

use PartState::{Failed, Passed, Running, Skipped};

#[test]
fn it_happened_if_all_of_its_proof_is_there() {
    let passed = || Some(vec![run("acme/merge", "2", Passed, None)]);
    let case = |state: &str, parts| Case {
        fields: of(state),
        parts,
        ..Case::default()
    };
    assert_eq!(case("closed", passed()).state(), State::Happened);
    // The real one counts, whatever its part says.
    assert_eq!(case("merged", Some(vec![])).state(), State::Happened);
    // Somebody else closed it.
    let failed = Some(vec![run("acme/merge", "2", Failed, None)]);
    assert_eq!(case("closed", failed).state(), State::Failed);
    assert_eq!(case("closed", Some(vec![])).state(), State::Asked);
    assert_eq!(case("closed", None).state(), State::Asked);
    assert_eq!(case("open", passed()).state(), State::Asked);

    // Without a proof of its own the part is one.
    let later = Later {
        happened: vec![],
        ..by_comment()
    };
    let only_part = |parts| Case {
        later: later.clone(),
        parts,
        ..Case::default()
    };
    assert_eq!(only_part(passed()).state(), State::Happened);
    assert_eq!(only_part(None).state(), State::Asked);

    // It is over once a part is missing, and not because nobody can tell.
    let missing = |parts| Case {
        later: Later {
            happened: vec![part_is("acme/lock", "missing")],
            ..by_comment()
        },
        parts,
        ..Case::default()
    };
    assert_eq!(missing(Some(vec![])).state(), State::Happened);
    assert_eq!(missing(None).state(), State::Asked);
}

#[test]
fn only_runs_that_are_new_since_then_count() {
    let case = |parts: Vec<Part>| Case {
        parts: Some(parts),
        ..Case::default()
    };
    let old = |state| run("acme/merge", "old", state, None);
    assert_eq!(case(vec![old(Failed)]).state(), State::Asked);
    let closed = Case {
        fields: of("closed"),
        ..case(vec![old(Passed)])
    };
    assert_eq!(closed.state(), State::Asked);

    // One of them failed, and a newer one is at work.
    let both = vec![
        run("acme/merge", "3", Running, None),
        run("acme/merge", "2", Failed, None),
    ];
    assert_eq!(case(both).state(), State::Running);
    let both = vec![
        run("acme/merge", "3", Failed, None),
        run("acme/merge", "2", Running, None),
    ];
    assert_eq!(case(both).state(), State::Running);
    // Another part can have a run of the same name.
    let namesake = Case {
        later: Later {
            part: Some("acme/other".into()),
            happened: vec![],
            ..by_comment()
        },
        ..case(vec![run("acme/other", "old", Passed, None)])
    };
    assert_eq!(namesake.state(), State::Happened);
    let skipped = vec![run("acme/merge", "2", Skipped, None)];
    assert_eq!(case(skipped).state(), State::Failed);
    let other_version = Part {
        version: "v2".into(),
        ..run("acme/merge", "2", Failed, None)
    };
    assert_eq!(case(vec![other_version]).state(), State::Asked);
}

#[test]
fn after_a_new_version_only_what_is_about_no_version_counts() {
    let checks = |value: &str| is(Of::Field("checks".into()), value);
    let later = Later {
        part: None,
        happened: vec![checks("passed")],
        instead: vec![state("merged")],
        failed: vec![checks("failed")],
        ..by_comment()
    };
    let case = |version, name: &str, value: &str| Case {
        later: later.clone(),
        version,
        fields: [(name.to_owned(), word(value))].into(),
        ..Case::default()
    };
    assert_eq!(case("v1", "checks", "passed").state(), State::Happened);
    assert_eq!(case("v1", "checks", "failed").state(), State::Failed);
    assert_eq!(case("v2", "checks", "passed").state(), State::Asked);
    assert_eq!(case("v2", "checks", "failed").state(), State::Asked);
    assert_eq!(case("v2", "state", "merged").state(), State::Happened);
}

#[test]
fn without_an_answer_in_time_nobody_knows_and_a_late_one_still_counts() {
    let late = |parts: Vec<Part>| Case {
        parts: Some(parts),
        began: 100,
        ..Case::default()
    };
    let says = |case: Case<'_>| {
        let after = case.ends();
        (after.state, after.known.why)
    };
    let no_answer = |why| (State::NoAnswer, Some(why));
    assert_eq!(says(late(vec![])), no_answer(Why::Silent));
    let running = vec![run("acme/merge", "2", Running, None)];
    assert_eq!(says(late(running)), no_answer(Why::Unended));
    let passed = || vec![run("acme/merge", "2", Passed, None)];
    assert_eq!(says(late(passed())), no_answer(Why::Passed));
    assert_eq!(
        Case {
            began: 99,
            ..late(vec![])
        }
        .state(),
        State::Asked
    );

    // Orchard was off until after the end, and it worked meanwhile.
    let closed = Case {
        fields: of("closed"),
        ..late(passed())
    };
    assert_eq!(closed.state(), State::Happened);
    let after = |parts, state: &str| Case {
        was: State::NoAnswer,
        fields: of(state),
        parts: Some(parts),
        ..Case::default()
    };
    assert_eq!(after(vec![], "open").state(), State::NoAnswer);
    assert_eq!(after(passed(), "closed").state(), State::Happened);
    let failed = vec![run("acme/merge", "2", Failed, None)];
    assert_eq!(after(failed, "open").state(), State::Failed);
}

#[test]
fn what_the_owner_named_says_why_it_failed() {
    let why = |outcome, also: Vec<Part>| {
        let mut parts = vec![run("acme/merge", "2", Failed, outcome)];
        parts.extend(also);
        let case = Case {
            parts: Some(parts),
            ..Case::default()
        };
        case.ends().known.why.unwrap()
    };
    let smoke = |state| vec![run("acme/smoke", "7", state, Some("failure"))];
    assert_eq!(why(Some("action_required"), vec![]), Why::Real);
    assert_eq!(why(Some("timed_out"), vec![]), Why::Flaky);
    assert_eq!(why(Some("failure"), vec![]), Why::Unknown);
    assert_eq!(why(None, vec![]), Why::Unknown);
    assert_eq!(why(Some("failure"), smoke(Failed)), Why::Flaky);
    assert_eq!(why(Some("failure"), smoke(Passed)), Why::Unknown);
    // Both lists name one of them.
    assert_eq!(why(Some("action_required"), smoke(Failed)), Why::Real);

    // Without a part only a field can tell.
    let left_the_line = Case {
        later: Later {
            part: None,
            also: vec![],
            happened: vec![state("merged")],
            failed: vec![state("open")],
            ..by_comment()
        },
        ..Case::default()
    };
    let after = left_the_line.ends();
    assert_eq!(
        (after.state, after.known.why),
        (State::Failed, Some(Why::Unknown))
    );
}

#[test]
fn a_program_that_cannot_tell_changes_nothing() {
    for was in [State::Asked, State::Running] {
        let case = Case {
            was,
            parts: None,
            ..Case::default()
        };
        assert_eq!(case.state(), was);
    }
}

/// What a look said before the source stopped telling.
fn before(why: Option<Why>) -> Known {
    Known {
        why,
        run: Some(Ran::from(&run("acme/merge", "2", Running, None))),
        also: vec!["acme/smoke".into()],
    }
}

#[test]
fn nobody_knows_is_not_the_same_as_not_there() {
    let late = |was, known: Known| Case {
        was,
        parts: None,
        began: 100,
        known,
        ..Case::default()
    };
    let known = late(State::Running, before(None)).ends();
    assert_eq!(known.state, State::NoAnswer);
    assert_eq!(known.known, before(Some(Why::Unknown)));
    let earlier = Case {
        began: 99,
        ..late(State::Running, before(None))
    };
    assert_eq!(earlier.ends().known, before(None));
    let nothing = late(State::Asked, Known::default()).ends();
    assert_eq!(nothing.known.why, Some(Why::Unknown));
    // It was found out at the deadline.
    let unended = before(Some(Why::Unended));
    let after = late(State::NoAnswer, unended.clone()).ends();
    assert_eq!((after.state, after.known), (State::NoAnswer, unended));
    // This one has no part at all, so the source has nothing to tell.
    let only_fields = Case {
        later: Later {
            part: None,
            also: vec![],
            happened: vec![state("closed")],
            ..by_comment()
        },
        ..late(State::Asked, Known::default())
    };
    assert_eq!(only_fields.ends().known.why, Some(Why::Silent));
    // A look that can tell counts more than what was known.
    let gone = Case {
        parts: Some(vec![]),
        ..late(State::Running, before(None))
    };
    let silent = Known {
        why: Some(Why::Silent),
        ..Known::default()
    };
    assert_eq!(gone.ends().known, silent);
}

#[test]
fn what_nobody_can_read_has_a_deadline_too() {
    let unread = |was, began| {
        let case = Case {
            was,
            known: before(None),
            ..Case::default()
        };
        case.request(|request| after_unread(request, began))
    };
    for was in [State::Asked, State::Running] {
        assert_eq!(unread(was, 99), None);
        let after = unread(was, 100).unwrap();
        assert_eq!(after.state, State::NoAnswer);
        assert_eq!(after.known, before(Some(Why::Unknown)));
    }
    for was in [State::Happened, State::Failed, State::NoAnswer] {
        assert_eq!(unread(was, 100), None);
    }
}

#[test]
fn each_pause_is_three_times_as_long_as_the_last() {
    let again = Again::default();
    let minutes = |tries, again| next_try(again, tries, 0).map(|at| at / MINUTE);
    assert_eq!(minutes(1, again), Some(5));
    assert_eq!(minutes(2, again), Some(15));
    assert_eq!(minutes(3, again), None);
    let often = Again { tries: 40, ..again };
    assert_eq!(minutes(3, often), Some(45));
    assert_eq!(minutes(39, often), Some(24 * 60));
    assert_eq!(next_try(again, 1, 1_000), Some(1_000 + 5 * MINUTE));
}

#[test]
fn only_a_part_that_is_not_there_yet_passes_by_itself() {
    let now: Values = [
        ("part e2e".to_owned(), word("running")),
        ("part lint".to_owned(), word("missing")),
        ("part unit".to_owned(), word("failed")),
        ("reviews".to_owned(), word("changes_wanted")),
    ]
    .into();
    let unmet = |condition| super::unmet(&condition, &now);
    assert_eq!(unmet(part_is("e2e", "passed")), Unmet::Passes);
    assert_eq!(unmet(part_is("e2e", "missing")), Unmet::Passes);
    assert_eq!(unmet(part_is("lint", "passed")), Unmet::Passes);
    assert_eq!(unmet(part_is("unit", "passed")), Unmet::Real);
    let field = |name: &str| is(Of::Field(name.into()), "fine");
    assert_eq!(unmet(field("reviews")), Unmet::Real);
    assert_eq!(unmet(field("mergeable")), Unmet::Passes);
}
