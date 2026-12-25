---
name: review
description: "Use when asked for a code review, independent critique, risk assessment or counterexample to a claimed fix. Use council only for an explicit multi-review request."
---

Before reading the author's explanation, derive a counterexample from the accepted behavior. Prefer fresh context, and disclose a review of your own work.

Follow the changed path across real boundaries and try the worst missed case. Look for duplicate state, weakened assertions, moved failures and obsolete paths. An intended compatibility window is no duplication.

Give each finding its location, consequence for the user, reproduction or reasoning, and settling check. Separate defects from open questions and taste. A passing script proves only what it exercised. If nothing is found, say what you tested and what remains uncertain.

Name the revision and return one recommendation:

- **Request changes** for a demonstrated blocking defect. If its retest cannot run, also mark that check **Blocked** and keep the original failure.
- **Blocked** if required proof is missing. Name the check for `verify`.
- **Approve** if the proof is complete and no material defect remains.

A recommendation never submits a review or changes a gate.
