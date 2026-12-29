//! What a merge needs that nobody taps for, and what stops every merge of one change. See decision 023.

use crate::artifact::{Condition, Of, Value, Values};

/// How a kind says what stands at its source about a merge of one of its artifacts.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct MergeOf {
    /// It is `true` while somebody holds it there, such as with a label.
    pub hold: String,
    /// What that is and who set it, in words of others.
    pub held_by: String,
    /// If one of them holds, its source merges it by itself. No hold of Orchard stops that.
    pub under_way: Vec<Condition>,
    /// Without all of them somebody still speaks against it, and without any nobody can tell.
    pub unopposed: Vec<Condition>,
    /// Exactly this version was checked there, and that ended well.
    pub checked: Vec<Condition>,
    /// Its source has no check for it, so only Orchard's own can say something.
    pub no_checks: Vec<Condition>,
    /// Somebody who may do that approved exactly this version there.
    pub reviewed: Vec<Condition>,
    /// What one yes of the owner is bound to, if the kind lets a merge wait for something.
    pub yes: Option<YesOf>,
}

/// What the owner's one yes to a merge is bound to. What gets better is what it waits for, and what gets
/// worse or is another one ends it. See decision 024.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct YesOf {
    /// The action that merges.
    pub action: String,
    /// These say the same as when the owner said yes, such as its target.
    pub same: Vec<String>,
    /// Numbers that are no higher than then, such as reviewers who want changes.
    pub not_more: Vec<String>,
    /// Numbers that are no lower than then, such as approvals.
    pub not_less: Vec<String>,
    /// If one of them holds, waiting does not help, such as a failed check.
    pub ends_if: Vec<Condition>,
    /// It waits until all of them hold.
    pub waits_for: Vec<Condition>,
    /// If one of them holds, there is nothing to merge any more.
    pub over: Vec<Condition>,
}

/// What became of the owner's yes by now.
#[derive(Clone, Debug, PartialEq)]
pub enum AfterYes {
    /// Everything is as the yes wanted it.
    Merges,
    Waits(Waits),
    /// It is no yes to what is there now, so the owner is asked again.
    Ends(Ends),
    /// It is merged, or nobody can merge it any more.
    Over,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Waits {
    /// Nobody could read all of it. That is never a yes.
    Unknown,
    /// Nobody can tell whether somebody holds it.
    HoldUnknown,
    /// Not every check ended.
    Checks,
    /// A review that its workflow asks for did not end yet.
    Review,
    For(Condition),
}

#[derive(Clone, Debug, PartialEq)]
pub enum Ends {
    Held,
    /// This field is different, or worse.
    Field(String),
    /// Somebody wants changes first.
    Opposed,
    /// This holds now.
    Because(Condition),
}

impl YesOf {
    /// The fields that a yes keeps.
    pub fn names(&self) -> impl Iterator<Item = &String> {
        self.same.iter().chain(&self.not_more).chain(&self.not_less)
    }
}

/// What Orchard itself knows about exactly this version.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct InOrchard {
    /// The owner holds it, or something else that knows the same change says that somebody does.
    pub held: bool,
    /// Something else that knows the same change cannot tell whether somebody holds it.
    pub hold_unknown: bool,
    /// A reviewer found something, or the owner sent it back.
    pub opposed: bool,
    /// Every check of its project passed on it.
    pub checked: bool,
    /// Every review that its workflow asks for found nothing. If it asks for none, the owner accepted it.
    pub reviewed: bool,
    /// Its workflow asks for a review that did not end like that on it. No approval elsewhere stands in
    /// for that one.
    pub awaited: bool,
}

/// Whether somebody holds it at its source.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HeldThere {
    /// The kind knows no hold.
    NoSuch,
    No,
    Yes,
    /// The kind can tell, and did not. **That is no "no".**
    Unknown,
}

/// Whether something may merge it now that nobody taps for.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Merging {
    /// Nothing here speaks against it, or it is no merge.
    #[default]
    Free,
    Held,
    /// Nobody can tell whether somebody holds it.
    HoldUnknown,
    /// Somebody wants changes first, or nobody can tell.
    Opposed,
    Unchecked,
    Unreviewed,
}

