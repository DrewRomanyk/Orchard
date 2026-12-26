//! `orchard serve --demo`: small projects with work in every state, made by stand-ins. All of it
//! lies in one temporary folder, and no model is asked.

mod crumb;

use std::{
    fs, io,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};

use tokio::{sync::oneshot, time::sleep};

use super::{
    Orchard, Reply, SPACE,
    accounts::{LIMITED_STAND_IN, STAND_IN},
};
use crate::{data, desk::OwnerDesk, secret, types::*};

const WORKFLOW: &str = "engineering/build-a-change";

macro_rules! files {
    ($folder:literal: $($name:literal)*) => {
        &[$(($name, include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"), "/demo/", $folder, "/", $name
        )))),*]
    };
}
use files;

/// A kind as it is in this repository.
macro_rules! kind {
    ($name:literal: $($file:literal)*) => {
        &[$(($file, include_str!(concat!("../../../../kinds/", $name, "/", $file)))),*]
    };
}

const FLAG_FILE: &[(&str, &str)] = kind!("flag-file": "kind.json" "main.py" "file.py" "panel.html");
/// The real one, but the module that talks to GitHub is the demo's.
const PULL_REQUEST: &[(&str, &str)] = kind!("pull-request": "kind.json" "main.mjs" "look.mjs" "checks.mjs" "act.mjs" "create.mjs" "panel.html");
/// The one of a task in Tide.
const PULL_REQUEST_LINK: &str = "https://github.com/tide/timer/pull/12";
const GITHUB: &[(&str, &str)] = files!("github": "github.mjs" "bot.mjs");
/// What is different at "Acme", a made-up company.
const ACME: &str = include_str!("../../demo/overrides/acme.json");
/// Where two people were asked for a review, and one of them only commented. So the demo's owner waits
/// for both there, and the stand-in for GitHub reads from this file that it is so.
const REVIEWED: &str = "https://github.com/acme/site/pull/44";
const REVIEWERS_COUNT: &str = "reviewers-count";
/// What Orchard itself asks goes to the same one.
const GH: &[(&str, &str)] = files!("github": "gh" "gh.mjs");
const FLAGS: &[(&str, &str)] = files!("flags": "flags.json");

const PROJECT: &[(&str, &str)] = files!("project":
    "package.json" "README.md" "src/duration.js" "src/timer.js" "tests/tide.test.js"
    "scripts/readme.js");
const SCRIPTS: &[(&str, &str)] = files!("scripts":
    "show-hours-in-long-durations.implement.txt" "say-how-long-is-left.implement.txt"
    "say-how-long-is-left.implement.round-up.txt" "say-how-long-is-left.implement.cut-off.txt"
    "say-how-long-is-left.implement.own-words.txt"
    "sort-timers-by-their-end.implement.txt" "sort-timers-by-their-end.implement.own-words.txt"
    "lead.txt" "thread.txt" "verify.txt" "review.txt" "default.txt");

/// What the name of a demo's folder begins with, before some digits by chance.
const NAME: &str = "orchard-demo-";
const DIGITS: usize = 8;

/// Where the demo lives. Dropping it removes everything, unless it was made to stay.
pub struct Demo {
    folder: PathBuf,
    stays: bool,
}

impl Demo {
    /// Makes the folder with the sample projects. `path` is where to find Git. Demos that were
    /// killed could not remove theirs, so this does it.
    pub fn new(path: &str) -> io::Result<Self> {
        let temporary = std::env::temp_dir().canonicalize()?;
        remove_left_behind(&temporary)?;
        let name = format!("{NAME}{}", &secret::random::<DIGITS>()[..DIGITS]);
        Self::make(temporary.join(name), false, path)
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
        write(&demo.scripts(), GH)?;
        let gh = demo.scripts().join("gh");
        fs::set_permissions(gh, fs::Permissions::from_mode(0o700))?;
        let [pull_request, flag_file] = demo.kinds();
        write(&flag_file, FLAG_FILE)?;
        write(&pull_request, PULL_REQUEST)?;
        write(&pull_request, GITHUB)?;
        without_sign_in(&pull_request.join("kind.json"))?;
        write(&demo.folder.join("flags"), FLAGS)?;
        let git = Git { path };
        git.begin(&demo.repository(), "A small kitchen timer")?;
        demo.make_crumb(&git)?;
        Ok(demo)
    }

