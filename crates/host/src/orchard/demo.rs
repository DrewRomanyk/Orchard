//! `orchard serve --demo`: a small project with work in every state, made by stand-ins. All of it
//! lies in one temporary folder, and no model is asked.

use std::{
    fs, io,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};

use tokio::time::sleep;

use super::{Orchard, Reply, accounts::STAND_IN};
use crate::{desk::OwnerDesk, secret, types::*};

const WORKFLOW: &str = "engineering/build-a-change";

macro_rules! files {
    ($folder:literal: $($name:literal)*) => {
        &[$(($name, include_str!(concat!("../../demo/", $folder, "/", $name)))),*]
    };
}

const PROJECT: &[(&str, &str)] = files!("project":
    "package.json" "README.md" "src/duration.js" "src/timer.js" "tests/tide.test.js"
    "scripts/readme.js");
const SCRIPTS: &[(&str, &str)] = files!("scripts":
    "show-hours-in-long-durations.implement.txt" "say-how-long-is-left.implement.txt"
    "say-how-long-is-left.implement.round-up.txt" "say-how-long-is-left.implement.cut-off.txt"
    "say-how-long-is-left.implement.own-words.txt"
    "sort-timers-by-their-end.implement.txt" "sort-timers-by-their-end.implement.own-words.txt"
    "lead.txt" "verify.txt" "review.txt" "default.txt");

/// Where the demo lives. Dropping it removes everything, unless it was made to stay.
pub struct Demo {
    folder: PathBuf,
    stays: bool,
}

impl Demo {
    /// Makes the folder with the sample project. `path` is where to find Git.
    pub fn new(path: &str) -> io::Result<Self> {
        let name = format!("orchard-demo-{}", &secret::random::<8>()[..8]);
        let folder = std::env::temp_dir().canonicalize()?.join(name);
        Self::make(folder, false, path)
    }

    /// The same in a new folder, where it stays. For tests that start from what the demo did.
    pub fn at(folder: &Path, path: &str) -> io::Result<Self> {
        if folder.exists() {
            return Err(io::ErrorKind::AlreadyExists.into());
        }
        let folder = std::path::absolute(folder)?;
        let (parent, name) = (folder.parent(), folder.file_name());
        let (Some(parent), Some(name)) = (parent, name) else {
            return Err(io::ErrorKind::InvalidInput.into());
        };
        Self::make(parent.canonicalize()?.join(name), true, path)
    }

    fn make(folder: PathBuf, stays: bool, path: &str) -> io::Result<Self> {
        let demo = Self { folder, stays };
        // The computer's folder for temporary files may be open to everyone.
        crate::data::private_folder(&demo.folder)?;
        write(&demo.repository(), PROJECT)?;
        write(&demo.scripts(), SCRIPTS)?;
        let git = |args: &[&str]| {
            let done = Command::new("git")
                .args(["-c", "user.name=Tide", "-c", "user.email=tide@example.com"])
                .args(args)
                .current_dir(demo.repository())
                .env_clear()
                .env("PATH", path)
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .stdout(Stdio::null())
                .status()?;
            match done.success() {
                true => Ok(()),
                false => Err(io::Error::other("git could not make the demo's repository")),
            }
        };
        git(&["init", "--quiet", "--initial-branch=main"])?;
        git(&["add", "."])?;
        git(&["commit", "--quiet", "--message=A small kitchen timer"])?;
        Ok(demo)
    }

    pub fn data(&self) -> PathBuf {
        self.folder.join("data")
    }

    pub fn repository(&self) -> PathBuf {
        self.folder.join("tide")
    }

    pub fn scripts(&self) -> PathBuf {
        self.folder.join("scripts")
    }
}

impl Drop for Demo {
    fn drop(&mut self) {
        if !self.stays {
            let _ = orchard_runner::remove(&self.folder);
        }
    }
}

fn write(folder: &Path, files: &[(&str, &str)]) -> io::Result<()> {
    for (name, text) in files {
        let path = folder.join(name);
        fs::create_dir_all(path.parent().unwrap_or(folder))?;
        fs::write(path, text)?;
    }
    Ok(())
}

fn design(outcome: &str, acceptance: &[&str], scope: &str) -> String {
    let cases: Vec<_> = acceptance.iter().map(|case| format!("- {case}")).collect();
    let cases = cases.join("\n");
    format!("## Outcome\n\n{outcome}\n\n## Acceptance\n\n{cases}\n\n## Scope\n\n{scope}\n")
}

/// The owner of the demo, who taps like any other.
struct Visitor {
    orchard: Orchard,
    owner: String,
}

impl Orchard {
    /// Does what an owner would have done before. The stand-ins still work when it returns.
    pub async fn play(&self, repository: &Path, owner: &str) -> Reply<()> {
        let (orchard, owner) = (self.clone(), owner.to_owned());
        Visitor { orchard, owner }.play(repository).await
    }

    /// The same in the background.
    pub fn play_demo(&self, demo: &Demo, owner: &str) {
        let repository = demo.repository();
        let owner = owner.to_owned();
        self.spawn(|orchard| async move {
            let mut closing = orchard.closing.subscribe();
            let played = tokio::select! {
                played = orchard.play(&repository, &owner) => played,
                _ = closing.wait_for(|closing| *closing) => return,
            };
            if let Err(refusal) = played {
                eprintln!("The demo is not complete: {}", refusal.message);
            }
        });
    }
}

