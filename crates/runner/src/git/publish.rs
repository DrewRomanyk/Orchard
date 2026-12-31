//! Every step first looks whether an earlier try did it, so it can be asked for again after any
//! stop. See decision 014.

use std::{
    sync::{Mutex, PoisonError},
    time::Duration,
};

use serde::{Deserialize, de::DeserializeOwned};
use serde_json::json;

use super::{Commit, Project, SignIn, Upstream, command::said, sending::no_answer};
use crate::{
    error::{Result, failed, refused},
    text::plain,
};

const SENDING: Duration = Duration::from_secs(300);
/// GitHub gives no longer ones. A full one can have left something out.
const PAGE: usize = 100;
/// How long to wait before each look whether a pull request has what was just pushed, in the seconds of
/// [`Upstream::again`].
const ARRIVES: [u32; 4] = [0, 1, 2, 4];

/// The same makes the same commit, with the same ID.
#[derive(Debug, Clone)]
pub struct OneCommit {
    pub parent: Commit,
    /// The commit of the base branch that came into the work since `parent`, if one did. It is the
    /// second parent, or GitHub would count what others did there as part of this.
    pub joined: Option<Commit>,
    /// The accepted save. Only its files are sent, not what an agent wrote about them.
    pub files: Commit,
    /// Name and address, as [`super::author`] gives them.
    pub author: String,
    /// In seconds since 1970, for the author and the committer.
    pub at: i64,
    pub title: String,
    /// A line of Orchard's own.
    pub credit: String,
}

#[derive(Debug, Clone)]
pub struct Request {
    pub place: Upstream,
    pub sign_in: SignIn,
    pub branch: String,
    pub commit: Commit,
    /// Neither title nor text is sent to a pull request that is open already.
    pub title: String,
    pub text: String,
    /// Only counts for a new one.
    pub draft: bool,
    /// `None` opens a new one.
    pub onto: Option<Onto>,
}

/// The commit is made on top of `before`, so the push only adds to the branch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Onto {
    pub number: u64,
    /// What was sent to it before, and the parent of what is sent now.
    pub before: Commit,
}

/// Whether something arrived. A lost answer leaves that open.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Known {
    No,
    Yes,
    Maybe,
}

/// What arrived of what the owner sent, also if somebody changed or removed it since.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Got {
    /// Our commit, on its branch.
    pub branch: Known,
    pub request: Known,
}

impl Got {
    /// Before the first try.
    pub const NOTHING: Self = Self {
        branch: Known::No,
        request: Known::No,
    };
    /// After a try that nobody saw the end of.
    pub const UNKNOWN: Self = Self {
        branch: Known::Maybe,
        request: Known::Maybe,
    };
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stood {
    Open,
    Closed,
    Merged,
}

/// What Orchard itself read at the place. Only this says whether it is what the owner agreed to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Opened {
    pub number: u64,
    pub stood: Stood,
    pub draft: bool,
    /// `false` if somebody went on with the branch, so that it has something else too.
    pub as_sent: bool,
    /// The commit that has our work since the merge, as GitHub says. After a squash or a rebase
    /// nothing else leads to it. `None` if something else than ours was merged.
    pub merged_as: Option<Commit>,
    /// `false` if somebody else may have opened it from our branch. It is certain only if its number
    /// is an answer to our own opening, or if the same account opened it with exactly our words.
    pub by_us: bool,
    /// The create operation itself answered with this number.
    pub created: bool,
}

/// The owner can have changed both since it was opened.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Words {
    pub title: String,
    pub text: String,
}

/// What there is already of our commit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Found {
    Nothing,
    Ours(Opened),
    /// Somebody opened one for another branch, or changed that of ours.
    Elsewhere {
        number: u64,
        base: String,
    },
    /// Our branch has one without our commit. Somebody put another in its place, or it is an
    /// older one.
    Another {
        number: u64,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Looked {
    pub found: Found,
    pub got: Got,
    /// What somebody else did with it, for people.
    pub says: Option<String>,
}

/// What somebody said who was asked to open it in place of `gh`. Whether there is one now, only a
/// look tells.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Said {
    /// That it is open, and under which number.
    Did(Option<u64>),
    /// Why nothing happened.
    Refused(String),
    /// Why nobody knows.
    Unsure(String),
}

/// It did not get to the end.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Half {
    pub got: Got,
    pub why: String,
}

