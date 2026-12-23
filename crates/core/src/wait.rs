//! What a step of a task waits for in other tasks. See decision 009.
//!
//! [`crate::phase`] says when a phase starts. This says whether another task holds it back, and
//! that holds for designing and merging too, which are no phases.

use std::collections::{BTreeMap, VecDeque};

use crate::point::{self, Point, Reading};

/// In the order in which a task takes them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Step {
    /// Writing the design and approving it.
    Designing,
    /// A phase of the workflow, counted from 1.
    Phase(u32),
    Merging,
}

/// Building, unless something else is said.
pub const FIRST: Step = Step::Phase(1);

impl Step {
    /// The step that a task is at, which is the first one that is not finished. A task that is
    /// merged or dropped is at none. `accepted` is how many phases in a row have a result that
    /// was accepted.
    pub fn of(task: &point::Task<'_>, accepted: u32) -> Option<Self> {
        if task.dropped || task.reads(Point::Merged).stood() {
            None
        } else if !task.approved {
            Some(Self::Designing)
        } else if task.result.is_none() {
            Some(Self::Phase(accepted + 1))
        } else {
            Some(Self::Merging)
        }
    }

    /// Whether a task has to take this step before it can reach `point`.
    fn leads_to(self, point: Point) -> bool {
        match self {
            Self::Designing => true,
            Self::Phase(_) => point >= Point::Accepted,
            Self::Merging => point >= Point::Merged,
        }
    }
}

/// `step` and every step after it wait until the task `on` reaches `until`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Wait<Id> {
    pub step: Step,
    pub on: Id,
    pub until: Point,
}

impl<Id: PartialEq> Wait<Id> {
    /// What is meant if somebody only says that a task depends on another one.
    pub fn on(other: Id) -> Self {
        Self {
            step: FIRST,
            on: other,
            until: Point::Merged,
        }
    }

    /// Whatever `other` holds back, this holds back at least as long.
    fn covers(&self, other: &Self) -> bool {
        self.on == other.on && self.step <= other.step && self.until >= other.until
    }
}

/// The waits that keep `step` from starting now, each with what is known about its point.
/// `reads` answers [`Reading::Unknown`] for a task it cannot find.
pub fn holding<Id>(
    waits: &[Wait<Id>],
    step: Step,
    reads: impl Fn(&Id, Point) -> Reading,
) -> Vec<(&Wait<Id>, Reading)> {
    let count = waits.iter().filter(|wait| wait.step <= step);
    count
        .map(|wait| (wait, reads(&wait.on, wait.until)))
        .filter(|(_, reading)| *reading != Reading::Reached)
        .collect()
}

/// A wait in a task's list, and whether the owner set it by hand.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Listed<Id> {
    pub wait: Wait<Id>,
    pub by_owner: bool,
}

/// The flag that a task's plan names, and whether the owner set it by hand.
#[derive(Clone, Copy, Debug, Default)]
pub struct Flag<'a> {
    pub name: Option<&'a str>,
    pub by_owner: bool,
}

/// Whether something could start or be done earlier with `next` than with `now`.
pub fn is_looser<Id: PartialEq>(now: &[Wait<Id>], next: &[Wait<Id>]) -> bool {
    let kept = |old: &Wait<Id>| next.iter().any(|new| new.covers(old));
    !now.iter().all(kept)
}

