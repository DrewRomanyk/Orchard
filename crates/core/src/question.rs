//! Who may answer a question, and which answers still match it.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Clarification,
    Decision,
    Permission,
    Dependency,
    Environment,
    Failure,
}

impl Kind {
    pub const ALL: [Self; 6] = [
        Self::Clarification,
        Self::Decision,
        Self::Permission,
        Self::Dependency,
        Self::Environment,
        Self::Failure,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Self::Clarification => "clarification",
            Self::Decision => "decision",
            Self::Permission => "permission",
            Self::Dependency => "dependency",
            Self::Environment => "environment",
            Self::Failure => "failure",
        }
    }

    pub fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.name() == name)
    }

    /// A Lead settles routine questions. It decides nothing and permits nothing.
    fn is_routine(self) -> bool {
        !matches!(self, Self::Decision | Self::Permission)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Open,
    /// Only the Lead answered, so the owner can still correct it.
    Interpreted,
    Decided,
    /// A newer approval closed it. It never reopens.
    Closed,
}

/// The question as it is now.
#[derive(Clone, Copy, Debug)]
pub struct Question {
    pub kind: Kind,
    pub state: State,
    pub with_lead: bool,
    pub version: i64,
    pub publication: i64,
    /// The design's newest approval.
    pub current_publication: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Speaker {
    Owner,
    /// The owner read the Lead's answer and gives another one.
    OwnerCorrecting,
    Lead,
}

/// The answer, with the wording and approval that were on screen.
#[derive(Clone, Copy, Debug)]
pub struct Answer {
    pub by: Speaker,
    pub version: i64,
    pub publication: i64,
    pub response: Response,
    pub has_note: bool,
    /// What a Lead relied on. Not needed from the owner.
    pub has_basis: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Response {
    Offered,
    /// Its ID belongs to another wording or another question.
    NotOffered,
    NoneOfThese,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    Closed,
    /// Someone answered first.
    Answered,
    /// There is no Lead's answer to correct.
    NothingToCorrect,
    /// Only the owner decides a design or gives permission.
    OwnerDecides,
    NotWithLead,
    Reworded,
    DesignChanged,
    NotOffered,
    NoteNeeded,
    BasisNeeded,
}

pub fn may_answer(question: Question, answer: Answer) -> Result<(), Refused> {
    match (question.state, answer.by) {
        (State::Closed, _) => return Err(Refused::Closed),
        (State::Open, Speaker::OwnerCorrecting) => return Err(Refused::NothingToCorrect),
        (State::Open, _) | (State::Interpreted, Speaker::OwnerCorrecting) => {}
        (State::Interpreted | State::Decided, _) => return Err(Refused::Answered),
    }
    if answer.by == Speaker::Lead {
        if !question.with_lead {
            return Err(Refused::NotWithLead);
        }
        if !question.kind.is_routine() {
            return Err(Refused::OwnerDecides);
        }
        if !answer.has_basis {
            return Err(Refused::BasisNeeded);
        }
    }
    if answer.version != question.version {
        Err(Refused::Reworded)
    } else if question.publication != question.current_publication
        || answer.publication != question.publication
    {
        Err(Refused::DesignChanged)
    } else {
        match answer.response {
            Response::NotOffered => Err(Refused::NotOffered),
            Response::NoneOfThese if !answer.has_note => Err(Refused::NoteNeeded),
            Response::NoneOfThese | Response::Offered => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ASKED: Question = Question {
        kind: Kind::Clarification,
        state: State::Open,
        with_lead: true,
        version: 2,
        publication: 7,
        current_publication: 7,
    };

    const SAID: Answer = Answer {
        by: Speaker::Owner,
        version: 2,
        publication: 7,
        response: Response::Offered,
        has_note: false,
        has_basis: false,
    };

    const LEAD: Answer = Answer {
        by: Speaker::Lead,
        has_basis: true,
        ..SAID
    };

    #[test]
    fn a_lead_answers_only_routine_questions_it_was_given() {
        for kind in Kind::ALL {
            let question = Question { kind, ..ASKED };
            let expected = match kind {
                Kind::Decision | Kind::Permission => Err(Refused::OwnerDecides),
                _ => Ok(()),
            };
            assert_eq!(may_answer(question, LEAD), expected, "{kind:?}");
            assert_eq!(may_answer(question, SAID), Ok(()), "{kind:?}");
            assert_eq!(Kind::named(kind.name()), Some(kind));
        }
        let taken = Question {
            with_lead: false,
            ..ASKED
        };
        assert_eq!(may_answer(taken, LEAD), Err(Refused::NotWithLead));
        assert_eq!(may_answer(taken, SAID), Ok(()));
        let unfounded = Answer {
            has_basis: false,
            ..LEAD
        };
        assert_eq!(may_answer(ASKED, unfounded), Err(Refused::BasisNeeded));
    }

    #[test]
    fn a_question_is_answered_once_and_only_the_owner_corrects_the_lead() {
        use Refused::{Answered, Closed, NothingToCorrect};
        use Speaker::{Lead, Owner, OwnerCorrecting};
        for (state, by, expected) in [
            (State::Open, Owner, Ok(())),
            (State::Open, Lead, Ok(())),
            (State::Open, OwnerCorrecting, Err(NothingToCorrect)),
            (State::Interpreted, Owner, Err(Answered)),
            (State::Interpreted, Lead, Err(Answered)),
            (State::Interpreted, OwnerCorrecting, Ok(())),
            (State::Decided, Owner, Err(Answered)),
            (State::Decided, Lead, Err(Answered)),
            (State::Decided, OwnerCorrecting, Err(Answered)),
            (State::Closed, Owner, Err(Closed)),
            (State::Closed, Lead, Err(Closed)),
            (State::Closed, OwnerCorrecting, Err(Closed)),
        ] {
            let answer = Answer { by, ..LEAD };
            let question = Question { state, ..ASKED };
            assert_eq!(may_answer(question, answer), expected, "{state:?} {by:?}");
        }
    }

    #[test]
    fn an_answer_matches_the_wording_and_approval_on_screen() {
        for by in [Speaker::Owner, Speaker::Lead] {
            let said = Answer { by, ..LEAD };
            for version in [1, 3] {
                let late = Answer { version, ..said };
                assert_eq!(may_answer(ASKED, late), Err(Refused::Reworded));
            }
            let other = Answer {
                publication: 8,
                ..said
            };
            assert_eq!(may_answer(ASKED, other), Err(Refused::DesignChanged));
            let republished = Question {
                current_publication: 8,
                ..ASKED
            };
            for answer in [said, other] {
                let refused = may_answer(republished, answer);
                assert_eq!(refused, Err(Refused::DesignChanged));
            }
            for (response, has_note, expected) in [
                (Response::NotOffered, true, Err(Refused::NotOffered)),
                (Response::NoneOfThese, false, Err(Refused::NoteNeeded)),
                (Response::NoneOfThese, true, Ok(())),
                (Response::Offered, true, Ok(())),
            ] {
                let answer = Answer {
                    response,
                    has_note,
                    ..said
                };
                assert_eq!(may_answer(ASKED, answer), expected, "{response:?}");
            }
        }
    }
}
