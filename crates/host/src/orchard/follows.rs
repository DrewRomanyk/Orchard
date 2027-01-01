//! Direct, read-only questions. In particular, never put a follow through look_and_act.
use orchard_core::{effective::Place, follow::Evidence};
use orchard_packs::{Find, Seen, ToLook};
use orchard_store::{
    ProjectView,
    follows::{Answer, Begin, Choices, Follow, Terms},
};
use serde_json::json;
use std::sync::Arc;

use super::{
    Orchard, Reply, SPACE, fault,
    kinds::Known,
    nothing_here,
    owner::{Did, did, outdated, tap},
    reviews,
    runs::{Why, now},
    show::moment,
};
use crate::{
    secret::hash,
    types::{CheckFollow, FollowChoice, FollowOptions, FollowStatus, Incoming, Refusal, SetFollow},
};

fn changed() -> Refusal {
    outdated("Couldn’t verify this pull request. Look again before starting.")
}
fn subset(ends: &[String], available: &[String]) -> bool {
    ends.len() <= 32
        && ends
            .iter()
            .enumerate()
            .all(|(at, name)| available.contains(name) && !ends[..at].contains(name))
}

fn states(known: &Known) -> Option<&orchard_packs::State> {
    let supports = known.kind.supports.as_ref()?;
    if supports.family != "change_request"
        || supports.form.as_deref() != Some("pull_request")
        || !known.may_run()
        || known
            .different
            .as_ref()
            .is_some_and(|d| d.says.is_err() || d.view.files != known.digest)
    {
        return None;
    }
    supports.state.as_ref()
}

fn terms(known: &Known, workflow: &str, place: &str, link: &str) -> Option<Terms> {
    states(known)?;
    Some(Terms {
        artifact_type: known.kind.name.clone(),
        digest: known.digest.clone(),
        allowed: known.yes.as_ref()?.at,
        settings: known.different.as_ref().map(|d| d.view.number),
        workflow: workflow.into(),
        place: place.into(),
        link: link.into(),
        interval: i64::try_from(fault::limit("follow interval", known.kind.every).as_millis())
            .ok()?,
    })
}

fn agrees(link: Option<&str>, place: Option<&str>, terms: &Terms) -> bool {
    link.is_some_and(|s| s.eq_ignore_ascii_case(&terms.link))
        && place.is_some_and(|s| s.eq_ignore_ascii_case(&terms.place))
}

fn place(project: &ProjectView) -> Option<String> {
    let up = project.upstream.as_ref()?;
    Some(format!("{}/{}", up.host, up.repository))
}

impl Orchard {
    async fn review_source(&self, project: &ProjectView) -> Reply<Option<Arc<Known>>> {
        let Some(up) = project.upstream.as_ref() else {
            return Ok(None);
        };
        let all = self.read_kinds().await?;
        let link = reviews::link(&up.host, &up.repository, "1");
        let mut types = all
            .that_know(&link)
            .into_iter()
            .filter(|k| states(k).is_some());
        let Some(first) = types.next() else {
            return Ok(None);
        };
        if types.next().is_none() {
            return Ok(Some(first.clone()));
        }
        let name = up.opens.as_deref().unwrap_or("orchard/pull-request");
        Ok(all
            .named(name)
            .filter(|k| states(k).is_some() && k.kind.may_know(&link))
            .cloned())
    }

    pub(super) async fn suggestion(&self, project: &ProjectView) -> Reply<FollowOptions> {
        let own = self.own_pack().await?;
        let kept = reviews::kept(&own).ok_or_else(changed)?;
        let choices = self.store.follow_choices(SPACE, &project.id).await?;
        let source = self.review_source(project).await?;
        let available = source
            .as_deref()
            .and_then(states)
            .map(|s| s.terminal.clone())
            .unwrap_or_default();
        let suggested = choices
            .workflow
            .as_ref()
            .or(choices.general.as_ref())
            .or_else(|| {
                kept.workflow
                    .following
                    .as_ref()
                    .filter(|one| one.follow == "subject")
                    .map(|one| &one.end_on)
            })
            .cloned()
            .unwrap_or_default();
        let place = place(project).unwrap_or_default();
        let basis = source
            .as_ref()
            .and_then(|k| terms(k, &kept.fingerprint, &place, ""));
        let unavailable = if source.is_none() {
            Some("Follow needs an approved pull request artifact type.".into())
        } else if available.is_empty() {
            Some("This artifact type has no final states.".into())
        } else {
            None
        };
        let shown = hash(&json!([basis, choices, &available, &suggested]).to_string());
        Ok(FollowOptions {
            revision: choices.revision,
            shown,
            artifact_type: basis.map(|b| b.artifact_type),
            suggested: if subset(&suggested, &available) {
                suggested
            } else {
                vec![]
            },
            available,
            unavailable,
            general: choices.general,
            workflow: choices.workflow,
        })
    }

