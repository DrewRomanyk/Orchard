//! See decision 009.

/// Usual order. A followed review can finish independently of acceptance or merge.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Point {
    DesignApproved,
    /// Also if the owner went on without some phases.
    Accepted,
    Merged,
    FlagSome,
    FlagEveryone,
    /// Merged, and on for everyone if there is a flag.
    Done,
}

/// What is worth a word. Done is the last of these that a task has.
const TOLD: [Point; 5] = [
    Point::DesignApproved,
    Point::Accepted,
    Point::Merged,
    Point::FlagSome,
    Point::FlagEveryone,
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source<'a> {
    /// It says no only if it had the commit before.
    Repository,
    Connector(&'a str),
    Owner,
}

#[derive(Clone, Copy, Debug)]
pub struct Word<'a> {
    pub source: Source<'a>,
    pub point: Point,
    pub reached: bool,
    /// The accepted result it is about.
    pub result: &'a str,
    /// The flag it is about. Only for the points of a flag.
    pub flag: Option<&'a str>,
    /// See [`number`].
    pub at: i64,
    /// Always true for the owner.
    pub fresh: bool,
    /// It was last read before the task got the flag that it has now. Until it is read again, it
    /// says nothing about this flag, also if the name is the same.
    pub old: bool,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Task<'a> {
    pub approved: bool,
    /// Of the last phase of its last change that was not left out, if that stands and every other change
    /// has one too.
    pub result: Option<&'a str>,
    /// The results of its other changes. Merged is only what all of them are. A flag is about the whole
    /// task, and its words name [`Task::result`].
    pub also: &'a [&'a str],
    /// Each of its changes is merged for itself, also once only one of them is left.
    pub several: bool,
    pub flag: Option<&'a str>,
    /// This very change added, renamed or removed the flag. What was announced about a flag, and
    /// since when the task is done, were about the old one.
    pub new_flag: bool,
    pub dropped: bool,
    /// It only read a commit of somebody else, so nothing of it goes anywhere. It may also follow that change.
    pub only_reads: bool,
    /// A dedicated follower has an end independent of the result and the merge.
    pub followed: Option<bool>,
    pub clean_up: CleanUp,
    pub words: &'a [Word<'a>],
}

/// Whether a flag of the task still has to go, see [`crate::flag_end`]. Nobody who waits for the task
/// waits for that: the points are about the change that they wait for.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum CleanUp {
    /// The design asks for none, or it is from before Orchard did this.
    #[default]
    None,
    Owed,
    /// Every flag of it is gone, or the owner kept it.
    Over,
}

/// Only [`Reading::Reached`] lets a step start.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reading {
    Reached,
    NotYet,
    /// Nobody who can be read says so. The owner can.
    Unknown,
    /// It was dropped before it got there.
    Dropped,
    /// So it never has this point.
    NoFlag,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct News {
    pub point: Point,
    /// [`Reading::Reached`], or how a point that was announced reads since it was undone.
    pub reads: Reading,
}

impl News {
    /// What there is to say of a dropped task if [`Task::news`] has nothing and somebody waits
    /// [`crate::wait::in_vain`].
    pub const DROPPED: Self = Self {
        point: Point::DesignApproved,
        reads: Reading::Dropped,
    };
}

