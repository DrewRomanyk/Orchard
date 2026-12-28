//! The branch outside of this computer that a project's work goes to. Orchard reads it with the
//! owner's own sign-in, so it sees a merge there without the owner's `git pull`. The owner's
//! folder stays as it is. See decision 014.

use std::{
    env,
    path::PathBuf,
    time::{Duration, Instant},
};

use orchard_runner::{Commit, Newer, SignIn, Upstream};
use orchard_store::{ProjectView, UpstreamView};
use tokio::time::timeout;

use super::{Orchard, Reply, fault, lock, runner, runs::now};
use crate::types::Refusal;

/// How long a start waits for it. It is asked on, and what was read last counts until then.
const PATIENCE: Duration = Duration::from_secs(5);
/// Two steps of one start ask once.
const JUST_NOW: Duration = Duration::from_secs(5);

/// How new the answer has to be that somebody wants.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Wants {
    /// The look once a minute.
    InTurn,
    /// For a start.
    JustNow,
    /// Asked after they came, because something is known now that an older answer cannot have.
    Anew,
}
/// Asked once a minute, and less and less often while it fails.
const LONGEST_PAUSE: Duration = Duration::from_secs(600);

/// What `gh` needs to find the sign-in, and git to find the way out.
const PASSED_ON: [&str; 11] = [
    "HOME",
    "XDG_CONFIG_HOME",
    "GH_CONFIG_DIR",
    "DBUS_SESSION_BUS_ADDRESS",
    "HTTPS_PROXY",
    "https_proxy",
    "ALL_PROXY",
    "NO_PROXY",
    "no_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
];

/// A sign-in in one of these belongs to one host, and `gh` cannot tell another one. There is one
/// more for a company's host, which `gh` gives to every host but this one. So it is never passed on,
/// and such a host needs a sign-in that `gh` keeps for it by name.
const TOKENS: [&str; 2] = ["GH_TOKEN", "GITHUB_TOKEN"];
const HOST_OF_TOKENS: &str = "github.com";

/// How reading it went since the Host started.
#[derive(Clone, Default)]
pub struct Asked {
    /// Which one this is about.
    of: Option<UpstreamView>,
    began: Option<Instant>,
    pub read_at: Option<i64>,
    /// When the last reading that worked began.
    pub read_began: Option<Instant>,
    failed: u32,
    /// Since when it cannot be read, and why.
    pub problem: Option<(i64, String)>,
    /// Why it and the branch in the owner's folder do not fit together.
    pub apart: Option<String>,
}

impl Asked {
    fn is_due(&self, wants: Wants) -> bool {
        let pause = match wants {
            Wants::Anew => return true,
            wants => pause(self.failed, wants == Wants::JustNow),
        };
        self.began.is_none_or(|began| began.elapsed() >= pause)
    }
}

/// How long to leave something alone that was asked, and that failed so often since.
pub(super) fn pause(failed: u32, now: bool) -> Duration {
    match (now, failed) {
        (true, _) => JUST_NOW,
        (false, 0) => Duration::ZERO,
        (false, times) => LONGEST_PAUSE.min(Duration::from_secs(60) * 2_u32.pow(times.min(4))),
    }
}

pub(super) fn branch(of: &UpstreamView) -> orchard_runner::Result<Upstream> {
    Upstream::at(&of.host, &of.repository, &of.branch)
}

impl Orchard {
    /// Asks right before a start, and goes on without an answer after a while.
    pub(super) async fn ask_upstream_now(&self, project: &ProjectView) {
        self.ask_upstream_soon(project, Wants::JustNow).await;
    }

    /// It is asked on after the owner's patience, and then what was read last counts.
    pub(super) async fn ask_upstream_soon(&self, project: &ProjectView, wants: Wants) {
        if project.upstream.is_some() {
            let project = project.clone();
            let ask = |orchard: Self| async move {
                orchard.ask_upstream(&project, wants).await;
            };
            let _ = timeout(PATIENCE, self.spawn(ask)).await;
        }
    }

    pub(super) async fn ask_upstream(&self, project: &ProjectView, wants: Wants) {
        let Some(upstream) = &project.upstream else {
            return;
        };
        let wanted = Instant::now();
        let turn = self.reading(&format!("{} upstream", project.id));
        let _turn = turn.lock().await;
        let mut asked = self.asked(project);
        // Everybody who waited takes the first answer to a question that was asked after they came.
        // Otherwise each of them would wait once more for a host that does not answer.
        let meanwhile = asked.began.is_some_and(|began| began >= wanted);
        if meanwhile || !asked.is_due(wants) {
            return;
        }
        let Some(_held) = self.may_look(&project.id).await else {
            return;
        };
        fault::point("upstream asked");
        asked.began = Some(Instant::now());
        lock(&self.upstreams).insert(project.id.clone(), asked.clone());
        let before = self.known_upstream(project, upstream).await.ok().flatten();
        let read = self.read_upstream(&project.id, upstream).await;
        let was_fine = asked.read_at.is_some() && asked.problem.is_none();
        let news = match read {
            Ok(commit) => {
                asked.read_at = Some(now());
                asked.read_began = asked.began;
                asked.failed = 0;
                asked.problem = None;
                !was_fine || before != Some(commit)
            }
            Err(refusal) => {
                asked.failed += 1;
                let since = asked.problem.as_ref().map_or_else(now, |(since, _)| *since);
                asked.problem = Some((since, refusal.message));
                asked.failed == 1
            }
        };
        lock(&self.upstreams).insert(project.id.clone(), asked);
        // A page hears of a failure once, however long it lasts. Nothing of this is stored, so the
        // store cannot tell it.
        if news {
            self.forget_head(&project.id);
            self.everything_changed();
        }
    }