struct Now {
    opened: Opened,
    has_ours: bool,
    base: String,
}

struct NotOpened {
    error: crate::Error,
    /// GitHub said no, so there is none. Otherwise nobody knows.
    refused: bool,
}

/// What the branch has.
#[derive(Clone, Copy)]
enum At {
    Nothing,
    /// What was sent to the open pull request before, and nothing else.
    Before,
    Ours,
    /// Our commit, and something on top of it.
    More,
    Other,
}

#[derive(Deserialize)]
pub(super) struct Listed {
    number: u64,
    state: String,
    #[serde(default)]
    draft: bool,
    merged_at: Option<String>,
    /// Before a merge it is only a trial of GitHub's own.
    merge_commit_sha: Option<String>,
    pub title: Option<String>,
    pub body: Option<String>,
    /// Missing if that account was removed.
    pub user: Option<Who>,
    pub head: Head,
    pub base: Base,
}

#[derive(Deserialize)]
pub(super) struct Who {
    /// Where people are only named, nobody needs it.
    pub id: Option<u64>,
    pub login: String,
}

#[derive(Deserialize)]
struct Part {
    sha: String,
}

#[derive(Deserialize)]
pub(super) struct Base {
    #[serde(rename = "ref")]
    pub name: String,
    repo: Option<Whose>,
}

impl Listed {
    /// GitHub can change how a line ends, and leaves out what stands behind the last word.
    fn has_words(&self, title: &str, text: &str) -> bool {
        let there = self.body.as_deref().unwrap_or_default();
        let there = there.replace("\r\n", "\n");
        self.title.as_deref() == Some(title)
            && there.trim_end() == text.replace("\r\n", "\n").trim_end()
    }

    fn opened(&self, sent: &Commit, by_us: bool) -> Opened {
        // Somebody can change the branch at any time.
        let as_sent = self.head.sha == sent.as_str();
        let became = self.merge_commit_sha.as_deref();
        let became = became.filter(|_| as_sent && self.merged_at.is_some());
        Opened {
            number: self.number,
            stood: self.stood(),
            draft: self.draft,
            as_sent,
            merged_as: became.and_then(|id| Commit::parse(id).ok()),
            by_us,
            created: false,
        }
    }

    pub fn stood(&self) -> Stood {
        match (&self.merged_at, &*self.state) {
            (Some(_), _) => Stood::Merged,
            (None, "closed") => Stood::Closed,
            _ => Stood::Open,
        }
    }
}

#[derive(Deserialize)]
pub(super) struct Head {
    pub sha: String,
    /// Where the branch is. Missing if that repository was removed.
    pub repo: Option<Whose>,
}

#[derive(Deserialize)]
pub(super) struct Whose {
    pub full_name: String,
}

impl Project {
    pub fn commit_to_send(&self, one: &OneCommit) -> Result<Commit> {
        let who = one.author.strip_suffix('>');
        let Some((name, address)) = who.and_then(|who| who.rsplit_once(" <")) else {
            return failed("The author is not a name and an address");
        };
        let message = format!("{}\n\n{}\n", one.title, one.credit);
        let id = self
            .dated(&format!("@{} +0000", one.at))
            .env("GIT_AUTHOR_NAME", name)
            .env("GIT_AUTHOR_EMAIL", address)
            .env("GIT_COMMITTER_NAME", name)
            .env("GIT_COMMITTER_EMAIL", address)
            .args(["commit-tree", &self.tree(&one.files)?])
            .args(["-p", one.parent.as_str()])
            .args(one.joined.iter().flat_map(|joined| ["-p", joined.as_str()]))
            .word(message.as_bytes())?;
        let commit = Commit::parse(&id)?;
        // Git leaves some signs out of a name. The owner agreed to what they saw.
        let said = self
            .git()
            .args(["show", "--no-patch", "--format=%an <%ae>%n%cn <%ce>%n%B"])
            .arg(commit.as_str())
            .run(b"")?;
        let wanted = format!("{0}\n{0}\n{message}", one.author);
        if String::from_utf8_lossy(&said).trim_end() != wanted.trim_end() {
            return failed("Git made another commit than the one that was shown");
        }
        // So that it stays here, however long sending it takes.
        let keep = format!("refs/orchard/sent/{commit}");
        // Two taps in the same second make the same commit. Git lets a second one wait only 100 ms for
        // a name that is being written, and then says that it failed. One Host has this copy alone.
        static KEEPING: Mutex<()> = Mutex::new(());
        let _keeping = KEEPING.lock().unwrap_or_else(PoisonError::into_inner);
        let kept = self.git().args(["update-ref", &keep, commit.as_str()]);
        kept.run(b"")?;
        Ok(commit)
    }

