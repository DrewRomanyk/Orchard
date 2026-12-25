//! Looks at things outside through the programs of their kinds, and shows what came of it. Orchard
//! looks by itself while a task needs it, and at once when the page or an agent asks.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    env,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use orchard_core::{
    artifact::{Type, Value, Values, shown},
    effective::Place,
};
use orchard_packs::{Ask, Find, Kind as OfPacks, MOST_ASKED, Seen, Tone as ToneOfKind};
use orchard_store::{
    self as store, About, ArtifactNewsView, ArtifactView, EntryView, LinkView, LinkedBy, NewLink,
    NewsWaitView, ToLook,
};
use tokio::{runtime::Handle, sync::OwnedMutexGuard};

use super::{
    Orchard, Reply, SPACE, blocking, fault,
    kinds::{AllKinds, Known, actions, field_type, how, how_of, scalar, shown_fields},
    lock, nothing_here,
    owner::{Did, did, fits, needs_words, tap},
    runs::now,
    show::moment,
};
use crate::types::*;

const LONGEST_ID: usize = 500;
const LONGEST_NAME: usize = 1_000;
const LONGEST_ROLE: usize = 300;

/// Why Orchard looks at something that the owner did not ask about.
#[derive(Clone, Copy, PartialEq)]
pub(super) enum LookAs {
    /// Nobody looked for a while. Whoever looks before its turn comes has done it.
    Due,
    /// The owner changed what counts there. Another look can have begun with what counted before.
    Different,
}

/// What the Host itself knows about its looks. All of it may be forgotten.
#[derive(Default)]
pub(super) struct Looks {
    /// One look or action at one artifact at a time.
    turns: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// The kinds that are asked by themselves right now.
    busy: Mutex<BTreeSet<String>>,
    /// Why a kind could read nothing the last time.
    why: Mutex<BTreeMap<String, String>>,
    stop: Arc<AtomicBool>,
}

impl Looks {
    pub fn why(&self, kind: &str) -> Option<String> {
        lock(&self.why).get(kind).cloned()
    }

    /// Ends every program of a kind that runs.
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }

    pub async fn turn(&self, artifact: &str) -> OwnedMutexGuard<()> {
        let turn = {
            let mut turns = lock(&self.turns);
            turns.retain(|_, turn| Arc::strong_count(turn) > 1);
            turns.entry(artifact.into()).or_default().clone()
        };
        turn.lock_owned().await
    }
}

/// What a kind's program finds in its environment, and nothing else.
fn environment(path: &str, token: Option<&str>) -> Vec<(String, String)> {
    let own = |name: &str| env::var(name).ok().map(|value| (name.to_owned(), value));
    let mut all = vec![("PATH".to_owned(), path.to_owned())];
    all.extend(["HOME", "TMPDIR", "LANG"].into_iter().filter_map(own));
    all.extend(token.map(|token| ("ORCHARD_TOKEN".into(), token.into())));
    all
}

impl Orchard {
    /// Runs one question of a kind, with a token of its own if it wants one. Without a token it runs all
    /// the same, because the kind knows best what works without it, such as another server. Nothing of
    /// it runs without a yes that counts now, and nobody asks for a token for it.
    pub(super) async fn ask_kind<T: Send + 'static>(
        &self,
        known: &Arc<Known>,
        ask: impl FnOnce(&OfPacks, Ask<'_>) -> T + Send + 'static,
    ) -> Result<T, String> {
        fault::point("kind asked");
        let agreed = self.still_agreed(known).await;
        agreed.map_err(|why| format!("It could not start: {why}."))?;
        let kind = known.kind.clone();
        let token = match &kind.token {
            None => None,
            Some(command) => match self.tokens.fresh(command).await {
                Ok(token) => Some(token),
                Err(why) => {
                    eprintln!("The kind {} got no token. {why}", kind.name);
                    None
                }
            },
        };
        let env = environment(&self.options.path, token.as_ref().map(|one| one.text()));
        let stop = self.artifacts.stop.clone();
        let (orchard, known, host) = (self.clone(), known.clone(), Handle::current());
        let asked = blocking(move || {
            let may_start = || host.block_on(orchard.still_agreed(&known));
            let hide = |text: &str| orchard.tokens.hide(text);
            let ask_it = Ask {
                env: &env,
                stop: &stop,
                may_start: &may_start,
                hide: &hide,
            };
            ask(&kind, ask_it)
        });
        asked.await.map_err(|refusal| refusal.message)
    }

