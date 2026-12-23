//! How one line has to fit the others. `scripts/runner_rules.py` has the same rules.

use std::collections::{BTreeMap, BTreeSet};

use super::{
    answers::{Answer, Description, Left, Looked, Prepared, Seen, Settled, Started, State, Wish},
    requests::{Decide, Local, Look, Pays, Place, Prepare, Reach, Reply, Request},
    words::{FullPath, Id, RunId, Words},
};
use crate::error::{Result, refused};

/// Everything that was said with one runner. A line that does not fit is refused, and what was
/// said before it stays as it was.
#[derive(Debug, Default)]
pub struct Talk {
    accounts: BTreeMap<Id, (Pays, Reach)>,
    runs: BTreeMap<RunId, Told>,
}

/// What was said about one run.
#[derive(Debug, Clone)]
struct Told {
    files: FullPath,
    demands: Option<Prepare>,
    started: bool,
    closed: bool,
    over: bool,
    sent_is_missing: bool,
    thread: Option<Id>,
    turn: Option<Id>,
    /// The place after its last line.
    last: Option<Id>,
    wishes: BTreeMap<Id, (Option<Id>, Wish)>,
    settled: BTreeSet<Id>,
}

fn ensure(fits: bool, why: &str) -> Result<()> {
    if fits { Ok(()) } else { refused(why) }
}

impl Talk {
    pub fn exchange(&mut self, request: &Request, answer: &Answer) -> Result<()> {
        let Some((run, files)) = request.run() else {
            let Answer::Describe(told) = answer else {
                return refused("The answer belongs to another call");
            };
            return self.describe(told);
        };
        let mut told = self
            .runs
            .get(run)
            .cloned()
            .unwrap_or_else(|| Told::new(files));
        ensure(
            told.files == *files,
            "The notes of a run stay where they are",
        )?;
        match (request, answer) {
            (Request::Prepare(ask), Answer::Prepare(answer)) => {
                check_place(ask)?;
                if matches!(answer, Prepared::Prepared {}) {
                    self.check_account(ask)?;
                    told.prepared(ask)?;
                }
            }
            (Request::Go(_), Answer::Go(answer)) => {
                if matches!(answer, Started::Started {}) {
                    told.started()?;
                }
            }
            (Request::Look(ask), Answer::Look(answer)) => {
                if let Looked::Seen(seen) = answer {
                    told.seen(ask, seen)?;
                }
            }
            (Request::Stop(_), Answer::Stop(left)) => told.stopped(left)?,
            (Request::Hint(_), Answer::Hint(answer)) => {
                if matches!(answer, Settled::Taken {}) {
                    told.still_runs()?;
                }
            }
            (Request::Decide(ask), Answer::Decide(answer)) => {
                if matches!(answer, Settled::Taken {}) {
                    told.decided(ask)?;
                }
            }
            (Request::Answer(ask), Answer::Answer(answer)) => {
                if matches!(answer, Settled::Taken {}) {
                    told.answered(ask)?;
                }
            }
            _ => return refused("The answer belongs to another call"),
        }
        self.runs.insert(run.clone(), told);
        Ok(())
    }

    fn describe(&mut self, told: &Description) -> Result<()> {
        let mut accounts = BTreeMap::new();
        for one in told.accounts.iter() {
            let profile = (one.pays, one.reach);
            let twice = accounts.insert(one.id.clone(), profile).is_some();
            ensure(!twice, "Two accounts share an ID")?;
            let same = self.accounts.get(&one.id).is_none_or(|was| *was == profile);
            ensure(same, "An account became another one under the same ID")?;
        }
        self.accounts.extend(accounts);
        Ok(())
    }

    fn check_account(&self, ask: &Prepare) -> Result<()> {
        let known = self.accounts.get(&ask.account);
        ensure(
            known.is_none_or(|profile| *profile == (ask.pays, ask.reach)),
            "The account pays or reaches something else",
        )
    }
}

impl Told {
    fn new(files: &FullPath) -> Self {
        Self {
            files: files.clone(),
            demands: None,
            started: false,
            closed: false,
            over: false,
            sent_is_missing: false,
            thread: None,
            turn: None,
            last: None,
            wishes: BTreeMap::new(),
            settled: BTreeSet::new(),
        }
    }

    fn prepared(&mut self, ask: &Prepare) -> Result<()> {
        let same = self.demands.as_ref().is_none_or(|before| before == ask);
        ensure(same, "One run was prepared for two things")?;
        self.demands = Some(ask.clone());
        Ok(())
    }

    fn started(&mut self) -> Result<()> {
        ensure(self.demands.is_some(), "It started without being prepared")?;
        ensure(!self.started, "It started twice")?;
        ensure(!self.closed, "It started after its end")?;
        self.started = true;
        Ok(())
    }

