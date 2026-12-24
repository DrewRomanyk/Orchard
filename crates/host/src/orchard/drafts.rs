//! What a connected tool writes down for the owner. A draft is a text that waits: it is no task,
//! no message and no order, and no run ever gets it. Only the owner's own tap makes a task of it.

use orchard_core::document;
use orchard_packs::visible;
use orchard_store as store;

use super::{
    Orchard, SPACE, nothing_here,
    owner::{did, needs_words, tap},
};
use crate::{
    desk::*,
    types::{Draft, LetDraft, Mentions, OpenedDraft, Problem, Reader, Refusal, ThrowAwayDraft},
};

/// Everything spelled out that would stay unseen, because the owner reads and edits this in a plain
/// field. Its lines stay as they are.
fn spelled_out(text: &str) -> String {
    let text = text.replace("\r\n", "\n");
    let parts = text.split_inclusive(['\n', '\t']);
    let parts = parts.map(|part| match part.strip_suffix(['\n', '\t']) {
        Some(words) => visible(words) + &part[words.len()..],
        None => visible(part),
    });
    parts.collect()
}

fn mentions(design: &str) -> Mentions {
    let found = document::Mentions::of(design);
    let names = |names: Vec<&str>| names.into_iter().map(Into::into).collect();
    Mentions {
        under: names(found.under),
        somewhere: names(found.somewhere),
    }
}

fn show(draft: store::DraftView) -> Draft {
    Draft {
        mentions: mentions(&draft.design),
        number: draft.number,
        reader_id: draft.reader,
        tool: draft.tool,
        project_id: draft.project,
        title: draft.title,
        outcome: draft.outcome,
        design: Some(draft.design).filter(|design| !design.is_empty()),
        at: draft.at,
        goes_at: draft.goes_at,
    }
}

fn numbered(draft: &str) -> Reply<i64> {
    draft.parse().map_err(|_| nothing_here("draft"))
}

impl Orchard {
    pub(super) async fn show_drafts(&self) -> Reply<Vec<Draft>> {
        let drafts = self.store.drafts(SPACE).await?;
        Ok(drafts.into_iter().map(show).collect())
    }

    pub(super) async fn let_leave(
        &self,
        owner: &str,
        reader: &str,
        set: &LetDraft,
    ) -> Reply<Vec<Reader>> {
        let _turn = self.owner_turn.lock().await;
        let tap = tap(owner, &set.request_id);
        did((self.store.let_draft(tap, reader, set.allow, set.choice)).await?)?;
        self.everything_changed();
        self.show_readers().await
    }

    pub(super) async fn has_opened(
        &self,
        owner: &str,
        draft: &str,
        opened: &OpenedDraft,
    ) -> Reply<Vec<Draft>> {
        let tap = tap(owner, &opened.request_id);
        did((self.store.opened_draft(tap, numbered(draft)?)).await?)?;
        self.show_drafts().await
    }

    pub(super) async fn throw_away(
        &self,
        owner: &str,
        draft: &str,
        throw: &ThrowAwayDraft,
    ) -> Reply<Vec<Draft>> {
        let _turn = self.owner_turn.lock().await;
        let tap = tap(owner, &throw.request_id);
        did((self.store.throw_away_draft(tap, numbered(draft)?)).await?)?;
        self.everything_changed();
        self.show_drafts().await
    }
}

impl DraftDesk for Orchard {
    async fn leave_draft(
        &self,
        token_hash: &str,
        call: &str,
        draft: DraftTask,
    ) -> Reply<DraftLeft> {
        let title = draft.title.split_whitespace().collect::<Vec<_>>();
        let title = spelled_out(&title.join(" "));
        let outcome = spelled_out(draft.outcome.trim());
        let design = spelled_out(draft.design.as_deref().unwrap_or_default().trim_end());
        needs_words("The title", &title)?;
        needs_words("The outcome", &outcome)?;
        let new = store::NewDraft {
            project: &draft.project,
            title: &title,
            outcome: &outcome,
            design: &design,
        };
        let refused = |error, why: String| Err(Refusal::new(error, why));
        match (self.store.leave_draft(SPACE, token_hash, call, new)).await? {
            store::Left::Here(number) => {
                self.everything_changed();
                Ok(DraftLeft {
                    draft: number,
                    page: self.page(&format!("projects/{}/new?draft={number}", draft.project)),
                })
            }
            store::Left::NoReader => refused(
                Problem::SignedOut,
                "The owner does not let this tool read, or not any more.".into(),
            ),
            store::Left::NotAllowed => refused(
                Problem::Blocked,
                format!(
                    "No draft was left. The owner lets this tool read, and it may not leave drafts. \
                     They can allow that at {}. Until then give them the text here.",
                    self.page("connected-tools")
                ),
            ),
            store::Left::NoProject => refused(
                Problem::NotFound,
                "No draft was left. Orchard has no such project. what_needs_me has the id of each."
                    .into(),
            ),
            store::Left::TooMany => refused(
                Problem::Blocked,
                format!(
                    "No draft was left. {} drafts of this tool wait for the owner already. They use \
                     them or throw them away at {}.",
                    store::MOST_DRAFTS,
                    self.page("connected-tools")
                ),
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::spelled_out;

    #[test]
    fn nothing_in_a_draft_stays_unseen() {
        for (given, kept) in [
            (
                "## Outcome\r\n\r\n\tIt rings.\n",
                "## Outcome\n\n\tIt rings.\n",
            ),
            ("a\u{202e}b\n\u{200b}\n", "a\\u{202e}b\n\\u{200b}\n"),
            ("a\rb\u{1b}[2J", "a\\u{d}b\\u{1b}[2J"),
            ("Grüße 👩‍💻", "Grüße 👩‍💻"),
            ("", ""),
        ] {
            assert_eq!(spelled_out(given), kept);
        }
    }
}