    /// Looks at these at once and keeps what came of it. All are of this kind, and at most as many as
    /// one question can be about. The numbers of the looks are for those that it looked at, because a
    /// source can have asked for a pause while this one stood in line.
    async fn look_at(
        &self,
        known: &Arc<Known>,
        mut all: Vec<ToLook>,
        why: LookAs,
    ) -> Reply<Vec<i64>> {
        // In one order, so that two looks never wait for each other.
        all.sort_by(|a, b| a.id.cmp(&b.id));
        let mut turns = Vec::new();
        for one in &all {
            turns.push(self.artifacts.turn(&one.id).await);
        }
        if why == LookAs::Due {
            let mut still = Vec::new();
            for one in all {
                let now = self.store.artifact(SPACE, &one.id).await?;
                if now.is_some_and(|now| now.artifact.asked_at == one.asked_at) {
                    still.push(one);
                }
            }
            all = still;
        }
        self.look_in_turn(known, all).await
    }

    /// The same for whoever has the turn of each.
    async fn look_in_turn(&self, known: &Arc<Known>, all: Vec<ToLook>) -> Reply<Vec<i64>> {
        let mut begun = Vec::new();
        for one in all {
            if let Some(look) = self.store.begin_look(SPACE, &one.id, now()).await? {
                begun.push((one, look));
            }
        }
        if begun.is_empty() {
            return Ok(vec![]);
        }
        let looks: Vec<_> = begun.iter().map(|(_, look)| *look).collect();
        // Each with what its program needs to know where it is.
        let (mut views, mut theirs) = (Vec::new(), Vec::new());
        for (one, _) in &begun {
            let there = self.store.artifact(SPACE, &one.id).await?;
            let there = there.ok_or_else(|| nothing_here("artifact"))?.artifact;
            let settings = known.settings_in(known.place(&there));
            theirs.push((one.theirs.clone(), settings));
            views.push(there);
        }
        let (mut seen, mut why) = self.see(known, theirs.clone()).await;
        // One of them is somewhere else than Orchard thought, and needs other values there.
        theirs.retain_mut(|(id, settings)| {
            let Some(Seen::Reading(look)) = seen.get(id) else {
                return false;
            };
            let there = views.iter().find(|there| there.theirs == *id);
            let now = there.map(|there| there.place.after(look.place.as_deref()));
            let place = match (&known.kind.place, &now) {
                (Some(_), Some(now)) => now.counts(),
                _ => Place::Everywhere,
            };
            let needs = known.settings_in(place);
            let differs = needs != *settings;
            *settings = needs;
            differs
        });
        if !theirs.is_empty() {
            let (again, why_again) = self.see(known, theirs).await;
            seen.extend(again);
            why = why.or(why_again);
        }
        match &why {
            Some(why) => lock(&self.artifacts.why).insert(known.kind.name.clone(), why.clone()),
            None => lock(&self.artifacts.why).remove(&known.kind.name),
        };
        // Whoever stops Orchard says nothing about what is outside, and what is known is an old look.
        if self.is_closing() {
            let why = "Orchard is stopping, so nobody looked.";
            return Err(Refusal::new(Problem::Blocked, why));
        }
        for ((one, look), there) in begun.into_iter().zip(views) {
            let missing = || {
                let why = why.clone();
                Seen::Unknown(why.unwrap_or_else(|| "Nobody looked at it.".into()), None)
            };
            let said = seen.remove(&one.theirs).unwrap_or_else(missing);
            let said = match &said {
                Seen::Reading(look) => store::Seen::Reading(look),
                Seen::Unknown(why, until) => {
                    let until = until.as_deref().and_then(moment_of);
                    store::Seen::Unknown(why, until)
                }
                Seen::Gone(why) => store::Seen::Gone(why),
            };
            let of_kind = known.of_kind(&there);
            let kept = (self.store).keep_look(SPACE, &one.id, look, &of_kind, said, now());
            kept.await?;
        }
        self.changed();
        Ok(looks)
    }