/// Whether the Lead's list counts at once. If not, the old one stays and the owner is asked.
///
/// Until the owner approved the plan once, only what they set themselves binds the Lead. A task
/// that loses its flag is done earlier, and what was said about one flag proves nothing about
/// another.
pub fn lead_may_set<Id: PartialEq + Clone>(
    approved: bool,
    (flag, now): (Flag<'_>, &[Listed<Id>]),
    (next_flag, next): (Option<&str>, &[Wait<Id>]),
) -> bool {
    let bound = now.iter().filter(|listed| approved || listed.by_owner);
    let bound: Vec<_> = bound.map(|listed| listed.wait.clone()).collect();
    let free = flag.name.is_none() || !(approved || flag.by_owner);
    (free || flag.name == next_flag) && !is_looser(&bound, next)
}

/// What a new list needs to know about another task.
#[derive(Clone, Copy, Debug)]
pub struct Other {
    pub has_flag: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refused<Id> {
    Itself,
    NoSuchTask(Id),
    NoSuchPhase(u32),
    NoFlag(Id),
    /// Another wait in the list holds back the same for at least as long.
    Repeated(Wait<Id>),
    /// Each wait with the task that has it. The first one waits for the task of the second one
    /// and so on, and the last one for the task of the first.
    Circle(Vec<(Id, Wait<Id>)>),
}

/// Whether `task` can have this list. `all` are the lists of every task, before this change.
pub fn check<Id: Ord + Clone>(
    task: &Id,
    phases: u32,
    next: &[Wait<Id>],
    all: &BTreeMap<Id, Vec<Wait<Id>>>,
    find: impl Fn(&Id) -> Option<Other>,
) -> Result<(), Refused<Id>> {
    for (place, wait) in next.iter().enumerate() {
        if wait.on == *task {
            return Err(Refused::Itself);
        }
        let Some(other) = find(&wait.on) else {
            return Err(Refused::NoSuchTask(wait.on.clone()));
        };
        if let Step::Phase(phase) = wait.step
            && !(1..=phases).contains(&phase)
        {
            return Err(Refused::NoSuchPhase(phase));
        }
        if !other.has_flag && matches!(wait.until, Point::FlagSome | Point::FlagEveryone) {
            return Err(Refused::NoFlag(wait.on.clone()));
        }
        let mut others = next.iter().enumerate();
        if others.any(|(at, other)| at != place && other.covers(wait)) {
            return Err(Refused::Repeated(wait.clone()));
        }
    }
    let mut all = all.clone();
    all.insert(task.clone(), next.to_vec());
    circle(&all, task).map_or(Ok(()), |circle| Err(Refused::Circle(circle)))
}

/// The shortest circle that a wait of `task` closes.
///
/// One wait needs another if the point it waits for lies behind a step that itself waits. So two
/// tasks may well wait for each other, as long as no step waits for what comes after it. What is
/// reached by now does not matter, because it can be undone.
fn circle<Id: Ord + Clone>(
    all: &BTreeMap<Id, Vec<Wait<Id>>>,
    task: &Id,
) -> Option<Vec<(Id, Wait<Id>)>> {
    type Place<'a, Id> = (&'a Id, usize);
    let needs = |(task, at): Place<'_, Id>| {
        let wait = &all[task][at];
        let found = all.get_key_value(&wait.on);
        found.into_iter().flat_map(move |(on, waits)| {
            let before = waits.iter().enumerate();
            before
                .filter(move |(_, other)| other.step.leads_to(wait.until))
                .map(move |(at, _)| (on, at))
        })
    };
    let (task, own) = all.get_key_value(task)?;
    let from_each = (0..own.len()).filter_map(|start| {
        let mut came_from: BTreeMap<Place<Id>, Place<Id>> = BTreeMap::new();
        let mut next = VecDeque::from([(task, start)]);
        while let Some(place) = next.pop_front() {
            for need in needs(place) {
                if came_from.contains_key(&need) {
                    continue;
                }
                came_from.insert(need, place);
                if need == (task, start) {
                    let mut path = vec![place];
                    while path[path.len() - 1] != need {
                        path.push(came_from[&path[path.len() - 1]]);
                    }
                    let path = path.into_iter().rev();
                    return Some(
                        path.map(|(id, at)| (id.clone(), all[id][at].clone()))
                            .collect(),
                    );
                }
                next.push_back(need);
            }
        }
        None
    });
    from_each.min_by_key(Vec::len)
}