    /// All of the demo.
    pub fn folder(&self) -> &Path {
        &self.folder
    }

    pub fn data(&self) -> PathBuf {
        self.folder.join("data")
    }

    /// The only kinds of artifacts in a demo.
    pub fn own_kinds(&self) -> PathBuf {
        self.folder.join("kinds")
    }

    fn kinds(&self) -> [PathBuf; 2] {
        ["pull-request", "flag-file"].map(|kind| self.own_kinds().join(kind))
    }

    /// A flag that one can really change, as its kind names it.
    fn flag(&self) -> String {
        format!(
            "{}#long-times",
            self.folder.join("flags/flags.json").display()
        )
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

/// Removes the folders of demos that surely run no more. One that shows no proof stays, because an
/// ordinary Host can have its data under a similar name.
fn remove_left_behind(temporary: &Path) -> io::Result<()> {
    let is_demo = |folder: &Path| {
        let name = folder.file_name().and_then(|name| name.to_str());
        let digits = name.and_then(|name| name.strip_prefix(NAME));
        let by_chance = |digits: &str| {
            digits.len() == DIGITS
                && digits
                    .bytes()
                    .all(|one| matches!(one, b'0'..=b'9' | b'a'..=b'f'))
        };
        digits.is_some_and(by_chance)
            && ["tide", "scripts"]
                .iter()
                .all(|own| folder.join(own).is_dir())
    };
    for entry in fs::read_dir(temporary)? {
        let Ok(folder) = entry.map(|entry| entry.path()) else {
            continue;
        };
        if is_demo(&folder)
            && let Some(_lock) = data::hold_left_behind(&folder)
        {
            let _ = orchard_runner::remove(&folder);
        }
    }
    Ok(())
}

/// Git without the settings of whoever starts the demo.
struct Git<'a> {
    path: &'a str,
}

impl Git<'_> {
    fn run(&self, folder: &Path, args: &[&str]) -> io::Result<()> {
        let done = Command::new("git")
            .args(["-c", "user.name=Tide", "-c", "user.email=tide@example.com"])
            .args(args)
            .current_dir(folder)
            .env_clear()
            .env("PATH", self.path)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .stdout(Stdio::null())
            .status()?;
        match done.success() {
            true => Ok(()),
            false => Err(io::Error::other("git could not make the demo's repository")),
        }
    }