    /// Asks the program about these, and answers with why it could read none.
    async fn see(
        &self,
        known: &Arc<Known>,
        theirs: Vec<(String, Values)>,
    ) -> (BTreeMap<String, Seen>, Option<String>) {
        let asked = self.ask_kind(known, move |kind, ask| {
            let together = kind.look(ask, &theirs);
            let Err(problem) = together else {
                return (together.unwrap_or_default(), None);
            };
            let why = problem.why.to_string();
            let failed = |why: &str| Seen::Unknown(why.into(), None);
            if let [(one, _)] = &*theirs {
                return ([(one.clone(), failed(&why))].into(), Some(why));
            }
            // One of them can be the reason, and the others are fine.
            let mut each = BTreeMap::new();
            let mut last = None;
            for asked in &theirs {
                let one = &asked.0;
                let alone = if ask.stop.load(Ordering::Relaxed) {
                    Err(why.clone())
                } else {
                    let alone = kind.look(ask, std::slice::from_ref(asked));
                    alone.map_err(|problem| problem.why.to_string())
                };
                match alone {
                    Ok(seen) => each.extend(seen),
                    Err(why) => {
                        each.insert(one.clone(), failed(&why));
                        last = Some(why);
                    }
                }
            }
            let all_failed = each.values().all(|seen| matches!(seen, Seen::Unknown(..)));
            (each, last.filter(|_| all_failed))
        });
        match asked.await {
            Ok(asked) => asked,
            Err(why) => (BTreeMap::new(), Some(why)),
        }
    }

    /// Looks at one now, and answers once that is kept.
    pub(super) async fn look_now(&self, all: &AllKinds, id: &str) -> Reply<()> {
        let turn = self.artifacts.turn(id).await;
        self.look_with(&turn, all, id).await?;
        Ok(())
    }

    /// The same for whoever goes on with the turn of this one, and which look it was.
    pub(super) async fn look_with(
        &self,
        _turn: &OwnedMutexGuard<()>,
        all: &AllKinds,
        id: &str,
    ) -> Reply<i64> {
        let there = self.store.artifact(SPACE, id).await?;
        let there = there.ok_or_else(|| nothing_here("artifact"))?.artifact;
        let known = all.usable(&there.kind)?;
        let one = ToLook {
            id: there.id,
            kind: there.kind,
            theirs: there.theirs,
            asked_at: there.asked_at,
            not_before: there.not_before,
        };
        if let Some(look) = self.look_in_turn(known, vec![one]).await?.pop() {
            return Ok(look);
        }
        let there = self.store.artifact(SPACE, id).await?;
        let there = there.ok_or_else(|| nothing_here("artifact"))?.artifact;
        let why = format!(
            "Its source asked to be left alone until {}. Its program said: “{}”",
            moment(there.not_before.unwrap_or_else(now)),
            there.why.unwrap_or_default()
        );
        Err(Refusal::new(Problem::Blocked, why))
    }

    /// Looks at everything that is due, and ends the waits that are over.
    pub(super) async fn look_outside(&self) -> Reply<()> {
        let linked = self.store.to_look(SPACE, now()).await?;
        let waits = self.store.news_waits(SPACE, None).await?;
        if linked.is_empty() && waits.iter().all(|wait| wait.ended.is_some()) {
            return Ok(());
        }
        let all = self.all_kinds().await?;
        let now = now();
        let usable = all.worth_waiting_for();
        if !self.store.end_waits(SPACE, &usable, now).await?.is_empty() {
            self.changed();
            self.maybe_free.notify_one();
        }
        let mut due: BTreeMap<String, Vec<ToLook>> = BTreeMap::new();
        for one in linked {
            let known = all.named(&one.kind).filter(|known| known.may_run());
            let is_due = known.is_some_and(|known| {
                let every = i64::try_from(known.kind.every.as_millis()).unwrap_or(i64::MAX);
                // One in the future is from before the clock was set back.
                one.asked_at
                    .is_none_or(|at| at.saturating_add(every) <= now || at > now)
                    && one.not_before.is_none_or(|until| until <= now)
            });
            if is_due {
                due.entry(one.kind.clone()).or_default().push(one);
            }
        }
        // Side by side, so that one slow source holds up no other.
        for known in all.known {
            let name = known.kind.name.clone();
            let Some(due) = due.remove(&name) else {
                continue;
            };
            if !lock(&self.artifacts.busy).insert(name.clone()) {
                continue;
            }
            self.spawn(|orchard| async move {
                fault::point("looks are due");
                orchard.look_and_act(&known, &due, LookAs::Due).await;
                lock(&orchard.artifacts.busy).remove(&name);
            });
        }
        Ok(())
    }

