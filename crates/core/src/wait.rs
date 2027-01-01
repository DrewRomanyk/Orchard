//! See decision 009. This says whether another task holds a step back, also designing and merging,
//! which are no phases. [`crate::phase`] says when a phase starts.

use std::collections::{BTreeMap, VecDeque};

use crate::point::{self, News, Point, Reading};

/// In the order in which a task takes them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Step {
    /// Until it is approved.
    Designing,
    /// Counted from 1.
    Phase(u32),
    Merging,
}

/// Building, unless something else is said.
pub const FIRST: Step = Step::Phase(1);

impl Step {
    /// The first step that is not finished. A task that is merged or dropped is at none. `next` is the
    /// first phase without an accepted result, and counts only while the task has none either.
    pub fn of(task: &point::Task<'_>, next: u32) -> Option<Self> {
        if task.dropped
            || task.stands(Point::Merged)
            || task.followed == Some(true)
            || task.followed.is_some() && task.result.is_some()
        {
            None
        } else if !task.approved {
            Some(Self::Designing)
        } else if task.result.is_none() {
            Some(Self::Phase(next))
        } else {
            Some(Self::Merging)
        }
    }

    /// `designs`: how many of the first phases do that. The approval comes after them, unless the owner
    /// writes a design by hand, and nothing may wait for that.
    fn leads_to(self, point: Point, designs: u32) -> bool {
        match self {
            Self::Designing => true,
            Self::Phase(number) if number <= designs => true,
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
    fn covers(&self, other: &Self, followed: bool) -> bool {
        // An ending of a followed review proves neither acceptance nor a merge.
        let independent = followed
            && self.until == Point::Done
            && matches!(other.until, Point::Accepted | Point::Merged);
        self.on == other.on && self.step <= other.step && self.until >= other.until && !independent
    }
}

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

/// With whether the owner set it by hand.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Listed<Id> {
    pub wait: Wait<Id>,
    pub by_owner: bool,
}

/// As the task's plan names it, with whether the owner set it by hand.
#[derive(Clone, Copy, Debug, Default)]
pub struct Flag<'a> {
    pub name: Option<&'a str>,
    pub by_owner: bool,
}

pub fn is_looser<Id: PartialEq>(
    now: &[Wait<Id>],
    next: &[Wait<Id>],
    follows: impl Fn(&Id) -> bool,
) -> bool {
    let kept = |old: &Wait<Id>| {
        let followed = follows(&old.on);
        next.iter().any(|new| new.covers(old, followed))
    };
    !now.iter().all(kept)
}

