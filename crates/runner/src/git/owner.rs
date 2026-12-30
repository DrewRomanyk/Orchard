use std::{
    collections::BTreeSet,
    fs,
    io::{self, BufRead, BufReader},
    os::unix::fs::symlink,
    path::{Path, PathBuf},
    time::Duration,
};

use super::{
    Branch, Commit, FETCH, Git, Name, Project, plain::all_plain, read_reference, swap_reference,
};
use crate::{
    error::{Error, Result, refused},
    text::{folded, plain},
};

/// A repository can be large, or made to never finish.
const FETCHING: Duration = Duration::from_secs(600);

/// A repository can hold more names than anybody reads.
const MOST_LOOKED_AT: usize = 20_000;

/// A branch of this very name leaves no room for Orchard's.
const OURS: &str = "refs/heads/orchard";
/// Names that then cannot exist. [`Branch::beside`] makes others.
const BELOW: &str = "refs/heads/orchard/";
const BLOCKED: &str = "The repository has a branch named orchard, so git cannot add Orchard's own \
                       branches, which start with \"orchard/\". Give that branch another name.";

/// Whether Orchard gave a branch this name, or [`Branch::beside`] for a result such as `r12`.
fn is_ours(name: &str) -> bool {
    let beside = |rest: &str| {
        let number = rest.rsplit_once("-r").map_or("", |(_, number)| number);
        !number.is_empty() && number.bytes().all(|one| one.is_ascii_digit())
    };
    name == "orchard"
        || name.starts_with("orchard/")
        || name.strip_prefix("orchard-").is_some_and(beside)
}

impl Branch {
    /// Another name for one accepted result, for when something is in the way of the branch
    /// itself. Nothing else gets this name, and it needs no folder `orchard`.
    #[must_use]
    pub fn beside(&self, result: &Name) -> Self {
        Self(format!("{}-{}", self.0.replace('/', "-"), result.as_str()))
    }
}

/// Without `confirmed` the folder's repository must be inside it.
#[derive(Debug, Clone, Copy)]
pub struct Chosen<'a> {
    pub folder: &'a Path,
    /// [`Repository::git`] as the owner saw and confirmed it, for a worktree of a repository
    /// that is somewhere else. No other path is accepted then.
    pub confirmed: Option<&'a Path>,
}

impl<'a> From<&'a Path> for Chosen<'a> {
    fn from(folder: &'a Path) -> Self {
        let confirmed = None;
        Self { folder, confirmed }
    }
}

impl<'a> From<&'a PathBuf> for Chosen<'a> {
    fn from(folder: &'a PathBuf) -> Self {
        folder.as_path().into()
    }
}

/// The repository a folder really belongs to. A `.git` file or link can name any other one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Repository {
    /// Where its branches and objects are, as a real path.
    pub git: PathBuf,
    /// Whether that is inside the folder. If not, show `git` to the owner before using it.
    pub inside: bool,
    /// Such as `next`. `None` if the folder stands on none, or if that cannot be told from its
    /// `HEAD` alone.
    pub branch: Option<String>,
    /// The newest commit of that branch. `None` if it has none yet, or if git's own small files do
    /// not say it plainly. Reading the branch then says why.
    pub commit: Option<Commit>,
}

#[derive(Clone, Copy)]
pub(super) enum View {
    WithRefs,
    ObjectsOnly,
}

impl Repository {
    /// Follows what git would follow. Runs nothing and reads no settings.
    pub fn of(folder: &Path) -> Result<Self> {
        let folder = folder.canonicalize()?;
        let Some(git) = git_folder(&folder)? else {
            return refused("That folder is not the top of a git repository");
        };
        // A worktree has a HEAD of its own, and shares the rest.
        let own = git;
        let git = match read_line(&own.join("commondir"))? {
            Some(shared) => own.join(shared).canonicalize()?,
            None => own.clone(),
        };
        if !(git.join("objects").is_dir() && git.join("refs").is_dir()) {
            return refused("That folder is not a git repository");
        }
        let inside = git.starts_with(&folder);
        // A reftable keeps the real HEAD somewhere else.
        let elsewhere = fs::symlink_metadata(git.join("reftable")).is_ok();
        let branch = if elsewhere { None } else { stands_on(&own) };
        let commit = branch.as_ref().and_then(|name| newest(&git, name));
        Ok(Self {
            git,
            inside,
            branch,
            commit,
        })
    }