    /// Looks at these of one kind, and does what the owner's rules want by themselves then.
    pub(super) async fn look_and_act(&self, known: &Arc<Known>, due: &[ToLook], why: LookAs) {
        for some in due.chunks(MOST_ASKED) {
            if self.is_closing() {
                return;
            }
            if let Err(refusal) = self.look_at(known, some.to_vec(), why).await {
                let name = &known.kind.name;
                eprintln!("A look at {name} was not kept: {}", refusal.message);
            }
            let ids: Vec<_> = some.iter().map(|one| one.id.clone()).collect();
            self.act_by_rules(&ids).await;
        }
    }

    /// Asks every kind that may know this text. The others are said with their reason.
    pub(super) async fn find(&self, all: &AllKinds, text: &str) -> Reply<Found> {
        let text = text.trim();
        if text.is_empty() || text.len() > LONGEST_NAME || text.contains('\n') {
            let why = "Paste one address or path, with at most 1000 characters.";
            return Err(Refusal::new(Problem::Invalid, why));
        }
        let mut found = Found {
            found: vec![],
            problems: vec![],
            hints: vec![],
        };
        for known in all.known.iter().filter(|known| known.kind.may_know(text)) {
            if let Some(why) = known.why_not() {
                found.problems.push(why);
                continue;
            }
            let asked = text.to_owned();
            let said = self.ask_kind(known, move |kind, ask| kind.find(ask, &asked));
            let failed = |why: &str| format!("{} could not find it. {why}", known.kind.title);
            match said.await {
                Ok(Ok(Find::Found(named))) => {
                    let there = self.store.artifacts(SPACE).await?.into_iter();
                    let mut there =
                        there.filter(|one| one.kind == known.kind.name && one.theirs == named.id);
                    let artifact_id = there.next().map(|one| one.id);
                    drop(there);
                    found.found.push(FoundArtifact {
                        kind_id: known.kind.name.clone(),
                        theirs: named.id,
                        title: named.title,
                        link: named.link,
                        artifact_id,
                    });
                }
                Ok(Ok(Find::NotMine(why))) => {
                    let title = &known.kind.title;
                    found.hints.push(format!("{title}: {why}"));
                }
                Ok(Ok(Find::Failed(why))) => found.problems.push(failed(&why)),
                Ok(Err(problem)) => found.problems.push(failed(&problem.why.to_string())),
                Err(why) => found.problems.push(failed(&why)),
            }
        }
        if !found.found.is_empty() {
            found.hints.clear();
        }
        Ok(found)
    }

    pub(super) async fn link(&self, owner: &str, new: LinkArtifact) -> Reply<Artifact> {
        let all = self.all_kinds().await?;
        let known = all.usable(&new.kind_id)?;
        let wants = wants(known, &new.wants)?;
        fits_role(&new.role)?;
        if new.theirs.trim().is_empty() || new.theirs.len() > LONGEST_ID {
            return Err(nothing_here("artifact"));
        }
        let link = NewLink {
            kind: &new.kind_id,
            theirs: &new.theirs,
            // Its first reading says what it is called.
            title: &new.theirs,
            link: None,
            task: &new.task_id,
            about: About {
                role: new.role.trim(),
                wants: &wants,
                phase: new.phase_id.as_deref(),
            },
        };
        let linked = self
            .store
            .link_artifact(tap(owner, &new.request_id), link, now());
        let artifact = match did(linked.await?)? {
            Did::Now(ids) => ids.artifact,
            Did::Before(link) => self.artifact_of(&link).await?,
        };
        self.changed();
        fault::point("linked");
        self.read_first(&all, &artifact).await?;
        self.rules_soon(&artifact);
        self.show_artifact(&all, &artifact).await
    }

