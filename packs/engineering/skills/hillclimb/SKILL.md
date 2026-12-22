---
name: hillclimb
description: "Use when asked to iteratively optimize a measurable objective under a budget, compare variants and retain the best verified result. Skip single comparisons."
---

Establish a reproducible baseline, hard constraints, measurable objective, attempt and cost caps, and a held-out validation case. Resolve ambiguous tradeoffs before spending. Keep the original candidate recoverable.

For each attempt write one hypothesis, change one relevant factor and compare under matched conditions. Reject any regression in required behavior. Preserve evidence of failures and retain only improvements larger than measurement noise. Stop at the target, budget, or persistent lack of progress. Validate the winner on untouched cases. Return the best reproducible candidate and residual tradeoffs. Never tune the acceptance check itself to win.

Use the `benchmark` method for matched trials if available. Return the winner to `verify` against the original invariants before recommending it.
