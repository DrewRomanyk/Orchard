# submit_feedback

Workers and the Lead report friction through this, one of their [tools](../worker-tools/README.md). See the [input schema](input.schema.json) and a [report from the first council](example.json).

Use it when a workflow, skill, tool, test, policy or model caused friction, a near miss or avoidable rework, also after a workaround that worked. Report useful surprises too. Skip empty reports. For work that needs an answer now, use [request_help](../request-help/README.md).

- A report changes nothing: it cannot pause work, start a model, publish a ticket or rewrite instructions. The Host takes run, account, phase and time from the token. Never attach whole conversations, credentials or folders.
- At most 20 from one run. A repeated call returns the same ID, also if its content is another one.
- The owner reads them on the project's page, which does not show `evidenceRefs`. Nothing checks these or groups reports yet, and nobody hands them to the [retrospective](../../packs/engineering/workflows/retrospective.md) by itself.