    /// The first commit, with everything that is in the folder.
    fn begin(&self, folder: &Path, says: &str) -> io::Result<()> {
        self.run(folder, &["init", "--quiet", "--initial-branch=main"])?;
        self.run(folder, &["add", "."])?;
        self.run(folder, &["commit", "--quiet", "--message", says])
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

/// Nobody needs a sign-in for a demo, and nobody's real one may go into it.
fn without_sign_in(manifest: &Path) -> io::Result<()> {
    let mut kind: serde_json::Value = serde_json::from_slice(&fs::read(manifest)?)?;
    kind.as_object_mut().map(|kind| kind.remove("token"));
    kind["reaches"] = serde_json::json!([
        "In this demo it asks nobody outside. A file and a Git repository of the demo stand in for \
         GitHub, and it reads and writes only those."
    ]);
    fs::write(manifest, kind.to_string())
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
    /// Does what an owner would have done before. The stand-ins still work when it returns. Without the
    /// things outside, because whoever goes on with the data elsewhere has other files of their kinds.
    pub async fn play(&self, repository: &Path, owner: &str) -> Reply<()> {
        let (orchard, owner) = (self.clone(), owner.to_owned());
        let visitor = Visitor { orchard, owner };
        let project = visitor.add_tide(repository).await?;
        visitor.fill_tide(&project, &[]).await
    }

    /// The same with the things outside and the second project, and in the background. The receiver
    /// hears when no stand-in works any more, so what the owner reads stays as it is.
    pub fn play_demo(&self, demo: &Demo, owner: &str) -> oneshot::Receiver<()> {
        let (repository, crumb) = (demo.repository(), demo.crumb());
        let things = [
            (PULL_REQUEST_LINK.into(), "The pull request of this task"),
            (demo.flag(), "Turns it on for people"),
        ];
        let owner = owner.to_owned();
        let count = (owner.clone(), demo.folder().join(REVIEWERS_COUNT));
        self.spawn(|orchard| async move {
            let mut closing = orchard.closing.subscribe();
            let (owner, count) = count;
            let visitor = Visitor { orchard, owner };
            let counted = tokio::select! {
                counted = visitor.let_all_reviewers_count(&count) => counted,
                _ = closing.wait_for(|closing| *closing) => return,
            };
            if let Err(refusal) = counted {
                eprintln!("No rule waits for the reviewers: {}", refusal.message);
            }
        });
        let (tell, filled) = oneshot::channel();
        self.spawn(|orchard| async move {
            let mut closing = orchard.closing.subscribe();
            let visitor = Visitor { orchard, owner };
            let play = async {
                let tide = visitor.add_tide(&repository).await?;
                let crumb = visitor.add_crumb(&crumb).await?;
                let fill_tide = async {
                    visitor.fill_tide(&tide, &things).await?;
                    visitor.until_still(&tide).await
                };
                tokio::try_join!(fill_tide, visitor.fill_crumb(&crumb))?;
                let _ = tell.send(());
                Reply::Ok(())
            };
            let played = tokio::select! {
                played = play => played,
                _ = closing.wait_for(|closing| *closing) => return,
            };
            if let Err(refusal) = played {
                eprintln!("The demo is not complete: {}", refusal.message);
            }
        });
        filled
    }
}

impl Visitor {
    fn tap() -> RequestId {
        let id = format!("demo-{}", secret::random::<16>());
        RequestId::try_from(id).expect("this is a good ID")
    }

    async fn add_tide(&self, repository: &Path) -> Reply<String> {
        self.allow_spending(STAND_IN).await?;
        let checks = [
            ("Tests", &["node", "--test"][..]),
            (
                "README names every function",
                &["node", "scripts/readme.js"],
            ),
        ];
        self.add_project("Tide", repository, &checks).await
    }

    async fn fill_tide(&self, project: &str, things: &[(String, &str)]) -> Reply<()> {
        let (desk, owner) = (&self.orchard, &*self.owner);
        let lead = SetLead {
            request_id: Self::tap(),
            account_id: Some(STAND_IN.into()),
            starts_itself: true,
            asks: None,
            was: None,
            working: None,
        };
        desk.set_lead(owner, project, lead).await?;

        self.new_task(
            project,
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
            project,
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
            project,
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
            project,
            "Show hours in long durations",
            "A timer of an hour and more shows hours.",
            &[
                "3725 seconds show as 1:02:05.",
                "3599 seconds still show as 59:59.",
            ],
            "How a duration is written, and its tests.",
        );
        let hours = hours.await?;
        if !things.is_empty() {
            self.link(&hours, things).await?;
        }
        self.start(&hours).await
    }

    async fn allow_spending(&self, account: &str) -> Reply<()> {
        let budget = SetBudget {
            request_id: Self::tap(),
            budget: BudgetChoice::NoLimit,
            was: Budget::NotSet,
        };
        let done = self.orchard.set_budget(&self.owner, account, budget).await;
        done.map(drop)
    }

    async fn add_project(
        &self,
        name: &str,
        folder: &Path,
        checks: &[(&str, &[&str])],
    ) -> Reply<String> {
        let desk = &self.orchard;
        let found = desk.repository(&folder.to_string_lossy()).await?;
        let check = |(name, command): &(&str, &[&str])| CheckCommand {
            name: (*name).into(),
            command: command.iter().map(|word| (*word).into()).collect(),
            loopback: None,
        };
        let new = NewProject {
            request_id: Self::tap(),
            name: name.into(),
            repo: folder.to_string_lossy().into(),
            git: found.git,
            base: "main".into(),
            checks: checks.iter().map(check).collect(),
            how_to_try: None,
        };
        Ok(desk.add_project(&self.owner, new).await?.id)
    }

    /// Agrees to the kinds of the demo, and links what stands outside to one of its tasks.
    async fn link(&self, task: &Task, things: &[(String, &str)]) -> Reply<()> {
        let (desk, owner) = (&self.orchard, &*self.owner);
        for kind in OwnerDesk::kinds(desk).await?.attached {
            let agree = AgreeToKind {
                request_id: Self::tap(),
                shown: kind.shown.clone(),
                over: None,
            };
            desk.agree_to_kind(owner, &kind.id, agree).await?;
            if kind.id == "orchard/pull-request" {
                let acme = SetOverride {
                    request_id: Self::tap(),
                    text: ACME.into(),
                    after: 0,
                    files: kind.shown,
                };
                desk.set_override(owner, &kind.id, acme).await?;
            }
        }
        for (text, role) in things {
            let known = desk.find_artifact(text).await?;
            let Some(one) = known.found.into_iter().next() else {
                let why = known.problems.join(" ");
                return Err(Refusal::new(Problem::Failed, why));
            };
            let task_id = &task.summary.id;
            let place = one.place.as_deref().unwrap_or_default();
            let then = desk.would_act(task_id, &one.kind_id, &one.theirs, place);
            let then = then.await?;
            let link = LinkArtifact {
                by_itself: Some(then.by_itself),
                request_id: Self::tap(),
                kind_id: one.kind_id,
                theirs: one.theirs,
                place: one.place,
                task_id: task.summary.id.clone(),
                role: (*role).into(),
                wants: vec![],
                phase_id: None,
            };
            desk.link_artifact(owner, link).await?;
        }
        self.let_a_flag_go_on(&task.summary.project_id).await
    }

    /// As soon as somebody added this one, because an exception needs the artifact. Nothing merges it
    /// before that, because its tests end only once the file is there.
    async fn let_all_reviewers_count(&self, count: &Path) -> Reply<()> {
        let (desk, owner) = (&self.orchard, &*self.owner);
        let artifact = loop {
            // Only a reading says where it is, and what is different there.
            let all = desk.store.artifacts(SPACE).await?;
            let mut read = all.iter().filter(|one| one.reading > 0);
            if let Some(one) = read.find(|one| one.link.as_deref() == Some(REVIEWED)) {
                break desk.artifact(&one.id).await?;
            }
            sleep(Duration::from_millis(500)).await;
        };
        let merge = artifact.can.iter().find(|one| one.name == "merge");
        let link = artifact.summary.links.first();
        let (Some(merge), Some(link)) = (merge, link) else {
            return Err(Refusal::new(Problem::Failed, "Nobody can merge it."));
        };
        let rule = SetRule {
            request_id: Self::tap(),
            kind_id: artifact.summary.kind_id.clone(),
            action: merge.name.clone(),
            task_id: None,
            artifact_id: Some(artifact.summary.id.clone()),
            who: Some(WhoMay::ByItself),
            conditions: vec![],
            input: vec![],
            every_hours: None,
            when: Some("all_agreed".into()),
            again: Some(Again {
                tries: 3,
                minutes: 1,
            }),
            shown: merge.shown.clone(),
            number: 0,
        };
        let project = desk.task(&link.task_id).await?.summary.project_id;
        desk.set_rule(owner, &project, rule).await?;
        fs::write(count, "").map_err(|error| Refusal::new(Problem::Failed, error.to_string()))?;
        let look = LookAgain {
            request_id: Self::tap(),
        };
        desk.look_again(owner, &artifact.summary.id, look).await?;
        Ok(())
    }

    /// The flag is off, so the owner sees this rule at work once they switch it on.
    async fn let_a_flag_go_on(&self, project: &str) -> Reply<()> {
        let (desk, owner) = (&self.orchard, &*self.owner);
        let kinds = OwnerDesk::kinds(desk).await?.attached;
        let flags = kinds.iter().find(|kind| kind.id == "orchard/flag-file");
        let steps = flags.and_then(|kind| {
            let mut actions = kind.actions.iter();
            Some((kind, actions.find(|one| one.name == "advance")?))
        });
        let (kind, steps) = steps.expect("the demo has this kind");
        let limit = |name: &str| InputLimit {
            name: name.into(),
            is: None,
            from: None,
            step: None,
            at_least: None,
            at_most: None,
        };
        let rule = SetRule {
            request_id: Self::tap(),
            kind_id: kind.id.clone(),
            action: steps.name.clone(),
            task_id: None,
            artifact_id: None,
            when: None,
            again: None,
            who: Some(WhoMay::ByItself),
            conditions: steps.suggests.clone(),
            input: vec![
                InputLimit {
                    is: Some(Scalar::Text("hours".into())),
                    ..limit("variant")
                },
                InputLimit {
                    from: Some("percent".into()),
                    step: Some(Scalar::Number(10.into())),
                    at_most: Some(Scalar::Number(100.into())),
                    ..limit("percent")
                },
            ],
            every_hours: Some(24),
            shown: steps.shown.clone(),
            number: 0,
        };
        desk.set_rule(owner, project, rule).await?;
        Ok(())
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

    async fn approve(&self, task: &Task) -> Reply<Task> {
        let approval = Approval {
            request_id: Self::tap(),
            revision: 1,
            newest: 1,
            publication: 0,
            plan: task.plan.version,
            closes: vec![],
            stops: vec![],
            outdates: vec![],
            left_out: None,
            starts_itself: None,
        };
        let id = &task.summary.id;
        self.orchard.approve(&self.owner, id, approval).await
    }

    /// Approves it and starts its first phase.
    async fn start(&self, task: &Task) -> Reply<()> {
        let task = self.approve(task).await?;
        self.start_phase(&task, 0).await
    }

    async fn start_phase(&self, task: &Task, position: usize) -> Reply<()> {
        let phase = &task.phase_details[position];
        let start = Start {
            request_id: Self::tap(),
            account_id: STAND_IN.into(),
            signed_in: self.orchard.tools.who(STAND_IN),
            publication: 1,
            plan: task.plan.version,
            generation: 0,
            base_commit: phase.base_commit.clone().unwrap_or_default(),
            earlier: phase.earlier.clone(),
            waiting: phase.waiting.iter().map(|one| one.id.clone()).collect(),
            pause: None,
            pace: None,
            asks: None,
            keep: None,
        };
        self.orchard.start(&self.owner, &phase.id, start).await?;
        Ok(())
    }

    /// Nobody works in the project any more, and no check runs.
    async fn until_still(&self, project: &str) -> Reply<()> {
        let desk = &self.orchard;
        let is_still = async || -> Reply<bool> {
            if !desk.pausing(project).await?.running.is_empty() {
                return Ok(false);
            }
            for task in desk.project_tasks(project).await? {
                let task = desk.task(&task.id).await?;
                if !task.phase_details.iter().all(is_checked) {
                    return Ok(false);
                }
            }
            Ok(true)
        };
        for _ in 0..TRIES {
            if is_still().await? {
                return Ok(());
            }
            sleep(BETWEEN).await;
        }
        Err(too_slow())
    }

    /// Until the task is like this. Gives it as it is then.
    async fn wait(&self, task: &Task, until: impl Fn(&Task) -> bool) -> Reply<Task> {
        for _ in 0..TRIES {
            let now = self.orchard.task(&task.summary.id).await?;
            if until(&now) {
                return Ok(now);
            }
            sleep(BETWEEN).await;
        }
        Err(too_slow())
    }
}

/// A busy computer may need long, and a demo that gave up would stay half empty.
const TRIES: usize = 1200;
const BETWEEN: Duration = Duration::from_millis(100);

fn too_slow() -> Refusal {
    Refusal::new(Problem::Failed, "A stand-in took too long.")
}

fn is_checked(phase: &Phase) -> bool {
    let ended = |check: &Check| !matches!(check.state, CheckState::Waiting | CheckState::Running);
    phase.checks.iter().all(ended)
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use serde_json::{Value, json};

    use super::*;

    fn ask(folder: &Path, program: &[&str], question: &Value) -> Value {
        let mut child = Command::new(program[0])
            .args(&program[1..])
            .current_dir(folder)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut input = child.stdin.take().unwrap();
        input.write_all(question.to_string().as_bytes()).unwrap();
        drop(input);
        let said = child.wait_with_output().unwrap().stdout;
        let first = said.split(|byte| *byte == b'\n').next().unwrap();
        serde_json::from_slice(first).unwrap()
    }

    /// The demo has its own part in one of them, so a change of the kind could leave it behind.
    #[test]
    fn both_kinds_of_the_demo_answer() {
        let temporary = tempfile::tempdir().unwrap();
        let path = std::env::var("PATH").unwrap();
        let demo = Demo::at(&temporary.path().join("demo"), &path).unwrap();
        let loaded = orchard_packs::load_kinds(&demo.kinds());
        assert_eq!((loaded.ready.len(), loaded.refused.len()), (2, 0));
        let files = || loaded.ready.iter().map(|kind| kind.files().unwrap().len());
        let before: Vec<_> = files().collect();
        let kind = loaded
            .ready
            .iter()
            .find(|kind| kind.name == "orchard/pull-request");
        orchard_packs::read_override(kind.unwrap(), ACME).unwrap();

        let [pull, flag] = demo.kinds();
        let node = &["node", "main.mjs"];
        let find = json!({ "question": "find", "text": "https://github.com/tide/timer/pull/12" });
        let id = ask(&pull, node, &find)["found"]["id"].clone();
        let look = json!({ "question": "look", "artifacts": [{ "id": id }] });
        let reading = ask(&pull, node, &look)["reading"].clone();
        let fields = &reading["fields"];
        let now = [&fields["checks"], &fields["review"]];
        assert_eq!(now, ["failed", "changes_requested"], "{reading}");
        let answer = json!({
            "question": "act", "action": "answer", "operation": "one",
            "artifact": { "id": id, "version": reading["version"] },
            "input": { "comment": "line-9001", "text": "It shows 1:00:00." },
        });
        let did = ask(&pull, node, &answer);
        assert_eq!(did["did"]["says"], "The answer is there.", "{did}");
        let after = ask(&pull, node, &look)["reading"]["fields"].clone();
        let now = [&after["approvals"], &after["open_conversations"]];
        assert_eq!(now, [&json!(1), &json!(0)], "{after}");

        // At "Acme" a bot merges, and its job says how that went: once only the machines failed, once
        // the content did.
        for (number, ends) in [(41, &["timed_out", ""][..]), (42, &["failure"])] {
            let link = format!("https://github.com/acme/site/pull/{number}");
            let id = ask(&pull, node, &json!({ "question": "find", "text": link }))["found"]["id"]
                .clone();
            let look = |follow: Value| {
                let look =
                    json!({ "question": "look", "artifacts": [{ "id": id, "follow": follow }] });
                ask(&pull, node, &look)["reading"].clone()
            };
            let before = look(json!([]));
            assert_eq!(before["place"], "github.com/acme/site", "{before}");
            assert_eq!(before["fields"]["checks_ended_well"], true, "{before}");
            let part = json!([{ "name": "acme/merge", "version": before["version"], "own": true }]);
            for (nth, ended) in ends.iter().enumerate() {
                let merge = json!({
                    "question": "act", "action": "comment", "operation": format!("try-{nth}"),
                    "artifact": { "id": id, "version": before["version"] },
                    "input": { "text": "/merge" },
                });
                let did = ask(&pull, node, &merge);
                assert_eq!(did["did"]["says"], "The comment is there.", "{did}");
                let runs = look(part.clone());
                assert_eq!(runs["parts"][0]["state"], "running", "{runs}");
                let now = look(part.clone());
                if ended.is_empty() {
                    assert_eq!(now["parts"][0]["state"], "passed", "{now}");
                    assert_eq!(now["fields"]["state"], "merged", "{now}");
                } else {
                    assert_eq!(now["parts"][0]["outcome"], *ended, "{now}");
                    // The job is no check of the content, or GitHub's "unstable" would end every try.
                    assert_eq!(now["fields"]["merge"], "ready", "{now}");
                }
            }
        }

        // At the third a job is missing until somebody asks for it. At the fourth somebody only commented,
        // and approves a while after the demo's owner chose to wait for both.
        let look = |number: u32| {
            let link = format!("https://github.com/acme/site/pull/{number}");
            let find = json!({ "question": "find", "text": link });
            let id = ask(&pull, node, &find)["found"]["id"].clone();
            let look = json!({ "question": "look", "artifacts": [{ "id": id }] });
            (id, ask(&pull, node, &look)["reading"].clone())
        };
        let (id, missing) = look(43);
        let now = |reading: &Value| {
            let fields = &reading["fields"];
            ["checks", "merge", "asked_without_approval"].map(|name| fields[name].clone())
        };
        let left = |n: i32| json!(n);
        assert_eq!(
            now(&missing),
            [json!("waiting"), json!("not_allowed_yet"), left(0)]
        );
        let start = json!({
            "question": "act", "action": "comment", "operation": "ci",
            "artifact": { "id": id, "version": missing["version"] },
            "input": { "text": "/ci run" },
        });
        ask(&pull, node, &start);
        assert_eq!(now(&look(43).1)[0], "waiting");
        assert_eq!(now(&look(43).1), [json!("passed"), json!("ready"), left(0)]);
        assert_eq!(now(&look(44).1)[0], "waiting");
        let count = fs::File::create(demo.folder().join(REVIEWERS_COUNT)).unwrap();
        assert_eq!(now(&look(44).1), [json!("passed"), json!("ready"), left(1)]);
        let earlier = std::time::SystemTime::now() - Duration::from_secs(60);
        count.set_modified(earlier).unwrap();
        assert_eq!(now(&look(44).1)[2], left(0));

        let python = &["python3", "-B", "main.py"];
        let find = json!({ "question": "find", "text": demo.flag() });
        let id = ask(&flag, python, &find)["found"]["id"].clone();
        let look = json!({ "question": "look", "artifacts": [{ "id": id }] });
        let reading = ask(&flag, python, &look)["reading"].clone();
        let fields = &reading["fields"];
        assert_eq!(fields["variant"], "hours", "{reading}");
        assert_eq!(fields["percent"], 15.0, "{reading}");
        assert!(loaded.ready.iter().all(|kind| kind.token.is_none()));
        // A new file there would take the owner's yes away.
        assert_eq!(files().collect::<Vec<_>>(), before);
    }
}
