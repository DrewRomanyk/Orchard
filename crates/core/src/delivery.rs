//! Which recorded changes a phase receives.

/// Recorded only when the Host reads a new head from the source.
pub const HEAD_CHANGED: &str = "head_changed";
/// Sent in place of missed changes when the Host cannot place a cursor.
pub const RESYNC: &str = "resync";
const CHECK_CHANGED: &str = "check_changed";

/// Kinds that state a fact and carry no prose. Every other kind waits for a decision,
/// so an extension's comments cannot slip through under a new name.
const FACTS: [&str; 9] = [
    HEAD_CHANGED,
    RESYNC,
    CHECK_CHANGED,
    "merged",
    "closed",
    "revision_observed",
    "revision_published",
    "exposure_changed",
    "guardrail_changed",
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Interest {
    pub kind: String,
    /// Skip optional checks. Has no effect on other kinds.
    pub required_only: bool,
}

impl Interest {
    pub fn all(kind: &str) -> Self {
        Self {
            kind: kind.into(),
            required_only: false,
        }
    }

    pub fn wants(&self, kind: &str, required: bool) -> bool {
        self.kind == kind && (required || !self.required_only || kind != CHECK_CHANGED)
    }
}

/// A connector may not claim these. They describe what the Host itself established.
pub fn host_only(kind: &str) -> bool {
    [HEAD_CHANGED, RESYNC].contains(&kind)
}

pub fn states_a_fact(kind: &str) -> bool {
    FACTS.contains(&kind)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn required_only_skips_optional_checks_and_nothing_else() {
        for (kind, required, wanted) in [
            ("check_changed", true, true),
            ("check_changed", false, false),
            ("merged", false, false),
        ] {
            let interest = Interest {
                kind: "check_changed".into(),
                required_only: true,
            };
            assert_eq!(interest.wants(kind, required), wanted, "{kind} {required}");
        }
        let merged = Interest {
            kind: "merged".into(),
            required_only: true,
        };
        assert!(merged.wants("merged", false));
        assert!(Interest::all("check_changed").wants("check_changed", false));
    }

    #[test]
    fn unknown_kinds_are_not_facts() {
        for kind in ["comment_added", "review_submitted", "jira_comment", ""] {
            assert!(!states_a_fact(kind), "{kind}");
        }
    }
}