    /// Brings the commit there, or finds the pull request of an earlier try. `got` is how far that
    /// one came. If there is none yet, write down that the branch arrived and then call
    /// [`Project::ask_for`]. After a stop, a second one could be opened otherwise. `may_push` is asked
    /// after every look at the place and right before something leaves, because the looks can have taken
    /// minutes. If it says why not, nothing leaves. Only whether the pull request still takes a later commit
    /// is asked once more after it.
    pub fn bring(
        &self,
        one: &Request,
        mut got: Got,
        may_push: impl FnOnce() -> std::result::Result<(), String>,
    ) -> std::result::Result<Option<Opened>, Half> {
        if let Some(onto) = &one.onto {
            return self.bring_onto(one, onto, got, may_push);
        }
        // Until something new is known, what an earlier try left still counts.
        let half = |got, error: crate::Error| Half {
            got,
            why: error.to_string(),
        };
        // First, because the branch of a merged one can be gone, and must not come back.
        let found = one.find(got.branch == Known::Yes, None);
        match found.map_err(|error| half(got, error))? {
            Found::Ours(opened) => return Ok(Some(opened)),
            // Of one whose answer was lost, this proves nothing yet. See [`Project::look`].
            Found::Nothing => {}
            other => {
                let why = one.says(&other).unwrap_or_default();
                return Err(Half { got, why });
            }
        }
        (self.push(one, &mut got, may_push)).map_err(|error| half(got, error))?;
        Ok(None)
    }

    /// Brings a later commit to the pull request that is known by its number. So nothing here
    /// searches for one or adds a branch.
    fn bring_onto(
        &self,
        one: &Request,
        onto: &Onto,
        mut got: Got,
        may_push: impl FnOnce() -> std::result::Result<(), String>,
    ) -> std::result::Result<Option<Opened>, Half> {
        let half = |got, error: crate::Error| Half {
            got,
            why: error.to_string(),
        };
        let now = one.asked(onto).map_err(|error| half(got, error))?;
        if now.has_ours {
            return Ok(Some(now.opened));
        }
        if now.opened.stood != Stood::Open && got.request == Known::Maybe {
            let why = not_shown(onto.number);
            return Err(Half { got, why });
        }
        (one.still_takes(onto, &now)).map_err(|error| half(got, error))?;
        // `may_push` can take minutes, and in that time somebody can end the draft.
        let may_push = || {
            may_push()?;
            let now = one.asked(onto).map_err(|error| error.to_string())?;
            let takes = one.still_takes(onto, &now);
            takes.map_err(|error| error.to_string())
        };
        (self.push(one, &mut got, may_push)).map_err(|error| half(got, error))?;
        Ok(None)
    }

    /// What is there now of an earlier try, which left `got`. It sends nothing. What was sent can
    /// arrive after this looked. So something that may be there is only missing if `settled`: the
    /// caller waited long enough.
    pub fn look(&self, one: &Request, got: Got, settled: bool) -> Result<Looked> {
        let onto = one.onto.as_ref().map(|onto| one.asked(onto));
        let onto = onto.transpose()?;
        if let Some(now) = &onto
            && now.has_ours
        {
            return Ok(Looked {
                found: Found::Ours(now.opened.clone()),
                got: Got {
                    branch: Known::Yes,
                    request: Known::Yes,
                },
                says: None,
            });
        }
        let missing = |before| match before {
            Known::Maybe if settled => Known::No,
            before => before,
        };
        let at = self.branch_at(one)?;
        let branch = match at {
            At::Ours | At::More => Known::Yes,
            At::Nothing | At::Before | At::Other => missing(got.branch),
        };
        if let (Some(now), Some(onto)) = (onto, &one.onto) {
            let open = now.opened.stood == Stood::Open;
            // Also of one that is closed, because GitHub can answer with something older.
            let request = missing(got.request);
            return Ok(Looked {
                found: Found::Nothing,
                got: Got { branch, request },
                says: match at {
                    _ if !open && request == Known::Maybe => None,
                    _ if !open => Some(one.too_late(onto.number, now.opened.stood)),
                    At::Ours => None,
                    At::Before if branch != Known::Yes => None,
                    at => Some(one.somebody_changed(at)),
                },
            });
        }
        let found = one.find(branch == Known::Yes, None)?;
        let request = match found {
            Found::Ours(_) => Known::Yes,
            _ => missing(got.request),
        };
        let says = match (&found, at) {
            (Found::Ours(_), _) | (_, At::Ours) => one.says(&found),
            (_, At::Nothing) if branch != Known::Yes => one.says(&found),
            (_, at) => one.says(&found).or_else(|| Some(one.somebody_changed(at))),
        };
        Ok(Looked {
            found,
            got: Got { branch, request },
            says,
        })
    }