impl MergeOf {
    pub fn held(&self, now: &Values) -> HeldThere {
        match now.get(&self.hold) {
            Some(Value::YesNo(true)) => HeldThere::Yes,
            Some(Value::YesNo(false)) => HeldThere::No,
            _ => HeldThere::Unknown,
        }
    }

    /// Its source goes on with a merge that was asked for before.
    pub fn is_under_way(&self, now: &Values) -> bool {
        self.under_way
            .iter()
            .any(|one| one.holds(now) == Some(true))
    }
}

impl MergeOf {
    /// What a yes keeps of the reading that was on screen. `None` if nobody knows all of it, because then
    /// nobody could tell later whether it is different.
    pub fn seen(&self, now: &Values) -> Option<Values> {
        let yes = self.yes.as_ref()?;
        // Whether there was any check says later if it may merge without one.
        let checks = self.no_checks.iter().filter_map(|one| match &one.of {
            Of::Field(name) => Some(name),
            Of::Part(_) => None,
        });
        let names = yes.names().chain(checks);
        names
            .map(|name| Some((name.clone(), now.get(name)?.clone())))
            .collect()
    }

    /// `seen` is from [`Self::seen`] when the owner said yes, and `now` is empty if nobody could read it. A
    /// word that nobody knows neither merges nor ends anything.
    pub fn after_yes(&self, seen: &Values, now: &Values, here: InOrchard) -> AfterYes {
        let Some(yes) = &self.yes else {
            return AfterYes::Waits(Waits::Unknown);
        };
        let holds = |one: &&Condition| one.holds(now) == Some(true);
        if yes.over.iter().any(|one| holds(&one)) {
            return AfterYes::Over;
        }
        if here.held || self.held(now) == HeldThere::Yes {
            return AfterYes::Ends(Ends::Held);
        }
        let number = |of: &Values, name: &String| match of.get(name) {
            Some(Value::Number(n)) => Some(*n),
            _ => None,
        };
        let differs = |name: &&String| now.get(*name).is_some_and(|is| seen.get(*name) != Some(is));
        let rose = |name: &&String| {
            number(now, name).is_some_and(|is| number(seen, name).is_none_or(|was| is > was))
        };
        let fell = |name: &&String| {
            number(now, name).is_some_and(|is| number(seen, name).is_none_or(|was| is < was))
        };
        let other = yes.same.iter().find(differs);
        let other = other.or_else(|| yes.not_more.iter().find(rose));
        if let Some(name) = other.or_else(|| yes.not_less.iter().find(fell)) {
            return AfterYes::Ends(Ends::Field(name.clone()));
        }
        let against = |one: &Condition| one.holds(now) == Some(false);
        if here.opposed || self.unopposed.iter().any(against) {
            return AfterYes::Ends(Ends::Opposed);
        }
        if let Some(one) = yes.ends_if.iter().find(holds) {
            return AfterYes::Ends(Ends::Because(one.clone()));
        }
        let all_known = yes.names().all(|name| now.contains_key(name));
        let unopposed = !self.unopposed.is_empty() && self.unopposed.iter().all(|one| holds(&one));
        if !all_known || !unopposed {
            return AfterYes::Waits(Waits::Unknown);
        }
        if self.held(now) == HeldThere::Unknown || here.hold_unknown {
            return AfterYes::Waits(Waits::HoldUnknown);
        }
        let all = |of: &[Condition], now: &Values| {
            !of.is_empty() && of.iter().all(|one| one.holds(now) == Some(true))
        };
        let never_any = all(&self.no_checks, seen) && all(&self.no_checks, now);
        if !all(&self.checked, now) && !never_any {
            return AfterYes::Waits(Waits::Checks);
        }
        if here.awaited {
            return AfterYes::Waits(Waits::Review);
        }
        match yes.waits_for.iter().find(|one| !holds(one)) {
            Some(one) => AfterYes::Waits(Waits::For(one.clone())),
            None => AfterYes::Merges,
        }
    }
}

/// The same for a kind that may not have said anything about merges.
pub fn held_there(kind: Option<&MergeOf>, now: &Values) -> HeldThere {
    kind.map_or(HeldThere::NoSuch, |kind| kind.held(now))
}

