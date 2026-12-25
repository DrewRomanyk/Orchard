# Orchard pack

Skills that depend on Orchard: its tools, formats and repository. Methods that work anywhere belong in the [engineering pack](../engineering/AGENTS.md), whose authoring rules apply here too.

- Name no model, provider or harness.
- Say what a tool does for the worker and what to do without it. The Host enforces the limits, a skill only explains them.
- [pack.json](pack.json) marks project-lead as the Lead's skill. That hands over text and no authority.
- The [workflow here](workflows/review-a-pull-request/workflow.json) is not in the list for a new task. Only the Host uses it, for [a review of others](../../docs/decisions/016-review-of-others.md), and writes the rest of its design.
- When a [worker tool](../../contracts/worker-tools/README.md), a [format](../../contracts/pack/README.md) or the root [AGENTS.md](../../AGENTS.md) changes, check the skill that describes it.