    /// Adds the branch if there is none of this name, or a commit on top of what was sent to an open
    /// pull request. Nothing that is there is ever changed or taken away, and what arrived once is
    /// not sent again: its pull request can be merged and its branch removed.
    fn push(
        &self,
        one: &Request,
        got: &mut Got,
        may_push: impl FnOnce() -> std::result::Result<(), String>,
    ) -> Result<()> {
        // An open pull request follows its branch by itself. So whatever may be on the branch may be
        // in it too, until it says so itself.
        let arrived = |got: &mut Got, branch| {
            got.branch = branch;
            if one.onto.is_some() {
                got.request = Known::Maybe;
            }
        };
        match self.branch_at(one)? {
            At::Ours => {
                arrived(got, Known::Yes);
                return Ok(());
            }
            At::More => {
                arrived(got, Known::Yes);
                return refused(one.somebody_changed(At::More));
            }
            At::Nothing if got.branch != Known::Yes && one.onto.is_none() => {}
            At::Before if got.branch != Known::Yes => {}
            at => return refused(one.somebody_changed(at)),
        }
        let branch = format!("refs/heads/{}", one.branch);
        let before = one.onto.as_ref().map_or("", |onto| onto.before.as_str());
        let push = self
            .toward(&one.place, Some(&one.sign_in))
            .args(["push", "--quiet", "--no-verify", "--no-follow-tags"])
            .arg("--recurse-submodules=no")
            // Nothing after the colon: only if there is no such branch. Otherwise only if it is still
            // at the commit below ours, and then this forces nothing.
            .arg(format!("--force-with-lease={branch}:{before}"))
            .args(["--", &one.place.address])
            .arg(format!("{}:{branch}", one.commit));
        may_push().or_else(refused)?;
        let Err(error) = push.run_within(SENDING, b"") else {
            arrived(got, Known::Yes);
            return Ok(());
        };
        // Only the answer can be lost.
        match self.branch_at(one) {
            Ok(At::Ours) => {
                arrived(got, Known::Yes);
                Ok(())
            }
            Ok(At::More) => {
                arrived(got, Known::Yes);
                refused(one.somebody_changed(At::More))
            }
            Ok(At::Other) => refused(one.somebody_changed(At::Other)),
            looked => {
                // Without a clear no, it can still arrive.
                if looked.is_err() || !error.to_string().contains("rejected]") {
                    arrived(got, Known::Maybe);
                }
                refused(format!(
                    "The branch {} could not be sent to {}: {error}",
                    one.branch, one.place.repository
                ))
            }
        }
    }

    /// Opens the pull request for the branch that [`Project::bring`] left there, but only if the
    /// branch still has our commit. After that look somebody can change it within the same second,
    /// and then this says what was opened. Or waits until the open one has a later commit. `may_open`
    /// is asked right before a new one is opened, because the push can have taken minutes.
    pub fn ask_for(
        &self,
        one: &Request,
        mut got: Got,
        may_open: impl FnOnce() -> std::result::Result<(), String>,
    ) -> std::result::Result<Opened, Half> {
        got.branch = Known::Yes;
        if let Some(onto) = &one.onto {
            return one.has_arrived(onto);
        }
        self.is_still_ours(one, got)?;
        may_open().map_err(|why| Half { got, why })?;
        let NotOpened { error, refused } = match one.ask_to_open() {
            Ok(listed) => return one.as_opened(&listed, got),
            Err(why) => why,
        };
        // Only the answer was lost, or GitHub refuses it because the one before arrived. By then
        // somebody can have gone on with the branch.
        if (!refused || got.request == Known::Maybe)
            && let Ok(Found::Ours(opened)) = one.find(true, None)
        {
            return Ok(opened);
        }
        if !refused {
            got.request = Known::Maybe;
        }
        let why = error.to_string();
        Err(Half { got, why })
    }

