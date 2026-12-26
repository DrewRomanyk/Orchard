//! `scripts/runner_rules.py` has the same rules.

use std::collections::{BTreeMap, BTreeSet};

use super::{
    NoAnswer,
    answers::{
        Answer, Description, End, Left, Listed, Looked, Missing, Prepared, Seen, Settled, Started,
        State, Wish,
    },
    requests::{Local, Look, Pays, Place, Prepare, Reach, Request},
    words::{FullPath, Id, RunId, Words},
};

/// How much one run may ask, in characters. Each wish counts [`EACH_ASKED`] more. To forget an old
/// ID would make it usable again, so there is an end instead.
pub const MOST_ASKED: usize = 1_000_000;
pub const EACH_ASKED: usize = 100;
const MOST_ACCOUNTS: usize = 1000;

const WAS_OVER: &str = "It was over";
const NOTHING_WAS_LEFT: &str = "Nothing was left of it";
pub(super) const ANOTHER_CALL: NoAnswer =
    NoAnswer::Contradiction("The answer belongs to another call");

type Fits = Result<(), NoAnswer>;

/// Everything that was said with one runner. A line that does not fit is refused, and what was
/// said before it stays as it was.
///
/// Calls can overlap: a stop gets past a look that waits. So an answer may be older than what is
/// known when it arrives. It only has to fit what was known when its request was sent.
#[derive(Debug, Default)]
pub struct Talk {
    accounts: BTreeMap<Id, (Pays, Reach)>,
    runs: BTreeMap<RunId, Told>,
    heard: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Moment(u64);

/// A `Moment` is the first time that something was heard.
#[derive(Debug)]
struct Told {
    files: FullPath,
    demands: Option<Prepare>,
    started: Option<Moment>,
    ran: Option<Moment>,
    over: Option<Moment>,
    closed: Option<Moment>,
    sent_is_missing: Option<Moment>,
    last: Option<(Moment, Id)>,
    end: Option<End>,
    thread: Option<Id>,
    turn: Option<Id>,
    wishes: BTreeMap<Id, Shown>,
    asked: usize,
}

#[derive(Debug)]
struct Shown {
    wish: Wish,
    /// It was shown while its turn had no name.
    unnamed: bool,
    settled: bool,
}

impl NoAnswer {
    /// A run that had ended is at work again, says this line. Nobody may count on the end any more.
    pub fn takes_the_end_back(&self) -> bool {
        matches!(self, Self::Contradiction(why) if [WAS_OVER, NOTHING_WAS_LEFT].contains(why))
    }
}

fn ensure(fits: bool, why: &'static str) -> Fits {
    if fits {
        Ok(())
    } else {
        Err(NoAnswer::Contradiction(why))
    }
}

impl Talk {
    /// Before a request is sent. Keep the moment for its answer.
    pub fn sends(&mut self, request: &Request) -> Moment {
        if let Some((run, files)) = request.run() {
            let new = || Told::new(files);
            self.runs.entry(run.clone()).or_insert_with(new);
        }
        Moment(self.heard)
    }

    /// An answer about a run that was forgotten meanwhile says nothing any more.
    pub fn exchange(&mut self, sent: Moment, request: &Request, answer: &Answer) -> Fits {
        let now = Moment(self.heard + 1);
        match (request.run(), answer) {
            (None, Answer::Describe(told)) if *request == Request::Describe => {
                self.describe(told)?;
            }
            // `RoomPlan::check` knows the folders that it has to keep away from.
            (None, Answer::Room(_)) if matches!(request, Request::Room(_)) => {}
            (None, Answer::Models(told)) if matches!(request, Request::Models(_)) => {
                if let Listed::Models(list) = told {
                    let names: BTreeSet<_> = list.models.iter().map(|one| &one.name).collect();
                    let once = names.len() == list.models.len();
                    ensure(once, "Two models share a name")?;
                }
            }
            (None, _) => return Err(ANOTHER_CALL),
            (Some((run, files)), _) => {
                let Some(told) = self.runs.get_mut(run) else {
                    return Ok(());
                };
                if let (Request::Prepare(ask), Answer::Prepare(Prepared::Prepared)) =
                    (request, answer)
                {
                    let known = self.accounts.get(&ask.account);
                    let same = known.is_none_or(|profile| *profile == (ask.pays, ask.reach));
                    ensure(same, "The account pays or reaches something else")?;
                }
                ensure(
                    told.files == *files,
                    "The notes of a run stay where they are",
                )?;
                told.exchange(sent, now, request, answer)?;
            }
        }
        self.heard = now.0;
        Ok(())
    }