    /// Reads one that nobody read yet. If that fails, the artifact itself says why.
    pub(super) async fn read_first(&self, all: &AllKinds, artifact: &str) -> Reply<()> {
        // Only with its turn, because the look that comes by itself can be first.
        let turn = self.artifacts.turn(artifact).await;
        let there = self.store.artifact(SPACE, artifact).await?;
        if there.is_some_and(|there| there.artifact.reading == 0) {
            self.look_with(&turn, all, artifact).await?;
        }
        Ok(())
    }

    async fn artifact_of(&self, link: &str) -> Reply<String> {
        let all = self.store.artifacts(SPACE).await?;
        let mut all = all.into_iter();
        let found = all.find(|one| one.links.iter().any(|there| there.id == link));
        Ok(found.ok_or_else(|| nothing_here("link"))?.id)
    }

    pub(super) async fn set_link(
        &self,
        owner: &str,
        link: &str,
        new: ChangeLink,
    ) -> Reply<Artifact> {
        let artifact = self.artifact_of(link).await?;
        let all = self.all_kinds().await?;
        let there = self.store.artifact(SPACE, &artifact).await?;
        let kind = there.map(|there| there.artifact.kind).unwrap_or_default();
        let known = all.named(&kind).ok_or_else(|| nothing_here("kind"))?;
        let wants = wants(known, &new.wants)?;
        fits_role(&new.role)?;
        let about = About {
            role: new.role.trim(),
            wants: &wants,
            phase: new.phase_id.as_deref(),
        };
        let tap = tap(owner, &new.request_id);
        did((self.store.change_link(tap, link, new.number, about)).await?)?;
        self.changed();
        self.rules_soon(&artifact);
        self.show_artifact(&all, &artifact).await
    }

    pub(super) async fn end_link(&self, owner: &str, link: &str, un: Unlink) -> Reply<Artifact> {
        let tap = tap(owner, &un.request_id);
        let artifact = match did(self.store.unlink(tap, link, un.number, now()).await?)? {
            Did::Now(ids) => ids.artifact,
            Did::Before(link) => self.store.artifact_of_link(SPACE, &link).await?,
        };
        self.changed();
        self.show_artifact(&self.all_kinds().await?, &artifact)
            .await
    }

    pub(super) async fn handle(
        &self,
        owner: &str,
        link: &str,
        handle: HandleNews,
    ) -> Reply<Artifact> {
        let artifact = self.artifact_of(link).await?;
        let tap = tap(owner, &handle.request_id);
        did((self.store.handle_news(tap, link, &handle.news, handle.send)).await?)?;
        self.changed();
        self.show_artifact(&self.all_kinds().await?, &artifact)
            .await
    }

    pub(super) async fn show_artifacts(&self) -> Reply<Vec<ArtifactSummary>> {
        let all = self.all_kinds().await?;
        let there = self.store.artifacts(SPACE).await?;
        Ok(there.iter().map(|one| summary(&all, one)).collect())
    }

    pub(super) async fn show_artifact(&self, all: &AllKinds, id: &str) -> Reply<Artifact> {
        let whole = self.store.artifact(SPACE, id).await?;
        let whole = whole.ok_or_else(|| nothing_here("artifact"))?;
        let known = all.named(&whole.artifact.kind);
        let version = &whole.artifact.version;
        let there = &whole.artifact;
        Ok(Artifact {
            summary: summary(all, &whole.artifact),
            entries: (whole.entries.iter())
                .map(|one| entry(known, version, one))
                .collect(),
            more: whole.artifact.more,
            news: (whole.news.iter())
                .map(|one| news(known, there, one))
                .collect(),
            can: known.map_or_else(Vec::new, |known| {
                actions(known, known.actions_at(&whole.artifact))
            }),
            actions: self.actions_here(known, there).await?,
            rules: self.rules_at(known, there).await?,
            kind_fields: known.map_or_else(Vec::new, |known| shown_fields(known.fields_at(there))),
            place: there.place.place.clone(),
            place_before: there.place.before.clone(),
            data: whole.artifact.data.clone(),
            panel: known.and_then(|known| self.panel_at(known)),
            began_again_at: whole.artifact.began_again.map(moment),
        })
    }

