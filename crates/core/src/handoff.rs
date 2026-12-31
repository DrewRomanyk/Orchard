use crate::Disposition;

/// What the Host knows about a fenced worker.
#[derive(Clone, Copy, Debug)]
pub struct Fenced {
    /// It could reach outside without the Host, so the Host cannot know all it did.
    pub own_logins: bool,
    pub stopped: bool,
    /// The Host started it to replace another one, without asking.
    pub automatic: bool,
    /// The Host started a process for it, so it can still be running or have left edits.
    pub had_process: bool,
    /// The Host looked for edits after its last save and kept what it found.
    pub edits_kept: bool,
}

/// Who wants the next worker, from the Host's own knowledge.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Asker {
    Owner,
    Host,
    /// The news came that the last worker ended its run to wait for.
    News,
    /// The last worker ended at a usage limit, and the owner chose for its account what follows.
    Limit,
    /// The owner, with the tap that answered the last worker's question.
    Answer,
    /// The owner, with the tap that interrupted the last worker.
    Interrupt,
    /// The owner, with the tap that approved a new design and the work on it.
    Approval,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Blocked {
    /// Policy forbids this run even if the owner asks.
    Denied,
    NotStopped,
    /// The next worker's clean copy would lose what the old one left.
    EditsNotKept,
    /// The agent of another phase of this task may still be working. The worker itself is fine.
    OtherPhaseRuns,
    AskOwner,
    /// The owner paused the project, and this is no start of theirs.
    Paused,
    /// The owner said that a person always starts agents here, and this is no start of theirs.
    NeedsPerson,
}

/// `policy` is the answer for whoever is asking. Blockers that a person must look into come before
/// asking the owner to continue.
pub fn may_replace(old: Fenced, policy: Disposition, asker: Asker) -> Result<(), Blocked> {
    if policy == Disposition::Block {
        Err(Blocked::Denied)
    } else if (old.own_logins || old.had_process) && !old.stopped {
        Err(Blocked::NotStopped)
    } else if old.had_process && !old.edits_kept {
        Err(Blocked::EditsNotKept)
    } else if policy == Disposition::Inbox || (old.automatic && asker == Asker::Host) {
        Err(Blocked::AskOwner)
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Disposition::{Block, EligibleForDispatch as Allowed, Inbox};

    const CLEAN: Fenced = Fenced {
        own_logins: false,
        stopped: false,
        automatic: false,
        had_process: false,
        edits_kept: false,
    };

    #[test]
    fn a_worker_without_its_own_logins_needs_no_confirmed_stop() {
        assert_eq!(may_replace(CLEAN, Allowed, Asker::Host), Ok(()));
        assert_eq!(
            may_replace(CLEAN, Inbox, Asker::Host),
            Err(Blocked::AskOwner)
        );
    }

    #[test]
    fn every_open_question_blocks_even_the_owner() {
        let logins = Fenced {
            own_logins: true,
            ..CLEAN
        };
        let stopped = Fenced {
            stopped: true,
            ..logins
        };
        for asker in [
            Asker::Owner,
            Asker::News,
            Asker::Limit,
            Asker::Answer,
            Asker::Interrupt,
            Asker::Approval,
        ] {
            let may = |old, policy| may_replace(old, policy, asker);
            assert_eq!(may(logins, Allowed), Err(Blocked::NotStopped), "{asker:?}");
            // Nobody has to read first what it did.
            assert_eq!(may(stopped, Allowed), Ok(()), "{asker:?}");
            assert_eq!(may(stopped, Block), Err(Blocked::Denied), "{asker:?}");
            assert_eq!(may(stopped, Inbox), Err(Blocked::AskOwner), "{asker:?}");
        }
    }

    #[test]
    fn a_process_is_gone_and_its_edits_are_kept_before_anyone_follows() {
        let running = Fenced {
            had_process: true,
            ..CLEAN
        };
        let gone = Fenced {
            stopped: true,
            ..running
        };
        let kept = Fenced {
            edits_kept: true,
            ..gone
        };
        for (old, expected) in [
            (running, Err(Blocked::NotStopped)),
            (gone, Err(Blocked::EditsNotKept)),
            (kept, Ok(())),
        ] {
            assert_eq!(may_replace(old, Allowed, Asker::Owner), expected, "{old:?}");
        }
    }

    #[test]
    fn one_automatic_replacement_and_then_the_owner_is_asked() {
        let fruitless = Fenced {
            automatic: true,
            ..CLEAN
        };
        assert_eq!(
            may_replace(fruitless, Allowed, Asker::Host),
            Err(Blocked::AskOwner)
        );
        assert_eq!(may_replace(fruitless, Allowed, Asker::Owner), Ok(()));
        // One that waits for news again and again did not fail.
        assert_eq!(may_replace(fruitless, Allowed, Asker::News), Ok(()));
    }
}
