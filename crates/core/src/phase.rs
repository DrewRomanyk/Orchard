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
    /// None, sent back, or about a commit that is no longer the latest save.
    Nothing,
    /// It waits for the owner and is about the latest save.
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
    Stopped,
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
            Worker::Ended => Status::Stopped,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every combination, against rules written the other way round: what each status promises.
    #[test]
    fn every_combination_of_facts_has_the_status_it_promises() {
        let mut seen = 0;
        for approved in [false, true] {
            for previous_done in [false, true] {
                for worker in [Worker::Never, Worker::Active, Worker::Ended] {
                    for open_question in [false, true] {
                        for outcome in [Outcome::Nothing, Outcome::Proposed, Outcome::Accepted] {
                            let facts = Facts {
                                approved,
                                previous_done,
                                worker,
                                open_question,
                                outcome,
                            };
                            let accepted = outcome == Outcome::Accepted;
                            let open = approved && previous_done && !accepted;
                            let quiet = open && !open_question && outcome == Outcome::Nothing;
                            let promised = [
                                (Status::Done, accepted),
                                (
                                    Status::Blocked(Blocker::NotApproved),
                                    !accepted && !approved,
                                ),
                                (
                                    Status::Blocked(Blocker::PreviousPhase),
                                    !accepted && approved && !previous_done,
                                ),
                                (Status::Asks, open && open_question),
                                (
                                    Status::Result,
                                    open && !open_question && outcome == Outcome::Proposed,
                                ),
                                (Status::Ready, quiet && worker == Worker::Never),
                                (Status::Working, quiet && worker == Worker::Active),
                                (Status::Stopped, quiet && worker == Worker::Ended),
                            ];
                            let holding: Vec<_> =
                                promised.iter().filter(|(_, holds)| *holds).collect();
                            assert_eq!(holding.len(), 1, "{facts:?}");
                            assert_eq!(status(facts), holding[0].0, "{facts:?}");
                            seen += 1;
                        }
                    }
                }
            }
        }
        assert_eq!(seen, 72);
    }
}