    /// What is linked to a task, and what its phases wait for.
    pub(super) async fn with_artifacts(&self, mut task: Task) -> Reply<Task> {
        let id = &task.summary.id;
        let linked = self.store.news_of_task(SPACE, id).await?;
        let waits = self.store.news_waits(SPACE, Some(id)).await?;
        if linked.is_empty() && waits.is_empty() {
            return Ok(task);
        }
        let all = self.all_kinds().await?;
        let there = self.store.artifacts(SPACE).await?;
        let there: BTreeMap<_, _> = there.iter().map(|one| (&*one.id, one)).collect();
        for one in linked {
            let Some(artifact) = there.get(&*one.link.artifact) else {
                continue;
            };
            let known = all.named(&artifact.kind);
            let all_of = |all: &[ArtifactNewsView]| -> Vec<ArtifactNews> {
                let all = all.iter();
                all.map(|one| news(known, artifact, one)).collect()
            };
            // Without a phase that could get it, all of it is for the owner.
            let nobody = (task.phase_details.iter())
                .all(|phase| matches!(phase.status, PhaseStatus::Done | PhaseStatus::LeftOut));
            let (mut held, mut waiting) = (all_of(&one.held), all_of(&one.waiting));
            if nobody {
                // What Orchard did itself asks nobody to look at it.
                held.extend(waiting.extract_if(.., |news| news.action_id.is_none()));
                held.sort_by_key(|news| news.id);
            }
            task.artifacts.push(TaskArtifact {
                link_id: one.link.id.clone(),
                artifact: summary(&all, artifact),
                held,
                waiting,
                asks_again: one.asks_again,
            });
        }
        if waits.is_empty() {
            return Ok(task);
        }
        let ready = self.store.to_continue(SPACE).await?;
        let titles = |id: &str| {
            there
                .get(id)
                .map_or_else(|| id.into(), |one| one.title.clone())
        };
        for wait in waits {
            let phase = task.phase_details.iter_mut();
            let Some(phase) = phase.into_iter().find(|phase| phase.id == wait.phase) else {
                continue;
            };
            let starts = ready.iter().any(|one| one.phase == wait.phase);
            let stuck = lock(&self.stuck).get(&wait.phase).cloned();
            let stuck = stuck.map(|(_, why)| why);
            let came = came(&wait, &task.artifacts);
            phase.waits_for = Some(shown_wait(&wait, titles, came, starts, stuck));
        }
        Ok(task)
    }
}

/// The news that a phase waited for, as far as nobody dealt with it.
fn came(wait: &NewsWaitView, linked: &[TaskArtifact]) -> Vec<String> {
    let mut all: Vec<String> = vec![];
    for one in linked {
        let on = wait.on.iter().find(|on| on.artifact == one.artifact.id);
        for news in one.held.iter().chain(&one.waiting) {
            if on.is_some_and(|on| on.events.contains(&news.event)) {
                let said = format!("“{}” at “{}”", news.says, one.artifact.title);
                if !all.contains(&said) {
                    all.push(said);
                }
            }
        }
    }
    all
}

/// `starts` if an agent goes on by itself in a moment, or `stuck` says why it could not.
fn shown_wait(
    wait: &NewsWaitView,
    title: impl Fn(&str) -> String,
    came: Vec<String>,
    starts: bool,
    stuck: Option<String>,
) -> PhaseWait {
    let on = wait.on.iter().map(|one| WaitsOn {
        artifact_id: one.artifact.clone(),
        title: title(&one.artifact),
        events: one.events.clone(),
    });
    let ended = wait.ended.map(|_| {
        let why = wait.why.clone();
        why.unwrap_or_else(|| match came.is_empty() {
            true => "What it waited for has happened.".into(),
            false => format!("What it waited for has happened: {}.", came.join(", ")),
        })
    });
    let needs_tap = ended
        .as_ref()
        .and_then(|_| match (wait.why.is_some(), starts) {
            (false, true) => stuck,
            (false, false) => Some(
                "No agent starts by itself for it now. Look at the news, and continue the phase."
                    .into(),
            ),
            (true, _) => Some("Continue the phase if it should go on without that.".into()),
        });
    PhaseWait {
        on: on.collect(),
        since: moment(wait.since),
        until: moment(wait.until),
        ends_at: wait.ends_at.map(moment),
        ended,
        needs_tap,
    }
}

