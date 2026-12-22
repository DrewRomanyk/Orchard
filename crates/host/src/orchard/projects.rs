//! Orchard's own copy of each project, and the owner's repository beside it.

use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use orchard_runner::{Branch, Commit, Error, Project};
use orchard_store::{LogKind, ProjectView, Worker};

use super::{Orchard, Reply, SPACE, fault, lock, places, runner, sentence, show};
use crate::types::{CheckCommand, Problem, Refusal};

/// How long the newest commit of a base branch is believed for showing it. Before work starts it
/// is always read again.
const FRESH: Duration = Duration::from_secs(3);

pub struct Head {
    read: Instant,
    commit: Option<String>,
}

const MOST_CHECKS: usize = 32;

/// What the owner typed, with the repository as a real path. Refuses odd cases in plain words.
pub fn check_new(name: &str, repo: &str, checks: &[CheckCommand]) -> Reply<PathBuf> {
    let refuse = |why: String| Err(Refusal::new(Problem::Invalid, why));
    if name.trim().is_empty() || name.chars().count() > 100 {
        return refuse("Give the project a name of at most 100 characters.".into());
    }
    let path = Path::new(repo);
    if !path.is_absolute() {
        return refuse("Enter the full path of the repository, starting with \"/\".".into());
    }
    let Ok(real) = path.canonicalize() else {
        return refuse(format!("There is no folder {repo}."));
    };
    if real.to_str().is_none() {
        return refuse("The repository's path has characters Orchard cannot keep.".into());
    }
    if !real.join(".git").exists() && !real.join("HEAD").is_file() {
        return refuse(format!("{repo} is not the top folder of a git repository."));
    }
    if checks.len() > MOST_CHECKS {
        return refuse(format!("A project has at most {MOST_CHECKS} checks."));
    }
    for (n, check) in checks.iter().enumerate() {
        let plain = |text: &str| !text.trim().is_empty() && !text.chars().any(char::is_control);
        if !plain(&check.name) || check.name.chars().count() > 100 {
            return refuse("Each check needs a name of at most 100 characters.".into());
        }
        if checks[..n].iter().any(|other| other.name == check.name) {
            return refuse(format!("Two checks are called {}.", check.name));
        }
        if check.command.is_empty() || !check.command.iter().all(|word| plain(word)) {
            return refuse(format!(
                "The check {} needs a program and its arguments.",
                check.name
            ));
        }
    }
    Ok(real)
}

impl Orchard {
    /// Orchard's copy of a project. It is made again if it is missing, because it holds nothing
    /// that the owner's repository and the saves do not.
    pub(super) async fn copy_of(&self, project: &str) -> Reply<Project> {
        self.open_copy(self.places.project(project)).await
    }

    pub(super) async fn notes_of(&self, project: &str) -> Reply<Project> {
        self.open_copy(self.places.notes(project)).await
    }

    async fn open_copy(&self, folder: PathBuf) -> Reply<Project> {
        let mut copies = self.copies.lock().await;
        if let Some(copy) = copies.get(&folder).filter(|_| folder.join("HEAD").exists()) {
            return Ok(copy.clone());
        }
        let place = folder.clone();
        let copy = runner(move || Project::open(&place)).await?;
        copies.insert(folder, copy.clone());
        Ok(copy)
    }

    /// Tries the repository and its branch in a copy that is thrown away, so a mistake leaves
    /// nothing behind.
    pub(super) async fn try_repository(&self, repo: PathBuf, base: String) -> Reply<()> {
        let trial = format!("trial-{}", crate::secret::random::<8>());
        let folder = self.places.project(&trial);
        runner(move || {
            let tried = Project::open(&folder).and_then(|trial| trial.fetch_base(&repo, &base));
            orchard_runner::remove(&folder)?;
            tried.map(|_| ())
        })
        .await
        .map_err(|refusal| Refusal::new(Problem::Invalid, refusal.message))
    }

    /// Reads the newest commit of the base branch from the owner's repository, now.
    pub(super) async fn read_head(&self, project: &ProjectView) -> Reply<String> {
        let _reading = self.reading_head.lock().await;
        self.read_head_now(project).await
    }

    async fn read_head_now(&self, project: &ProjectView) -> Reply<String> {
        let copy = self.copy_of(&project.id).await?;
        let (repo, base) = (PathBuf::from(&project.repo), project.base.clone());
        let read = runner(move || copy.fetch_base(&repo, &base)).await;
        let commit = read.map(|commit| commit.as_str().to_owned());
        let head = Head {
            read: Instant::now(),
            commit: commit.as_ref().ok().cloned(),
        };
        lock(&self.heads).insert(project.id.clone(), head);
        commit
    }

    /// The same for showing it, at most a few seconds old. `None` if it cannot be read.
    pub(super) async fn head(&self, project: &ProjectView) -> Option<String> {
        let known = || {
            let heads = lock(&self.heads);
            let head = heads.get(&project.id)?;
            (head.read.elapsed() < FRESH).then(|| head.commit.clone())
        };
        if let Some(head) = known() {
            return head;
        }
        let _reading = self.reading_head.lock().await;
        // Another page may have read it meanwhile.
        if let Some(head) = known() {
            return head;
        }
        self.read_head_now(project).await.ok()
    }

