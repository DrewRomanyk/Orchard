# submit_feedback

Workers and the Lead call this through `orchard mcp`, one of their [tools](../worker-tools/README.md). See the [input schema](input.schema.json) and a [report from the first council](example.json). This page is the whole design, and the end says what is built.

Use this when a workflow, skill, tool, test, policy or model causes friction, a near miss or avoidable rework. Report useful surprises too. At handoff or close, actively look for one concrete example. Submit when fresh, including after a successful workaround. Skip empty reports. For work that needs a resolution now, use [request_help](../request-help/README.md) and link the resulting record if it also teaches a lesson.

1. The Host authenticates and binds the authorized task, phase, run and actor. Add workflow and skill digests, profile and observed model, harness, relevant artifact revisions, check receipts, time and available cost from existing records. Mark unknowns. Do not accept agent-supplied identity, routing, priority or grants.
2. Accept bounded observations and scoped evidence references. Validate access for submission and each read. Redact sensitive text before persistence. Never attach raw threads, credentials or workspace contents by default. Keep reports inside the originating access boundary.
3. A retry with the same request key and payload returns the same feedback ID. A changed payload with that key conflicts. Group similar observations within scope, retaining distinct occurrences and counterexamples. Count a retried delivery once. Return the ID and triage state.
4. Feed the [retrospective](../../packs/engineering/workflows/retrospective.md). A report cannot pause work, dispatch a model, publish a ticket or rewrite instructions. Existing safety gates still apply. If reporting fails, preserve a scoped local draft when allowed and continue independent work.

Exercise a duplicate after a lost reply, a denied cross-space reference and an attempted priority override. Expect one occurrence, no disclosure and no new authority.

**Built:** a report is kept with its run, account, phase and time, at most 20 from one run. A repeated call returns the same ID. The owner reads them on the project's page. **Not built:** digests, models and check receipts beside a report, checking and redacting evidence, grouping, triage, and handing reports to the retrospective. The page does not show `evidenceRefs`. A second call with the same key and another payload returns the first ID instead of a conflict.