    /// Only for a run that is settled, and nothing is sent about it afterwards. The Host should
    /// end the calls that are still under way. An answer that comes all the same is passed over.
    pub fn forget(&mut self, run: &RunId) {
        self.runs.remove(run);
    }

    fn describe(&mut self, told: &Description) -> Fits {
        let mut new = BTreeMap::new();
        for one in told.accounts.iter() {
            let profile = (one.pays, one.reach);
            let twice = new.insert(one.id.clone(), profile).is_some();
            ensure(!twice, "Two accounts share an ID")?;
            let same = self.accounts.get(&one.id).is_none_or(|was| *was == profile);
            ensure(same, "An account became another one under the same ID")?;
        }
        new.retain(|id, _| !self.accounts.contains_key(id));
        let fits = self.accounts.len() + new.len() <= MOST_ACCOUNTS;
        ensure(fits, "There were too many accounts")?;
        self.accounts.append(&mut new);
        Ok(())
    }
}

impl Told {
    fn new(files: &FullPath) -> Self {
        Self {
            files: files.clone(),
            demands: None,
            started: None,
            ran: None,
            over: None,
            closed: None,
            sent_is_missing: None,
            last: None,
            end: None,
            thread: None,
            turn: None,
            wishes: BTreeMap::new(),
            asked: 0,
        }
    }

    /// Each of these checks everything first and changes something only after that.
    fn exchange(&mut self, sent: Moment, now: Moment, request: &Request, answer: &Answer) -> Fits {
        let knew = |fact: Option<Moment>| fact.is_some_and(|heard| heard <= sent);
        let still_runs = !knew(self.over) && !knew(self.closed);
        match (request, answer) {
            (Request::Prepare(ask), Answer::Prepare(answer)) => {
                check_place(ask)?;
                if *answer == Prepared::Prepared {
                    let same = self.demands.as_ref().is_none_or(|before| *before == **ask);
                    ensure(same, "One run was prepared for two things")?;
                    ensure(!knew(self.closed), "A closed run was prepared again")?;
                    self.demands.get_or_insert_with(|| (**ask).clone());
                }
            }
            (Request::Go(_), Answer::Go(answer)) => {
                if *answer == Started::Started {
                    ensure(self.demands.is_some(), "It started without being prepared")?;
                    ensure(self.started.is_none(), "It started twice")?;
                    ensure(!knew(self.ran), "It ran already")?;
                    ensure(!knew(self.over), "It started after its turn was over")?;
                    ensure(!knew(self.closed), "It started after its end")?;
                    self.started = Some(now);
                }
            }
            (Request::Look(ask), Answer::Look(answer)) => {
                if let Looked::Seen(seen) = answer {
                    self.seen(&knew, now, ask, seen)?;
                }
            }
            (Request::Stop(_), Answer::Stop(left)) => {
                let nothing = *left == Left::Nothing;
                ensure(nothing || !knew(self.closed), "Nothing was left already")?;
                if nothing {
                    self.closed.get_or_insert(now);
                }
            }
            (Request::Hint(ask), Answer::Hint(answer)) => {
                if *answer == Settled::Taken {
                    ensure(still_runs, "Its turn was over")?;
                    ensure(
                        self.turn.as_ref() == Some(&ask.turn),
                        "The hint reached another turn",
                    )?;
                }
            }
            (Request::Decide(ask), Answer::Decide(answer)) => {
                if *answer == Settled::Taken {
                    ensure(still_runs, "Its turn was over")?;
                    let shown = self.shown(&ask.permission, ask.turn.as_ref(), &ask.text)?;
                    let permission = matches!(shown.wish, Wish::Permission { .. });
                    ensure(permission, "A question allows nothing")?;
                    shown.settle()?;
                }
            }
            (Request::Answer(ask), Answer::Answer(answer)) => {
                if *answer == Settled::Taken {
                    ensure(still_runs, "Its turn was over")?;
                    let shown = self.shown(&ask.question, ask.turn.as_ref(), &ask.text)?;
                    let Wish::Question(question) = &shown.wish else {
                        return ensure(false, "Only the owner decides a permission");
                    };
                    let offered = question.free || question.options.contains(&ask.answer);
                    ensure(offered, "The question does not offer this answer")?;
                    shown.settle()?;
                }
            }
            _ => return Err(ANOTHER_CALL),
        }
        Ok(())
    }