    pub(super) async fn save_suggestion(
        &self,
        owner: &str,
        project: &str,
        new: SetFollow,
    ) -> Reply<FollowOptions> {
        let tap = tap(owner, &new.request_id);
        let view = self.project_view(project).await?;
        let current = self.suggestion(&view).await?;
        let choice = Choices {
            revision: new.revision,
            general: new.general,
            workflow: new.workflow,
        };
        if !self.store.was_made(tap).await?
            && (new.shown != current.shown
                || choice
                    .general
                    .iter()
                    .chain(&choice.workflow)
                    .any(|c| !subset(c, &current.available)))
        {
            return Err(changed());
        }
        did(self
            .store
            .choose_follow(tap, project, &choice, &new.shown)
            .await?)?;
        self.changed();
        self.suggestion(&view).await
    }

    pub(super) async fn begin_follow(
        &self,
        project: &str,
        shown: &Incoming,
        choice: &FollowChoice,
    ) -> Reply<Begin> {
        let project = self.project_view(project).await?;
        let options = self.suggestion(&project).await?;
        if shown.follow.as_ref() != Some(&options)
            || shown.following_task.is_some()
            || options.shown != choice.shown
            || choice.end_on.is_empty()
            || !subset(&choice.end_on, &options.available)
        {
            return Err(changed());
        }
        let known = self.review_source(&project).await?.ok_or_else(changed)?;
        let kept = reviews::kept(&self.own_pack().await?).ok_or_else(changed)?;
        let terms = terms(
            &known,
            &kept.fingerprint,
            &place(&project).ok_or_else(changed)?,
            &shown.link,
        )
        .ok_or_else(changed)?;
        let link = shown.link.clone();
        let lock = self.reading(&format!("follow {}", known.kind.name));
        let _turn = lock.lock().await;
        let still_shown = async || -> Reply<()> {
            let view = self.project_view(&project.id).await?;
            if self.suggestion(&view).await? != options {
                return Err(changed());
            }
            Ok(())
        };
        still_shown().await?;
        let Ok(Ok(Find::Found(named))) = self
            .ask_kind(&known, move |kind, ask| kind.find(ask, &link))
            .await
        else {
            return Err(changed());
        };
        if !agrees(named.link.as_deref(), named.place.as_deref(), &terms) {
            return Err(changed());
        }
        still_shown().await?;
        let answer = self.direct(&known, &terms, &named.id, None).await;
        let Answer::Read(first, read) = answer else {
            if matches!(answer, Answer::Denied | Answer::Unknown) {
                still_shown().await?;
                self.store
                    .unread_at_start(
                        SPACE,
                        &terms,
                        &named.id,
                        matches!(answer, Answer::Denied),
                        now(),
                    )
                    .await?;
                self.changed();
            }
            return Err(changed());
        };
        let account = read.acts_as.clone().ok_or_else(changed)?;
        if options.available.contains(&first.state) || first.version != shown.version {
            return Err(changed());
        }
        // Only this isolated fetch supplies the commit. The list of files shown by the
        // page may be abbreviated; the reviewer still gets the complete checkout.
        let (fresh, _, _) = self.fresh_incoming(&project, &shown.link).await?;
        if fresh.version != shown.version
            || fresh.base != shown.base
            || fresh.onto != shown.onto
            || fresh.whose != shown.whose
            || fresh.copy != shown.copy
            || fresh.author != shown.author
            || fresh.text != shown.text
            || fresh.title != shown.title
            || fresh.text_cut != shown.text_cut
        {
            return Err(changed());
        }
        still_shown().await?;
        Ok(Begin {
            terms,
            subject: named.id,
            account,
            endings: choice.end_on.clone(),
            revision: options.revision,
            first,
            read,
        })
    }

    async fn basis(
        &self,
        project: &ProjectView,
        previous: &Terms,
        workflow: &str,
    ) -> Reply<Option<(Arc<Known>, Terms)>> {
        let Some(known) = self.review_source(project).await? else {
            return Ok(None);
        };
        let Some(place) = place(project) else {
            return Ok(None);
        };
        let Some(current) = terms(&known, workflow, &place, &previous.link) else {
            return Ok(None);
        };
        if current.artifact_type != previous.artifact_type
            || current.place != previous.place
            || current.workflow != previous.workflow
        {
            return Ok(None);
        }
        Ok(Some((known, current)))
    }

    pub(super) async fn check_basis(&self, project: &ProjectView, follow: &Begin) -> Reply<()> {
        let kept = reviews::kept(&self.own_pack().await?).ok_or_else(changed)?;
        if self
            .basis(project, &follow.terms, &kept.fingerprint)
            .await?
            .is_none_or(|(_, current)| current != follow.terms)
        {
            return Err(changed());
        }
        Ok(())
    }

