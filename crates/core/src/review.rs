//! The one word with which an independent review ends. It is what one worker says, and no check. See
//! decision 012.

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

/// Why a result cannot be proposed with this word, or without one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Misfit {
    Missing,
    /// The workflow does not mark this phase, so nobody asked it for one.
    NoReview,
    ClearWithGaps,
    FindingsWithoutText,
}

/// Whether a result with so many gaps may end like this. `is_review` is what the workflow of its
/// task says about the phase.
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
}