    fn seen(
        &mut self,
        knew: &dyn Fn(Option<Moment>) -> bool,
        now: Moment,
        ask: &Look,
        seen: &Seen,
    ) -> Fits {
        let lines = !seen.lines.is_empty();
        let (turn, wishes, end) = match &seen.state {
            State::Prepared => {
                ensure(!lines, "It said something before it started")?;
                ensure(!knew(self.started) && !knew(self.ran), "It had started")?;
                (None, &[][..], None)
            }
            State::Working { turn } => (turn.as_ref(), &[][..], None),
            State::Waiting { turn, on } => (turn.as_ref(), &on[..], None),
            State::Over { turn, end } => (turn.as_ref(), &[][..], Some(end)),
        };
        let over = end.is_some();
        let runs = !over && seen.state != State::Prepared;
        ensure(over || !knew(self.over), WAS_OVER)?;
        ensure(!runs || !knew(self.closed), NOTHING_WAS_LEFT)?;
        ensure(over || !seen.last, "Its last line came before its end")?;
        ensure(
            !lines || Some(&seen.next) != ask.after.as_ref(),
            "New lines at an old place",
        )?;
        let sent_is_missing = seen.missing == Missing::Sent;
        ensure(
            sent_is_missing || !knew(self.sent_is_missing),
            "A lost line came back",
        )?;
        if let Some((heard, next)) = &self.last {
            let fits = if seen.last {
                *next == seen.next
            } else {
                !knew(Some(*heard))
            };
            ensure(fits, "Something came after the last line")?;
        }
        let same = |before: &Option<Id>, now: Option<&Id>| {
            before
                .as_ref()
                .zip(now)
                .is_none_or(|(before, now)| before == now)
        };
        ensure(
            same(&self.thread, seen.thread.as_ref()),
            "The run has another thread",
        )?;
        ensure(same(&self.turn, turn), "The run has another turn")?;
        let same_end = self
            .end
            .as_ref()
            .zip(end)
            .is_none_or(|(before, end)| before.fits(end));
        ensure(same_end, "It ended in another way")?;
        let asked = self.check_wishes(wishes)?;

        self.asked = asked;
        for wish in wishes {
            let shown = self
                .wishes
                .entry(wish.id().clone())
                .or_insert_with(|| Shown {
                    wish: wish.clone(),
                    unnamed: false,
                    settled: false,
                });
            shown.unnamed |= turn.is_none();
        }
        let first = |fact: &mut Option<Moment>, is_so: bool| {
            if is_so {
                fact.get_or_insert(now);
            }
        };
        first(&mut self.ran, runs);
        first(&mut self.over, over);
        first(&mut self.sent_is_missing, sent_is_missing);
        if seen.last && self.last.is_none() {
            self.last = Some((now, seen.next.clone()));
        }
        if self.end.as_ref().is_none_or(End::is_vague)
            && end.is_some_and(|end| *end != End::Unknown)
        {
            self.end = end.cloned();
        }
        self.thread = self.thread.take().or_else(|| seen.thread.clone());
        self.turn = self.turn.take().or_else(|| turn.cloned());
        Ok(())
    }