pub(super) fn wants(
    known: &Known,
    wanted: &[Wanted],
) -> Reply<Vec<(String, orchard_core::artifact::How)>> {
    let own = orchard_core::artifact::OWN_EVENTS;
    for one in wanted {
        if known.kind.event(&one.event).is_none() && !own.contains(&&*one.event) {
            let why = format!("The kind {} has no event {}.", known.kind.title, one.event);
            return Err(Refusal::new(Problem::Invalid, why));
        }
    }
    let wanted = wanted.iter();
    Ok(wanted
        .map(|one| (one.event.clone(), how_of(one.how)))
        .collect())
}

fn fits_role(role: &str) -> Reply<()> {
    needs_words("What it is for the task", role)?;
    fits("What it is for the task", role, LONGEST_ROLE)
}

pub(super) fn summary(all: &AllKinds, view: &ArtifactView) -> ArtifactSummary {
    let known = all.named(&view.kind);
    let state = if view.gone {
        ArtifactState::Gone
    } else if view.why.is_some() {
        ArtifactState::Unknown
    } else if view.reading == 0 {
        ArtifactState::New
    } else {
        ArtifactState::Known
    };
    let some = |text: &str| (!text.is_empty()).then(|| text.to_owned());
    ArtifactSummary {
        id: view.id.clone(),
        kind_id: view.kind.clone(),
        kind: known.map_or_else(|| view.kind.clone(), |known| known.kind.title.clone()),
        title: view.title.clone(),
        state,
        reading: view.reading,
        fields: fields(known, view),
        links: view.links.iter().map(link).collect(),
        asks: view.asks,
        unseen: view.unseen,
        icon: known.and_then(|known| known.kind.icon.clone()),
        link: view.link.clone(),
        version: some(&view.version),
        acts_as: view.acts_as.clone(),
        read_at: view.read_at.map(moment),
        why: view.why.clone(),
        why_since: view.why_since.map(moment),
    }
}

/// In the order of the kind. Without it, by the names that were read last.
fn fields(known: Option<&Arc<Known>>, view: &ArtifactView) -> Vec<ArtifactField> {
    if let Some(known) = known {
        let titled = known.fields_at(view);
        let all = titled.iter().map(|one| {
            let value = view.fields.get(&one.field.name);
            let (tone, value_title) = match value {
                Some(Value::Text(text)) => {
                    let at = (one.field.name.clone(), text.clone());
                    let tone = known.kind.tones.get(&at).copied().map(tone);
                    (tone, one.value_titles.get(text).cloned())
                }
                _ => (None, None),
            };
            ArtifactField {
                name: one.field.name.clone(),
                title: one.title.clone(),
                of: field_type(one.field.of),
                value: value.map(scalar),
                value_title,
                tone,
            }
        });
        return all.collect();
    }
    let all = view.fields.iter().map(|(name, value)| ArtifactField {
        name: name.clone(),
        title: name.clone(),
        of: field_type(match value {
            Value::YesNo(_) => Type::YesNo,
            Value::Number(_) => Type::Number,
            Value::Text(_) => Type::Text,
        }),
        value: Some(scalar(value)),
        value_title: None,
        tone: None,
    });
    all.collect()
}

fn tone(tone: ToneOfKind) -> Tone {
    match tone {
        ToneOfKind::Good => Tone::Good,
        ToneOfKind::Warn => Tone::Warn,
        ToneOfKind::Bad => Tone::Bad,
    }
}

fn link(view: &LinkView) -> ArtifactLink {
    ArtifactLink {
        id: view.id.clone(),
        task_id: view.task.clone(),
        role: view.role.clone(),
        wants: (view.wants.iter())
            .map(|(event, of)| Wanted {
                event: event.clone(),
                how: how(*of),
            })
            .collect(),
        by: match view.by {
            LinkedBy::Owner => ActionBy::Owner,
            LinkedBy::Agent => ActionBy::Agent,
            LinkedBy::Lead => ActionBy::Lead,
        },
        confirmed: view.confirmed,
        number: view.number,
        phase_id: view.phase.clone(),
    }
}