    /// The same for a new one that `open` opens. Whatever it says, only one that is there counts.
    pub fn ask_for_through(
        &self,
        one: &Request,
        mut got: Got,
        open: impl FnOnce() -> Said,
    ) -> std::result::Result<Opened, Half> {
        got.branch = Known::Yes;
        self.is_still_ours(one, got)?;
        let said = open();
        let made = match said {
            Said::Did(number) => number,
            _ => None,
        };
        let refused = matches!(said, Said::Refused(_));
        if !refused {
            got.request = Known::Maybe;
        }
        // GitHub can take a moment to show it.
        let pauses = if refused { &ARRIVES[..1] } else { &ARRIVES };
        let mut found = Ok(Found::Nothing);
        for pause in pauses {
            std::thread::sleep(one.place.again * *pause);
            found = one.find(true, made);
            match found {
                Ok(Found::Ours(opened)) => return Ok(opened),
                Ok(Found::Nothing) => {}
                _ => break,
            }
        }
        let there = match found {
            Ok(found) => one.says(&found),
            Err(error) => Some(error.to_string()),
        };
        let why = match (said, there) {
            (Said::Did(_), there) => format!(
                "It was said to be open, but nobody found one with your commit at {}.{}",
                one.place.repository,
                there.map_or(String::new(), |there| format!(" {there}")),
            ),
            (Said::Refused(why) | Said::Unsure(why), None) => why,
            (Said::Refused(why) | Said::Unsure(why), Some(there)) => format!("{why} {there}"),
        };
        Err(Half { got, why })
    }

    fn is_still_ours(&self, one: &Request, got: Got) -> std::result::Result<(), Half> {
        let why = match self.branch_at(one) {
            Ok(At::Ours) => return Ok(()),
            Ok(at) => one.somebody_changed(at),
            Err(error) => error.to_string(),
        };
        Err(Half { got, why })
    }

    fn branch_at(&self, one: &Request) -> Result<At> {
        let branch = format!("refs/heads/{}", one.branch);
        let said = self
            .toward(&one.place, Some(&one.sign_in))
            .args(["ls-remote", "--refs", "--", &one.place.address, &branch])
            .output_within(super::sending::ASKING, b"")?;
        if !said.status.success() {
            let said = self::said(&said.stderr, 300);
            return refused(format!(
                "The branches of {} could not be read: {said}",
                one.place.repository
            ));
        }
        let said = String::from_utf8_lossy(&said.stdout).into_owned();
        let mut there = said.lines().filter_map(|line| line.split_once('\t'));
        Ok(match there.find(|(_, name)| *name == branch) {
            None => At::Nothing,
            Some((id, _)) if id == one.commit.as_str() => At::Ours,
            Some((id, _)) if one.onto.as_ref().is_some_and(|it| id == it.before.as_str()) => {
                At::Before
            }
            Some(_) => {
                let branch = Upstream {
                    name: format!("{} at {}", one.branch, one.place.name),
                    branch: one.branch.clone(),
                    ..one.place.clone()
                };
                let there = self.read_upstream(&branch, Some(&one.sign_in))?;
                match self.is_ancestor(&one.commit, &there)? {
                    true => At::More,
                    false => At::Other,
                }
            }
        })
    }
}

fn not_shown(number: u64) -> String {
    format!("GitHub does not show the later commit in #{number} yet.")
}

impl Request {
    fn somebody_changed(&self, at: At) -> String {
        let (branch, repository) = (&self.branch, &self.place.repository);
        match at {
            At::Nothing => format!("The branch {branch} is not at {repository} any more."),
            At::Before => format!(
                "The branch {branch} at {repository} has only what you sent before. Somebody took \
                 the later commit out."
            ),
            At::More => format!("Somebody went on with the branch {branch} at {repository}."),
            At::Ours | At::Other => format!(
                "{repository} has a branch {branch} with something else in it. Orchard changed \
                 nothing there."
            ),
        }
    }

