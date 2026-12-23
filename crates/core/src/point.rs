//! Which points a task has reached, and who said so. See decision 009.

/// In the order in which a task reaches them. Each needs every one before it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Point {
    DesignApproved,
    /// Every phase has an accepted result.
    Accepted,
    Merged,
    FlagSome,
    FlagEveryone,
    /// Merged, and on for everyone if there is a flag.
    Done,
}

/// The points that happen outside Orchard, so somebody has to say so.
const OUTSIDE: [Point; 3] = [Point::Merged, Point::FlagSome, Point::FlagEveryone];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source<'a> {
    /// The base branch of the project. It says no only if it had the commit before.
    Repository,
    Connector(&'a str),
    Owner,
}

/// What a source said about one point.
#[derive(Clone, Copy, Debug)]
pub struct Word<'a> {
    pub source: Source<'a>,
    pub point: Point,
    pub reached: bool,
    /// The accepted result it is about.
    pub result: &'a str,
    /// The flag it is about. Only for the points of a flag.
    pub flag: Option<&'a str>,
    /// Its place in the order in which everything was said. See [`number`].
    pub at: i64,
    /// The source can still be read. Always true for the owner.
    pub fresh: bool,
}

/// What is known about a task that others wait for.
#[derive(Clone, Copy, Debug, Default)]
pub struct Task<'a> {
    pub approved: bool,
    /// The accepted result of its last phase, if that stands.
    pub result: Option<&'a str>,
    /// The flag its change ships behind.
    pub flag: Option<&'a str>,
    pub dropped: bool,
    pub words: &'a [Word<'a>],
}

/// Only [`Reading::Reached`] lets a step start.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reading {
    Reached,
    /// Somebody said so who cannot be read now.
    Unread,
    NotYet,
    /// Nobody said anything. The owner can.
    Unknown,
    /// It will not happen, because the task was dropped before.
    Dropped,
    /// The task has no flag, so it never has this point.
    NoFlag,
}

impl Reading {
    /// It was reached when somebody last looked.
    pub fn stood(self) -> bool {
        matches!(self, Self::Reached | Self::Unread)
    }
}

/// Whether it is news that a point was reached, or that it was undone. That a source cannot be
/// read or can be read again is neither.
pub fn change(before: Reading, after: Reading) -> Option<bool> {
    match (before.stood(), after) {
        (false, Reading::Reached) => Some(true),
        (true, after) if !after.stood() => Some(false),
        _ => None,
    }
}

/// The number that `word` gets. A source that gives the same answer again keeps the one it has,
/// also if it could not be read in between, or it would undo what the owner said since. The
/// owner speaks about what is on screen now, so their word is always a new one.
pub fn number(words: &[Word<'_>], word: &Word<'_>) -> i64 {
    let same = |old: &&Word| {
        old.source == word.source
            && old.point == word.point
            && old.result == word.result
            && old.flag == word.flag
    };
    let last = words.iter().filter(same).max_by_key(|old| old.at);
    match last {
        Some(last) if word.source != Source::Owner && last.reached == word.reached => last.at,
        _ => word.at,
    }
}

/// An initiative is complete only if each of its tasks is [`Stage::Done`] or [`Stage::Dropped`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    /// Not accepted yet.
    Open,
    /// Accepted, but not merged or not on for everyone, as far as anybody said.
    OnItsWay,
    /// Also while nobody can read it, or each restart would open it again.
    Done,
    Dropped,
}

impl<'a> Task<'a> {
    pub fn reads(&self, point: Point) -> Reading {
        let now = self.without_dropping(point);
        // What was merged stays merged. Nothing will come of the rest.
        let kept = now.stood() && self.without_dropping(Point::Merged).stood();
        if self.dropped && !kept && now != Reading::NoFlag {
            Reading::Dropped
        } else {
            now
        }
    }

    fn without_dropping(&self, point: Point) -> Reading {
        if self.flag.is_none() && matches!(point, Point::FlagSome | Point::FlagEveryone) {
            return Reading::NoFlag;
        }
        if !self.approved || (point >= Point::Accepted && self.result.is_none()) {
            return Reading::NotYet;
        }
        // What is missing says more than what cannot be read.
        let readings: Vec<_> = self.outside(point).map(|p| self.said(p)).collect();
        let missing = readings.iter().find(|reading| !reading.stood());
        let unread = readings.iter().find(|reading| **reading == Reading::Unread);
        *missing.or(unread).unwrap_or(&Reading::Reached)
    }