    fn stopped(&mut self, left: &Left) -> Result<()> {
        let nothing = matches!(left, Left::Nothing {});
        ensure(nothing || !self.closed, "Nothing was left already")?;
        self.closed |= nothing;
        Ok(())
    }

    fn seen(&mut self, ask: &Look, seen: &Seen) -> Result<()> {
        let lines = !seen.lines.is_empty();
        let over = matches!(seen.state, State::Over { .. });
        let (turn, wishes) = match &seen.state {
            State::Prepared {} => {
                ensure(!self.started && !lines, "It had started")?;
                (&None, &[][..])
            }
            State::Working { turn } => (turn, &[][..]),
            State::Waiting { turn, on } => (turn, &on[..]),
            State::Over { turn, .. } => (turn, &[][..]),
        };
        ensure(over || !self.over, "It was over")?;
        let runs = matches!(seen.state, State::Working { .. } | State::Waiting { .. });
        ensure(!runs || !self.closed, "Nothing was left of it")?;
        ensure(over || !seen.last, "Its last line came before its end")?;
        ensure(
            !lines || Some(&seen.next) != ask.after.as_ref(),
            "New lines at an old place",
        )?;
        let sent_is_missing = seen.missing == super::Missing::Sent;
        ensure(
            sent_is_missing || !self.sent_is_missing,
            "A lost line came back",
        )?;
        let last = seen.last.then(|| seen.next.clone());
        ensure(
            self.last.is_none() || self.last == last,
            "Something came after the last line",
        )?;
        same_name(&mut self.thread, &seen.thread, "The run has another thread")?;
        same_name(&mut self.turn, turn, "The run has another turn")?;
        let mut now = BTreeSet::new();
        for wish in wishes {
            ensure(now.insert(wish.id()), "Two wishes share an ID")?;
            let shown = (turn.clone(), wish.clone());
            let before = self
                .wishes
                .entry(wish.id().clone())
                .or_insert_with(|| shown.clone());
            ensure(*before == shown, "An ID was used again")?;
        }
        self.over = over;
        self.sent_is_missing = sent_is_missing;
        self.last = last;
        Ok(())
    }

    fn still_runs(&self) -> Result<()> {
        ensure(!self.over && !self.closed, "Its turn was over")
    }

    fn decided(&mut self, ask: &Decide) -> Result<()> {
        self.still_runs()?;
        let Wish::Permission { .. } = self.shown(&ask.permission, &ask.turn, &ask.text)? else {
            return refused("A question allows nothing");
        };
        self.settle(&ask.permission)
    }

    fn answered(&mut self, ask: &Reply) -> Result<()> {
        self.still_runs()?;
        let Wish::Question(question) = self.shown(&ask.question, &ask.turn, &ask.text)? else {
            return refused("Only the owner decides a permission");
        };
        let offered = question.free || question.options.contains(&ask.answer);
        ensure(offered, "The question does not offer this answer")?;
        self.settle(&ask.question)
    }

    fn shown(&self, id: &Id, turn: &Option<Id>, text: &Words) -> Result<&Wish> {
        match self.wishes.get(id) {
            Some((of, wish)) if of == turn && wish.text() == text => Ok(wish),
            _ => refused("Nobody was shown that"),
        }
    }

    fn settle(&mut self, id: &Id) -> Result<()> {
        ensure(self.settled.insert(id.clone()), "It counted twice")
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
}

/// A name that is unknown now can become known, but it never becomes another one.
fn same_name(before: &mut Option<Id>, now: &Option<Id>, why: &str) -> Result<()> {
    ensure(before.is_none() || now.is_none() || before == now, why)?;
    if before.is_none() {
        before.clone_from(now);
    }
    Ok(())
}

/// Compares names only. Whoever opens these folders has to look for links on the disk.
fn check_place(ask: &Prepare) -> Result<()> {
    let Place::Local(Local {
        folder,
        scratch,
        readable,
        private,
        tools,
    }) = &ask.place;
    let notes = &ask.files;
    ensure(
        notes != private && notes.within(private),
        "The notes belong into the private folder",
    )?;
    let paths = tools
        .args
        .iter()
        .filter_map(|arg| FullPath::try_from(arg.to_string()).ok());
    let tokens: Vec<_> = paths
        .filter(|path| path != private && path.within(private))
        .collect();
    let [token] = &tokens[..] else {
        return refused("One argument has to name the token's file in the private folder");
    };
    ensure(!token.within(notes), "The token is no note")?;
    let mut others = vec![private];
    for path in [folder, scratch].into_iter().chain(readable.iter()) {
        let apart = others
            .iter()
            .all(|other| !path.within(other) && !other.within(path));
        ensure(apart, "A folder overlaps with another one")?;
        others.push(path);
    }
    Ok(())
}