impl Visitor {
    fn tap() -> RequestId {
        let id = format!("demo-{}", secret::random::<16>());
        RequestId::try_from(id).expect("this is a good ID")
    }

    async fn play(&self, repository: &Path) -> Reply<()> {
        let (desk, owner) = (&self.orchard, &*self.owner);
        let check = |name: &str, command: &[&str]| CheckCommand {
            name: name.into(),
            command: command.iter().map(|word| (*word).into()).collect(),
            loopback: None,
        };
        let budget = SetBudget {
            request_id: Self::tap(),
            budget: BudgetChoice::NoLimit,
            was: Budget::NotSet,
        };
        desk.set_budget(owner, STAND_IN, budget).await?;
        let found = desk.repository(&repository.to_string_lossy()).await?;
        let project = NewProject {
            request_id: Self::tap(),
            name: "Tide".into(),
            repo: repository.to_string_lossy().into(),
            git: found.git,
            base: "main".into(),
            checks: vec![
                check("Tests", &["node", "--test"]),
                check(
                    "README names every function",
                    &["node", "scripts/readme.js"],
                ),
            ],
        };
        let project = desk.add_project(owner, project).await?.id;
        let lead = SetLead {
            request_id: Self::tap(),
            account_id: Some(STAND_IN.into()),
            starts_itself: true,
            asks: None,
            was: None,
            working: None,
        };
        desk.set_lead(owner, &project, lead).await?;

        self.new_task(
            &project,
            "Announce the last ten seconds",
            "A voice counts down the last ten seconds, unless the phone is silent.",
            &[
                "With sound on, the last ten seconds are spoken.",
                "On silent, nothing is spoken.",
            ],
            "The voice and its setting. The timer itself stays as it is.",
        )
        .await?;
        let sort = self.new_task(
            &project,
            "Sort timers by their end",
            "The timer that ends first is on top.",
            &["Of two timers, the one that ends first comes first."],
            "The order only. New cases join tests/tide.test.js.",
        );
        let sort = sort.await?;
        self.start(&sort).await?;
        self.wait(&sort, |task| {
            let answered = |request: &HelpRequest| request.state == HelpState::Answered;
            task.requests.iter().any(answered)
        })
        .await?;
        let left = self.new_task(
            &project,
            "Say how long is left",
            "A person sees how long a timer still runs.",
            &[
                "The number goes down once a second.",
                "At zero the timer is over.",
            ],
            "A new function. The existing ones stay as they are.",
        );
        self.start(&left.await?).await?;
        let hours = self.new_task(
            &project,
            "Show hours in long durations",
            "A timer of an hour and more shows hours.",
            &[
                "3725 seconds show as 1:02:05.",
                "3599 seconds still show as 59:59.",
            ],
            "How a duration is written, and its tests.",
        );
        self.start(&hours.await?).await
    }

    async fn new_task(
        &self,
        project: &str,
        title: &str,
        outcome: &str,
        acceptance: &[&str],
        scope: &str,
    ) -> Reply<Task> {
        let packs = OwnerDesk::packs(&self.orchard).await?;
        let mut flows = packs.into_iter().flat_map(|pack| pack.workflows);
        let flow = flows.find(|flow| flow.id == WORKFLOW);
        let new = NewTask {
            request_id: Self::tap(),
            title: title.into(),
            outcome: outcome.into(),
            workflow: WORKFLOW.into(),
            fingerprint: flow.map(|flow| flow.fingerprint).unwrap_or_default(),
            design: design(outcome, acceptance, scope),
            draft: None,
            thread: None,
        };
        self.orchard.add_task(&self.owner, project, new).await
    }

    async fn start(&self, task: &Task) -> Reply<()> {
        let approval = Approval {
            request_id: Self::tap(),
            revision: 1,
            newest: 1,
            publication: 0,
            plan: 0,
            closes: vec![],
            stops: vec![],
            outdates: vec![],
            left_out: None,
            starts_itself: None,
        };
        let task = (self.orchard).approve(&self.owner, &task.summary.id, approval);
        let task = task.await?;
        let phase = &task.phase_details[0];
        let start = Start {
            request_id: Self::tap(),
            account_id: STAND_IN.into(),
            signed_in: self.orchard.tools.who(STAND_IN),
            publication: 1,
            plan: 0,
            generation: 0,
            base_commit: phase.base_commit.clone().unwrap_or_default(),
            earlier: vec![],
            waiting: vec![],
            pause: None,
            pace: None,
            asks: None,
        };
        self.orchard.start(&self.owner, &phase.id, start).await?;
        Ok(())
    }

    async fn wait(&self, task: &Task, until: impl Fn(&Task) -> bool) -> Reply<()> {
        // A busy computer may need long, and a demo that gave up would stay half empty.
        for _ in 0..1200 {
            if until(&self.orchard.task(&task.summary.id).await?) {
                return Ok(());
            }
            sleep(Duration::from_millis(100)).await;
        }
        Err(Refusal::new(Problem::Failed, "A stand-in took too long."))
    }
}