    /// Which commits are reachable from local branches, including ones the owner renamed.
    /// A tag, remote-tracking reference or loose object alone does not count. The Host
    /// gives this lookup a new, private folder independent of the project being deleted.
    pub fn on_local_branches(
        owner: Chosen<'_>,
        window: &Path,
        commits: &[Commit],
        limit: Duration,
    ) -> Result<Vec<bool>> {
        let owner = Self::chosen(owner, "refs/heads/orchard-")?;
        fs::create_dir(window)?;
        Project::through(&owner, window, View::WithRefs, limit, |window| {
            super::reachable_from(window, limit, commits, "--branches")
        })
    }

    /// The names of its branches in the order of the alphabet, at most `most`. Orchard's own are left out.
    /// Like [`Repository::of`] it runs nothing and follows no link. What cannot be read is not there.
    #[must_use]
    pub fn branches(&self, most: usize) -> Vec<String> {
        let mut all = BTreeSet::new();
        if fs::symlink_metadata(self.git.join("reftable")).is_ok() {
            return Vec::new();
        }
        let packed = self.git.join("packed-refs");
        if fs::symlink_metadata(&packed).is_ok_and(|facts| facts.is_file())
            && let Ok(file) = fs::File::open(packed)
        {
            // Git keeps names in any encoding, and a name that is no text cannot be chosen here.
            let lines = BufReader::new(file).split(b'\n').map_while(io::Result::ok);
            let names = lines.take(MOST_LOOKED_AT).filter_map(|line| {
                let line = str::from_utf8(&line).ok()?;
                let (commit, name) = line.split_once(" refs/heads/")?;
                Commit::parse(commit).ok().map(|_| name.to_owned())
            });
            all.extend(names);
        }
        let mut folders = vec![(self.git.join("refs/heads"), String::new())];
        let mut looked_at = 0;
        while let Some((folder, before)) = folders.pop() {
            if !fs::symlink_metadata(&folder).is_ok_and(|facts| facts.is_dir()) {
                continue;
            }
            for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
                looked_at += 1;
                if looked_at > MOST_LOOKED_AT {
                    break;
                }
                let (Ok(kind), Ok(name)) = (entry.file_type(), entry.file_name().into_string())
                else {
                    continue;
                };
                let name = format!("{before}{name}");
                if kind.is_dir() {
                    folders.push((entry.path(), format!("{name}/")));
                } else if kind.is_file() {
                    all.insert(name);
                }
            }
        }
        let all = all.into_iter();
        let all = all.filter(|name| is_branch_name(name) && !is_ours(name));
        all.take(most).collect()
    }

    /// `reference` is the branch that is going to be read or written.
    pub(super) fn chosen(chosen: Chosen<'_>, reference: &str) -> Result<Self> {
        let found = Self::of(chosen.folder)?;
        let expected = match chosen.confirmed {
            Some(path) => path == found.git,
            None => found.inside,
        };
        if !expected {
            return refused(format!(
                "{} belongs to the repository at {}. Confirm that exact path to use it.",
                chosen.folder.display(),
                found.git.display()
            ));
        }
        found.has_plain_parts(reference)?;
        Ok(found)
    }

    /// A link in here could lead to yet another repository. Anything but a file or a folder could
    /// keep git waiting for ever.
    fn has_plain_parts(&self, reference: &str) -> Result<()> {
        if fs::symlink_metadata(self.git.join("reftable")).is_ok() {
            return refused(
                "The repository keeps its branches as a reftable, which Orchard cannot use",
            );
        }
        if fs::symlink_metadata(self.git.join("objects/info/alternates")).is_ok() {
            return refused(
                "The repository borrows objects from another one. To make it complete, run \
                 \"git repack -a -d\" there and delete .git/objects/info/alternates.",
            );
        }
        let folders = [
            "objects",
            "objects/pack",
            "objects/info",
            "refs",
            "refs/heads",
            "refs/heads/orchard",
            "worktrees",
        ];
        let ours = fs::symlink_metadata(self.git.join(OURS));
        let blocked = ours.is_ok_and(|facts| facts.is_file());
        if blocked && reference.starts_with(BELOW) {
            return refused(BLOCKED);
        }
        let folders = folders.iter().filter(|part| !blocked || **part != OURS);
        if fs::symlink_metadata(self.git.join(reference)).is_ok_and(|facts| facts.is_dir()) {
            return refused(format!(
                "Your repository has other branches whose names start with \"{}/\", and git \
                 cannot have both. Give those another name.",
                reference.trim_start_matches("refs/heads/")
            ));
        }
        let files = ["HEAD", "packed-refs", "shallow"];
        let above = Path::new(reference).ancestors().skip(1);
        let above = above.filter(|part| part.starts_with("refs"));
        let folders = folders.map(Path::new).chain(above);
        let files = files.iter().chain([&reference]).map(Path::new);
        let parts = folders.map(|f| (f, true)).chain(files.map(|f| (f, false)));
        for (part, is_folder) in parts {
            let plain = match fs::symlink_metadata(self.git.join(part)) {
                Ok(facts) => is_folder == facts.is_dir() && is_folder != facts.is_file(),
                Err(error) => error.kind() == io::ErrorKind::NotFound,
            };
            if !plain {
                return not_its_own(part, Path::new(""));
            }
        }
        let own = |line: &Path| line.to_str().is_some_and(|id| Commit::parse(id).is_ok());
        if !read_line(&self.git.join(reference))?.is_none_or(|line| own(&line)) {
            return refused(format!(
                "{reference} in the repository does not hold a commit"
            ));
        }
        all_plain(&self.git)
    }

    fn checked_out(&self, branch: &Branch) -> Result<bool> {
        let mut heads = vec![self.git.join("HEAD")];
        match fs::read_dir(self.git.join("worktrees")) {
            Ok(entries) => {
                for entry in entries {
                    heads.push(entry?.path().join("HEAD"));
                }
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        // Where the disk does not tell letters by their case, both names are the same file.
        let same = fs::symlink_metadata(self.git.join("head")).is_ok();
        let name = |line: &Path| match same {
            true => folded(line.as_os_str()),
            false => line.to_string_lossy().into_owned(),
        };
        let wanted = name(Path::new(&format!("ref: {}", branch.reference())));
        for head in heads {
            if read_line(&head)?.is_some_and(|line| name(&line) == wanted) {
                return Ok(true);
            }
        }
        Ok(false)
    }
}

/// Says what is there, so that the owner can find it. Deleting it could lose somebody's commits.
fn in_the_way(name: &str, at: &Commit, before: Option<&Commit>) -> Result<()> {
    let at = short(at);
    let found = match before {
        None => format!(
            "Your repository already has a branch {name}, at commit {at}, and Orchard did not \
             put it there."
        ),
        Some(before) => format!(
            "Somebody changed the branch {name} in your repository: it is at commit {at} now, \
             and Orchard left it at {}.",
            short(before)
        ),
    };
    refused(format!(
        "{found} Orchard leaves it as it is. Give that branch another name to keep its commits."
    ))
}

fn short(commit: &Commit) -> &str {
    commit.as_str().get(..12).unwrap_or(commit.as_str())
}

pub(super) fn not_its_own(path: &Path, git: &Path) -> Result<()> {
    let path = path.strip_prefix(git).unwrap_or(path).display();
    refused(format!(
        "{path} in the repository is not a plain file or folder"
    ))
}

/// The folder behind `.git`, or the folder itself if it is a bare repository.
fn git_folder(folder: &Path) -> Result<Option<PathBuf>> {
    let git = folder.join(".git");
    match fs::metadata(&git) {
        Ok(facts) if facts.is_dir() => Ok(Some(git.canonicalize()?)),
        Ok(facts) if facts.is_file() => {
            let named = read_line(&git)?;
            let named = named.as_deref().and_then(Path::to_str);
            match named.and_then(|line| line.strip_prefix("gitdir: ")) {
                Some(path) => Ok(Some(folder.join(path).canonicalize()?)),
                None => refused("The .git file in that folder names no repository"),
            }
        }
        Ok(_) => refused("The .git in that folder is neither a file nor a folder"),
        Err(_) => Ok(folder.join("HEAD").is_file().then(|| folder.to_owned())),
    }
}

/// Whatever is odd in the HEAD is no reason to refuse the folder.
fn stands_on(git: &Path) -> Option<String> {
    let head = git.join("HEAD");
    // Git takes the name of a link as the branch, whatever the file behind it says.
    if !fs::symlink_metadata(&head).ok()?.is_file() {
        return None;
    }
    let line = read_line(&head).ok()??;
    let name = line.to_str()?.strip_prefix("ref:")?.trim_start();
    let name = name.strip_prefix("refs/heads/")?;
    is_branch_name(name).then(|| name.to_owned())
}

/// From the file that holds it or else from the packed ones. Nothing is read through a link.
fn newest(git: &Path, branch: &str) -> Option<Commit> {
    let reference = format!("refs/heads/{branch}");
    let mut at = git.to_owned();
    for part in Path::new(&reference) {
        at.push(part);
        match fs::symlink_metadata(&at) {
            Ok(facts) if facts.is_symlink() => return None,
            Ok(_) => {}
            Err(_) => return packed(git, &reference),
        }
    }
    Commit::parse(read_line(&at).ok()??.to_str()?).ok()
}

fn packed(git: &Path, reference: &str) -> Option<Commit> {
    let all = git.join("packed-refs");
    if !fs::symlink_metadata(&all).ok()?.is_file() {
        return None;
    }
    // Git keeps names in any encoding, so another branch can have one that is no text.
    let lines = BufReader::new(fs::File::open(all).ok()?).split(b'\n');
    let mut lines = lines.map_while(io::Result::ok);
    let commit = lines.find_map(|line| {
        let commit = line.strip_suffix(reference.as_bytes())?;
        commit.strip_suffix(b" ").map(<[u8]>::to_vec)
    })?;
    Commit::parse(str::from_utf8(&commit).ok()?).ok()
}

/// The rules of `git check-ref-format`.
fn is_branch_name(name: &str) -> bool {
    let odd = |c: char| c.is_control() || " ~^:?*[\\".contains(c);
    let part = |part: &str| !part.is_empty() && !part.starts_with('.') && !part.ends_with(".lock");
    name.split('/').all(part)
        && !name.contains(odd)
        && !name.contains("..")
        && !name.contains("@{")
        && !name.ends_with('.')
}

/// The only line of one of git's small files. `None` if there is no such file.
fn read_line(path: &Path) -> Result<Option<PathBuf>> {
    match fs::metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
        Ok(facts) if !facts.is_file() || facts.len() > 64 * 1024 => {
            return refused(format!("{} is not a file of git", path.display()));
        }
        Ok(_) => {}
    }
    match String::from_utf8(fs::read(path)?) {
        Ok(text) => Ok(Some(text.trim_end_matches(['\n', '\r']).into())),
        Err(_) => refused(format!("{} is not plain text", path.display())),
    }
}