    fn says(&self, found: &Found) -> Option<String> {
        let Upstream {
            repository,
            branch: ours,
            ..
        } = &self.place;
        match found {
            Found::Nothing | Found::Ours(_) => None,
            Found::Elsewhere { number, base } => Some(format!(
                "Pull request #{number} at {repository} has this commit, but it is for {base} and \
                 not for {ours}."
            )),
            Found::Another { number } => Some(format!(
                "Pull request #{number} at {repository} is from this branch, but without this \
                 commit."
            )),
        }
    }

    fn asked(&self, onto: &Onto) -> Result<Now> {
        let number = onto.number;
        let one = match self.numbered(number)? {
            Ok(one) => one,
            Err(why) => return refused(why),
        };
        let opened = one.opened(&self.commit, true);
        let only_before = one.head.sha == onto.before.as_str();
        Ok(Now {
            // Somebody can have gone on with the branch.
            has_ours: opened.as_sent || !only_before && self.has_ours(number)?,
            base: one.base.name,
            opened,
        })
    }

    /// Whether the pull request is still one that a later commit can go onto. What its branch has is
    /// asked right before the push.
    fn still_takes(&self, onto: &Onto, now: &Now) -> Result<()> {
        let (number, repository) = (onto.number, &self.place.repository);
        if now.opened.stood != Stood::Open {
            return refused(self.too_late(number, now.opened.stood));
        }
        if now.base != self.place.branch {
            return refused(format!(
                "Pull request #{number} at {repository} is for {} now, and not for {}.",
                plain(now.base.as_bytes(), 200),
                self.place.branch
            ));
        }
        // Only work that nobody accepted yet goes onto one as a draft. Somebody may merge this one now.
        if self.draft && !now.opened.draft {
            return refused(format!(
                "Pull request #{number} at {repository} is no draft any more, and nobody accepted this \
                 commit yet."
            ));
        }
        Ok(())
    }

    fn too_late(&self, number: u64, stood: Stood) -> String {
        let became = match stood {
            Stood::Merged => "merged",
            Stood::Closed | Stood::Open => "closed",
        };
        format!(
            "Pull request #{number} at {} was {became} before the later commit arrived, so it does \
             not have it. Send it anew.",
            self.place.repository
        )
    }

    /// Our commit is on the branch now. GitHub can take a moment until its pull request has it. Until
    /// then every answer without it can be an older one, whatever else it says, so nobody knows.
    fn has_arrived(&self, onto: &Onto) -> std::result::Result<Opened, Half> {
        let got = Got {
            branch: Known::Yes,
            request: Known::Maybe,
        };
        let half = |why| Err(Half { got, why });
        for pause in ARRIVES {
            std::thread::sleep(self.place.again * pause);
            let now = match self.asked(onto) {
                Ok(now) => now,
                Err(error) => return half(error.to_string()),
            };
            if now.has_ours {
                return Ok(now.opened);
            }
        }
        half(not_shown(onto.number))
    }

    /// The pull request that was opened for exactly this commit, also if it is closed or merged.
    /// `sent` if our branch was there. Then somebody can have gone on with it since. `made` is the
    /// number that our own opening was answered with.
    fn find(&self, sent: bool, made: Option<u64>) -> Result<Found> {
        let repository = &self.place.repository;
        let owner = repository.split('/').next().unwrap_or_default();
        let head = format!("head={owner}:{}", self.branch);
        let all: Vec<Listed> = self.list("pulls", &["state=all", &head])?;
        // The same owner can have a copy of the repository, with a branch of the same name.
        let is_here = |whose: &Whose| whose.full_name.eq_ignore_ascii_case(repository);
        let here = all.iter();
        let here = here.filter(|one| one.head.repo.as_ref().is_some_and(is_here));
        let here: Vec<_> = here.collect();
        let exactly = here.iter().copied();
        let exactly = exactly.filter(|one| one.head.sha == self.commit.as_str());
        let mut found = self.for_our_base(exactly, made)?;
        if sent && found == Found::Nothing {
            found = self.by_its_commits(&here, made)?;
        }
        if !matches!(found, Found::Ours(_)) && all.len() >= PAGE {
            return refused(format!(
                "{repository} has too many pull requests from {} to look through, so nobody knows \
                 whether one of them is yours.",
                self.branch
            ));
        }
        Ok(found)
    }