    /// The branch of a phase, in Orchard's copy and in the owner's repository.
    pub(super) async fn branch_of(&self, task: &str, phase: &str) -> Reply<Branch> {
        let tasks = self.store.tasks(SPACE).await?;
        let task = tasks.into_iter().find(|t| t.id == task);
        let task = task.ok_or_else(|| super::nothing_here("task"))?;
        let position = task.phases.iter().position(|p| p.id == phase);
        let position = position.ok_or_else(|| super::nothing_here("phase"))?;
        let (task, phase) = show::branch_parts(&task, position);
        Ok(Branch::new(&places::name(&task)?, &places::name(&phase)?))
    }

    /// The last step of a save: the branch follows what the database already says. A branch that
    /// is on an earlier save of this phase follows too, also after earlier work was reopened.
    pub(super) async fn move_branch(&self, phase: &str, commit: &str) -> Reply<()> {
        let place = self.store.place(SPACE, phase).await?;
        let place = place.ok_or_else(|| super::nothing_here("phase"))?;
        let (branch, copy) = match place.task {
            Some(task) => (
                self.branch_of(&task, phase).await?,
                self.copy_of(&place.project).await?,
            ),
            None => (
                Branch::new(&places::name("lead")?, &places::name("notes")?),
                self.notes_of(&place.project).await?,
            ),
        };
        let to = Commit::parse(commit)?;
        let step = (copy.clone(), branch.clone(), to.clone());
        let at = match blocking_catch_up(step).await? {
            Ok(_) => return Ok(()),
            Err(Error::Moved(Some(at))) => at,
            Err(error) => return Err(error.into()),
        };
        // Only a commit that this phase saved may be left behind.
        if self.store.compared_with(SPACE, phase, &at).await?.is_none() {
            return Err(Refusal::new(
                Problem::Failed,
                format!(
                    "Orchard's branch {} holds {at}, which no worker of this phase saved.",
                    branch.as_str()
                ),
            ));
        }
        runner(move || copy.move_branch(&branch, Some(&Commit::parse(&at)?), &to)).await
    }

    /// Adds every accepted commit that is still missing to the owner's repository, as a branch.
    pub(super) async fn give_accepted(&self) {
        let Ok(owed) = self.store.owed(SPACE).await else {
            return;
        };
        for owed in owed {
            let given = self.give(&owed).await;
            fault::point("accept given");
            let problem = given.err().map(|refusal| refusal.message);
            let recorded = self
                .store
                .record_given(SPACE, &owed.result, problem.as_deref());
            if !recorded.await.unwrap_or(false) {
                continue;
            }
            let worker = Worker {
                space: SPACE.into(),
                phase: owed.phase.clone(),
                generation: owed.generation,
            };
            let branch = self.branch_of(&owed.task, &owed.phase).await;
            let branch = branch.map_or_else(|_| String::new(), |branch| branch.as_str().into());
            let (kind, line) = match problem {
                None => (
                    LogKind::Orchard,
                    format!("Added the branch {branch} to your repository."),
                ),
                Some(why) => (
                    LogKind::Problem,
                    format!(
                        "The branch {branch} is not in your repository yet. {} Orchard tries \
                         again every minute.",
                        sentence(&why)
                    ),
                ),
            };
            self.write_down(&worker, &[(kind, &line)]).await;
        }
    }

    async fn give(&self, owed: &orchard_store::Owed) -> Reply<()> {
        let project = self.project_view(&owed.project).await?;
        let branch = self.branch_of(&owed.task, &owed.phase).await?;
        let copy = self.copy_of(&owed.project).await?;
        let commit = Commit::parse(&owed.commit)?;
        let before = owed.before.as_deref().map(Commit::parse).transpose()?;
        let repo = PathBuf::from(project.repo);
        runner(move || copy.accept(&repo, &branch, &commit, before.as_ref())).await
    }
}

async fn blocking_catch_up(
    (copy, branch, to): (Project, Branch, Commit),
) -> Reply<orchard_runner::Result<bool>> {
    super::blocking(move || copy.catch_up(&branch, &to)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn odd_projects_are_refused_with_a_reason() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().join("repo");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::create_dir_all(repo.join("src")).unwrap();
        let repo = repo.to_str().unwrap();
        let check = |name: &str, command: &[&str]| CheckCommand {
            name: name.into(),
            command: command.iter().map(|word| (*word).into()).collect(),
        };
        let test = check("test", &["true"]);
        let refused = |name: &str, repo: &str, checks: &[CheckCommand], why: &str| {
            let refusal = check_new(name, repo, checks).unwrap_err();
            assert_eq!(refusal.error, Problem::Invalid);
            assert!(refusal.message.contains(why), "{}", refusal.message);
        };
        assert!(check_new("Radio", repo, std::slice::from_ref(&test)).is_ok());
        refused(" ", repo, &[], "a name");
        refused("Radio", "repo", &[], "full path");
        refused("Radio", "/no/such/folder", &[], "no folder");
        refused("Radio", &format!("{repo}/src"), &[], "top folder");
        refused("Radio", repo, &[check("", &["true"])], "a name");
        refused("Radio", repo, &[check("test", &[])], "a program");
        refused("Radio", repo, &[check("test", &["cargo", ""])], "a program");
        refused("Radio", repo, &[test.clone(), test], "Two checks");
    }
}
