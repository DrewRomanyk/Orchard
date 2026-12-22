---
name: rollout
description: "Use when assessing flag exposure, health, ramp readiness, hold or rollback against a release plan. Skip removing obsolete paths."
---

Locate the exact environment, build, flag revision, cohort, control, observation window, guardrails, minimum sample and recovery owner. Compare current observations against the agreed rules. If reliable evidence meets a mandatory recovery trigger, recommend the response required by the plan even when an unrelated metric is missing or stale. Report the gap separately. When the trigger itself is uncertain, follow the plan for missing evidence and escalate unresolved risk. Do not expand exposure on stale, missing, conflicting or sparse evidence. Treat irreversible writes separately from exposure.

Recommend hold, rollback or the next authorized increment. Include the supporting metric window, remaining risk and next wake. Default to advisory output. Before any live action require explicit scope, fresh state, a matching grant and an authorized executor. Reconcile uncertain outcomes before retrying. At full exposure, identify cleanup criteria and remaining readers.

When the exposure window closes, give `cleanup` the winning revision, supported reader list and remaining recovery obligations. Keep the flag while any required condition is unresolved.
