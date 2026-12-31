//! It is what one worker says, and no check. See decision 012.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Word {
    /// Nothing has to be repaired before going on. Something small can stand in the summary.
    Clear,
    /// Something has to be repaired or could not be checked, and the gaps of the result name it.
    Findings,
}

impl Word {
    pub const ALL: [Self; 2] = [Self::Clear, Self::Findings];

    pub fn name(self) -> &'static str {
        match self {
            Self::Clear => "clear",
            Self::Findings => "findings",
        }
    }

    pub fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|word| word.name() == name)
    }
}

/// Whether a change stayed inside the design that the owner approved, as its reviewer says.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    Inside,
    Outside,
    /// It did not say. That is no yes.
    Unknown,
}

impl Scope {
    /// `outside` are the parts that it names, or `None` if it said nothing.
    pub fn of(outside: Option<&[String]>) -> Self {
        match outside {
            None => Self::Unknown,
            Some([]) => Self::Inside,
            Some(_) => Self::Outside,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Misfit {
    Missing,
    /// The workflow does not mark this phase, so nobody asked it for one.
    NoReview,
    ClearWithGaps,
    FindingsWithoutText,
    /// It reviews no change of an approved design, so nobody asked it about the scope.
    NoScope,
    InsideWithParts,
    OutsideWithoutParts,
    PartsWithoutScope,
}

/// `is_review` is what the workflow of its task says about the phase.
pub fn may_end(is_review: bool, word: Option<Word>, gaps: usize) -> Result<(), Misfit> {
    match (is_review, word) {
        (false, None) => Ok(()),
        (false, Some(_)) => Err(Misfit::NoReview),
        (true, None) => Err(Misfit::Missing),
        (true, Some(Word::Clear)) if gaps > 0 => Err(Misfit::ClearWithGaps),
        (true, Some(Word::Findings)) if gaps == 0 => Err(Misfit::FindingsWithoutText),
        (true, Some(_)) => Ok(()),
    }
}

/// The parts that a review names as outside the design, as [`Scope::of`] reads them. No word is
/// allowed, because a reviewer that is made to say one would guess.
pub fn outside(says: Scope, parts: Vec<String>) -> Result<Option<Vec<String>>, Misfit> {
    match (says, parts.is_empty()) {
        (Scope::Unknown, true) => Ok(None),
        (Scope::Unknown, false) => Err(Misfit::PartsWithoutScope),
        (Scope::Inside, false) => Err(Misfit::InsideWithParts),
        (Scope::Outside, true) => Err(Misfit::OutsideWithoutParts),
        (Scope::Inside, true) | (Scope::Outside, false) => Ok(Some(parts)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_review_ends_with_a_word_that_fits_its_gaps() {
        let (clear, findings) = (Some(Word::Clear), Some(Word::Findings));
        for (is_review, word, gaps, expected) in [
            (false, None, 0, Ok(())),
            (false, None, 2, Ok(())),
            (false, clear, 0, Err(Misfit::NoReview)),
            (false, findings, 1, Err(Misfit::NoReview)),
            (true, None, 0, Err(Misfit::Missing)),
            (true, None, 1, Err(Misfit::Missing)),
            (true, clear, 0, Ok(())),
            (true, clear, 1, Err(Misfit::ClearWithGaps)),
            (true, findings, 0, Err(Misfit::FindingsWithoutText)),
            (true, findings, 1, Ok(())),
        ] {
            assert_eq!(may_end(is_review, word, gaps), expected, "{word:?} {gaps}");
        }
        for word in Word::ALL {
            assert_eq!(Word::named(word.name()), Some(word));
        }
        assert_eq!(Word::named("Clear"), None);
    }

    #[test]
    fn what_a_review_says_about_the_scope_fits_the_parts_that_it_names() {
        let parts = || vec!["A dark mode".to_owned()];
        for (says, named, expected) in [
            (Scope::Unknown, vec![], Ok(None)),
            (Scope::Inside, vec![], Ok(Some(vec![]))),
            (Scope::Outside, parts(), Ok(Some(parts()))),
            (Scope::Unknown, parts(), Err(Misfit::PartsWithoutScope)),
            (Scope::Inside, parts(), Err(Misfit::InsideWithParts)),
            (Scope::Outside, vec![], Err(Misfit::OutsideWithoutParts)),
        ] {
            let kept = outside(says, named);
            assert_eq!(kept, expected, "{says:?}");
            if let Ok(kept) = kept {
                assert_eq!(Scope::of(kept.as_deref()), says);
            }
        }
    }
}