    /// Also one that was merged as something else and whose branch was removed.
    fn by_its_commits(&self, all: &[&Listed], made: Option<u64>) -> Result<Found> {
        let (mut ours, mut another, mut unknown) = (Vec::new(), Found::Nothing, None);
        for one in all {
            match self.has_ours(one.number) {
                Ok(true) => ours.push(*one),
                Ok(false) if another == Found::Nothing => {
                    another = Found::Another { number: one.number };
                }
                Ok(false) => {}
                Err(error) => unknown = Some(error),
            }
        }
        match (self.for_our_base(ours.into_iter(), made)?, unknown) {
            (Found::Ours(found), _) => Ok(Found::Ours(found)),
            (_, Some(error)) => Err(error),
            (Found::Nothing, None) => Ok(another),
            (found, None) => Ok(found),
        }
    }

    fn has_ours(&self, number: u64) -> Result<bool> {
        let parts: Vec<Part> = self.list(&format!("pulls/{number}/commits"), &[])?;
        let has = parts.iter().any(|part| part.sha == self.commit.as_str());
        if !has && parts.len() >= PAGE {
            return refused(format!(
                "Pull request #{number} at {} has too many commits to look through, so nobody \
                 knows whether yours is one of them.",
                self.place.repository
            ));
        }
        Ok(has)
    }

    /// The inner error is an answer that says nothing about this one. The outer one is no answer at
    /// all, so another one would get none either.
    pub fn stands(&self, number: u64) -> Result<std::result::Result<Opened, String>> {
        Ok(self.stands_and_says(number)?.map(|(one, _)| one))
    }

    /// For ancestry only. A merge of another head is no proof that the accepted work arrived.
    pub fn merge_commit(&self, number: u64) -> Result<Option<Commit>> {
        let Ok(one) = self.numbered(number)? else {
            return Ok(None);
        };
        if one.merged_at.is_none() || one.base.name != self.place.branch {
            return Ok(None);
        }
        Ok(one.merge_commit_sha.and_then(|id| Commit::parse(&id).ok()))
    }

    pub fn stands_and_says(
        &self,
        number: u64,
    ) -> Result<std::result::Result<(Opened, Words), String>> {
        Ok(self.numbered(number)?.map(|one| {
            let words = Words {
                title: one.title.clone().unwrap_or_default(),
                text: one.body.clone().unwrap_or_default(),
            };
            (one.opened(&self.commit, true), words)
        }))
    }

    fn numbered(&self, number: u64) -> Result<std::result::Result<Listed, String>> {
        self.sign_in.numbered(&self.place, number)
    }

    fn list<T: DeserializeOwned>(&self, what: &str, fields: &[&str]) -> Result<Vec<T>> {
        let fields: Vec<_> = ["per_page=100"].iter().chain(fields).copied().collect();
        self.read(what, &fields)
    }

    fn read<T: DeserializeOwned>(&self, what: &str, fields: &[&str]) -> Result<T> {
        let path = format!("repos/{}/{what}", self.place.repository);
        let mut args = vec!["--method", "GET", &path];
        args.extend(fields.iter().flat_map(|field| ["--raw-field", *field]));
        let answer = self.sign_in.api(&self.place, &args, b"")?;
        serde_json::from_slice(&answer).or_else(|_| {
            failed(format!(
                "{} answered about its pull requests in an unknown form",
                self.place.host
            ))
        })
    }

