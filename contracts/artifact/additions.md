# Create for others than the owner

**Decided on 2026-12-25 and not built.** [Create](README.md#create) works for the owner's own tap. This is what an agent and a rule get. Until it is built, Orchard refuses a `who` of `create` that is not `owner`. Whoever builds it moves this text into [the contract](README.md) and deletes this page. The reasons are in [decision 014](../../docs/decisions/014-publishing.md), the steps and the cases in [the plan](../../docs/proposals/overrides-requests-create.md).

## Who may

The choices are the same: only me, the Lead, the worker, by itself. The start is "Only me", which is the [tap of today](../../docs/decisions/014-publishing.md). What has to hold besides stands [in decision 014](../../docs/decisions/014-publishing.md#a-right-that-the-owner-can-give), and is no condition that anybody can choose. By itself needs no other one.

**There is nothing to send before the result is accepted, and by then the worker's run is over.** So a wish waits. This is the one exception from "the accepted result ends the right": here the right begins with it, and ends once something was opened. A wish belongs to the run that said it. If the result is sent back, it is gone, and the next run says its own.

The tool for agents:

| `create_artifact` | |
|---|---|
| For | worker, Lead. It does not end the run. |
| `kind` | Only if more than one can do it |
| `task` | Only for a Lead, and required then |
| `input` | A list of `name` and `value`, as in `propose_action`. What is left out begins as the owner sees it. |
| `why` | One sentence for the owner |
| Answers | `state`: `waits` (for the accepted result), `asks` (it is a draft for the owner, with `why`), `opened` with the `artifact`, or `refused` with the reason |

The same wish twice is one, and a new one of the same run takes its place. The answer never says "opened" for something that is only asked for. A wish without a rule fills the owner's form in, marked as the agent's words.