impl Project {
    /// The owner's repository stays as it is.
    pub fn fetch_base<'a>(&self, owner: impl Into<Chosen<'a>>, branch: &str) -> Result<Commit> {
        let from = format!("refs/heads/{branch}");
        let valid = self.git().args(["check-ref-format", &from]).output(b"")?;
        if !valid.status.success() {
            return refused("That is not a branch name");
        }
        let owner = Repository::chosen(owner.into(), &from)?;
        // Encoded, so that branches `a` and `a/b` or `A` and `a` cannot collide here.
        let hex: String = branch.bytes().map(|b| format!("{b:02x}")).collect();
        let to = format!("refs/orchard/base/{hex}");
        self.beside(&owner, |window| {
            // The owner's history may have been cut off for a while and be whole again.
            let whole = self.is_cut_off() && !window.join("shallow").exists();
            let fetched = self
                .git()
                .args(FETCH)
                .arg("--update-shallow")
                .args(whole.then_some("--unshallow"))
                .arg("--")
                .arg(window)
                .arg(format!("+{from}:{to}"))
                .output_within(FETCHING, b"")?;
            if !fetched.status.success() {
                let there = Git::at(window).args(["show-ref", "--verify", "--quiet", &from]);
                if !there.output(b"")?.status.success() {
                    return refused(format!(
                        "There is no branch {branch} with a commit in this folder. In a new \
                         repository, make the first commit there. Otherwise name another branch."
                    ));
                }
                let said = plain(fetched.stderr.trim_ascii(), 300);
                return refused(format!("The branch {branch} could not be read: {said}"));
            }
            Ok(())
        })?;
        self.at(&to)?
            .map_or_else(|| refused("The base branch was not read"), Ok)
    }

    /// Touches nothing else in the owner's repository. `before` is the commit Orchard put there
    /// last time, if any. A branch that is there moves only from that commit. One that is gone is
    /// made again. Safe to repeat.
    pub fn accept<'a>(
        &self,
        owner: impl Into<Chosen<'a>>,
        branch: &Branch,
        commit: &Commit,
        before: Option<&Commit>,
    ) -> Result<()> {
        let reference = branch.reference();
        let owner = Repository::chosen(owner.into(), &reference)?;
        let name = branch.as_str();
        let added = self.beside(&owner, |window| {
            let git = || Git::at(window);
            let at = read_reference(git(), &reference)?;
            if at.as_ref() == Some(commit) {
                return Ok(());
            }
            if owner.checked_out(branch)? {
                return refused(format!(
                    "{name} is checked out in your repository, and moving it would change what \
                     you work on. Switch to another branch there first."
                ));
            }
            if let Some(at) = at.as_ref().filter(|at| Some(*at) != before) {
                return in_the_way(name, at, before);
            }
            if reference.starts_with(BELOW) && read_reference(git(), OURS)?.is_some() {
                return refused(BLOCKED);
            }
            let has = git()
                .args(["cat-file", "-e", commit.as_str()])
                .output(b"")?;
            if !has.status.success() {
                let given = git()
                    .args(FETCH)
                    .arg("--")
                    .arg(&self.dir)
                    .arg(commit.as_str());
                given.run_within(FETCHING, b"")?;
            }
            swap_reference(git, &reference, at.as_ref(), commit)
        });
        match added {
            Err(Error::Moved(_)) => refused(format!(
                "Somebody changed {name} in your repository at the same moment."
            )),
            other => other,
        }
    }

    /// Whether the owner's repository has this commit as Orchard's branch. Reads only. An error
    /// means that nobody can tell, because the repository itself cannot be used.
    pub fn holds<'a>(
        &self,
        owner: impl Into<Chosen<'a>>,
        branch: &Branch,
        commit: &Commit,
    ) -> Result<bool> {
        // Never in the way itself, so only what is wrong with the repository stops here.
        let owner = Repository::chosen(owner.into(), "refs/heads/orchard-")?;
        let reference = branch.reference();
        // Whatever is in the way of the name, the branch is not there.
        if owner.has_plain_parts(&reference).is_err() {
            return Ok(false);
        }
        self.beside(&owner, |window| {
            let at = read_reference(Git::at(window), &reference)?;
            Ok(at.as_ref() == Some(commit))
        })
    }

    /// Whether this commit is in the owner's repository, on any branch or on none. Reads only.
    pub fn is_there<'a>(&self, owner: impl Into<Chosen<'a>>, commit: &Commit) -> Result<bool> {
        let owner = Repository::chosen(owner.into(), "refs/heads/orchard-")?;
        self.beside(&owner, |window| {
            let commit = format!("{}^{{commit}}", commit.as_str());
            let found = Git::at(window)
                .args(["cat-file", "-e", &commit])
                .output(b"")?;
            Ok(found.status.success())
        })
    }

    /// Gives `work` a git folder of Orchard's own that shows the owner's branches and objects
    /// through links. Git takes its settings from there, so the owner's are never read: not a
    /// hook, and nothing a later git may add. Locks are the owner's too, because git makes them
    /// beside each branch.
    pub(super) fn beside<T>(
        &self,
        owner: &Repository,
        work: impl Fn(&Path) -> Result<T>,
    ) -> Result<T> {
        self.beside_within(owner, View::WithRefs, super::NO_LIMIT, work)
    }

    pub(super) fn beside_within<T>(
        &self,
        owner: &Repository,
        view: View,
        init: Duration,
        work: impl Fn(&Path) -> Result<T>,
    ) -> Result<T> {
        Self::through(owner, &self.scratch("window"), view, init, work)
    }

    fn through<T>(
        owner: &Repository,
        window: &Path,
        view: View,
        limit: Duration,
        work: impl Fn(&Path) -> Result<T>,
    ) -> Result<T> {
        let made = Self::window(owner, window, view, limit).and_then(|()| work(window));
        // Removes the links, never what they lead to.
        let _ = fs::remove_dir_all(window);
        made
    }

    fn window(owner: &Repository, window: &Path, view: View, init: Duration) -> Result<()> {
        Git::at(window)
            .args(["init", "--quiet", "--bare", "--template="])
            .run_within(init, b"")?;
        let (folders, files): (&[&str], &[&str]) = match view {
            View::WithRefs => (&["objects", "refs"], &["shallow", "packed-refs"]),
            View::ObjectsOnly => (&["objects"], &["shallow"]),
        };
        for part in folders {
            fs::remove_dir_all(window.join(part))?;
            symlink(owner.git.join(part), window.join(part))?;
        }
        for part in files {
            if owner.git.join(part).is_file() {
                symlink(owner.git.join(part), window.join(part))?;
            }
        }
        Ok(())
    }
}
