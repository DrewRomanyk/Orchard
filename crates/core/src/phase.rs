//! What a phase is doing, worked out from facts. Nothing stores it.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Worker {
    Never,
    Active,
    /// It ended, or was fenced and may still be stopping.
    Ended,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    /// None, sent back, or made for an earlier approval.
    Nothing,
    /// It waits for the owner.
    Proposed,
    Accepted,
}

#[derive(Clone, Copy, Debug)]
pub struct Facts {
    /// Some revision of the design is approved.
    pub approved: bool,
    /// Every earlier phase has an accepted result.
    pub previous_done: bool,
    pub worker: Worker,
    pub open_question: bool,
    /// An answer, a note, a new design or a new starting commit waits for the next worker.
    pub news: bool,
    pub outcome: Outcome,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Blocker {
    NotApproved,
    PreviousPhase,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Blocked(Blocker),
    Ready,
    Working,
    Asks,
    /// The worker ended and left nothing to act on.
    Stopped,
    /// Nothing is running, and something waits for the next worker.
    Continue,
    Result,
    Done,
}

/// A question comes before a result, because its answer can change what the owner accepts.
pub fn status(facts: Facts) -> Status {
    if facts.outcome == Outcome::Accepted {
        Status::Done
    } else if !facts.approved {
        Status::Blocked(Blocker::NotApproved)
    } else if !facts.previous_done {
        Status::Blocked(Blocker::PreviousPhase)
    } else if facts.open_question {
        Status::Asks
    } else if facts.outcome == Outcome::Proposed {
        Status::Result
    } else {
        match facts.worker {
            Worker::Never => Status::Ready,
            Worker::Active => Status::Working,
            Worker::Ended if facts.news => Status::Continue,
            Worker::Ended => Status::Stopped,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const YES_NO: [bool; 2] = [false, true];

    fn all() -> Vec<Facts> {
        let mut all = Vec::new();
        for approved in YES_NO {
            for previous_done in YES_NO {
                for worker in [Worker::Never, Worker::Active, Worker::Ended] {
                    for open_question in YES_NO {
                        for news in YES_NO {
                            for outcome in [Outcome::Nothing, Outcome::Proposed, Outcome::Accepted]
                            {
                                all.push(Facts {
                                    approved,
                                    previous_done,
                                    worker,
                                    open_question,
                                    news,
                                    outcome,
                                });
                            }
                        }
                    }
                }
            }
        }
        all
    }

    /// Checked against what each status promises, written without the order `status` uses.
    #[test]
    fn every_combination_of_facts_has_the_status_it_promises() {
        assert_eq!(all().len(), 144);
        for facts in all() {
            let accepted = facts.outcome == Outcome::Accepted;
            let can_run = facts.approved && facts.previous_done && !accepted;
            let proposed = facts.outcome == Outcome::Proposed;
            let quiet = can_run && !facts.open_question && !proposed;
            let ended = quiet && facts.worker == Worker::Ended;
            let not_approved = !accepted && !facts.approved;
            let waits = !accepted && facts.approved && !facts.previous_done;
            let promises = [
                (Status::Done, accepted),
                (Status::Blocked(Blocker::NotApproved), not_approved),
                (Status::Blocked(Blocker::PreviousPhase), waits),
                (Status::Asks, can_run && facts.open_question),
                (Status::Result, can_run && !facts.open_question && proposed),
                (Status::Ready, quiet && facts.worker == Worker::Never),
                (Status::Working, quiet && facts.worker == Worker::Active),
                (Status::Continue, ended && facts.news),
                (Status::Stopped, ended && !facts.news),
            ];
            let kept: Vec<_> = promises.iter().filter(|(_, holds)| *holds).collect();
            assert_eq!(kept.len(), 1, "{facts:?}");
            assert_eq!(status(facts), kept[0].0, "{facts:?}");
        }
    }
}