/// The number that `word` gets. A source that gives the same answer again keeps the one it has,
/// also if it could not be read in between, or it would undo what the owner said since. The
/// owner speaks about what is on screen now, so their word is always a new one.
pub fn number(words: &[Word<'_>], word: &Word<'_>) -> i64 {
    let same = |old: &&Word| {
        old.source == word.source
            && old.point == word.point
            && old.result == word.result
            && (word.point == Point::Merged || old.flag == word.flag)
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
    Open,
    /// Accepted, but not merged or not on for everyone, as far as anybody said.
    OnItsWay,
    Done,
    Dropped,
}

impl<'a> Task<'a> {
    pub fn reads(&self, point: Point) -> Reading {
        let now = self.without_dropping(point);
        // What was merged stays merged.
        if self.dropped && now != Reading::NoFlag && !self.stands(point) {
            Reading::Dropped
        } else {
            now
        }
    }

    /// Whether everything that was said still adds up to `point`, also if nobody can be read now.
    /// Of a flag that is new, only what was read since counts.
    /// This starts nothing. It only tells a source that fails from something that was undone.
    pub fn stands(&self, point: Point) -> bool {
        let fresh = |word: &Word<'a>| Word {
            fresh: word.fresh || word.point == Point::Merged || !(self.new_flag || word.old),
            ..*word
        };
        let words: Vec<_> = self.words.iter().map(fresh).collect();
        let last = Task {
            words: &words,
            ..*self
        };
        let reached = |point| last.without_dropping(point) == Reading::Reached;
        reached(point) && (!self.dropped || reached(Point::Merged))
    }

    /// `said` is the furthest point that was announced, and the point given back is that from now
    /// on. A source that cannot be read makes no news, and neither does one that says the same
    /// again or a flag that is not the task's any more. Asked once for each change.
    pub fn news(&self, said: Option<Point>) -> (Option<Point>, Option<News>) {
        let most = if self.only_reads {
            // Its end lets others go on, but nobody merged anything.
            Point::Accepted
        } else if self.new_flag {
            Point::Merged
        } else {
            Point::Done
        };
        let said = said.min(Some(most));
        let told = || TOLD.into_iter().filter(|p| !self.only_reads || *p <= most);
        let furthest = |is: &dyn Fn(Point) -> bool| told().take_while(|p| is(*p)).last();
        let reached = furthest(&|point| self.reads(point) == Reading::Reached);
        let stands = furthest(&|point| self.stands(point));
        let (point, said) = if reached > said {
            (reached, reached)
        } else if stands < said {
            (TOLD.into_iter().find(|p| Some(*p) > stands), stands)
        } else {
            (None, said)
        };
        let reads = |point| News {
            point,
            reads: self.reads(point),
        };
        (said, point.map(reads))
    }

    /// `since` is what it was before. A task gets done only when that is read, and a dropped one
    /// never is.
    pub fn done(&self, since: Option<i64>, now: i64) -> Option<i64> {
        let reached = match self.clean_up {
            CleanUp::None => self.reads(Point::Done) == Reading::Reached,
            CleanUp::Owed => return None,
            // Nobody can read a flag any more that is gone, so what was read last counts.
            CleanUp::Over => self.stands(Point::Done),
        };
        let still = since.filter(|_| !self.new_flag && self.stands(Point::Done));
        still.or(reached.then_some(now)).filter(|_| !self.dropped)
    }

    fn without_dropping(&self, point: Point) -> Reading {
        if self.flag.is_none() && matches!(point, Point::FlagSome | Point::FlagEveryone) {
            return Reading::NoFlag;
        }
        if let Some(ended) = self.followed {
            match point {
                Point::Done if ended => return Reading::Reached,
                Point::Merged | Point::Done => return Reading::NotYet,
                _ => {}
            }
        }
        if !self.approved || (point >= Point::Accepted && self.result.is_none()) {
            return Reading::NotYet;
        }
        // A no about any of them says more than what nobody knows.
        let readings = self.outside(point).map(|p| self.said(p));
        let readings: Vec<_> = readings.chain(self.also_merged(point)).collect();
        let missing = [Reading::NotYet, Reading::Unknown];
        let missing = missing.into_iter().find(|one| readings.contains(one));
        missing.unwrap_or(Reading::Reached)
    }

    /// What was said about the merge of each other change, if `point` needs that.
    fn also_merged(&self, point: Point) -> impl Iterator<Item = Reading> {
        let needs = self.outside(point).any(|one| one == Point::Merged);
        let also = self.also.iter().filter(move |_| needs);
        also.map(|result| self.said_of(Point::Merged, result))
    }

    fn outside(&self, point: Point) -> impl Iterator<Item = Point> + use<> {
        let flag = self.flag.is_some();
        let any = !self.only_reads;
        let needed = move |p: &Point| any && *p <= point && (flag || *p == Point::Merged);
        TOLD.into_iter()
            .filter(|p| *p > Point::Accepted)
            .filter(needed)
    }

    /// The newest word of each source about `point`, for this result and the flag of now.
    fn heard(&self, point: Point, result: &str) -> Vec<&'a Word<'a>> {
        let about = |word: &&Word| {
            word.point == point
                && word.result == result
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
    fn noes(&self, point: Point, result: &str) -> impl Iterator<Item = &'a Word<'a>> + use<'a> {
        let heard = self.heard(point, result);
        let mut yes = heard.iter().filter(|word| word.reached);
        let overruled = yes.find(|word| word.source == Source::Owner).map(|w| w.at);
        let holds = move |word: &&Word| !word.reached && overruled.is_none_or(|at| word.at >= at);
        heard.into_iter().filter(holds)
    }

    /// A yes counts only while its source can be read, but an old no goes on counting, or a flag
    /// that was turned off would come back on when its connector fails.
    ///
    /// This is about the point alone, and about [`Task::result`]. Whether the ones before it are reached,
    /// and whether the other changes are merged, is for [`Task::reads`].
    pub fn said(&self, point: Point) -> Reading {
        let result = self.result.map(|result| self.said_of(point, result));
        result.unwrap_or(Reading::Unknown)
    }

    fn said_of(&self, point: Point, result: &str) -> Reading {
        let mut heard = self.heard(point, result).into_iter();
        if self.noes(point, result).next().is_some() {
            Reading::NotYet
        } else if heard.any(|word| word.reached && word.fresh) {
            Reading::Reached
        } else {
            Reading::Unknown
        }
    }

    /// Whether another result than those of now stands as merged. Nothing here takes it back.
    pub fn earlier_merge(&self) -> bool {
        let results = self.words.iter().map(|word| word.result);
        let mut earlier =
            results.filter(|result| Some(*result) != self.result && !self.also.contains(result));
        earlier.any(|result| self.is_merged(result))
    }

    /// Whether this result stands as merged, which can also be an earlier one of the task. It does
    /// while nobody can read the repository, and it does not while a no holds.
    pub fn is_merged(&self, result: &'a str) -> bool {
        let then = Self {
            approved: true,
            result: Some(result),
            also: &[],
            ..*self
        };
        then.stands(Point::Merged)
    }

    /// The same, and it does not either while nobody can read that. Whatever needs the code itself asks this.
    pub fn is_merged_now(&self, result: &str) -> bool {
        self.said_of(Point::Merged, result) == Reading::Reached
    }

    /// Whether the owner said last that this result is not merged, whatever GitHub says of its pull request.
    pub fn owner_says_not_merged(&self, result: &str) -> bool {
        self.noes(Point::Merged, result)
            .any(|word| word.source == Source::Owner)
    }

    /// `done` is whether [`Task::done`] has a time.
    pub fn stage(&self, done: bool) -> Stage {
        if self.dropped {
            Stage::Dropped
        } else if done {
            Stage::Done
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
    ///
    /// Of several changes each is merged for itself, so a yes to the flag says nothing about that. It is only
    /// taken once all of them are.
    pub fn owner_says(&self, point: Point, reached: bool) -> Result<Tap<'a>, NotTheirs> {
        if matches!(point, Point::DesignApproved | Point::Accepted) {
            return Err(NotTheirs::OrchardKnows);
        }
        if self.result.is_none() || !self.approved {
            return Err(NotTheirs::NotAccepted);
        }
        if self.only_reads {
            return Err(NotTheirs::NothingToMerge);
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
        let several = self.several;
        if several && !self.stands(Point::Merged) {
            return Err(NotTheirs::NotMerged);
        }
        let sets = self.outside(last);
        let sets: Vec<_> = sets.filter(|p| !several || *p != Point::Merged).collect();
        let noes = |point: &Point| self.result.map(|result| self.noes(*point, result));
        let overrules = sets.iter().filter_map(noes).flatten().collect();
        Ok(Tap { sets, overrules })
    }
}

/// What one tap of the owner about a point does.
#[derive(Clone, Debug)]
pub struct Tap<'a> {
    pub sets: Vec<Point>,
    /// Each no that holds until then.
    pub overrules: Vec<&'a Word<'a>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NotTheirs {
    /// Approve the brief or accept the result instead.
    OrchardKnows,
    /// There is no accepted result that it could be about.
    NotAccepted,
    NothingToMerge,
    NoFlag,
    /// A flag of several changes, while one of them is not merged. Say that of each of them first.
    NotMerged,
}

/// `read` is the revision of the other design that it was written against, and `approved` the one
/// approved there now.
pub fn read_again(read: i64, approved: Option<i64>) -> bool {
    approved.is_some_and(|approved| approved != read)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::random::Random;
    use Reading::{Dropped, NoFlag, NotYet, Reached, Unknown};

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
        } else {
            Unknown
        }
    }

    /// Everything that can happen to a task, in random order: approving, accepting, taking back,
    /// what each source says once or again, sources that cannot be read, other flags and dropping.
    #[test]
    fn a_reached_point_stands_only_as_long_as_what_it_rests_on() {
        let seen = std::thread::scope(|scope| {
            let parts =
                [1, 751, 1501, 2251].map(|from| scope.spawn(move || replays(from..from + 750)));
            parts.map(|part| part.join().unwrap())
        });
        for point in 0..POINTS.len() {
            let seen: usize = seen.iter().map(|part| part[point]).sum();
            assert!(seen > 500, "{:?} was reached {seen} times", POINTS[point]);
        }
    }

    fn replays(seeds: std::ops::Range<u64>) -> [usize; POINTS.len()] {
        const RESULTS: [&str; 6] = ["r1", "r2", "r3", "r4", "r5", "r6"];
        let mut seen = [0; 6];
        for seed in seeds {
            let mut random = Random::new(seed);
            let mut words: Vec<Word> = Vec::new();
            let mut task = Task::default();
            let (mut accepted, mut at) = (0, 0);
            let (mut said, mut since) = (None, None);
            for _ in 0..40 {
                let mut failing = false;
                task.new_flag = false;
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
                    6 => {
                        let old = task.flag;
                        task.flag = random.one_of(&[None, Some("a"), Some("a"), Some("b")]);
                        task.new_flag = old != task.flag;
                    }
                    7 => task.dropped = !task.dropped,
                    8 => {
                        let source = random.one_of(&SOURCES[..3]);
                        let fresh = random.below(2) == 0;
                        let its = words.iter_mut().filter(|word| word.source == source);
                        its.for_each(|word| word.fresh = fresh);
                        failing = !fresh;
                    }
                    _ => {
                        let Some(result) = task.result else { continue };
                        let (source, reached) = (random.one_of(&SOURCES), random.below(3) > 0);
                        let point = random.one_of(&TOLD[2..]);
                        at += i64::from(source == Source::Owner);
                        let word = |point| Word {
                            source,
                            point,
                            reached,
                            result,
                            flag: task.flag.filter(|_| point != Point::Merged),
                            at,
                            fresh: true,
                            old: false,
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
                for point in TOLD.into_iter().filter(|p| *p > Point::Accepted) {
                    assert_eq!(now.said(point), replay(&now, point), "seed {seed}, {at}");
                }
                let failed = failing.then_some((said, since));
                (said, since) = remembers(&now, said, since, at, seed);
                if let Some(before) = failed {
                    assert_eq!(before, (said, since), "seed {seed}: a failure is no news");
                }
                holds_together(&now, since, seed);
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
        seen
    }

    #[test]
    fn a_task_is_done_only_after_its_flag_is_gone_and_nobody_waits_for_that() {
        let word = |point, fresh| Word {
            source: Source::Connector("flags"),
            point,
            reached: true,
            result: "r1",
            flag: Some("menu"),
            at: 1,
            fresh,
            old: false,
        };
        let merged = Word {
            source: Source::Repository,
            flag: None,
            ..word(Point::Merged, true)
        };
        let all = |fresh| {
            let flag = [Point::FlagSome, Point::FlagEveryone].map(|point| word(point, fresh));
            [merged, flag[0], flag[1]]
        };
        let (read, unread) = (all(true), all(false));
        let task = |clean_up, words| Task {
            approved: true,
            result: Some("r1"),
            flag: Some("menu"),
            clean_up,
            words,
            ..Task::default()
        };
        let owed = task(CleanUp::Owed, &read);
        assert_eq!(owed.reads(Point::Done), Reached);
        assert_eq!(owed.done(None, 7), None);
        assert_eq!(owed.done(Some(3), 7), None);
        assert_eq!(owed.stage(false), Stage::OnItsWay);
        assert_eq!(task(CleanUp::None, &read).done(None, 7), Some(7));
        // Nobody can read a flag that is gone.
        assert_eq!(task(CleanUp::None, &unread).done(None, 7), None);
        assert_eq!(task(CleanUp::Over, &unread).done(None, 7), Some(7));
        assert_eq!(task(CleanUp::Over, &[merged]).done(None, 7), None);
    }

    #[test]
    fn following_never_turns_an_ending_into_acceptance_or_a_merge() {
        for ended in [false, true] {
            for accepted in [false, true] {
                let task = Task {
                    only_reads: true,
                    followed: Some(ended),
                    approved: true,
                    result: accepted.then_some("work"),
                    ..Task::default()
                };
                let step = (!ended && !accepted).then_some(crate::wait::FIRST);
                assert_eq!(crate::wait::Step::of(&task, 1), step);
                assert_eq!(task.done(None, 5), ended.then_some(5));
                assert_eq!(task.stands(Point::Accepted), accepted);
                assert!(!task.stands(Point::Merged));
                assert_eq!(task.stands(Point::Done), ended);
            }
        }
    }

    #[test]
    fn a_task_that_only_reads_is_done_once_it_is_accepted() {
        let open = Task {
            approved: true,
            only_reads: true,
            ..Task::default()
        };
        assert_eq!(
            (open.reads(Point::Done), open.done(None, 1)),
            (NotYet, None)
        );
        let accepted = Task {
            result: Some("r1"),
            ..open
        };
        assert_eq!(accepted.reads(Point::Merged), Reached);
        assert_eq!(
            accepted.stage(accepted.done(None, 7).is_some()),
            Stage::Done
        );
        let (said, news) = accepted.news(Some(Point::DesignApproved));
        let told = News {
            point: Point::Accepted,
            reads: Reached,
        };
        assert_eq!((said, news), (Some(Point::Accepted), Some(told)));
        assert_eq!(accepted.news(said), (said, None));
        let by_hand = accepted.owner_says(Point::Merged, true);
        assert_eq!(by_hand.unwrap_err(), NotTheirs::NothingToMerge);
        assert_eq!(open.done(Some(7), 9), None);
        let (said, news) = open.news(said);
        let undone = News {
            point: Point::Accepted,
            reads: NotYet,
        };
        assert_eq!((said, news), (Some(Point::DesignApproved), Some(undone)));
    }

    /// Nobody fails in this one, so it says what still stands.
    fn when_last_read(task: &Task, point: Point) -> Reading {
        let mut words = task.words.to_vec();
        let old = |word: &&mut Word| !task.new_flag || word.point == Point::Merged;
        let read = words.iter_mut().filter(old);
        read.for_each(|word| word.fresh = true);
        Task {
            words: &words,
            ..*task
        }
        .reads(point)
    }

    /// Gives back what the store keeps.
    fn remembers(
        task: &Task,
        mut said: Option<Point>,
        since: Option<i64>,
        at: i64,
        seed: u64,
    ) -> (Option<Point>, Option<i64>) {
        // Only a flag that is new is forgotten in silence.
        if task.new_flag {
            said = said.min(Some(Point::Merged));
        }
        let (now, news) = task.news(said);
        if let Some(news) = news {
            let is = task.reads(news.point);
            assert_eq!(is, news.reads, "seed {seed}");
            if is == Reached {
                assert!(Some(news.point) > said, "seed {seed}: said twice");
                assert_eq!(now, Some(news.point), "seed {seed}");
            } else {
                assert!(Some(news.point) <= said, "seed {seed}: it was never said");
                assert!(now < Some(news.point), "seed {seed}");
                let last = when_last_read(task, news.point);
                assert_ne!(last, Reached, "seed {seed}: it only fails");
            }
        }
        said = now;
        let after = Task {
            new_flag: false,
            ..*task
        };
        assert_eq!(after.news(said), (said, None), "seed {seed}");
        for point in TOLD {
            if Some(point) <= said {
                let last = when_last_read(task, point);
                assert_eq!(last, Reached, "seed {seed}: it was undone in silence");
            } else {
                assert_ne!(task.reads(point), Reached, "seed {seed}: nobody was told");
            }
        }
        let done = task.done(since, at);
        let began = task.reads(Point::Done) == Reached;
        let stood = when_last_read(task, Point::Done) == Reached;
        let expected = match since {
            _ if task.dropped => None,
            Some(since) if stood && !task.new_flag => Some(since),
            _ => began.then_some(at),
        };
        assert_eq!(done, expected, "seed {seed}");
        (said, done)
    }

    fn holds_together(task: &Task, since: Option<i64>, seed: u64) {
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
        if task.dropped && when_last_read(task, Point::Merged) != Reached {
            assert!(!reads.contains(&Reached), "seed {seed}: {reads:?}");
        }
        if !task.dropped {
            assert!(!reads.contains(&Dropped), "seed {seed}: {reads:?}");
        }
        let stage = task.stage(since.is_some());
        // Also if the time from before it was dropped is still there.
        assert_eq!(
            task.stage(true) == Stage::Dropped,
            task.dropped,
            "seed {seed}"
        );
        assert_eq!(stage == Stage::Done, since.is_some(), "seed {seed}");
        let done = since.is_some() || task.dropped;
        assert!(done || reads[5] != Reached, "seed {seed}");
        let accepted = reads[1] == Reached && since.is_none() && !task.dropped;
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
            old: false,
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

    /// The merge of one change says nothing about another, and the flag of a task is only about all of them.
    #[test]
    fn a_task_is_merged_only_if_each_of_its_changes_is() {
        let says = |result, reached, at| Word {
            source: Source::Repository,
            point: Point::Merged,
            reached,
            result,
            flag: None,
            at,
            fresh: true,
            old: false,
        };
        let words = [says("r1", true, 1), says("r3", true, 2)];
        let task = Task {
            approved: true,
            result: Some("r3"),
            also: &["r1", "r2"],
            several: true,
            words: &words,
            ..Task::default()
        };
        assert_eq!(task.reads(Point::Merged), Unknown);
        assert_eq!(task.reads(Point::Accepted), Reached);
        assert!(task.is_merged("r1") && !task.is_merged("r2"));
        assert!(!task.earlier_merge(), "r1 is a change of now");
        assert_eq!(task.done(None, 9), None);

        let all = [&words[..], &[says("r2", true, 3)]].concat();
        let all_in = Task {
            words: &all,
            ..task
        };
        assert_eq!(all_in.reads(Point::Done), Reached);
        assert_eq!(all_in.done(None, 9), Some(9));
        let undone = [&all[..], &[says("r1", false, 4)]].concat();
        let undone = Task {
            words: &undone,
            ..task
        };
        assert_eq!(undone.reads(Point::Merged), NotYet);
        assert_eq!(undone.done(Some(9), 10), None);

        // A yes to the flag says nothing about a merge that nobody saw, and overrules no no about one.
        for one in [&task, &undone] {
            let one = Task {
                flag: Some("f"),
                ..*one
            };
            let refused = one.owner_says(Point::FlagEveryone, true).unwrap_err();
            assert_eq!(refused, NotTheirs::NotMerged);
        }
        let on = Task {
            flag: Some("f"),
            ..all_in
        };
        let tap = on.owner_says(Point::FlagEveryone, true).unwrap();
        assert_eq!(tap.sets, [Point::FlagSome, Point::FlagEveryone]);
        assert!(tap.overrules.is_empty());
        // The only one that the design left is no task of one change.
        let left = Task {
            also: &[],
            words: &[],
            ..on
        };
        let refused = left.owner_says(Point::FlagEveryone, true).unwrap_err();
        assert_eq!(refused, NotTheirs::NotMerged);
        // One change without a result, and nothing is accepted.
        let open = Task {
            result: None,
            ..all_in
        };
        assert_eq!(open.reads(Point::Accepted), NotYet);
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