    async fn direct(
        &self,
        known: &Arc<Known>,
        terms: &Terms,
        subject: &str,
        account: Option<&str>,
    ) -> Answer {
        let request = ToLook {
            id: subject.into(),
            settings: known.settings_in(Place::At(&terms.place)),
            ..ToLook::default()
        };
        let Ok(Ok(mut replies)) = self
            .ask_kind(known, move |kind, ask| kind.look(ask, &[request]))
            .await
        else {
            return Answer::Unknown;
        };
        match replies.remove(subject) {
            Some(Seen::Denied(..)) => Answer::Denied,
            Some(Seen::Gone(why)) => Answer::Gone(why),
            Some(Seen::Reading(read)) => {
                if !agrees(read.link.as_deref(), read.place.as_deref(), terms) {
                    return Answer::Expired;
                }
                if orchard_runner::Commit::parse(&read.reading.version).is_err() {
                    return Answer::Unknown;
                }
                if read.acts_as.as_deref().is_none_or(|s| s.trim().is_empty()) {
                    return Answer::Unknown;
                }
                if account.is_some() && account != read.acts_as.as_deref() {
                    return Answer::Expired;
                }
                let Some(state) = states(known) else {
                    return Answer::Expired;
                };
                let Some(field) = known
                    .kind
                    .fields
                    .iter()
                    .find(|f| f.field.name == state.field)
                else {
                    return Answer::Expired;
                };
                let Some(e) = Evidence::read(
                    &read.reading,
                    &state.field,
                    &field.values,
                    state.again.as_deref(),
                ) else {
                    return Answer::Unknown;
                };
                Answer::Read(e, read)
            }
            _ => Answer::Unknown,
        }
    }

    pub(super) async fn poll_follows(&self) -> Reply<()> {
        for f in self.store.due_follows(SPACE, now()).await? {
            let lock = self.reading(&format!("follow {}", f.terms.artifact_type));
            let Ok(guard) = lock.try_lock_owned() else {
                continue;
            };
            self.spawn(|orchard| async move {
                let _turn = guard;
                if let Err(why) = orchard.poll_follow(&f).await {
                    eprintln!("Couldn’t check a review. {}", why.message)
                }
            });
        }
        Ok(())
    }

    async fn poll_follow(&self, f: &Follow) -> Reply<()> {
        let project = self.project_view(&f.project).await?;
        // A new template changes future approvals only. The Store compares the
        // pinned task snapshot again in the transaction that consumes this reply.
        let workflow = hash(&f.snapshot);
        let basis = self.basis(&project, &f.terms, &workflow).await?;
        if !self.store.may_read_follow(SPACE, f).await? {
            return Ok(());
        }
        let answer = match basis {
            Some((known, current)) if current == f.terms => {
                self.direct(&known, &current, &f.subject, Some(&f.account))
                    .await
            }
            _ => Answer::Expired,
        };
        let _turn = self.owner_turn.lock().await;
        let project = self.project_view(&f.project).await?;
        let same = self
            .basis(&project, &f.terms, &workflow)
            .await?
            .is_some_and(|(_, t)| t == f.terms);
        let answer = if same { answer } else { Answer::Expired };
        if let Some(workers) = self.store.read_follow(SPACE, f, answer, now()).await? {
            self.end_cut_off(Did::Now(workers), "follow ended", Why::ReviewEnded)
                .await?;
            self.changed();
        }
        Ok(())
    }

    async fn renewable(&self, f: &Follow, project: &ProjectView) -> Reply<Option<(String, Terms)>> {
        if f.status != "expired" || f.ended.is_some() {
            return Ok(None);
        }
        let Some((known, terms)) = self.basis(project, &f.terms, &hash(&f.snapshot)).await? else {
            return Ok(None);
        };
        if states(&known).is_none_or(|state| !subset(&f.endings, &state.terminal)) {
            return Ok(None);
        }
        Ok(Some((
            hash(&json!([terms, f.account, f.generation]).to_string()),
            terms,
        )))
    }

    pub(super) async fn follow_status(
        &self,
        f: &Follow,
        project: &ProjectView,
    ) -> Reply<FollowStatus> {
        let renew = self.renewable(f, project).await?.map(|(shown, _)| shown);
        Ok(FollowStatus {
            end_on: f.endings.clone(),
            status: f.status.clone(),
            outcome: f.outcome.clone(),
            ended: f.ended.map(moment),
            renew,
        })
    }

    pub(super) async fn retry_follow(
        &self,
        owner: &str,
        task: &str,
        new: CheckFollow,
    ) -> Reply<()> {
        let tap = tap(owner, &new.request_id);
        let mut renew = None;
        if let Some(shown) = &new.renew
            && !self.store.was_made(tap).await?
        {
            let f = self
                .store
                .follow(SPACE, task)
                .await?
                .ok_or_else(|| nothing_here("review"))?;
            let project = self.project_view(&f.project).await?;
            let Some((now, terms)) = self.renewable(&f, &project).await? else {
                return Err(changed());
            };
            if &now != shown {
                return Err(changed());
            }
            renew = Some(terms);
        }
        if let Did::Now(()) = did(self
            .store
            .retry_follow(tap, task, new.renew.as_deref(), renew.as_ref())
            .await?)?
        {
            self.changed();
            self.poll_follows().await?;
        }
        Ok(())
    }
}