    /// The one for the base that the owner agreed to, or else one for another. Of several, the one that
    /// certainly is ours.
    fn for_our_base<'a>(
        &self,
        all: impl Iterator<Item = &'a Listed>,
        made: Option<u64>,
    ) -> Result<Found> {
        let (ours, others): (Vec<_>, Vec<_>) =
            all.partition(|one| one.base.name == self.place.branch);
        let Some(first) = ours.first() else {
            return Ok(others
                .last()
                .map_or(Found::Nothing, |one| Found::Elsewhere {
                    number: one.number,
                    base: plain(one.base.name.as_bytes(), 200),
                }));
        };
        let mut by_us = ours.iter().find(|one| Some(one.number) == made);
        let as_written = |one: &&&Listed| one.has_words(&self.title, &self.text);
        if by_us.is_none()
            && ours.iter().any(|one| as_written(&one))
            && let Some(me) = self.sign_in.signed_in_as(&self.place)?
        {
            let mine = |one: &&&Listed| one.user.as_ref().is_some_and(|who| who.login == me.login);
            by_us = ours.iter().find(|one| as_written(one) && mine(one));
        }
        let one = by_us.unwrap_or(first);
        let mut opened = one.opened(&self.commit, by_us.is_some());
        opened.created = made == Some(one.number);
        Ok(Found::Ours(opened))
    }

    fn ask_to_open(&self) -> std::result::Result<Listed, NotOpened> {
        let mut what = json!({
            "title": self.title,
            "body": self.text,
            "head": self.branch,
            "base": self.place.branch,
        });
        if self.draft {
            what["draft"] = json!(true);
        }
        let path = format!("repos/{}/pulls", self.place.repository);
        let args = ["--method", "POST", &path, "--input", "-"];
        let lost = |error| NotOpened {
            error,
            refused: false,
        };
        let answer = self
            .sign_in
            .ask(&self.place, &args, what.to_string().as_bytes())
            .map_err(lost)?;
        if !answer.status.success() {
            // It never asked without a sign-in, and it names every refusal by its number.
            let refused = answer.status.code() == Some(4)
                || String::from_utf8_lossy(&answer.stderr).contains("(HTTP 4");
            return Err(NotOpened {
                error: crate::Error::Refused(no_answer(&self.place, &answer)),
                refused,
            });
        }
        serde_json::from_slice(&answer.stdout).map_err(|_| {
            let why = "The answer about the pull request has an unknown form";
            lost(crate::Error::Failed(why.into()))
        })
    }

    /// What was opened, if it has our commit. Between the last look and the opening somebody can
    /// have put something else in its place.
    fn as_opened(&self, one: &Listed, got: Got) -> std::result::Result<Opened, Half> {
        let mut opened = one.opened(&self.commit, true);
        opened.created = true;
        if opened.as_sent {
            return Ok(opened);
        }
        let (number, repository) = (one.number, &self.place.repository);
        let (request, why) = match self.has_ours(number) {
            Ok(true) => return Ok(opened),
            Ok(false) => (
                Known::No,
                format!(
                    "Somebody put something else into the branch {} just before pull request \
                     #{number} at {repository} was opened from it. That one was opened as you, and \
                     it does not have your commit. Close it there if nobody should merge it.",
                    self.branch
                ),
            ),
            Err(error) => (
                Known::Maybe,
                format!(
                    "Pull request #{number} at {repository} was opened, but somebody changed its \
                     branch, and nobody knows what is in it now: {error}"
                ),
            ),
        };
        let got = Got { request, ..got };
        Err(Half { got, why })
    }
}

impl SignIn {
    /// The inner error is an answer that says nothing about it.
    pub(super) fn numbered(
        &self,
        place: &Upstream,
        number: u64,
    ) -> Result<std::result::Result<Listed, String>> {
        let Upstream {
            host, repository, ..
        } = place;
        let path = format!("repos/{repository}/pulls/{number}");
        let answer = self.ask(place, &["--method", "GET", &path], b"")?;
        if !answer.status.success() {
            // It names every answer of the host by its number. 401 is about the sign-in.
            let said = String::from_utf8_lossy(&answer.stderr);
            let why = match said.contains("(HTTP 404") {
                true => format!(
                    "There is no pull request #{number} in {repository} at {host}, or your sign-in \
                     in gh may not see it."
                ),
                false => no_answer(place, &answer),
            };
            let answered = said.contains("(HTTP ") && !said.contains("(HTTP 401");
            return if answered { Ok(Err(why)) } else { refused(why) };
        }
        let Ok(one) = serde_json::from_slice::<Listed>(&answer.stdout) else {
            let why = format!("{host} answered about #{number} in an unknown form.");
            return Ok(Err(why));
        };
        // A repository that was renamed answers under its old name too, and so can another one that
        // has taken that name since.
        let there = one.base.repo.as_ref().map(|repo| &*repo.full_name);
        if one.number != number || !there.is_some_and(|it| it.eq_ignore_ascii_case(repository)) {
            return Ok(Err(format!(
                "{host} was asked about #{number} at {repository} and answered about #{} at {}.",
                one.number,
                there.map_or("another place".into(), |it| plain(it.as_bytes(), 200)),
            )));
        }
        Ok(Ok(one))
    }
}
