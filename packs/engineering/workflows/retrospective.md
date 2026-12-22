# Retrospective

Manual workflow for the Project Lead. Review new [feedback](../../../contracts/submit-feedback/README.md) at an initiative boundary or scheduled review. Surface a credible safety issue immediately through the existing help or incident path. Keep repeated low-impact observations grouped.

1. Use [triage](../skills/triage/SKILL.md) to group by affected outcome and version. Compare occurrence counts with eligible runs. Preserve contradictory examples and the people affected. Assign an owner or record why to defer and when to reopen.
2. [Reproduce](../skills/investigate/SKILL.md) the smallest case. Separate bad inputs, missing checks, routing mistakes, skill wording, harness behavior and model limitations. Keep proposed causes tentative. If reproduction is blocked, name the missing evidence.
3. Repair the layer that owns the failure. For example, a tracker write without permission requires a Host gate and a regression test. A planning answer that advises posting can also warrant a skill clarification. Wording alone cannot enforce a grant.
4. [Compare](../../../docs/model-experiments.md) the pinned baseline and candidate on the incident and an unseen variation. Recheck neighboring behavior. Route consequential tradeoffs for approval. Promote a new revision only within authority. Preserve the old revision and honor in-flight pins.
5. Return the disposition, evidence and adoption revision to the original report. Watch for recurrence per eligible run and reopen or roll back on regression. Close duplicates by reference. Never reward an agent for report volume.