    /// Returns how much the run has asked with these.
    fn check_wishes(&self, wishes: &[Wish]) -> Result<usize, NoAnswer> {
        let (mut ids, mut asked) = (BTreeSet::new(), self.asked);
        for wish in wishes {
            ensure(ids.insert(wish.id()), "Two wishes share an ID")?;
            match self.wishes.get(wish.id()) {
                Some(shown) => ensure(shown.wish == *wish, "An ID was used again")?,
                None => asked += wish.size(),
            }
            if let Wish::Question(question) = wish {
                let can = question.free || !question.options.is_empty();
                ensure(can, "Nobody could answer this question")?;
            }
        }
        ensure(
            asked <= MOST_ASKED,
            "It asked for more than Orchard remembers",
        )?;
        Ok(asked)
    }

    fn shown(&mut self, id: &Id, turn: Option<&Id>, text: &Words) -> Result<&mut Shown, NoAnswer> {
        let same_turn = turn.is_some() && turn == self.turn.as_ref();
        self.wishes
            .get_mut(id)
            .filter(|shown| shown.wish.text() == text)
            .filter(|shown| same_turn || turn.is_none() && shown.unnamed)
            .ok_or(NoAnswer::Contradiction("Nobody was shown that"))
    }
}

impl Shown {
    fn settle(&mut self) -> Fits {
        ensure(!self.settled, "It counted twice")?;
        self.settled = true;
        Ok(())
    }
}

impl Wish {
    pub fn id(&self) -> &Id {
        match self {
            Self::Permission { id, .. } => id,
            Self::Question(question) => &question.id,
        }
    }

    pub fn text(&self) -> &Words {
        match self {
            Self::Permission { text, .. } => text,
            Self::Question(question) => &question.text,
        }
    }

    fn size(&self) -> usize {
        let options = match self {
            Self::Permission { .. } => &[][..],
            Self::Question(question) => &question.options[..],
        };
        let texts = [&**self.id(), &**self.text()].into_iter();
        let all = texts.chain(options.iter().map(|option| &**option));
        EACH_ASKED + all.map(|text| text.chars().count()).sum::<usize>()
    }
}

/// Compares names only. Whoever opens these folders has to look for links on the disk.
fn check_place(ask: &Prepare) -> Fits {
    let Place::Local(Local {
        folder,
        scratch,
        readable,
        private,
        tools,
        programs,
    }) = &ask.place;
    let notes = &ask.files;
    ensure(
        notes.within(private),
        "The notes belong into the private folder",
    )?;
    let mut tokens = vec![];
    for arg in tools.args.iter().filter(|arg| arg.starts_with('/')) {
        let path = FullPath::try_from(arg.to_string())
            .map_err(|_| NoAnswer::Contradiction("An argument is a path in another form"))?;
        if path.within(private) {
            tokens.push(path);
        }
    }
    let [token] = &tokens[..] else {
        return ensure(
            false,
            "One argument has to name the token's file in the private folder",
        );
    };
    ensure(token != private, "The token is a file of its own")?;
    // So the notes are not the whole private folder either.
    let apart = !token.within(notes) && !notes.within(token);
    ensure(apart, "The token is no note")?;
    let mut others = vec![private];
    for path in [folder, scratch].into_iter().chain(readable.iter()) {
        let apart = others
            .iter()
            .all(|other| !path.within(other) && !other.within(path));
        ensure(apart, "A folder overlaps with another one")?;
        others.push(path);
    }
    let Some(programs) = programs else {
        return Ok(());
    };
    // Two programs may share a place. Nothing else may lie in it, or it would become readable or
    // stop to be writable.
    let shown = &programs.readable;
    let apart = shown
        .iter()
        .all(|one| (others.iter()).all(|other| !one.within(other) && !other.within(one)));
    ensure(apart, "A program overlaps with another folder")?;
    let is_known = |path: &FullPath| shown.iter().any(|one| path.within(one) || one.within(path));
    ensure(
        programs.path.iter().all(is_known),
        "A folder for PATH shows no program",
    )?;
    let names = programs.variables.iter().map(|one| &one.name);
    ensure(
        names.collect::<BTreeSet<_>>().len() == programs.variables.len(),
        "A variable has two values",
    )
}
