# Orchard pack

Skills that depend on Orchard itself: its tools, its formats and its repository. Methods that work anywhere belong in the [engineering pack](../engineering/AGENTS.md), whose authoring rules apply here too.

## Nested Context

_None yet._

## Rules for these skills

- Work on one phase of a task through Orchard, in any repository → work-on-orchard. Write a pack or an extension → extend-orchard. Handle workers' questions for a project → project-lead.
- Name no model, provider or harness, and rely on no feature of one. The same text must work wherever a skill can be read.
- Describe a tool by what it does for the worker and give the fallback without it. The Host enforces the limits. A skill explains them and never replaces them.
- [pack.json](pack.json) marks project-lead as the Lead's skill. That hands the Lead text and no authority.
- When a [worker tool](../../docs/proposals/mvp/README.md#worker-tools), a [format](../../contracts/pack/README.md) or the root [AGENTS.md](../../AGENTS.md) changes, check the skill that describes it.