impl Merging {
    /// `now` is empty if nobody could read it. What nobody knows is never a yes.
    pub fn of(kind: Option<&MergeOf>, now: &Values, here: InOrchard) -> Self {
        let all = |of: fn(&MergeOf) -> &Vec<Condition>| {
            let conditions = kind.map(of).filter(|all| !all.is_empty());
            conditions.is_some_and(|all| all.iter().all(|one| one.holds(now) == Some(true)))
        };
        match held_there(kind, now) {
            _ if here.held => return Self::Held,
            HeldThere::Yes => return Self::Held,
            HeldThere::Unknown => return Self::HoldUnknown,
            _ if here.hold_unknown => return Self::HoldUnknown,
            HeldThere::No | HeldThere::NoSuch => {}
        }
        if here.opposed || kind.is_some() && !all(|kind| &kind.unopposed) {
            return Self::Opposed;
        }
        let only_here = kind.is_none() || all(|kind| &kind.no_checks);
        if !(all(|kind| &kind.checked) || only_here && here.checked) {
            return Self::Unchecked;
        }
        match !here.awaited && (all(|kind| &kind.reviewed) || here.reviewed) {
            true => Self::Free,
            false => Self::Unreviewed,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::artifact::Test;

    fn field(name: &str, test: Test) -> Condition {
        Condition {
            of: Of::Field(name.into()),
            test,
        }
    }

    fn kind() -> MergeOf {
        let yes = |name| vec![field(name, Test::Is(Value::YesNo(true)))];
        MergeOf {
            hold: "on_hold".into(),
            held_by: "held_by".into(),
            under_way: yes("in_queue"),
            unopposed: vec![field("against", Test::AtMost(0.0))],
            checked: yes("green"),
            no_checks: vec![field("checks", Test::Is(Value::Text("none".into())))],
            reviewed: vec![field("approvals", Test::AtLeast(1.0))],
            yes: Some(YesOf {
                action: "merge".into(),
                same: vec!["base".into()],
                not_more: vec!["against".into(), "open".into()],
                not_less: vec!["approvals".into()],
                ends_if: vec![field("checks", Test::Is(Value::Text("failed".into())))],
                waits_for: yes("ready"),
                over: yes("merged"),
            }),
        }
    }

    /// Everything at its source is as it should be.
    fn good() -> Values {
        let all = [
            ("on_hold", Value::YesNo(false)),
            ("against", Value::Number(0.0)),
            ("green", Value::YesNo(true)),
            ("checks", Value::Text("passed".into())),
            ("approvals", Value::Number(1.0)),
            ("base", Value::Text("main".into())),
            ("open", Value::Number(1.0)),
            ("ready", Value::YesNo(true)),
            ("merged", Value::YesNo(false)),
        ];
        all.map(|(name, value)| (name.to_owned(), value)).into()
    }

    fn with(name: &str, value: Option<Value>) -> Values {
        let mut all = good();
        match value {
            Some(value) => all.insert(name.into(), value),
            None => all.remove(name),
        };
        all
    }

    const NOTHING: InOrchard = InOrchard {
        held: false,
        hold_unknown: false,
        opposed: false,
        checked: false,
        reviewed: false,
        awaited: false,
    };
    const ALL: InOrchard = InOrchard {
        held: false,
        hold_unknown: false,
        opposed: false,
        checked: true,
        reviewed: true,
        awaited: false,
    };

    #[test]
    fn everything_at_its_source_is_enough() {
        assert_eq!(Merging::of(Some(&kind()), &good(), NOTHING), Merging::Free);
    }

    #[test]
    fn a_hold_stops_it_wherever_it_was_set() {
        let mine = InOrchard { held: true, ..ALL };
        assert_eq!(Merging::of(Some(&kind()), &good(), mine), Merging::Held);
        assert_eq!(Merging::of(None, &good(), mine), Merging::Held);
        let label = with("on_hold", Some(Value::YesNo(true)));
        assert_eq!(Merging::of(Some(&kind()), &label, ALL), Merging::Held);
        // Orchard's own is known also if nobody can read the other.
        let unread = Values::new();
        assert_eq!(Merging::of(Some(&kind()), &unread, mine), Merging::Held);
    }

    #[test]
    fn what_nobody_knows_is_never_a_yes() {
        let of = |name| Merging::of(Some(&kind()), &with(name, None), NOTHING);
        assert_eq!(of("on_hold"), Merging::HoldUnknown);
        assert_eq!(of("against"), Merging::Opposed);
        assert_eq!(of("green"), Merging::Unchecked);
        assert_eq!(of("approvals"), Merging::Unreviewed);
        let unread = Merging::of(Some(&kind()), &Values::new(), ALL);
        assert_eq!(unread, Merging::HoldUnknown);
        // Another one that knows the same change cannot tell, and that this one sees no hold is no answer.
        let other = InOrchard {
            hold_unknown: true,
            ..ALL
        };
        for kind in [Some(&kind()), None] {
            assert_eq!(Merging::of(kind, &good(), other), Merging::HoldUnknown);
        }
        // A kind that cannot say whether anybody is against it.
        let silent = MergeOf {
            unopposed: vec![],
            ..kind()
        };
        let silent = Merging::of(Some(&silent), &good(), ALL);
        assert_eq!(silent, Merging::Opposed);
    }

    #[test]
    fn whoever_wants_changes_is_heard_whatever_orchard_knows() {
        let against = with("against", Some(Value::Number(1.0)));
        assert_eq!(Merging::of(Some(&kind()), &against, ALL), Merging::Opposed);
        let here = InOrchard {
            opposed: true,
            ..ALL
        };
        assert_eq!(Merging::of(Some(&kind()), &good(), here), Merging::Opposed);
        assert_eq!(Merging::of(None, &good(), here), Merging::Opposed);
    }

    #[test]
    fn orchards_own_checks_count_only_where_its_source_has_none() {
        let mut now = with("green", Some(Value::YesNo(false)));
        assert_eq!(Merging::of(Some(&kind()), &now, ALL), Merging::Unchecked);
        now.insert("checks".into(), Value::Text("none".into()));
        assert_eq!(Merging::of(Some(&kind()), &now, ALL), Merging::Free);
        assert_eq!(
            Merging::of(Some(&kind()), &now, NOTHING),
            Merging::Unchecked
        );
    }

    #[test]
    fn a_review_in_orchard_is_one_too() {
        let now = with("approvals", Some(Value::Number(0.0)));
        assert_eq!(Merging::of(Some(&kind()), &now, ALL), Merging::Free);
        let without = InOrchard {
            reviewed: false,
            ..ALL
        };
        assert_eq!(
            Merging::of(Some(&kind()), &now, without),
            Merging::Unreviewed
        );
    }

    #[test]
    fn an_approval_elsewhere_is_no_review_that_the_workflow_asks_for() {
        let awaited = InOrchard {
            awaited: true,
            ..ALL
        };
        for kind in [Some(&kind()), None] {
            assert_eq!(Merging::of(kind, &good(), awaited), Merging::Unreviewed);
        }
    }

    #[test]
    fn a_kind_that_says_nothing_about_merges_needs_all_of_it_in_orchard() {
        assert_eq!(Merging::of(None, &good(), NOTHING), Merging::Unchecked);
        let checked = InOrchard {
            reviewed: false,
            ..ALL
        };
        assert_eq!(Merging::of(None, &good(), checked), Merging::Unreviewed);
        assert_eq!(Merging::of(None, &good(), ALL), Merging::Free);
    }

    #[test]
    fn one_that_its_source_merges_already_is_told() {
        assert!(!kind().is_under_way(&good()));
        assert!(kind().is_under_way(&with("in_queue", Some(Value::YesNo(true)))));
    }

    /// What becomes of a yes to [`good`] once this is there.
    fn after(now: &Values, here: InOrchard) -> AfterYes {
        let seen = kind().seen(&good()).unwrap();
        kind().after_yes(&seen, now, here)
    }

    #[test]
    fn a_yes_merges_what_it_saw() {
        assert_eq!(after(&good(), NOTHING), AfterYes::Merges);
        // More approvals and fewer open conversations are what it waited for.
        let mut better = with("approvals", Some(Value::Number(3.0)));
        better.insert("open".into(), Value::Number(0.0));
        assert_eq!(after(&better, NOTHING), AfterYes::Merges);
    }

    #[test]
    fn what_is_different_or_worse_ends_a_yes() {
        for (name, now) in [
            ("base", Value::Text("next".into())),
            ("open", Value::Number(2.0)),
            ("against", Value::Number(1.0)),
            ("approvals", Value::Number(0.0)),
        ] {
            let ended = after(&with(name, Some(now)), NOTHING);
            assert_eq!(ended, AfterYes::Ends(Ends::Field(name.into())));
        }
        let failed = field("checks", Test::Is(Value::Text("failed".into())));
        let mut now = with("checks", Some(Value::Text("failed".into())));
        now.insert("green".into(), Value::YesNo(false));
        let ended = after(&now, NOTHING);
        assert_eq!(ended, AfterYes::Ends(Ends::Because(failed)));
        let opposed = InOrchard {
            opposed: true,
            ..NOTHING
        };
        assert_eq!(after(&good(), opposed), AfterYes::Ends(Ends::Opposed));
        // It stands against it, however many did when the owner said yes.
        let two = with("against", Some(Value::Number(2.0)));
        let one = with("against", Some(Value::Number(1.0)));
        let seen = kind().seen(&two).unwrap();
        let ended = kind().after_yes(&seen, &one, NOTHING);
        assert_eq!(ended, AfterYes::Ends(Ends::Opposed));
    }

    #[test]
    fn a_hold_ends_a_yes_and_an_unknown_one_lets_it_wait() {
        let mine = InOrchard {
            held: true,
            ..NOTHING
        };
        assert_eq!(after(&good(), mine), AfterYes::Ends(Ends::Held));
        let label = with("on_hold", Some(Value::YesNo(true)));
        assert_eq!(after(&label, NOTHING), AfterYes::Ends(Ends::Held));
        let unknown = AfterYes::Waits(Waits::HoldUnknown);
        assert_eq!(after(&with("on_hold", None), NOTHING), unknown);
        let other = InOrchard {
            hold_unknown: true,
            ..NOTHING
        };
        assert_eq!(after(&good(), other), unknown);
    }

    #[test]
    fn a_yes_waits_for_what_is_not_there_yet() {
        let of = |name, now| after(&with(name, now), NOTHING);
        let running = Some(Value::YesNo(false));
        assert_eq!(of("green", running.clone()), AfterYes::Waits(Waits::Checks));
        let ready = field("ready", Test::Is(Value::YesNo(true)));
        assert_eq!(of("ready", running), AfterYes::Waits(Waits::For(ready)));
        let awaited = InOrchard {
            awaited: true,
            ..NOTHING
        };
        assert_eq!(after(&good(), awaited), AfterYes::Waits(Waits::Review));
    }

    #[test]
    fn what_nobody_could_read_neither_merges_nor_ends_a_yes() {
        let unknown = AfterYes::Waits(Waits::Unknown);
        assert_eq!(after(&Values::new(), NOTHING), unknown);
        for name in ["base", "open", "against", "approvals"] {
            assert_eq!(after(&with(name, None), NOTHING), unknown, "{name}");
        }
        let checks = AfterYes::Waits(Waits::Checks);
        assert_eq!(after(&with("green", None), NOTHING), checks);
        // Whether somebody is against it can stand in a field that the yes is not bound to, or nowhere.
        let mut other = kind();
        other.unopposed = vec![field("refused", Test::AtMost(0.0))];
        let seen = other.seen(&good()).unwrap();
        assert_eq!(other.after_yes(&seen, &good(), NOTHING), unknown);
        other.unopposed = vec![];
        assert_eq!(other.after_yes(&seen, &good(), NOTHING), unknown);
        // And nobody can say yes to it, because nobody could tell later what is different.
        for name in ["base", "open", "against", "approvals", "checks"] {
            assert_eq!(kind().seen(&with(name, None)), None, "{name}");
        }
    }

    #[test]
    fn without_any_check_it_merges_only_if_there_was_none_on_screen() {
        let mut none = with("checks", Some(Value::Text("none".into())));
        none.insert("green".into(), Value::YesNo(false));
        assert_eq!(after(&none, NOTHING), AfterYes::Waits(Waits::Checks));
        let seen = kind().seen(&none).unwrap();
        let of = |now: &Values| kind().after_yes(&seen, now, NOTHING);
        assert_eq!(of(&none), AfterYes::Merges);
        // One that began since counts.
        none.insert("checks".into(), Value::Text("waiting".into()));
        assert_eq!(of(&none), AfterYes::Waits(Waits::Checks));
    }

    #[test]
    fn a_yes_is_over_once_it_is_merged() {
        let mut merged = with("merged", Some(Value::YesNo(true)));
        merged.insert("on_hold".into(), Value::YesNo(true));
        assert_eq!(after(&merged, NOTHING), AfterYes::Over);
    }
}