/// If not, the old one stays and the owner is asked.
///
/// Until the owner approved the plan once, only what they set themselves binds the Lead. A task
/// that loses its flag is done earlier, and what was said about one flag proves nothing about
/// another.
pub fn lead_may_set<Id: PartialEq + Clone>(
    approved: bool,
    (flag, now): (Flag<'_>, &[Listed<Id>]),
    (next_flag, next): (Option<&str>, &[Wait<Id>]),
    follows: impl Fn(&Id) -> bool,
) -> bool {
    let bound = now.iter().filter(|listed| approved || listed.by_owner);
    let bound: Vec<_> = bound.map(|listed| listed.wait.clone()).collect();
    let free = flag.name.is_none() || !(approved || flag.by_owner);
    (free || flag.name == next_flag) && !is_looser(&bound, next, follows)
}

/// What a new list needs to know about another task.
#[derive(Clone, Copy, Debug)]
pub struct Other {
    pub has_flag: bool,
    pub followed: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refused<Id> {
    Itself,
    NoSuchTask(Id),
    NoSuchPhase(u32),
    NoFlag(Id),
    /// Another wait in the list holds back the same for at least as long.
    Repeated(Wait<Id>),
    /// Each wait with the task that has it. The first one waits for the task of the second one and
    /// so on, and the last one for the task of the first.
    Circle(Vec<(Id, Wait<Id>)>),
}

/// `all` are the lists of every task, before this change. `designs` says how many of the first phases
/// of a task design.
pub fn check<Id: Ord + Clone>(
    task: &Id,
    phases: u32,
    next: &[Wait<Id>],
    all: &BTreeMap<Id, Vec<Wait<Id>>>,
    designs: impl Fn(&Id) -> u32,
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
        if others.any(|(at, candidate)| at != place && candidate.covers(wait, other.followed)) {
            return Err(Refused::Repeated(wait.clone()));
        }
    }
    let mut all = all.clone();
    all.insert(task.clone(), next.to_vec());
    circle(&all, task, designs).map_or(Ok(()), |circle| Err(Refused::Circle(circle)))
}

/// Why `task` cannot wait for some of the `others`, each until its point and from `step` on, besides
/// what it waits for `now`. Whichever is not in the answer is possible.
pub fn cannot_wait<Id: Ord + Clone>(
    task: &Id,
    phases: u32,
    step: Step,
    all: &BTreeMap<Id, Vec<Wait<Id>>>,
    designs: impl Fn(&Id) -> u32,
    others: impl IntoIterator<Item = (Id, Point)>,
    follows: impl Fn(&Id) -> bool,
) -> Vec<(Id, Refused<Id>)> {
    let now = all.get(task).cloned().unwrap_or_default();
    let refused = others.into_iter().filter_map(|(on, until)| {
        let mut next = now.clone();
        next.push(Wait {
            step,
            on: on.clone(),
            until,
        });
        // No wait of this asks for a flag, and whoever asks knows the tasks.
        let why = check(task, phases, &next, all, &designs, |id| {
            Some(Other {
                has_flag: true,
                followed: follows(id),
            })
        })
        .err()?;
        Some((on, why))
    });
    refused.collect()
}

/// The shortest one that a wait of `task` closes.
///
/// One wait needs another if the point it waits for lies behind a step that itself waits. So two
/// tasks may well wait for each other, as long as no step waits for what comes after it. What is
/// reached by now does not matter, because it can be undone.
fn circle<Id: Ord + Clone>(
    all: &BTreeMap<Id, Vec<Wait<Id>>>,
    task: &Id,
    designs: impl Fn(&Id) -> u32,
) -> Option<Vec<(Id, Wait<Id>)>> {
    type Place<'a, Id> = (&'a Id, usize);
    let designs = &designs;
    let needs = |(task, at): Place<'_, Id>| {
        let wait = &all[task][at];
        let found = all.get_key_value(&wait.on);
        found.into_iter().flat_map(move |(on, waits)| {
            let before = waits.iter().enumerate();
            let designs = designs(on);
            before
                .filter(move |(_, other)| other.step.leads_to(wait.until, designs))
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

/// The tasks that wait for a point of `task` which only a flag gives.
pub fn need_flag<'a, Id: Ord>(all: &'a BTreeMap<Id, Vec<Wait<Id>>>, task: &Id) -> Vec<&'a Id> {
    let needs = |wait: &Wait<Id>| {
        wait.on == *task && matches!(wait.until, Point::FlagSome | Point::FlagEveryone)
    };
    let found = all.iter().filter(|(_, waits)| waits.iter().any(needs));
    found.map(|(id, _)| id).collect()
}

/// Whether it is news that the step a task is `at` is free or waits again, see [`Step::of`].
/// `free` is what was said last. For another step or another list it is what is true then.
///
/// A source that cannot be read keeps a step from starting, but that is no news.
pub fn turned<'a, Id: 'a>(
    waits: &[Wait<Id>],
    at: Option<Step>,
    free: bool,
    find: impl Fn(&Id) -> Option<point::Task<'a>>,
) -> Option<bool> {
    let step = at?;
    let reads = |id: &Id, point| find(id).map_or(Reading::Unknown, |task| task.reads(point));
    let holding = holding(waits, step, reads);
    if !free {
        return holding.is_empty().then_some(true);
    }
    let undone = |(wait, _): &(&Wait<Id>, _)| find(&wait.on).is_some_and(|t| !t.stands(wait.until));
    holding.iter().any(undone).then_some(false)
}

/// The step of a task `at` some step that waits for something which `on` will not bring any more,
/// now that it was dropped. The task is at that step or comes to it.
pub fn in_vain<Id: PartialEq>(
    waits: &[Wait<Id>],
    at: Option<Step>,
    (on, task): (&Id, &point::Task<'_>),
) -> Option<Step> {
    let never = |wait: &&Wait<Id>| wait.on == *on && task.reads(wait.until) == Reading::Dropped;
    let steps = waits.iter().filter(never).map(|wait| wait.step);
    Some(steps.min()?.max(at?))
}

/// How the pull request that Orchard sent for a task stood at the last look. It has exactly the
/// accepted result, so GitHub says for certain that this one is merged.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sent {
    Open,
    /// The base branch does not show it yet, and nothing starts before that.
    Merged,
}

/// What a waiting step says. `step` is its name and `title` gives the title of a task. `sent` is what
/// a wait for a merge can go by until the base branch has it. `None` if nothing holds it.
pub fn sentence<'a, Id: PartialEq>(
    step: &str,
    holding: &[(&Wait<Id>, Reading)],
    sent: impl Fn(&Wait<Id>) -> Option<Sent>,
    title: impl Fn(&Id) -> &'a str,
) -> Option<String> {
    let until = clause(holding, &title, |wait, _| Some(wait.until))?;
    let mut text = format!("{step} waits until {until}.");
    let unknown = |knows: Option<Sent>| {
        clause(holding, &title, |wait, reading| {
            let of = reading == Reading::Unknown && sent(wait) == knows;
            of.then_some(knows.map_or(wait.until, |_| Point::Merged))
        })
    };
    if let Some(merged) = unknown(Some(Sent::Merged)) {
        text += &format!(
            " GitHub says that {merged}. Orchard looks for that in the base branch once a minute."
        );
    }
    if let Some(asked) = unknown(Some(Sent::Open)) {
        text += &format!(" Orchard asks GitHub once a minute whether {asked}.");
    }
    if let Some(unseen) = unknown(None) {
        text += &format!(" Orchard cannot see whether {unseen}. Say so once it is true.");
    }
    let mut never: Vec<(&Id, &str)> = Vec::new();
    for (wait, reading) in holding {
        let why = match reading {
            Reading::Dropped => "was dropped",
            Reading::NoFlag => "has no flag",
            Reading::Reached | Reading::NotYet | Reading::Unknown => continue,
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

/// When a step starts by itself. `after` is the phase before it, if that is not accepted yet.
/// Such as: Implement starts by itself with Codex once “A” is merged. `later` are the phases after
/// it that the owner approved too.
pub fn starts<'a, Id: PartialEq>(
    step: &str,
    account: &str,
    after: Option<&str>,
    holding: &[(&Wait<Id>, Reading)],
    later: &[&str],
    title: impl Fn(&Id) -> &'a str,
) -> String {
    let after = after.map(|phase| format!("{phase} is accepted"));
    let parts = after
        .into_iter()
        .chain(clause(holding, &title, |wait, _| Some(wait.until)));
    let parts: Vec<_> = parts.collect();
    let once = match parts.is_empty() {
        true => String::new(),
        false => format!(" once {}", and(&parts)),
    };
    let then = match later {
        [] => String::new(),
        [one] => format!(" Then {one} does too, as soon as it can."),
        more => {
            let more: Vec<_> = more.iter().map(|&one| one.to_owned()).collect();
            format!(" Then {} do too, each as soon as it can.", and(&more))
        }
    };
    format!("{step} starts by itself with {account}{once}.{then}")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StartsFrom<'a> {
    /// By its name.
    Branch(&'a str),
    /// Of the phase before it, by its name.
    Phase(&'a str),
    Save,
    /// Where the base branch was when its first worker began, because nothing was saved since.
    Beginning,
}

/// By the titles of their tasks. A merge brings its code only to the base branch.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Without<'a> {
    /// The base branch has the merge, and the start does not.
    pub missing: Vec<&'a str>,
    /// Nobody can tell. That is so if somebody said that it is merged and no branch shows it, as
    /// after a squash, or if the history is cut off.
    pub unknown: Vec<&'a str>,
    /// Nobody can tell about these either, but the owner started an earlier step that this one
    /// builds on with that on screen. So nobody asks them again.
    pub answered: Vec<&'a str>,
}

impl Without<'_> {
    /// `None` if the start has them all.
    pub fn says(&self, step: &str, from: StartsFrom<'_>) -> Option<String> {
        let starts = match from {
            StartsFrom::Branch(name) => format!("{step} starts from {name}"),
            StartsFrom::Phase(name) => format!("{step} starts from the work of {name}"),
            StartsFrom::Save => format!("{step} goes on from its last save"),
            StartsFrom::Beginning => format!("{step} goes on from where it began"),
        };
        let mut parts = Vec::new();
        if !self.missing.is_empty() {
            let (names, are, merged) = in_words(Point::Merged, &self.missing);
            let them = if self.missing.len() > 1 { "them" } else { "it" };
            parts.push(format!(
                "{names} {are} {merged}, but {starts}, which does not have {them} yet."
            ));
        }
        let unknown = [&*self.unknown, &self.answered].concat();
        if !unknown.is_empty() {
            let (names, are, _) = in_words(Point::Merged, &unknown);
            parts.push(match parts.is_empty() {
                true => format!("{starts}, and Orchard cannot see whether {names} {are} in it."),
                false => format!("Orchard cannot see whether {names} {are} in it."),
            });
        }
        (!parts.is_empty()).then(|| parts.join(" "))
    }

    /// Waiting for a merge means that its code is needed, wherever the step starts.
    pub fn needs_owner(&self) -> bool {
        !self.missing.is_empty() || !self.unknown.is_empty()
    }
}

/// Such as “A” and “B” are merged. Of two points of one task it names the later one. `names` leaves
/// some out, and says what to call the point of the others.
fn clause<'a, Id: PartialEq>(
    holding: &[(&Wait<Id>, Reading)],
    title: &impl Fn(&Id) -> &'a str,
    names: impl Fn(&Wait<Id>, Reading) -> Option<Point>,
) -> Option<String> {
    let mut points: BTreeMap<Point, Vec<&Id>> = BTreeMap::new();
    let last = |wait: &Wait<Id>| {
        let mut others = holding.iter().filter(|(other, _)| other.on == wait.on);
        others.all(|(other, _)| other.until <= wait.until)
    };
    for (wait, reading) in holding {
        let Some(point) = names(wait, *reading).filter(|_| last(wait)) else {
            continue;
        };
        let tasks = points.entry(point).or_default();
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
        // Neither word fits every task, because an agent designs in some of them.
        Point::DesignApproved => (names, "approved"),
        Point::Accepted => (names, "accepted"),
        Point::Merged => (names, "merged"),
        Point::FlagSome => (format!("the flag{s} of {names}"), "on for some people"),
        Point::FlagEveryone => (format!("the flag{s} of {names}"), "on for everyone"),
        Point::Done => (names, "done"),
    };
    (who, are, reached)
}

/// As [`turned`] named it, for [`news`].
#[derive(Clone, Copy, Debug)]
pub struct Affected<'a> {
    pub step: &'a str,
    pub title: &'a str,
    /// False if it waits again.
    pub free: bool,
    /// It runs or left something to decide, so it goes on. See [`crate::phase::went_ahead`].
    pub begun: bool,
}

