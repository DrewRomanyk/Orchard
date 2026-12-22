---
name: council
description: "Use when explicitly asked for council review or several independent perspectives on a consequential decision. Skip routine single reviews."
---

If you were given finished reviews to combine, assign nobody. Reproduce, merge and report as below.

Pin the same revision and decision for every reviewer. Check authorized delegation, provider restrictions, data boundaries and cost before assigning work. Use independent read-only reviewers when available. If unavailable, explain the limit and offer a clearly labeled single review. Never invent votes or treat one agent adopting multiple voices as independent.

Assign distinct risks such as product fit, correctness under failure and maintainability. Ask each reviewer for the strongest counterexample, supporting evidence and the condition that would change their mind. Collect judgments before sharing conclusions. Reproduce material findings and merge duplicates.

Use one round by default. Recheck changed claims only within the agreed budget. Preserve dissent and escalate unresolved high-impact tradeoffs to the Lead or human. A majority or numerical score cannot waive a failed check, approve a design, merge a PR or expand a grant.

Use the `review` method for each independent pass if available. Record each reviewer’s scope, recommendation and strongest finding before synthesis. A substantiated blocker takes precedence. Return **Request changes** and list any blocked retest separately. With no known blocker, return **Blocked** for missing required proof or unresolved material uncertainty, otherwise **Approve**. Separate optional suggestions. Report unavailable reviewers explicitly. Keep this report in the task unless publication is authorized.
