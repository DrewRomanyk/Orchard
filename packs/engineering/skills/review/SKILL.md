---
name: review
description: "Use when asked for a code review, independent critique, risk assessment or counterexample to a claimed fix. Use council only for an explicit multi-review request."
---

Derive a plausible counterexample from the accepted behavior before reading the author's explanation. Prefer fresh context where available. If the author is also conducting this review, disclose that it is a self-review.

Follow the changed path across its real boundaries. Try the most consequential missed case. Look for duplicate state, weakened assertions, workarounds that move a failure elsewhere, and obsolete paths that can safely be removed. Distinguish an intentional compatibility window from unnecessary duplication.

A passing script answers only what it exercised. Link each finding to its location, user consequence, reproduction or reasoning and the check that would settle it. Separate verified defects from unresolved questions and taste. If no finding survives, say what you tested and what remains uncertain. Do not certify missing evidence.

Return one recommendation for the requested scope. Use **Request changes** for a demonstrated blocking defect. If a retest cannot run, also mark that check **Blocked** and preserve the original failure. Without a known blocker, use **Blocked** for missing required proof and **Approve** when the proof is complete and no material defect remains. Name the missing check for `verify`. Keep optional suggestions separate. State the revision reviewed. A recommendation never submits a provider review or changes a gate on its own.