#[derive(Clone, Copy, Debug)]
pub struct About<'a> {
    pub title: &'a str,
    pub news: News,
    pub without: &'a [&'a str],
}

/// What is said with [`point::Task::news`] about a task, and with the steps that turned.
/// Steps can also turn without such news, when a source can be read again or a flag is new.
///
/// `never` is only for the change that drops the task `about`: each step that [`in_vain`] names, by
/// its name and the title of its task. That is news also if nothing else is.
pub fn news(about: Option<About<'_>>, steps: &[Affected<'_>], never: &[(&str, &str)]) -> String {
    let named = |which: fn(&Affected<'_>) -> bool| {
        let which = steps.iter().filter(|step| which(step));
        let names: Vec<_> = which
            .map(|s| format!("{} of “{}”", s.step, s.title))
            .collect();
        (and(&names), names.len())
    };
    let reached = about.is_some_and(|about| about.news.reads == Reading::Reached);
    let mut parts = Vec::new();
    if let Some(About {
        title,
        news,
        without,
    }) = about
    {
        let (who, are, state) = in_words(news.point, &[title]);
        let who = who.replacen("the ", "The ", usize::from(who.starts_with("the ")));
        parts.push(match news.reads {
            Reading::Reached if news.point == Point::Accepted => {
                format!("{who} {are} {}.", accepted(without))
            }
            Reading::Reached => format!("{who} {are} {state}."),
            Reading::Dropped => format!("“{title}” was dropped."),
            _ => format!("{who} {are} not {state} any more."),
        });
    }
    match named(|step| step.free) {
        (_, 0) => {}
        (freed, _) if reached => parts.push(format!("That frees {freed}.")),
        (freed, _) => parts.push(format!("Nothing holds {freed} back any more.")),
    }
    match named(|step| !step.free && !step.begun) {
        (_, 0) => {}
        (held, 1) => parts.push(format!("{held} waits again.")),
        (held, _) => parts.push(format!("{held} wait again.")),
    }
    match named(|step| !step.free && step.begun) {
        (_, 0) => {}
        (ahead, 1) => parts.push(format!("{ahead} has begun and goes on.")),
        (ahead, _) => parts.push(format!("{ahead} have begun and go on.")),
    }
    if !never.is_empty() {
        let names = never
            .iter()
            .map(|(step, title)| format!("{step} of “{title}”"));
        let names: Vec<_> = names.collect();
        let (names, wait) = (and(&names), if never.len() > 1 { "wait" } else { "waits" });
        parts.push(format!("Choose what {names} {wait} for instead."));
    }
    parts.join(" ")
}

