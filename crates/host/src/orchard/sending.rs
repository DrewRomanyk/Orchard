//! What a pull request for a finished task would send, and everything that speaks against it.
//! Nothing here sends anything. See decision 014.

use std::{collections::BTreeSet, env, fmt::Write as _, path::PathBuf};

use orchard_core::{
    loose_words::{Does, apart, in_title},
    point::{Point, Stage},
};
use orchard_runner::{Commit, author};
use orchard_store::{CheckState, PhaseView, ProjectView, ResultView, TaskView, UpstreamView};

use super::{Orchard, Reply, SPACE, runner, show};
use crate::types::{NotPassed, Problem, PullRequest, Refusal};

/// Where the owner's git keeps its settings.
const SETTINGS: [&str; 2] = ["HOME", "XDG_CONFIG_HOME"];

fn blocked(why: impl Into<String>) -> Refusal {
    Refusal::new(Problem::Blocked, why)
}

/// A finished task, as far as Orchard alone can tell.
struct Finished<'a> {
    /// Where its work began.
    parent: Commit,
    last: &'a ResultView,
    files: Commit,
    /// The phases that changed files, with their results.
    worked: Vec<(&'a str, &'a PhaseView, &'a ResultView)>,
}

impl<'a> Finished<'a> {
    fn of(view: &'a TaskView) -> Reply<Self> {
        let plan = &view.summary.plan;
        if plan.stage == Stage::Dropped {
            return Err(blocked("This task was dropped. Take it up again first."));
        }
        let mut done = Vec::new();
        for (summary, phase) in view.summary.phases.iter().zip(&view.phases) {
            let result = summary.result.as_ref();
            let accepted = result.filter(|r| r.decision.as_ref().is_some_and(|d| d.accepted));
            let Some(result) = accepted else {
                return Err(blocked(format!(
                    "{} is not accepted yet. A pull request is for a task whose phases are all \
                     accepted.",
                    summary.name
                )));
            };
            done.push((&*summary.name, phase, result));
        }
        let (Some((_, first, _)), Some((_, _, last))) = (done.first(), done.last()) else {
            return Err(blocked("This task has no phases."));
        };
        let words = plan.words.iter().rev();
        let mut merged = words.filter(|word| word.point == Point::Merged && word.result == last.id);
        if plan.stage == Stage::Done || merged.next().is_some_and(|word| word.reached) {
            return Err(blocked("This task is merged already."));
        }
        let Some(parent) = &first.base else {
            return Err(blocked("Orchard does not know where this task started."));
        };
        let worked = done.iter().copied();
        Ok(Self {
            parent: Commit::parse(parent)?,
            files: Commit::parse(&last.commit)?,
            last,
            worked: worked
                .filter(|(_, phase, result)| phase.base.as_ref() != Some(&result.commit))
                .collect(),
        })
    }

    /// What the owner starts from. No word of an agent in it does anything on GitHub.
    fn text(&self, checks: &[orchard_store::CheckView], credit: &str) -> String {
        let mut text = String::new();
        for (name, _, result) in &self.worked {
            if self.worked.len() > 1 {
                let _ = writeln!(text, "## {}\n", apart(name));
            }
            let _ = writeln!(text, "{}\n", apart(result.summary.trim()));
        }
        // A later phase may have changed nothing and still know what is missing.
        let mut told = BTreeSet::new();
        let results = self.worked.iter().map(|(_, _, result)| *result);
        let gaps = results.chain([self.last]).flat_map(|result| &result.gaps);
        let gaps: Vec<_> = gaps.filter(|gap| told.insert(*gap)).collect();
        if !gaps.is_empty() {
            text += "**What is missing**\n\n";
            for gap in gaps {
                let _ = writeln!(text, "- {}", apart(gap.trim()));
            }
            text += "\n";
        }
        if checks.is_empty() {
            text += "No checks ran.\n\n";
        } else {
            text += "**Checks when it was accepted**\n\n";
            for check in checks {
                let _ = writeln!(text, "- {}: {}", apart(&check.name), said(check.state));
            }
            text += "\n";
        }
        text + credit + ".\n"
    }
}

fn said(state: CheckState) -> &'static str {
    match state {
        CheckState::Pass => "passed",
        CheckState::Fail => "failed",
        CheckState::Waiting | CheckState::Skipped => "did not run",
        CheckState::Running | CheckState::Cancelled => "did not finish",
        CheckState::Unknown => "nobody knows",
    }
}

/// Why this title cannot be sent. It becomes the message of a commit, where every word counts.
pub(super) fn title_problem(title: &str) -> Option<String> {
    let (word, does) = in_title(title)?;
    let does = match does {
        Does::Closes => "would close that issue",
        Does::Calls => "would call them",
        Does::SkipsChecks | Does::Hides => "would leave out the project's checks",
    };
    Some(format!(
        "The title says \"{word}\", and GitHub {does}. Write it in another way."
    ))
}