    /// The points outside Orchard that `point` needs, itself included, in order.
    fn outside(&self, point: Point) -> impl Iterator<Item = Point> + use<> {
        let flag = self.flag.is_some();
        let needed = move |p: &Point| *p <= point && (flag || *p == Point::Merged);
        OUTSIDE.into_iter().filter(needed)
    }

    /// The newest word of each source about `point`, for the result and the flag of now.
    fn heard(&self, point: Point) -> Vec<&'a Word<'a>> {
        let about = |word: &&Word| {
            word.point == point
                && Some(word.result) == self.result
                && (point == Point::Merged || word.flag == self.flag)
        };
        let words: Vec<_> = self.words.iter().filter(about).collect();
        let newest = |word: &&Word| {
            let same = words.iter().filter(|other| other.source == word.source);
            same.map(|other| other.at).max() == Some(word.at)
        };
        words.iter().copied().filter(newest).collect()
    }

    /// A no holds unless the owner said yes after it.
    fn noes(&self, point: Point) -> impl Iterator<Item = &'a Word<'a>> + use<'a> {
        let heard = self.heard(point);
        let mut yes = heard.iter().filter(|word| word.reached);
        let overruled = yes.find(|word| word.source == Source::Owner).map(|w| w.at);
        let holds = move |word: &&Word| !word.reached && overruled.is_none_or(|at| word.at >= at);
        heard.into_iter().filter(holds)
    }

    /// A yes counts only while its source can be read, but an old no goes on counting, or a flag
    /// that was turned off would come back on when its connector fails.
    fn said(&self, point: Point) -> Reading {
        let heard = self.heard(point);
        let mut yes = heard.iter().filter(|word| word.reached).peekable();
        if self.noes(point).next().is_some() {
            Reading::NotYet
        } else if yes.peek().is_none() {
            Reading::Unknown
        } else if yes.any(|word| word.fresh) {
            Reading::Reached
        } else {
            Reading::Unread
        }
    }

    /// Whether another result than the one of now stands as merged. Nothing here takes it back.
    pub fn earlier_merge(&self) -> bool {
        let results = self.words.iter().map(|word| word.result);
        let mut earlier = results.filter(|result| Some(*result) != self.result);
        earlier.any(|result| {
            let then = Self {
                result: Some(result),
                ..*self
            };
            then.said(Point::Merged).stood()
        })
    }

    pub fn stage(&self) -> Stage {
        if self.reads(Point::Done).stood() {
            Stage::Done
        } else if self.dropped {
            Stage::Dropped
        } else if self.reads(Point::Accepted) == Reading::Reached {
            Stage::OnItsWay
        } else {
            Stage::Open
        }
    }

    /// What it means when the owner says by hand that a point is reached, or is not any more. The
    /// page shows all of it before the tap.
    ///
    /// A yes is one for every point before it too, also if somebody else said so already. So it
    /// does not depend on whether they can be read later. A no is one for every later point.
    pub fn owner_says(&self, point: Point, reached: bool) -> Result<Tap<'a>, NotTheirs> {
        if matches!(point, Point::DesignApproved | Point::Accepted) {
            return Err(NotTheirs::OrchardKnows);
        }
        if self.result.is_none() || !self.approved {
            return Err(NotTheirs::NotAccepted);
        }
        if self.without_dropping(point) == Reading::NoFlag {
            return Err(NotTheirs::NoFlag);
        }
        // Done is no point of its own. It is the last one that this task has.
        let last = self.outside(point).last().unwrap_or(Point::Merged);
        if !reached {
            let later = self.outside(Point::Done).filter(|p| *p >= last);
            return Ok(Tap {
                sets: later.collect(),
                overrules: Vec::new(),
            });
        }
        let sets: Vec<_> = self.outside(last).collect();
        let overrules = sets.iter().flat_map(|point| self.noes(*point)).collect();
        Ok(Tap { sets, overrules })
    }
}

/// What one tap of the owner about a point does.
#[derive(Clone, Debug)]
pub struct Tap<'a> {
    /// The points that get the owner's word.
    pub sets: Vec<Point>,
    /// Each no that holds until then.
    pub overrules: Vec<&'a Word<'a>>,
}

/// Why the owner cannot say this by hand.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NotTheirs {
    /// Approve the design or accept the result instead.
    OrchardKnows,
    /// There is no accepted result that it could be about.
    NotAccepted,
    NoFlag,
}