/// The tasks that wait for a point of `task` which only a flag gives. Its flag has to stay.
pub fn need_flag<'a, Id: Ord>(all: &'a BTreeMap<Id, Vec<Wait<Id>>>, task: &Id) -> Vec<&'a Id> {
    let needs = |wait: &Wait<Id>| {
        wait.on == *task && matches!(wait.until, Point::FlagSome | Point::FlagEveryone)
    };
    let found = all.iter().filter(|(_, waits)| waits.iter().any(needs));
    found.map(|(id, _)| id).collect()
}

/// What changed for the tasks that wait, because something was reached or undone. Each task is
/// named with the step it is at.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Turned<Id> {
    /// No other task holds these back any more.
    pub freed: Vec<(Id, Step)>,
    /// These are held back now and were not before.
    pub held: Vec<(Id, Step)>,
}

/// `at` is the step of a task, see [`Step::of`]. As in [`point::change`], a source that cannot be
/// read or can be read again turns nothing.
pub fn turned<Id: Ord + Clone>(
    all: &BTreeMap<Id, Vec<Wait<Id>>>,
    at: impl Fn(&Id) -> Option<Step>,
    before: impl Fn(&Id, Point) -> Reading,
    after: impl Fn(&Id, Point) -> Reading,
) -> Turned<Id> {
    let mut turned = Turned {
        freed: Vec::new(),
        held: Vec::new(),
    };
    for (id, waits) in all {
        let Some(step) = at(id) else { continue };
        let stood = |(_, reading): &(_, Reading)| reading.stood();
        let was_free = holding(waits, step, &before).iter().all(stood);
        let now = holding(waits, step, &after);
        if !was_free && now.is_empty() {
            turned.freed.push((id.clone(), step));
        } else if was_free && !now.iter().all(stood) {
            turned.held.push((id.clone(), step));
        }
    }
    turned
}

/// What a waiting step says. `step` is its name and `title` gives the title of a task. `None` if
/// nothing holds it.
pub fn sentence<'a, Id: PartialEq>(
    step: &str,
    holding: &[(&Wait<Id>, Reading)],
    title: impl Fn(&Id) -> &'a str,
) -> Option<String> {
    let unseen = |reading| matches!(reading, Reading::Unknown | Reading::Unread);
    let until = clause(holding, &title, |_| true)?;
    let mut text = format!("{step} waits until {until}.");
    if let Some(unseen) = clause(holding, &title, unseen) {
        text += &format!(" Orchard cannot see whether {unseen}. Say so once it is true.");
    }
    let mut never: Vec<(&Id, &str)> = Vec::new();
    for (wait, reading) in holding {
        let why = match reading {
            Reading::Dropped => "was dropped",
            Reading::NoFlag => "has no flag",
            Reading::Reached | Reading::Unread | Reading::NotYet | Reading::Unknown => continue,
        };
        if !never.contains(&(&wait.on, why)) {
            never.push((&wait.on, why));
        }
    }
    for (id, why) in &never {
        text += &format!(" “{}” {why}, so that will not happen.", title(id));
    }
    if !never.is_empty() {
        text += &format!(" Choose what {step} waits for instead.");
    }
    Some(text)
}

/// Such as “A” and “B” are merged. Of two points of one task it names the later one.
fn clause<'a, Id: PartialEq>(
    holding: &[(&Wait<Id>, Reading)],
    title: &impl Fn(&Id) -> &'a str,
    which: impl Fn(Reading) -> bool,
) -> Option<String> {
    let mut points: BTreeMap<Point, Vec<&Id>> = BTreeMap::new();
    let last = |wait: &Wait<Id>| {
        let mut others = holding.iter().filter(|(other, _)| other.on == wait.on);
        others.all(|(other, _)| other.until <= wait.until)
    };
    for (wait, reading) in holding {
        if !last(wait) || !which(*reading) {
            continue;
        }
        let tasks = points.entry(wait.until).or_default();
        if !tasks.contains(&&wait.on) {
            tasks.push(&wait.on);
        }
    }
    let parts = points.iter().map(|(point, tasks)| {
        let names: Vec<_> = tasks.iter().map(|id| title(id)).collect();
        let (who, are, reached) = in_words(*point, &names);
        format!("{who} {are} {reached}")
    });
    let parts: Vec<_> = parts.collect();
    (!parts.is_empty()).then(|| and(&parts))
}

