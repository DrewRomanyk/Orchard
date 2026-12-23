use orchard_core::{handoff, phase::Blocker, question};
use sqlx::{Result, SqliteConnection};

/// One tap of the signed-in owner. The Host makes it from the owner's session and never from
/// anything a worker sent, so a worker cannot do what needs one.
#[derive(Clone, Copy, Debug)]
pub struct Tap<'a> {
    pub space: &'a str,
    pub owner: &'a str,
    /// Made by the client for this tap, and sent again if the tap is repeated.
    pub request: &'a str,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Tapped<T> {
    Done(T),
    /// This tap already did its work, on this ID. Nothing changed now, so do not act on it again.
    Repeat(String),
    /// Nothing changed.
    Refused(Refusal),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// This request ID already made a different change.
    Conflict,
    Missing,
    /// What was on screen is no longer current.
    Outdated,
    NoteNeeded,
    /// Reopen the phase first. Nobody would read this now.
    PhaseDone,
    PhaseBlocked(Blocker),
    Answer(question::Refused),
    Handoff(handoff::Blocked),
    /// A check failed, is missing or still runs, and the owner did not accept that.
    ChecksNotPassed,
    /// Stop the later phase first.
    LaterPhaseRunning,
    NoLead,
    /// The owner dropped the task. It has to be taken up again first.
    Dropped,
    /// The initiative is complete or being completed. It has to be opened again first.
    InitiativeComplete,
}

impl<T> From<Refusal> for Tapped<T> {
    fn from(refusal: Refusal) -> Self {
        Self::Refused(refusal)
    }
}

/// What an earlier tap with the same request ID means for this one.
pub(crate) enum Earlier {
    Same(String),
    Other,
}

impl<T> From<Earlier> for Tapped<T> {
    fn from(earlier: Earlier) -> Self {
        match earlier {
            Earlier::Same(about) => Self::Repeat(about),
            Earlier::Other => Self::Refused(Refusal::Conflict),
        }
    }
}

impl Tap<'_> {
    /// Look for this tap before checking anything else, because its own change makes the
    /// expected values stale. `what` is the operation with everything the client sent.
    pub(crate) async fn earlier(
        &self,
        tx: &mut SqliteConnection,
        what: &str,
    ) -> Result<Option<Earlier>> {
        let found: Option<(bool, String)> = sqlx::query_as(
            "SELECT owner=? AND what=?, about FROM commands WHERE space=? AND request=?",
        )
        .bind(self.owner)
        .bind(what)
        .bind(self.space)
        .bind(self.request)
        .fetch_optional(tx)
        .await?;
        Ok(found.map(|(same, about)| {
            if same {
                Earlier::Same(about)
            } else {
                Earlier::Other
            }
        }))
    }

    /// Save the tap with the change it made. The caller commits both.
    ///
    /// The owner did something in `project`, so its Lead may get questions again.
    pub(crate) async fn record(
        &self,
        tx: &mut SqliteConnection,
        what: &str,
        about: &str,
        project: Option<&str>,
    ) -> Result<()> {
        sqlx::query("INSERT INTO commands(space,request,owner,what,about) VALUES (?,?,?,?,?)")
            .bind(self.space)
            .bind(self.request)
            .bind(self.owner)
            .bind(what)
            .bind(about)
            .execute(&mut *tx)
            .await?;
        sqlx::query("UPDATE projects SET lead_questions=0 WHERE space=? AND id=?")
            .bind(self.space)
            .bind(project)
            .execute(tx)
            .await?;
        Ok(())
    }
}