impl Orchard {
    pub(super) async fn would_send(&self, task: &str) -> Reply<PullRequest> {
        let view = self.task_view(task).await?;
        let project = self.project_view(&view.summary.project).await?;
        let Some(upstream) = &project.upstream else {
            return Err(blocked(
                "This project has no place on GitHub yet. Name one in its settings.",
            ));
        };
        let finished = Finished::of(&view)?;
        let place = self.place_of(upstream)?;
        let Some(sign_in) = self.sign_in_for(&upstream.host) else {
            return Err(blocked(
                "GitHub's program gh is not installed, so Orchard has no sign-in to send with.",
            ));
        };
        let (gh, of) = (sign_in.clone(), place.clone());
        let public = runner(move || gh.look_at(&of)).await?.public;
        let base = self.newest(&project, upstream).await?;

        let copy = self.copy_of(&project.id).await?;
        self.may_go_there(&project, upstream, &finished, &base)
            .await?;
        let git = PathBuf::from(&project.git);
        let env = SETTINGS.iter();
        let env = env.filter_map(|name| Some(((*name).to_owned(), env::var(name).ok()?)));
        let env: Vec<_> = env.collect();
        let author = runner(move || author(&git, &env)).await?;

        let own = show::task_branch(&view.summary);
        let other = show::other_name(&own, &finished.last.id);
        // A branch of this very name leaves no room for those below it.
        let names = [own.clone(), other.clone(), "orchard".to_owned()];
        let (at, asked) = (place.clone(), copy.clone());
        let taken = runner(move || {
            let names = names.each_ref().map(String::as_str);
            asked.taken(&at, Some(&sign_in), &names)
        });
        let branch = match taken.await?[..] {
            [false, _, false] => own,
            [_, false, _] => other,
            _ => {
                return Err(blocked(format!(
                    "{} has the branches {own} and {other} already, and Orchard did not send \
                     them. Give one of them another name there.",
                    upstream.repository
                )));
            }
        };

        let (from, to) = (finished.parent.clone(), finished.files.clone());
        let (looked, there) = (copy.clone(), base.clone());
        let runs = runner(move || looked.runs(&there, &from, &to)).await?;
        let to = finished.files.clone();
        let changes = self.compare(
            copy,
            finished.last.commit.clone(),
            finished.parent.as_str().into(),
            move |_| Ok(Some(to)),
        );
        let changes = changes.await?;

        let credit = format!("Made with Orchard by {}", self.who_worked(&finished).await?);
        let checks = view.phases.last().map_or(&[][..], |phase| &phase.checks);
        let title = view.summary.title.trim().to_owned();
        Ok(PullRequest {
            result_id: finished.last.id.clone(),
            host: upstream.host.clone(),
            repository: upstream.repository.clone(),
            public,
            base: upstream.branch.clone(),
            base_commit: base.as_str().into(),
            branch,
            parent: finished.parent.as_str().into(),
            author,
            changes,
            starts_programs: runs.any,
            programs: runs.changed,
            not_passed: (checks.iter())
                .filter(|check| check.state != CheckState::Pass)
                .map(|check| NotPassed {
                    name: check.name.clone(),
                    state: show::check_state(check.state),
                })
                .collect(),
            text: finished.text(checks, &credit),
            title_problem: title_problem(&title),
            title,
            credit,
        })
    }

    /// The newest commit of the place's branch, read now. An old answer is not enough to send by.
    async fn newest(&self, project: &ProjectView, upstream: &UpstreamView) -> Reply<Commit> {
        self.ask_upstream(project, true).await;
        if let Some((_, why)) = self.asked(project).problem {
            return Err(blocked(why));
        }
        let known = self.known_upstream(project, upstream).await?;
        known.ok_or_else(|| blocked("The branch at GitHub was not read yet. Try again."))
    }

    /// Whether nothing but this task's work would go along, and whether it is still needed.
    async fn may_go_there(
        &self,
        project: &ProjectView,
        upstream: &UpstreamView,
        finished: &Finished<'_>,
        base: &Commit,
    ) -> Reply<()> {
        let copy = self.copy_of(&project.id).await?;
        let (from, to, there) = (
            finished.parent.clone(),
            finished.files.clone(),
            base.clone(),
        );
        let (more, same, new) = runner(move || {
            let more = copy.more_than(&there, &from)?;
            let new = copy.more_than(&there, &to)?;
            Ok((more, copy.same_files(&from, &to)?, new))
        })
        .await?;
        if same {
            return Err(blocked(
                "This task changed no files, so there is nothing to send.",
            ));
        }
        if new == Some(0) {
            return Err(blocked(format!(
                "{} at {} has this task's work already.",
                upstream.branch, upstream.repository
            )));
        }
        let commits = match more {
            Some(0) => return Ok(()),
            None => {
                return Err(blocked(format!(
                    "The history of {} is cut off in your folder, so Orchard cannot tell what \
                     would go along. Run git fetch --unshallow there.",
                    project.name
                )));
            }
            Some(1) => "1 commit that is".to_owned(),
            Some(more) => format!("{more} commits that are"),
        };
        Err(blocked(format!(
            "This task started from {commits} not in {} at {}, and would be sent too. Push your \
             {} first.",
            upstream.branch, upstream.repository, project.base
        )))
    }

    /// The tools whose work this is, in words of Orchard and not of a plugin.
    async fn who_worked(&self, finished: &Finished<'_>) -> Reply<String> {
        let names = self.account_names().await?;
        let plugins = self.store.plugin_accounts(SPACE).await?;
        let mut who = Vec::new();
        for (_, phase, result) in &finished.worked {
            let run = phase
                .runs
                .iter()
                .find(|run| run.generation == result.generation);
            let account = run.map(|run| &run.account);
            let own = account.filter(|id| !plugins.iter().any(|one| one.account == **id));
            let name = own.and_then(|id| names.get(id));
            let name = name.map_or("an agent", String::as_str);
            if !who.contains(&name) {
                who.push(name);
            }
        }
        Ok(who.join(" and "))
    }
}
