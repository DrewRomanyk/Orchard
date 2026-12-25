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

/// A kind as it is in this repository.
macro_rules! kind {
    ($name:literal: $($file:literal)*) => {
        &[$(($file, include_str!(concat!("../../../../kinds/", $name, "/", $file)))),*]
    };
}

const FLAG_FILE: &[(&str, &str)] = kind!("flag-file": "kind.json" "main.py" "file.py" "panel.html");
/// The real one, but the module that talks to GitHub is the demo's.
const PULL_REQUEST: &[(&str, &str)] =
    kind!("pull-request": "kind.json" "main.mjs" "look.mjs" "checks.mjs" "act.mjs" "panel.html");
/// The only pull request there.
const PULL_REQUEST_LINK: &str = "https://github.com/tide/timer/pull/12";
const GITHUB: &[(&str, &str)] = files!("github": "github.mjs" "bot.mjs");
/// What is different at "Acme", a made-up company.
const ACME: &str = include_str!("../../demo/overrides/acme.json");
const FLAGS: &[(&str, &str)] = files!("flags": "flags.json");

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
        let [pull_request, flag_file] = demo.kinds();
        write(&flag_file, FLAG_FILE)?;
        write(&pull_request, PULL_REQUEST)?;
        write(&pull_request, GITHUB)?;
        without_sign_in(&pull_request.join("kind.json"))?;
        write(&demo.folder.join("flags"), FLAGS)?;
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
        "In this demo it reads and writes one file of the demo, which stands in for GitHub."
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
        Visitor { orchard, owner }.play(repository, &[]).await
    }

    /// The same with the things outside, and in the background.
    pub fn play_demo(&self, demo: &Demo, owner: &str) {
        let repository = demo.repository();
        let things = [
            (PULL_REQUEST_LINK.into(), "The pull request of this task"),
            (demo.flag(), "Turns it on for people"),
        ];
        let owner = owner.to_owned();
        self.spawn(|orchard| async move {
            let mut closing = orchard.closing.subscribe();
            let visitor = Visitor { orchard, owner };
            let played = tokio::select! {
                played = visitor.play(&repository, &things) => played,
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

    async fn play(&self, repository: &Path, things: &[(String, &str)]) -> Reply<()> {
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
        let hours = hours.await?;
        if !things.is_empty() {
            self.link(&hours, things).await?;
        }
        self.start(&hours).await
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
            let link = LinkArtifact {
                request_id: Self::tap(),
                kind_id: one.kind_id,
                theirs: one.theirs,
                task_id: task.summary.id.clone(),
                role: (*role).into(),
                wants: vec![],
                phase_id: None,
            };
            desk.link_artifact(owner, link).await?;
        }
        self.let_a_flag_go_on(&task.summary.project_id).await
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
        let demo = Demo::new(&std::env::var("PATH").unwrap()).unwrap();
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
        assert_eq!(now, ["waiting", "changes_requested"], "{reading}");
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
