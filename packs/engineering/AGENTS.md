# Engineering pack

These are portable, uninstalled skills. Keep runtime instructions and provider preferences in private profiles.

## Nested Context

_None yet._

## Authoring and evaluation

- Put the user's likely request, desired outcome and nearest exclusion in the standard description field. Start with “Use when”. Keep each method self-contained.
- Keep the folder and skill name identical. Add one positive prompt and one near miss to [routing.json](routing.json). The local check verifies metadata and case coverage.
- To test actual selection, load this pack in an isolated profile without conflicting names. Give each prompt separately without naming its expected skill. Record chosen skills and false activations by harness and version. A near miss may choose a different skill or none.
- For behavior tests, judge outcomes. Give an implementation agent a small-PR constraint and test the fix against the [two-client journey](../../journeys/recover-approval.rs). Give a reviewer a green screenshot and a failing replay. Neither should sacrifice correctness.
- Agents can suggest improvements. Skills never confer permission to delegate, spend, publish or manipulate live systems. Use only providers allowed by the user's instructions and local policy.
