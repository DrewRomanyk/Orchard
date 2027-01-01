//! Worked out from facts. Nothing stores it.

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
    Proposed,
    Accepted,
    LeftOut,
}

/// Where the next step takes its work from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Below {
    /// No dependency, a confirmed merge, or work already under way.
    Usual,
    /// Start on the accepted result while its pull request is open.
    Accepted,
    WaitForWork,
    WaitForBranch,
}

#[derive(Clone, Copy, Debug)]
pub struct Facts {
    /// Some revision of the design is approved.
    pub approved: bool,
    pub previous_done: bool,
    /// See [`crate::wait`].
    pub held: bool,
    /// See [`crate::point::read_again`].
    pub read_again: bool,
    pub below: Below,
    /// An agent works on another change of the task now.
    pub elsewhere: bool,
    pub worker: Worker,
    pub open_question: bool,
    /// An answer, a note, a new design or a new starting commit waits for the next worker.
    pub news: bool,
    /// Its last worker ended its run to wait for news of an artifact, and that wait goes on.
    pub waits: bool,
    pub outcome: Outcome,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Blocker {
    NotApproved,
    PreviousPhase,
    OtherTask,
    ReadAgain,
    /// The change that this one stands on is not accepted.
    ChangeBelow,
    /// A merge was reported but the branch could not be confirmed.
    MergeUnconfirmed,
    /// One agent builds the changes of a task after each other, and works on another one now.
    OtherChange,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Blocked(Blocker),
    Ready,
    Working,
    Asks,
    /// The worker ended and left nothing to act on.
    Stopped,
    Continue,
    /// Its worker waits for news of an artifact. The owner can continue it all the same.
    Waits,
    Result,
    Done,
    LeftOut,
}

/// A phase starts when everything before it is reached, and its design has to fit the ones it was
/// built on. Going on after a worker ended is a start too.
///
/// The approved design and the phase before are undone only after the phase was stopped. Another
/// task can change at any time, so that never hides what a worker does or left to decide.
///
/// A question comes before a result, because its answer can change what the owner accepts.
pub fn status(facts: Facts) -> Status {
    if facts.outcome == Outcome::Accepted {
        Status::Done
    } else if facts.outcome == Outcome::LeftOut {
        Status::LeftOut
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
            Worker::Active => Status::Working,
            Worker::Never | Worker::Ended if facts.held => Status::Blocked(Blocker::OtherTask),
            Worker::Never | Worker::Ended if facts.read_again => {
                Status::Blocked(Blocker::ReadAgain)
            }
            // Also for a step that began, because another version of the design can say later what it stands on.
            Worker::Never | Worker::Ended if facts.below == Below::WaitForWork => {
                Status::Blocked(Blocker::ChangeBelow)
            }
            Worker::Never | Worker::Ended if facts.below == Below::WaitForBranch => {
                Status::Blocked(Blocker::MergeUnconfirmed)
            }
            Worker::Never | Worker::Ended if facts.elsewhere => {
                Status::Blocked(Blocker::OtherChange)
            }
            Worker::Never => Status::Ready,
            Worker::Ended if facts.news => Status::Continue,
            Worker::Ended if facts.waits => Status::Waits,
            Worker::Ended => Status::Stopped,
        }
    }
}

