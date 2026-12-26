//! The demo's second project, which has a place at the demo's GitHub and a page to try. Nothing in it
//! needs the owner before they do something there, so the first page stays as Tide alone makes it.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use super::{Demo, Git, LIMITED_STAND_IN, Visitor, files, is_checked, write};
use crate::{desk::OwnerDesk, orchard::Reply, types::*};

macro_rules! picture {
    ($name:literal) => {
        include_bytes!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/demo/crumb-proof/",
            $name
        ))
    };
}

const PROJECT: &[(&str, &str)] = files!("crumb":
    "package.json" "README.md" "index.html" "serve.js" "src/bread.js" "tests/bread.test.js");
/// What somebody else wants to add with a pull request.
const THEIRS: &[(&str, &str)] = files!("crumb-theirs": "src/ounces.js");
const SCRIPTS: &[(&str, &str)] = files!("crumb-scripts":
    "bake-more-than-one-loaf.implement.txt" "bake-more-than-one-loaf.review.txt"
    "round-to-what-a-scale-shows.implement.txt"
    "review-7-from-somebody-else-s-copy.review.txt");

/// The page of each step, taken once in a browser from what the scripts write. The stand-ins have none.
const PICTURES: &[(&str, &[u8])] = &[
    ("loaves-before.webp", picture!("loaves-before.webp")),
    ("loaves-now.webp", picture!("loaves-now.webp")),
    ("scale-before.webp", picture!("scale-before.webp")),
    ("scale-now.webp", picture!("scale-now.webp")),
];

const HOST: &str = "github.com";
const REPOSITORY: &str = "tide/crumb";

impl Demo {
    pub(super) fn crumb(&self) -> PathBuf {
        self.folder().join("crumb")
    }

    pub(super) fn make_crumb(&self, git: &Git<'_>) -> io::Result<()> {
        let own = self.crumb();
        write(&own, PROJECT)?;
        write(&self.scripts(), SCRIPTS)?;
        for (name, picture) in PICTURES {
            fs::write(self.scripts().join(name), picture)?;
        }
        git.begin(&own, "A page that scales a bread recipe")?;
        // A pull request carries the name in here, so the owner's own never gets into a demo.
        git.run(&own, &["config", "user.name", "you"])?;
        git.run(&own, &["config", "user.email", "you@example.com"])?;

        let place = format!("upstreams/{HOST}/{REPOSITORY}.git");
        let there = self.scripts().join(place);
        let named = |path: &Path| path.to_string_lossy().into_owned();
        let (from, to) = (named(&own), named(&there));
        git.run(self.folder(), &["clone", "--quiet", "--bare", &from, &to])?;
        let theirs = self.folder().join("sam");
        git.run(self.folder(), &["clone", "--quiet", &to, &named(&theirs)])?;
        write(&theirs, THEIRS)?;
        git.run(&theirs, &["add", "."])?;
        git.run(&theirs, &["commit", "--quiet", "--message=Ounces"])?;
        git.run(
            &theirs,
            &["push", "--quiet", "origin", "HEAD:refs/pull/7/head"],
        )?;
        fs::remove_dir_all(theirs)
    }
}

impl Visitor {
    pub(super) async fn add_crumb(&self, repository: &Path) -> Reply<String> {
        let (desk, owner) = (&self.orchard, &*self.owner);
        self.allow_spending(LIMITED_STAND_IN).await?;
        let checks = [("Tests", &["node", "--test"][..])];
        let project = self.add_project("Crumb", repository, &checks).await?;
        let at = UpstreamAt {
            host: HOST.into(),
            repository: REPOSITORY.into(),
            branch: "main".into(),
            opens: None,
        };
        let place = SetUpstream {
            request_id: Self::tap(),
            upstream: Some(at),
            was: None,
        };
        desk.set_upstream(owner, &project, place).await?;
        let page = HowToTry {
            command: vec!["node".into(), "serve.js".into()],
            opens: "/".into(),
            note: Some("Change the flour and look at the weights.".into()),
        };
        let page = SetHowToTry {
            request_id: Self::tap(),
            how_to_try: Some(page),
            was: None,
        };
        desk.set_how_to_try(owner, &project, page).await?;
        Ok(project)
    }

    /// One task is done and can go out as a pull request, and another one waits for its merge.
    pub(super) async fn fill_crumb(&self, project: &str) -> Reply<()> {
        let (desk, owner) = (&self.orchard, &*self.owner);
        let party = NewInitiative {
            request_id: Self::tap(),
            name: "Bread for a party".into(),
            goal: "Somebody bakes for many people without a calculator.".into(),
            reached_when: "Nobody has to work out a weight by hand.".into(),
            wanted_by: None,
        };
        let party = desk.add_initiative(owner, project, party).await?.summary.id;
        let loaves = self.new_task(
            project,
            "Bake more than one loaf",
            "The page says what several loaves need together.",
            &["Two loaves need twice as much of everything."],
            "The recipe and the page. The parts of one loaf stay as they are.",
        );
        let loaves = self.put_into(&party, loaves.await?).await?;
        let scale = self.new_task(
            project,
            "Round to what a scale shows",
            "Every weight is one that a kitchen scale can show.",
            &["333 grams of flour need 233 grams of water, and no long number."],
            "How a weight is rounded. The parts of a loaf stay as they are.",
        );
        let scale = self.put_into(&party, scale.await?).await?;
        let merged = NewWait {
            on: loaves.summary.id.clone(),
            step: StepKind::Phase,
            phase: Some("Implement".into()),
            until: Point::Merged,
            why: Some("Both change the same function.".into()),
        };
        let plan = SetPlan {
            request_id: Self::tap(),
            version: scale.plan.version,
            flag: None,
            waits: vec![merged],
        };
        let scale = desk.set_plan(owner, &scale.summary.id, plan).await?;
        self.approve(&scale).await?;
        self.do_all(&loaves).await
    }

    async fn put_into(&self, initiative: &str, task: Task) -> Reply<Task> {
        let to = MoveTask {
            request_id: Self::tap(),
            was: None,
            initiative_id: Some(initiative.into()),
        };
        let id = &task.summary.id;
        self.orchard.move_task(&self.owner, id, to).await
    }

    /// Approves it, and has each phase done and accepted.
    async fn do_all(&self, task: &Task) -> Reply<()> {
        let mut task = self.approve(task).await?;
        for position in 0..task.phase_details.len() {
            self.start_phase(&task, position).await?;
            let done = self.wait(&task, |task| {
                let phase = &task.phase_details[position];
                let is_over = phase.handoff_blocked.is_none();
                phase.result.is_some() && is_over && is_checked(phase)
            });
            let done = done.await?;
            let phase = &done.phase_details[position];
            let Some(result) = &phase.result else {
                continue;
            };
            let seen = |check: &Check| SeenCheck {
                name: check.name.clone(),
                state: check.state,
                attempt: check.attempt,
            };
            let accept = ResultDecision {
                request_id: Self::tap(),
                result_id: result.id.clone(),
                commit: result.commit.clone(),
                publication: result.publication,
                checks: phase.checks.iter().map(seen).collect(),
                despite_checks: None,
                decision: Verdict::Accept,
                note: None,
            };
            task = (self.orchard)
                .decide_result(&self.owner, &phase.id, accept)
                .await?;
        }
        Ok(())
    }
}