/// Whether a design has to be read again because another one changed. `read` is the revision of
/// the other design that it was written against, and `approved` the one approved there now.
pub fn read_again(read: i64, approved: Option<i64>) -> bool {
    approved.is_some_and(|approved| approved != read)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::random::Random;
    use Reading::{Dropped, NoFlag, NotYet, Reached, Unknown, Unread};

    const POINTS: [Point; 6] = [
        Point::DesignApproved,
        Point::Accepted,
        Point::Merged,
        Point::FlagSome,
        Point::FlagEveryone,
        Point::Done,
    ];
    const SOURCES: [Source; 4] = [
        Source::Repository,
        Source::Connector("flags"),
        Source::Connector("pulls"),
        Source::Owner,
    ];

    #[derive(Clone, Copy, PartialEq)]
    enum Stands {
        Yes,
        No,
        /// The owner said yes after it.
        Overruled,
    }

    /// The same answer as [`Task::said`], found by going through everything in order.
    fn replay(task: &Task, point: Point) -> Reading {
        let mut words = task.words.to_vec();
        // Of two words with one number the no counts, so it comes last.
        words.sort_by_key(|word| (word.at, !word.reached));
        let mut stand = [None; SOURCES.len()];
        for word in words {
            let other_flag = point != Point::Merged && word.flag != task.flag;
            if word.point != point || Some(word.result) != task.result || other_flag {
                continue;
            }
            if word.source == Source::Owner && word.reached {
                for (stands, _) in stand.iter_mut().flatten() {
                    if *stands == Stands::No {
                        *stands = Stands::Overruled;
                    }
                }
            }
            let at = SOURCES.iter().position(|source| *source == word.source);
            let stands = if word.reached {
                Stands::Yes
            } else {
                Stands::No
            };
            stand[at.unwrap()] = Some((stands, word.fresh));
        }
        if stand.iter().flatten().any(|(s, _)| *s == Stands::No) {
            NotYet
        } else if stand.contains(&Some((Stands::Yes, true))) {
            Reached
        } else if stand.contains(&Some((Stands::Yes, false))) {
            Unread
        } else {
            Unknown
        }
    }

    /// Everything that can happen to a task, in random order: approving, accepting, taking back,
    /// what each source says once or again, sources that cannot be read, other flags and dropping.
    #[test]
    fn a_reached_point_stands_only_as_long_as_what_it_rests_on() {
        const RESULTS: [&str; 6] = ["r1", "r2", "r3", "r4", "r5", "r6"];
        let mut seen = [0; 6];
        for seed in 1..=3000 {
            let mut random = Random::new(seed);
            let mut words: Vec<Word> = Vec::new();
            let mut task = Task::default();
            let (mut accepted, mut at) = (0, 0);
            for _ in 0..40 {
                // Two words can get the same number, but the owner's always comes after the others.
                at += i64::from(random.below(3) > 0);
                match random.below(20) {
                    0..=1 => task.approved = true,
                    2..=4 if task.approved && accepted < RESULTS.len() => {
                        task.result = Some(RESULTS[accepted]);
                        accepted += 1;
                        let now = Task {
                            words: &words,
                            ..task
                        };
                        let outside = now.reads(Point::Merged);
                        assert_ne!(outside, Reached, "seed {seed}: nobody knows this result");
                    }
                    5 => task.result = None,
                    6 => task.flag = random.one_of(&[None, Some("a"), Some("a"), Some("b")]),
                    7 => task.dropped = !task.dropped,
                    8 => {
                        let source = random.one_of(&SOURCES[..3]);
                        let fresh = random.below(2) == 0;
                        let its = words.iter_mut().filter(|word| word.source == source);
                        its.for_each(|word| word.fresh = fresh);
                    }
                    _ => {
                        let Some(result) = task.result else { continue };
                        let (source, reached) = (random.one_of(&SOURCES), random.below(3) > 0);
                        let point = random.one_of(&OUTSIDE);
                        at += i64::from(source == Source::Owner);
                        let word = |point| Word {
                            source,
                            point,
                            reached,
                            result,
                            flag: task.flag.filter(|_| point != Point::Merged),
                            at,
                            fresh: true,
                        };
                        if source == Source::Owner {
                            let now = Task {
                                words: &words,
                                ..task
                            };
                            let Ok(tap) = now.owner_says(point, reached) else {
                                continue;
                            };
                            words.extend(tap.sets.into_iter().map(word));
                            // It rests on nobody else, so all of them can fail.
                            let mut alone = words.clone();
                            let others = alone.iter_mut().filter(|w| w.source != Source::Owner);
                            others.for_each(|word| word.fresh = false);
                            for words in [&words, &alone] {
                                let is = Task { words, ..task }.reads(point) == Reached;
                                assert_eq!(is, reached, "seed {seed}: the owner has the last word");
                            }
                        } else {
                            let word = word(point);
                            let kept = number(&words, &word);
                            let old = words.iter_mut().find(|old| {
                                (old.source, old.point, old.at) == (source, point, kept)
                                    && (old.result, old.reached) == (result, reached)
                            });
                            match old {
                                Some(old) if kept != at => old.fresh = true,
                                _ => words.push(word),
                            }
                        }
                    }
                }
                let now = Task {
                    words: &words,
                    ..task
                };
                for point in OUTSIDE {
                    assert_eq!(now.said(point), replay(&now, point), "seed {seed}, {at}");
                }
                holds_together(&now, seed);
                for (seen, point) in seen.iter_mut().zip(POINTS) {
                    *seen += usize::from(now.reads(point) == Reached);
                }
                // The order in which words are listed says nothing.
                let mut other = words.clone();
                other.reverse();
                let other = Task {
                    words: &other,
                    ..now
                };
                assert_eq!(POINTS.map(|p| other.reads(p)), POINTS.map(|p| now.reads(p)));
            }
        }
        assert!(seen.iter().all(|seen| *seen > 500), "{seen:?}");
    }

    fn holds_together(task: &Task, seed: u64) {
        let reads = POINTS.map(|point| task.reads(point));
        // A point is reached only if each one before it is, apart from a flag it does not have.
        let mut whole = true;
        for reading in reads.into_iter().filter(|reading| *reading != NoFlag) {
            assert!(
                whole || reading != Reached,
                "seed {seed}: {reads:?} {task:?}"
            );
            whole &= reading == Reached;
        }
        assert_eq!(task.flag.is_none(), reads[3] == NoFlag, "seed {seed}");
        if task.result.is_none() {
            assert!(!reads[1..].contains(&Reached), "seed {seed}: {reads:?}");
        }
        if task.dropped && !reads[2].stood() {
            assert!(!reads.contains(&Reached), "seed {seed}: {reads:?}");
        }
        if !task.dropped {
            assert!(!reads.contains(&Dropped), "seed {seed}: {reads:?}");
        }
        let stage = task.stage();
        assert_eq!(stage == Stage::Done, reads[5].stood(), "seed {seed}");
        let accepted = reads[1] == Reached && !reads[5].stood() && !task.dropped;
        assert_eq!(stage == Stage::OnItsWay, accepted, "seed {seed}: {reads:?}");
    }

    #[test]
    fn the_owner_says_only_what_orchard_cannot_know() {
        let accepted = Task {
            approved: true,
            result: Some("r1"),
            ..Task::default()
        };
        let flagged = Task {
            flag: Some("new"),
            ..accepted
        };
        for reached in [true, false] {
            for point in [Point::DesignApproved, Point::Accepted] {
                let refused = flagged.owner_says(point, reached).unwrap_err();
                assert_eq!(refused, NotTheirs::OrchardKnows);
            }
            let open = Task {
                result: None,
                ..flagged
            };
            let refused = open.owner_says(Point::Merged, reached).unwrap_err();
            assert_eq!(refused, NotTheirs::NotAccepted);
            for point in [Point::FlagSome, Point::FlagEveryone] {
                let refused = accepted.owner_says(point, reached).unwrap_err();
                assert_eq!(refused, NotTheirs::NoFlag);
            }
        }
    }

    #[test]
    fn a_result_without_an_approved_design_reaches_nothing() {
        let merged = Word {
            source: Source::Owner,
            point: Point::Merged,
            reached: true,
            result: "r1",
            flag: None,
            at: 1,
            fresh: true,
        };
        let task = Task {
            result: Some("r1"),
            words: &[merged],
            ..Task::default()
        };
        assert!(!POINTS.map(|point| task.reads(point)).contains(&Reached));
        let refused = task.owner_says(Point::Merged, true).unwrap_err();
        assert_eq!(refused, NotTheirs::NotAccepted);
        let approved = Task {
            approved: true,
            ..task
        };
        assert_eq!(approved.reads(Point::Done), Reached);
    }

    #[test]
    fn a_design_is_read_again_only_if_another_revision_is_approved() {
        assert!(!read_again(1, None), "nothing is settled yet");
        assert!(!read_again(1, Some(1)), "it was approved as it was read");
        assert!(read_again(1, Some(2)));
        assert!(
            read_again(2, Some(1)),
            "the owner went back to an older one"
        );
    }
}