/// `version` is the present one of the artifact.
pub(super) fn entry(known: Option<&Arc<Known>>, version: &str, view: &EntryView) -> ArtifactEntry {
    let sorts = known.into_iter().flat_map(|known| &known.kind.entries);
    let mut sorts = sorts.filter(|(name, _)| *name == view.sort);
    ArtifactEntry {
        id: view.id.clone(),
        sort: sorts
            .next()
            .map_or_else(|| view.sort.clone(), |(_, title)| title.clone()),
        text: view.text.clone(),
        edited: view.edited,
        ours: view.ours,
        by: view.by.clone(),
        by_id: view.by_id.clone(),
        at: view.at.clone(),
        link: view.link.clone(),
        older_version: view.about.clone().filter(|about| about != version),
        place: view.place.clone(),
        reply_to: view.reply_to.clone(),
    }
}

pub(super) fn news(
    known: Option<&Arc<Known>>,
    there: &ArtifactView,
    view: &ArtifactNewsView,
) -> ArtifactNews {
    let titles = known.and_then(|known| {
        let name = &known.kind.field_of_event(&view.event)?.field.name;
        let mut all = known.fields_at(there).into_iter();
        Some(all.find(|one| one.field.name == *name)?.value_titles)
    });
    let said = |value: &Value| match (value, &titles) {
        (Value::Text(_), Some(titles)) => Scalar::Text(shown(value, titles)),
        _ => scalar(value),
    };
    ArtifactNews {
        id: view.id,
        event: view.event.clone(),
        says: view.says.clone(),
        at: moment(view.at),
        reading: view.reading,
        version: (!view.version.is_empty()).then(|| view.version.clone()),
        was: view.was.as_ref().map(said),
        is: view.is.as_ref().map(said),
        entry: view
            .entry
            .as_ref()
            .map(|one| entry(known, &there.version, one)),
        action_id: view.action.as_ref().map(|action| action.id.clone()),
    }
}

/// The other way around than [`moment`]. `None` if there is no such day or hour.
fn moment_of(text: &str) -> Option<i64> {
    let part = |range: std::ops::Range<usize>| text.get(range)?.parse::<i64>().ok();
    let (year, month, day) = (part(0..4)?, part(5..7)?, part(8..10)?);
    let (hour, minute, second) = (part(11..13)?, part(14..16)?, part(17..19)?);
    // Counted from a March 1, as in `moment`.
    let from_march = (month + 9).rem_euclid(12);
    let year = year - i64::from(month <= 2);
    let (era, of_era) = (year.div_euclid(400), year.rem_euclid(400));
    let of_year = (153 * from_march + 2) / 5 + day - 1;
    let days = era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468;
    let at = (((days * 24 + hour) * 60 + minute) * 60 + second) * 1000;
    // A day that is not there comes back as another one.
    (moment(at).get(..19) == text.get(..19)).then_some(at)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_time_of_a_source_is_the_moment_that_it_names() {
        for at in [0, 951_782_400_000, 1_709_251_199_000, 4_107_542_400_000] {
            assert_eq!(moment_of(&moment(at)), Some(at));
        }
        assert_eq!(moment_of("2026-12-25T08:00:00Z"), Some(1_798_185_600_000));
        for wrong in ["2026-02-30T00:00:00Z", "2026-12-25T25:00:00Z", "2026", ""] {
            assert_eq!(moment_of(wrong), None, "{wrong}");
        }
    }

    #[test]
    fn a_kind_finds_its_token_and_nothing_else_of_the_host() {
        let names = |token| -> Vec<String> {
            let all = environment("/bin", token).into_iter();
            all.map(|(name, _)| name).collect()
        };
        let allowed = ["PATH", "HOME", "TMPDIR", "LANG", "ORCHARD_TOKEN"];
        for (token, has) in [(None, false), (Some("made-up"), true)] {
            let names = names(token);
            assert!(names.iter().all(|name| allowed.contains(&&**name)));
            assert_eq!(names.contains(&"ORCHARD_TOKEN".into()), has);
        }
    }
}