    /// What is known about the project's upstream of now. Nothing yet if the owner changed it.
    pub(super) fn asked(&self, project: &ProjectView) -> Asked {
        let known = lock(&self.upstreams).get(&project.id).cloned();
        let same = known.filter(|asked| asked.of == project.upstream);
        Asked {
            of: project.upstream.clone(),
            apart: self.apart(project),
            ..same.unwrap_or_default()
        }
    }

    pub(super) async fn read_upstream(&self, project: &str, of: &UpstreamView) -> Reply<Commit> {
        let copy = self.copy_of(project).await?;
        let from = self.place_of(of)?;
        let sign_in = self.sign_in_for(&of.host);
        let no_gh = sign_in.is_none() && self.options.stand_in.is_none();
        let read = runner(move || copy.read_upstream(&from, sign_in.as_ref())).await;
        read.map_err(|refusal| match no_gh {
            true => Refusal::new(
                refusal.error,
                format!(
                    "{} GitHub's program gh is not installed, so Orchard has no sign-in for it.",
                    refusal.message
                ),
            ),
            false => refusal,
        })
    }

    /// With a stand-in, nothing leaves this computer.
    pub(super) fn place_of(&self, of: &UpstreamView) -> Reply<Upstream> {
        let place = branch(of)?;
        let scripts = self.options.stand_in.as_deref();
        Ok(match scripts {
            Some(scripts) => (place.stand_in(&scripts.join("upstreams")))
                .looked_at_again_after(|real| fault::limit("look again at github", real)),
            None => place,
        })
    }

    /// The owner's `gh`, or the stand-in for it. `None` if it is not installed.
    pub(super) fn sign_in_for(&self, host: &str) -> Option<SignIn> {
        let program = match &self.options.stand_in {
            Some(scripts) => Some(scripts.join("gh")).filter(|program| program.is_file()),
            None => env::split_paths(&self.options.path)
                .map(|folder| folder.join("gh"))
                .find(|program| program.is_file())
                .filter(|program| program.is_absolute()),
        };
        program.map(|program| sign_in(program, host, |name| env::var(name).ok()))
    }

    pub(super) async fn known_upstream(
        &self,
        project: &ProjectView,
        of: &UpstreamView,
    ) -> Reply<Option<Commit>> {
        let copy = self.copy_of(&project.id).await?;
        let from = branch(of)?;
        runner(move || copy.known_upstream(&from)).await
    }

    /// The commit that was read last from the project's upstream, if it has one.
    pub(super) async fn known_theirs(&self, project: &ProjectView) -> Reply<Option<String>> {
        let Some(upstream) = &project.upstream else {
            return Ok(None);
        };
        let known = self.known_upstream(project, upstream).await?;
        Ok(known.map(|commit| commit.as_str().into()))
    }

    /// The newer one of `own`, the commit in the owner's folder, and `theirs`. If each has
    /// something of its own, a sentence about that.
    pub(super) async fn newer(
        &self,
        project: &ProjectView,
        own: &str,
        theirs: &str,
    ) -> Reply<Result<String, String>> {
        let copy = self.copy_of(&project.id).await?;
        let (first, second) = (Commit::parse(own)?, Commit::parse(theirs)?);
        Ok(match runner(move || copy.newer(&first, &second)).await? {
            Newer::First => Ok(own.into()),
            Newer::Second => Ok(theirs.into()),
            Newer::Neither => Err(apart(project, own, theirs)),
        })
    }
}

/// The upstream's branch for people.
pub(super) fn name(of: &UpstreamView) -> String {
    format!("{} at {}/{}", of.branch, of.host, of.repository)
}

fn sign_in(program: PathBuf, host: &str, var: impl Fn(&str) -> Option<String>) -> SignIn {
    let tokens = TOKENS.iter().filter(|_| host == HOST_OF_TOKENS);
    let env = PASSED_ON.iter().chain(tokens);
    let env = env.filter_map(|name| Some(((*name).to_owned(), var(name)?)));
    SignIn {
        program,
        env: env.collect(),
    }
}

fn apart(project: &ProjectView, own: &str, theirs: &str) -> String {
    format!(
        "{} in your folder is at {}, and {} is at {}. Each has commits that the other has not, so \
         Orchard does not know where to start. Bring them together in your folder, for example \
         with git pull.",
        project.base,
        &own[..12],
        project.upstream.as_ref().map(name).unwrap_or_default(),
        &theirs[..12],
    )
}

#[test]
fn a_token_for_one_host_goes_to_no_other() {
    let given = |host| {
        let all = sign_in("/bin/gh".into(), host, |name| Some(name.into()));
        all.env
            .into_iter()
            .map(|(name, _)| name)
            .collect::<Vec<_>>()
    };
    let own = given("github.com");
    assert!(own.contains(&"GH_TOKEN".into()) && own.contains(&"HOME".into()));
    assert!(!own.iter().any(|name| name.contains("ENTERPRISE")));
    for other in ["github.co", "github.example.com", "tide.ghe.com"] {
        let given = given(other);
        assert!(
            !given.iter().any(|name| name.contains("TOKEN")),
            "{given:?}"
        );
    }
}
