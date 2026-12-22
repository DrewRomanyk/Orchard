---
name: benchmark
description: "Use when establishing or comparing reproducible measurements for fixed builds, prompts, models or workflows. Skip iterative attempts to improve the result."
---

Define the metric, units, expected direction and required invariants before measuring. Freeze task selection, revision, inputs, environment, scoring rules and budget. Separate warm-up from measured work. Match conditions across variants and repeat enough to expose noise within the authorized budget.

Record raw samples, failures, cost and exclusions. Report distribution and uncertainty where meaningful. Preserve failed cases and never average away a broken invariant. Keep held-out fixtures separate from tuning. Distinguish modeled results from observations and avoid declaring a winner on noisy data.

Only move into `hillclimb` when optimization was requested and a budget is known. Preserve the baseline and held-out cases.
