---
name: benchmark
description: "Use when establishing or comparing reproducible measurements for fixed builds, prompts, models or workflows. Skip iterative attempts to improve the result."
---

Before measuring, fix the metric, unit, expected direction, invariants, revision, inputs, environment, scoring, exclusions and budget. Use a rerunnable script.

Keep warm-up apart and conditions equal. Repeat enough to show noise within the budget. A plain count needs no repetition.

Record raw samples, failures and cost. Report the spread where it matters. Never average away a broken invariant or call a winner on noisy data. Mark modeled results.

Move into `hillclimb` only when optimization was requested with a budget. Preserve the baseline, and keep held-out cases away from tuning.