/// Such as “A” and “B”, are, merged.
fn in_words(point: Point, titles: &[&str]) -> (String, &'static str, &'static str) {
    let quoted: Vec<_> = titles.iter().map(|title| format!("“{title}”")).collect();
    let names = and(&quoted);
    let (are, s) = if titles.len() > 1 {
        ("are", "s")
    } else {
        ("is", "")
    };
    let (who, reached) = match point {
        Point::DesignApproved => (format!("the design{s} of {names}"), "approved"),
        Point::Accepted => (names, "accepted"),
        Point::Merged => (names, "merged"),
        Point::FlagSome => (format!("the flag{s} of {names}"), "on for some people"),
        Point::FlagEveryone => (format!("the flag{s} of {names}"), "on for everyone"),
        Point::Done => (names, "done"),
    };
    (who, are, reached)
}

/// A step of another task that [`turned`] named, for [`news`].
#[derive(Clone, Copy, Debug)]
pub struct Affected<'a> {
    pub step: &'a str,
    pub title: &'a str,
    /// It runs or left something to decide, so it goes on. See [`crate::phase::went_ahead`].
    pub begun: bool,
}

/// What is said when a task reached a point, with the steps this freed, or when that was undone,
/// with the steps that are held back now.
pub fn news(title: &str, point: Point, reached: bool, steps: &[Affected<'_>]) -> String {
    let (who, are, state) = in_words(point, &[title]);
    let who = who.replacen("the ", "The ", usize::from(who.starts_with("the ")));
    let named = |begun: Option<bool>| {
        let which = steps
            .iter()
            .filter(|s| begun.is_none_or(|begun| s.begun == begun));
        let names: Vec<_> = which
            .map(|s| format!("{} of “{}”", s.step, s.title))
            .collect();
        (and(&names), names.len())
    };
    if reached {
        return match named(None) {
            (_, 0) => format!("{who} {are} {state}."),
            (freed, _) => format!("{who} {are} {state}. That frees {freed}."),
        };
    }
    let mut text = format!("{who} {are} not {state} any more.");
    text += &match named(Some(false)) {
        (_, 0) => String::new(),
        (held, 1) => format!(" {held} waits again."),
        (held, _) => format!(" {held} wait again."),
    };
    text += &match named(Some(true)) {
        (_, 0) => String::new(),
        (ahead, 1) => format!(" {ahead} has begun and goes on."),
        (ahead, _) => format!(" {ahead} have begun and go on."),
    };
    text
}

fn and(parts: &[String]) -> String {
    match parts {
        [] => String::new(),
        [one] => one.clone(),
        [first @ .., last] => format!("{} and {last}", first.join(", ")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{point::Task, random::Random};

    type Waits = Vec<Wait<usize>>;

    const POINTS: [Point; 6] = [
        Point::DesignApproved,
        Point::Accepted,
        Point::Merged,
        Point::FlagSome,
        Point::FlagEveryone,
        Point::Done,
    ];
    const STEPS: [Step; 5] = [
        Step::Designing,
        Step::Phase(1),
        Step::Phase(2),
        Step::Phase(3),
        Step::Merging,
    ];
    const FLAGGED: Other = Other { has_flag: true };

    fn wait(step: Step, on: usize, until: Point) -> Wait<usize> {
        Wait { step, on, until }
    }

    fn some_waits(random: &mut Random, tasks: usize, most: usize) -> Waits {
        let count = random.below(most + 1);
        let mut one = || {
            wait(
                random.one_of(&STEPS),
                random.below(tasks),
                random.one_of(&POINTS),
            )
        };
        (0..count).map(|_| one()).collect()
    }

    /// How far a task is, as the number of points it reached.
    fn reads(reached: &[usize]) -> impl Fn(&usize, Point) -> Reading {
        |id, point| {
            if (point as usize) < reached[*id] {
                Reading::Reached
            } else {
                Reading::NotYet
            }
        }
    }

    /// Lets every task go on as long as anything can. True if all of them get to the end.
    fn everybody_finishes(all: &BTreeMap<usize, Waits>, tasks: usize) -> bool {
        // What a task takes and reaches, in order. `Err` is a step and `Ok` a point.
        let line = [
            Err(Step::Designing),
            Ok(Point::DesignApproved),
            Err(Step::Phase(1)),
            Err(Step::Phase(2)),
            Err(Step::Phase(3)),
            Ok(Point::Accepted),
            Err(Step::Merging),
            Ok(Point::Merged),
            Ok(Point::FlagSome),
            Ok(Point::FlagEveryone),
            Ok(Point::Done),
        ];
        let mut at = vec![0; tasks];
        loop {
            let has = |id: usize, point| line[..at[id]].contains(&Ok(point));
            let free = |id: usize, step: Step| {
                let own = all.get(&id).into_iter().flatten();
                own.filter(|w| w.step == step).all(|w| has(w.on, w.until))
            };
            let next = (0..tasks).find(|id| match line.get(at[*id]) {
                None => false,
                Some(Ok(_)) => true,
                Some(Err(step)) => free(*id, *step),
            });
            match next {
                Some(id) => at[id] += 1,
                None => return at.iter().all(|at| *at == line.len()),
            }
        }
    }

    /// Lists change one after the other, as in real use. A change is refused exactly if somebody
    /// could then never finish.
    #[test]
    fn a_list_is_refused_as_a_circle_exactly_if_somebody_would_wait_for_ever() {
        const TASKS: usize = 5;
        let (mut circles, mut kept) = (0, 0);
        for seed in 1..=1500 {
            let mut random = Random::new(seed);
            let mut all: BTreeMap<usize, Waits> = BTreeMap::new();
            for _ in 0..12 {
                let task = random.below(TASKS);
                let next = some_waits(&mut random, TASKS, 3);
                let answer = check(&task, 3, &next, &all, |_| Some(FLAGGED));
                let mut then = all.clone();
                then.insert(task, next);
                match answer {
                    Ok(()) => {
                        assert!(everybody_finishes(&then, TASKS), "seed {seed}: {then:?}");
                        all = then;
                        kept += 1;
                    }
                    Err(Refused::Circle(path)) => {
                        assert!(!everybody_finishes(&then, TASKS), "seed {seed}: {then:?}");
                        assert_eq!(path[0].0, task, "seed {seed}");
                        for (place, (id, wait)) in path.iter().enumerate() {
                            let (on, needed) = &path[(place + 1) % path.len()];
                            assert!(then[id].contains(wait), "seed {seed}: {path:?}");
                            assert_eq!(wait.on, *on, "seed {seed}: {path:?}");
                            assert!(needed.step.leads_to(wait.until), "seed {seed}: {path:?}");
                        }
                        circles += 1;
                    }
                    Err(Refused::Itself | Refused::Repeated(_)) => {}
                    Err(other) => panic!("seed {seed}: {other:?}"),
                }
            }
        }
        assert!(
            circles > 500 && kept > 500,
            "{circles} circles, {kept} kept"
        );
    }

    /// Both directions: a list that is not looser never lets a step start earlier, and one that is
    /// looser does so in at least one situation.
    #[test]
    fn looser_means_that_some_step_could_start_earlier() {
        const TASKS: usize = 3;
        let (mut looser, mut stricter) = (0, 0);
        for seed in 1..=4000 {
            let mut random = Random::new(seed);
            let now = some_waits(&mut random, TASKS, 3);
            let mut next = now.clone();
            for _ in 0..=random.below(2) {
                match random.below(3) {
                    0 => next.extend(some_waits(&mut random, TASKS, 1)),
                    1 if !next.is_empty() => {
                        next.remove(random.below(next.len()));
                    }
                    _ if !next.is_empty() => {
                        let at = random.below(next.len());
                        next[at].until = random.one_of(&POINTS);
                        next[at].step = random.one_of(&STEPS);
                    }
                    _ => {}
                }
            }
            // Every state that the three tasks can be in.
            let mut earlier = false;
            for state in 0..7 * 7 * 7 {
                let reached = [state % 7, state / 7 % 7, state / 49];
                let reads = reads(&reached);
                for step in STEPS {
                    let starts = |waits| holding(waits, step, &reads).is_empty();
                    earlier |= starts(&next) && !starts(&now);
                }
            }
            assert_eq!(
                is_looser(&now, &next),
                earlier,
                "seed {seed}: {now:?} {next:?}"
            );
            if earlier { looser += 1 } else { stricter += 1 }
        }
        assert!(looser > 500 && stricter > 500, "{looser} and {stricter}");
    }

    #[test]
    fn a_task_that_cannot_be_found_holds_back() {
        let waits = [Wait::on(7)];
        let nobody = |_: &usize, _| Reading::Unknown;
        assert_eq!(holding(&waits, FIRST, nobody).len(), 1);
        for reading in [Reading::NotYet, Reading::Dropped, Reading::NoFlag] {
            assert_eq!(
                holding(&waits, FIRST, |_, _| reading).len(),
                1,
                "{reading:?}"
            );
        }
        assert!(holding(&waits, FIRST, |_, _| Reading::Reached).is_empty());
    }

    #[test]
    fn a_list_that_cannot_work_is_refused() {
        let plain = Other { has_flag: false };
        let find = |id: &usize| (*id < 3).then_some(plain);
        let ask = |next: &[Wait<usize>]| check(&0, 3, next, &BTreeMap::new(), find);
        assert_eq!(ask(&[Wait::on(1), Wait::on(2)]), Ok(()));
        assert_eq!(ask(&[Wait::on(0)]), Err(Refused::Itself));
        // Its own earlier step is no reason to wait either.
        let own = wait(Step::Merging, 0, Point::DesignApproved);
        assert_eq!(ask(&[own]), Err(Refused::Itself));
        assert_eq!(ask(&[Wait::on(3)]), Err(Refused::NoSuchTask(3)));
        for phase in [0, 4] {
            let unknown = wait(Step::Phase(phase), 1, Point::Merged);
            assert_eq!(ask(&[unknown]), Err(Refused::NoSuchPhase(phase)));
        }
        for until in [Point::FlagSome, Point::FlagEveryone] {
            assert_eq!(ask(&[wait(FIRST, 1, until)]), Err(Refused::NoFlag(1)));
        }
        let weaker = wait(Step::Phase(2), 1, Point::Accepted);
        let both = [Wait::on(1), weaker.clone()];
        assert_eq!(ask(&both), Err(Refused::Repeated(weaker)));
        let later = wait(Step::Merging, 1, Point::Done);
        assert_eq!(ask(&[Wait::on(1), later]), Ok(()), "merging waits for more");
        let twice = [Wait::on(1), Wait::on(1)];
        assert_eq!(ask(&twice), Err(Refused::Repeated(Wait::on(1))));
    }

    #[test]
    fn the_shortest_circle_is_named() {
        let all = BTreeMap::from([
            (1, vec![Wait::on(2)]),
            (2, vec![Wait::on(0)]),
            (3, vec![Wait::on(0)]),
        ]);
        for next in [[Wait::on(1), Wait::on(3)], [Wait::on(3), Wait::on(1)]] {
            let refused = check(&0, 3, &next, &all, |_| Some(FLAGGED));
            let short = vec![(0, Wait::on(3)), (3, Wait::on(0))];
            assert_eq!(refused, Err(Refused::Circle(short)));
        }
    }

    #[test]
    fn a_flag_that_somebody_waits_for_is_needed() {
        let all = BTreeMap::from([
            (0, vec![wait(FIRST, 9, Point::FlagSome)]),
            (1, vec![wait(FIRST, 9, Point::Done)]),
            (2, vec![wait(FIRST, 8, Point::FlagEveryone)]),
            (
                3,
                vec![Wait::on(8), wait(Step::Merging, 9, Point::FlagEveryone)],
            ),
        ]);
        assert_eq!(need_flag(&all, &9), [&0, &3]);
        assert!(need_flag(&all, &0).is_empty());
    }

    #[test]
    fn it_says_what_is_freed_and_what_waits_again() {
        let all = BTreeMap::from([
            (1, vec![Wait::on(0)]),
            (2, vec![Wait::on(0), Wait::on(1)]),
            (
                3,
                vec![
                    wait(FIRST, 0, Point::Accepted),
                    wait(Step::Merging, 0, Point::Merged),
                ],
            ),
            (4, vec![Wait::on(1)]),
        ]);
        let (accepted, merged) = ([2, 0, 0, 0, 0], [3, 0, 0, 0, 0]);
        let at = |id: &usize| [FIRST, FIRST, Step::Merging, FIRST].get(id - 1).copied();
        let now = turned(&all, at, reads(&accepted), reads(&merged));
        let freed = [(1, FIRST), (3, Step::Merging)];
        assert_eq!(now.freed, freed, "2 still waits for 1");
        assert!(now.held.is_empty());
        let undone = turned(&all, at, reads(&merged), reads(&accepted));
        assert_eq!(undone.held, freed);
        assert!(undone.freed.is_empty());
        // One that is at no step is not named, whatever it waited for.
        let nobody = turned(&all, |_| None, reads(&accepted), reads(&merged));
        assert!(nobody.freed.is_empty());
        for seed in 1..=300 {
            let mut random = Random::new(seed);
            let all: BTreeMap<usize, Waits> = (0..4)
                .map(|id| (id, some_waits(&mut random, 4, 3)))
                .collect();
            let mut state = || (0..4).map(|_| random.below(7)).collect::<Vec<_>>();
            let (one, other) = (state(), state());
            let steps = [0; 4].map(|_| random.one_of(&STEPS));
            let at = |id: &usize| Some(steps[*id]);
            let there = turned(&all, at, reads(&one), reads(&other));
            let back = turned(&all, at, reads(&other), reads(&one));
            assert_eq!(
                (there.freed, there.held),
                (back.held, back.freed),
                "seed {seed}"
            );
        }
    }

    /// Two waits hold one step: every pair of readings before and after.
    #[test]
    fn only_a_changed_answer_turns_a_step() {
        const ALL: [Reading; 6] = [
            Reading::Reached,
            Reading::Unread,
            Reading::NotYet,
            Reading::Unknown,
            Reading::Dropped,
            Reading::NoFlag,
        ];
        let all = BTreeMap::from([(2, vec![Wait::on(0), Wait::on(1)])]);
        for one in ALL {
            for other in ALL {
                for then in [Reading::Reached, Reading::Unread] {
                    let (before, after) = ([one, other], [one, then]);
                    let now = turned(&all, |_| Some(FIRST), |t, _| before[*t], |t, _| after[*t]);
                    let free = after == [Reading::Reached; 2];
                    let freed = free && !(one.stood() && other.stood());
                    assert_eq!(!now.freed.is_empty(), freed, "{before:?} {after:?}");
                    assert!(now.held.is_empty(), "{before:?} {after:?}");
                    let back = turned(&all, |_| Some(FIRST), |t, _| after[*t], |t, _| before[*t]);
                    let held = one.stood() && !other.stood();
                    assert_eq!(!back.held.is_empty(), held, "{after:?} {before:?}");
                }
            }
        }
    }

    #[test]
    fn a_task_is_at_its_first_step_that_is_not_finished() {
        let merged = |fresh| {
            [point::Word {
                source: point::Source::Repository,
                point: Point::Merged,
                reached: true,
                result: "r1",
                flag: None,
                at: 1,
                fresh,
            }]
        };
        let new = Task::default();
        assert_eq!(Step::of(&new, 0), Some(Step::Designing));
        let approved = Task {
            approved: true,
            ..new
        };
        assert_eq!(Step::of(&approved, 0), Some(FIRST));
        assert_eq!(Step::of(&approved, 1), Some(Step::Phase(2)));
        let accepted = Task {
            result: Some("r1"),
            flag: Some("new"),
            ..approved
        };
        assert_eq!(Step::of(&accepted, 3), Some(Step::Merging));
        for fresh in [true, false] {
            let words = merged(fresh);
            let merged = Task {
                words: &words,
                ..accepted
            };
            assert_eq!(Step::of(&merged, 3), None, "its flag is no step");
        }
        for task in [new, approved, accepted] {
            let dropped = Task {
                dropped: true,
                ..task
            };
            assert_eq!(Step::of(&dropped, 0), None);
        }
    }

    #[test]
    fn two_tasks_in_the_news_read_well() {
        let step = |title, begun| Affected {
            step: "Verify",
            title,
            begun,
        };
        let all = [
            step("A", false),
            step("B", true),
            step("C", false),
            step("D", true),
        ];
        assert_eq!(
            news("X", Point::DesignApproved, false, &all),
            "The design of “X” is not approved any more. Verify of “A” and Verify of “C” wait again. \
            Verify of “B” and Verify of “D” have begun and go on."
        );
        // A title is never changed, also if it begins like the sentence.
        assert_eq!(
            news("the end", Point::Done, true, &[]),
            "“the end” is done."
        );
    }

    #[test]
    fn three_tasks_and_one_that_is_named_twice_read_well() {
        let waits = [
            Wait::on(1),
            Wait::on(2),
            Wait::on(3),
            wait(Step::Merging, 1, Point::Merged),
        ];
        let title = |id: &usize| ["", "A", "B", "A"][*id];
        let says = |reading| {
            let held = holding(&waits, Step::Merging, |_, _| reading);
            sentence("Merging", &held, title)
        };
        let not_yet = "Merging waits until “A”, “B” and “A” are merged.";
        assert_eq!(says(Reading::NotYet).unwrap(), not_yet);
        let dropped = says(Reading::Dropped).unwrap();
        assert_eq!(dropped.matches("was dropped").count(), 3, "{dropped}");
        assert_eq!(says(Reading::Reached), None);
        // The later point is named, but what is wrong with the earlier one is said too.
        let engine = [
            wait(FIRST, 1, Point::FlagSome),
            wait(Step::Merging, 1, Point::Done),
        ];
        let held = holding(&engine, Step::Merging, |_, until| match until {
            Point::FlagSome => Reading::NoFlag,
            _ => Reading::NotYet,
        });
        let says = sentence("Merging", &held, title).unwrap();
        assert!(says.starts_with("Merging waits until “A” is done. “A” has no flag"));
    }

    /// The whole way: what is known about a task decides whether another one starts.
    #[test]
    fn nothing_starts_on_what_nobody_knows() {
        let task = Task {
            approved: true,
            result: Some("r1"),
            ..Task::default()
        };
        let held =
            |task: Task<'_>| !holding(&[Wait::on(0)], FIRST, |_, p| task.reads(p)).is_empty();
        assert!(held(task));
        assert!(held(Task::default()));
    }
}