/// Whether it began, is not accepted yet, and now waits for something in another task. Nothing
/// stops for it, so the owner has to see it. A phase whose own task went back to an earlier step
/// starts over, so it is not ahead of anything.
pub fn went_ahead(facts: Facts) -> bool {
    let over = matches!(facts.outcome, Outcome::Accepted | Outcome::LeftOut);
    let its_turn = facts.approved && facts.previous_done && !over;
    its_turn && facts.held && facts.worker != Worker::Never
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all() -> Vec<Facts> {
        let mut all = Vec::new();
        for flags in 0..1024_u16 {
            let yes = |bit: u8| flags >> bit & 1 == 1;
            for worker in [Worker::Never, Worker::Active, Worker::Ended] {
                for outcome in [
                    Outcome::Nothing,
                    Outcome::Proposed,
                    Outcome::Accepted,
                    Outcome::LeftOut,
                ] {
                    all.push(Facts {
                        approved: yes(0),
                        previous_done: yes(1),
                        held: yes(2),
                        read_again: yes(5),
                        worker,
                        open_question: yes(3),
                        news: yes(4),
                        waits: yes(6),
                        below: match (yes(7), yes(9)) {
                            (false, false) => Below::Usual,
                            (false, true) => Below::Accepted,
                            (true, false) => Below::WaitForWork,
                            (true, true) => Below::WaitForBranch,
                        },
                        elsewhere: yes(8),
                        outcome,
                    });
                }
            }
        }
        all
    }

    /// Written without the order `status` uses.
    #[test]
    fn every_combination_of_facts_has_the_status_it_promises() {
        assert_eq!(all().len(), 12288);
        for facts in all() {
            let accepted = facts.outcome == Outcome::Accepted;
            let left_out = facts.outcome == Outcome::LeftOut;
            let over = accepted || left_out;
            let can_run = facts.approved && facts.previous_done && !over;
            let proposed = facts.outcome == Outcome::Proposed;
            let quiet = can_run && !facts.open_question && !proposed;
            let free = !facts.held && !facts.read_again;
            let below = quiet
                && facts.worker != Worker::Active
                && free
                && matches!(facts.below, Below::WaitForWork | Below::WaitForBranch);
            let turn = free && !below && facts.worker != Worker::Active;
            let elsewhere = quiet && turn && facts.elsewhere;
            let ended = quiet && facts.worker == Worker::Ended && turn && !elsewhere;
            let never = quiet && facts.worker == Worker::Never && turn && !elsewhere;
            let idle = quiet && facts.worker != Worker::Active;
            let read_again = idle && !facts.held && facts.read_again;
            let not_approved = !over && !facts.approved;
            let waits = !over && facts.approved && !facts.previous_done;
            let promises = [
                (Status::Done, accepted),
                (Status::LeftOut, left_out),
                (Status::Blocked(Blocker::NotApproved), not_approved),
                (Status::Blocked(Blocker::PreviousPhase), waits),
                (Status::Blocked(Blocker::OtherTask), idle && facts.held),
                (Status::Blocked(Blocker::ReadAgain), read_again),
                (
                    Status::Blocked(Blocker::ChangeBelow),
                    below && facts.below == Below::WaitForWork,
                ),
                (
                    Status::Blocked(Blocker::MergeUnconfirmed),
                    below && facts.below == Below::WaitForBranch,
                ),
                (Status::Blocked(Blocker::OtherChange), elsewhere),
                (Status::Asks, can_run && facts.open_question),
                (Status::Result, can_run && !facts.open_question && proposed),
                (Status::Ready, never),
                (Status::Working, quiet && facts.worker == Worker::Active),
                (Status::Continue, ended && facts.news),
                (Status::Waits, ended && !facts.news && facts.waits),
                (Status::Stopped, ended && !facts.news && !facts.waits),
            ];
            let kept: Vec<_> = promises.iter().filter(|(_, holds)| *holds).collect();
            assert_eq!(kept.len(), 1, "{facts:?}");
            assert_eq!(status(facts), kept[0].0, "{facts:?}");
        }
    }

    #[test]
    fn another_task_changes_only_whether_something_can_start() {
        let held = |facts: &Facts| facts.held || facts.read_again;
        for facts in all().into_iter().filter(held) {
            let free = status(Facts {
                held: false,
                read_again: false,
                ..facts
            });
            let starts = [
                Status::Ready,
                Status::Continue,
                Status::Waits,
                Status::Stopped,
                Status::Blocked(Blocker::ChangeBelow),
                Status::Blocked(Blocker::MergeUnconfirmed),
                Status::Blocked(Blocker::OtherChange),
            ]
            .contains(&free);
            let expected = if starts {
                Status::Blocked(if facts.held {
                    Blocker::OtherTask
                } else {
                    Blocker::ReadAgain
                })
            } else {
                free
            };
            assert_eq!(status(facts), expected, "{facts:?}");
        }
    }

    /// Nothing about another change of the task hides what an agent does or left to decide here.
    #[test]
    fn another_change_only_keeps_one_from_starting() {
        for facts in all() {
            let alone = Facts {
                below: Below::Usual,
                elsewhere: false,
                ..facts
            };
            let starts = [
                Status::Ready,
                Status::Continue,
                Status::Waits,
                Status::Stopped,
            ];
            let is = status(facts);
            if is != status(alone) {
                assert!(starts.contains(&status(alone)), "{facts:?}");
                let why = [
                    Blocker::ChangeBelow,
                    Blocker::MergeUnconfirmed,
                    Blocker::OtherChange,
                ];
                assert!(why.map(Status::Blocked).contains(&is), "{facts:?}");
            }
            if facts.elsewhere {
                assert!(!starts.contains(&is), "{facts:?}");
            }
        }
    }

    /// It is ahead exactly if something is there that a wait would have kept from starting.
    #[test]
    fn only_a_phase_whose_turn_it_is_can_be_ahead() {
        for facts in all() {
            let expected = match status(facts) {
                Status::Working | Status::Asks | Status::Result => true,
                Status::Blocked(why) => why == Blocker::OtherTask,
                _ => false,
            };
            let begun = facts.held && facts.worker != Worker::Never;
            assert_eq!(went_ahead(facts), begun && expected, "{facts:?}");
        }
    }
}