/// Such as: accepted, without Verify and Review.
pub fn accepted(without: &[&str]) -> String {
    if without.is_empty() {
        return "accepted".into();
    }
    let names: Vec<_> = without.iter().map(|&name| name.to_owned()).collect();
    format!("accepted, without {}", and(&names))
}

pub(crate) fn and(parts: &[String]) -> String {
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
    const FLAGGED: Other = Other {
        has_flag: true,
        followed: false,
    };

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
    /// `designs` says how many of the first phases of each one design.
    fn everybody_finishes(all: &BTreeMap<usize, Waits>, designs: &[u32]) -> bool {
        let tasks = designs.len();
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
        let lines = designs.iter().map(|&designs| {
            let mut line = line;
            line[1..=1 + designs as usize].rotate_left(1);
            line
        });
        let lines: Vec<_> = lines.collect();
        let mut at = vec![0; tasks];
        loop {
            let has = |id: usize, point| lines[id][..at[id]].contains(&Ok(point));
            let free = |id: usize, step: Step| {
                let own = all.get(&id).into_iter().flatten();
                own.filter(|w| w.step == step).all(|w| has(w.on, w.until))
            };
            let next = (0..tasks).find(|id| match lines[*id].get(at[*id]) {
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

    #[test]
    fn a_start_without_a_merge_says_so_and_what_nobody_can_tell() {
        let all = Without::default();
        assert_eq!(all.says("Verify", StartsFrom::Save), None);
        assert!(!all.needs_owner());
        let one = Without {
            missing: vec!["Alarms"],
            ..Without::default()
        };
        assert_eq!(
            one.says("Verify", StartsFrom::Phase("Implement")).unwrap(),
            "“Alarms” is merged, but Verify starts from the work of Implement, which does not \
             have it yet."
        );
        assert!(one.needs_owner());
        let both = Without {
            missing: vec!["Alarms", "Bells"],
            unknown: vec!["Chimes"],
            ..Without::default()
        };
        assert_eq!(
            both.says("Verify", StartsFrom::Save).unwrap(),
            "“Alarms” and “Bells” are merged, but Verify goes on from its last save, which does \
             not have them yet. Orchard cannot see whether “Chimes” is in it."
        );
        let unknown = Without {
            unknown: vec!["Alarms", "Bells"],
            ..Without::default()
        };
        let says = "Implement starts from main, and Orchard cannot see whether “Alarms” and \
                    “Bells” are in it.";
        let main = StartsFrom::Branch("main");
        assert_eq!(unknown.says("Implement", main).unwrap(), says);
        assert!(unknown.needs_owner(), "also at the base branch");
        let answered = Without {
            answered: vec!["Alarms", "Bells"],
            ..Without::default()
        };
        assert_eq!(answered.says("Implement", main).unwrap(), says);
        assert!(!answered.needs_owner(), "one answer is enough");
    }

    #[test]
    fn a_step_waits_in_vain_only_for_what_a_dropped_task_will_not_bring() {
        let merged = |fresh| point::Word {
            source: point::Source::Repository,
            point: Point::Merged,
            reached: true,
            result: "r1",
            flag: None,
            at: 1,
            fresh,
            old: false,
        };
        let vain = |waits: &[Wait<&str>], at, words: &[point::Word]| {
            let task = point::Task {
                approved: true,
                result: Some("r1"),
                dropped: true,
                words,
                ..point::Task::default()
            };
            in_vain(waits, at, (&"a", &task))
        };
        let (on_it, elsewhere) = ([Wait::on("a")], [Wait::on("b")]);
        assert_eq!(vain(&on_it, Some(FIRST), &[]), Some(FIRST));
        assert_eq!(vain(&elsewhere, Some(FIRST), &[]), None);
        assert_eq!(vain(&on_it, None, &[]), None, "it is finished");
        for fresh in [true, false] {
            let unread = "what was merged stays, also if nobody can see it now";
            assert_eq!(
                vain(&on_it, Some(FIRST), &[merged(fresh)]),
                None,
                "{unread}"
            );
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
            let designs = [(); TASKS].map(|()| random.one_of(&[0, 1, 2]));
            let mut all: BTreeMap<usize, Waits> = BTreeMap::new();
            for _ in 0..12 {
                let task = random.below(TASKS);
                let next = some_waits(&mut random, TASKS, 3);
                let answer = check(&task, 3, &next, &all, |id| designs[*id], |_| Some(FLAGGED));
                let mut then = all.clone();
                then.insert(task, next);
                match answer {
                    Ok(()) => {
                        assert!(everybody_finishes(&then, &designs), "seed {seed}: {then:?}");
                        all = then;
                        kept += 1;
                    }
                    Err(Refused::Circle(path)) => {
                        assert!(
                            !everybody_finishes(&then, &designs),
                            "seed {seed}: {then:?}"
                        );
                        assert_eq!(path[0].0, task, "seed {seed}");
                        for (place, (id, wait)) in path.iter().enumerate() {
                            let (on, needed) = &path[(place + 1) % path.len()];
                            assert!(then[id].contains(wait), "seed {seed}: {path:?}");
                            assert_eq!(wait.on, *on, "seed {seed}: {path:?}");
                            assert!(
                                needed.step.leads_to(wait.until, designs[*on]),
                                "seed {seed}: {path:?}"
                            );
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
                is_looser(&now, &next, |_| false),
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
        let plain = Other {
            has_flag: false,
            followed: false,
        };
        let find = |id: &usize| (*id < 3).then_some(plain);
        let ask = |next: &[Wait<usize>]| check(&0, 3, next, &BTreeMap::new(), |_| 0, find);
        assert_eq!(ask(&[Wait::on(1), Wait::on(2)]), Ok(()));
        assert_eq!(ask(&[Wait::on(0)]), Err(Refused::Itself));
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
        assert_eq!(ask(&both), Err(Refused::Repeated(weaker.clone())));
        let both = [weaker.clone(), Wait::on(1)];
        assert_eq!(ask(&both), Err(Refused::Repeated(weaker)), "in any order");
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
            let refused = check(&0, 3, &next, &all, |_| 0, |_| Some(FLAGGED));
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

    /// Two waits hold one step, and each other task is merged, was merged when somebody last
    /// looked, or is not.
    #[test]
    fn only_a_real_answer_turns_a_step() {
        let word = |reached, fresh| point::Word {
            source: point::Source::Repository,
            point: Point::Merged,
            reached,
            result: "r1",
            flag: None,
            at: 1,
            fresh,
            old: false,
        };
        let (yes, failed, no) = ([word(true, true)], [word(true, false)], [word(false, true)]);
        let waits = [Wait::on(0), Wait::on(1)];
        let turns = |free, at, words: [&[point::Word<'static>]; 2]| {
            let find = |id: &usize| {
                Some(Task {
                    approved: true,
                    result: Some("r1"),
                    words: words[*id],
                    ..Task::default()
                })
            };
            turned(&waits, at, free, find)
        };
        for (one, other, freed, held) in [
            (&yes, &yes, true, false),
            (&yes, &failed, false, false),
            (&failed, &failed, false, false),
            (&yes, &no, false, true),
            (&failed, &no, false, true),
            (&no, &no, false, true),
        ] {
            for words in [[&one[..], &other[..]], [&other[..], &one[..]]] {
                assert_eq!(turns(false, Some(FIRST), words), freed.then_some(true));
                assert_eq!(turns(true, Some(FIRST), words), held.then_some(false));
                for free in [true, false] {
                    assert_eq!(turns(free, None, words), None, "it is at no step");
                }
                assert_eq!(turns(true, Some(Step::Designing), words), None);
                assert_eq!(turns(false, Some(Step::Designing), words), Some(true));
            }
        }
        let nobody = |free| turned(&waits, Some(FIRST), free, |_| None);
        assert_eq!((nobody(true), nobody(false)), (None, None));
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
                old: false,
            }]
        };
        let new = Task::default();
        assert_eq!(Step::of(&new, 1), Some(Step::Designing));
        let approved = Task {
            approved: true,
            ..new
        };
        assert_eq!(Step::of(&approved, 1), Some(FIRST));
        assert_eq!(Step::of(&approved, 2), Some(Step::Phase(2)));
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
            assert_eq!(Step::of(&dropped, 1), None);
        }
    }

    #[test]
    fn a_step_says_when_it_starts_by_itself() {
        let (a, b) = (Wait::on("A"), Wait::on("B"));
        let both = [(&a, Reading::NotYet), (&b, Reading::Unknown)];
        let says = |after: Option<&str>, holding: &[_]| {
            starts(
                "Verify",
                "Codex",
                after,
                holding,
                &[],
                |id: &&'static str| *id,
            )
        };
        let and_then = |later: &[&str]| starts("Build", "Codex", None, &[], later, |id: &&str| *id);
        assert_eq!(
            and_then(&["Verify"]),
            "Build starts by itself with Codex. Then Verify does too, as soon as it can."
        );
        assert_eq!(
            and_then(&["Verify", "Review"]),
            "Build starts by itself with Codex. Then Verify and Review do too, each as soon as it \
             can."
        );
        assert_eq!(says(None, &[]), "Verify starts by itself with Codex.");
        assert_eq!(
            says(None, &both),
            "Verify starts by itself with Codex once “A” and “B” are merged."
        );
        assert_eq!(
            says(Some("Implement"), &both[..1]),
            "Verify starts by itself with Codex once Implement is accepted and “A” is merged."
        );
    }

    fn about<'a>(title: &'a str, news: News) -> Option<About<'a>> {
        Some(About {
            title,
            news,
            without: &[],
        })
    }

    fn accepted_now() -> News {
        News {
            point: Point::Accepted,
            reads: Reading::Reached,
        }
    }

    #[test]
    fn two_tasks_in_the_news_read_well() {
        let step = |title, begun| Affected {
            step: "Verify",
            title,
            free: false,
            begun,
        };
        let all = [
            step("A", false),
            step("B", true),
            step("C", false),
            step("D", true),
        ];
        let undone = News {
            point: Point::DesignApproved,
            reads: Reading::NotYet,
        };
        assert_eq!(
            news(about("X", undone), &all, &[]),
            "“X” is not approved any more. Verify of “A” and Verify of “C” wait again. \
            Verify of “B” and Verify of “D” have begun and go on."
        );
        let without = About {
            without: &["Verify", "Review"],
            ..about("X", accepted_now()).unwrap()
        };
        assert_eq!(
            news(Some(without), &[], &[]),
            "“X” is accepted, without Verify and Review."
        );
        // A title is never changed, also if it begins like the sentence.
        let accepted = accepted_now();
        assert_eq!(
            news(about("the end", accepted), &[], &[]),
            "“the end” is accepted."
        );
        // Each step says itself what happened to it, whatever is said about the other task.
        let mixed = [
            step("A", false),
            Affected {
                free: true,
                ..step("B", true)
            },
        ];
        assert_eq!(
            news(about("X", accepted), &mixed, &[]),
            "“X” is accepted. That frees Verify of “B”. Verify of “A” waits again."
        );
        assert_eq!(
            news(about("X", undone), &mixed, &[]),
            "“X” is not approved any more. Nothing holds Verify of “B” back any more. \
            Verify of “A” waits again."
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
            sentence("Merging", &held, |_| None, title)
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
        let says = sentence("Merging", &held, |_| None, title).unwrap();
        assert!(says.starts_with("Merging waits until “A” is done. “A” has no flag"));
    }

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
