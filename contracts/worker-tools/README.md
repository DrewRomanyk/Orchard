# What a run can send

The input of each tool that `orchard mcp` offers and that has no contract of its own. The [Host](../../crates/host/src/tools.rs) adds the descriptions, offers a run only the tools of its role and checks every call against the schema here before anything happens. `get_brief`, `take_messages` and `read_plan` take nothing.

| Tool | Role | Ends the run |
|---|---|---|
| [save_progress](save_progress.schema.json) | both | no |
| [attach_evidence](attach_evidence.schema.json) | worker | no |
| [request_help](../request-help/README.md) | worker | yes |
| [finish_phase](finish_phase.schema.json) | worker | yes |
| [answer_question](answer_question.schema.json) | Lead | no |
| [pass_up](pass_up.schema.json) | Lead | no |
| [propose_tasks](../proposal/README.md) | Lead | no |
| [answer_result](answer_result.schema.json) | Lead | no |
| [reply_to_owner](reply_to_owner.schema.json) | Lead | no |
| [finish](finish.schema.json) | Lead | yes |
| [submit_feedback](../submit-feedback/README.md) | both | no |

No field names a sender, a recipient, a phase or a kind of authority. The Host takes those from the run's token.

The listed schema is simpler than the contract, because model providers refuse references and conditions. The tool's description names those conditions, and the Host still applies all of them. It also leaves out the fields that Orchard accepts and ignores. The [checker](../../crates/host/src/schema.rs) knows only the keywords used here and refuses a schema with another one. Every limit on what a call may contain is in the schemas. Both validators check the same [limits](limits.json).

## The word of a review

A phase that its workflow marks as the [review](../../docs/decisions/012-who-decides.md#the-word-of-a-review) needs `review` in `finish_phase`, and its brief says so. `clear` means that nothing has to be repaired before going on, and goes only with empty `gaps`. Something small can stand in `summary`. `findings` needs at least one gap. For every other phase `review` is refused. A schema cannot see which phase it is, so these are [rules of the Host](../../crates/core/src/review.rs). Whatever does not fit proposes nothing, and the run goes on.

## The Lead and a result

If the owner [lets the Lead accept results](../../docs/decisions/012-who-decides.md) of a phase, `take_messages` brings each new one in `results`, with the approved design, what the worker says, the checks, the word of the review and the whole change. A change that is too long for this or that is not text goes to the owner, so a Lead never judges what it cannot read. The Lead answers with `answer_result`, once for each. A yes counts only if everything that would send it to the owner is still quiet in the step that stores it. Otherwise nothing is accepted, the answer says `with: owner` and why, and the run goes on. The tool has no word for accepting despite a check, and none for "no" yet.

## The plan

A Lead reads its project with `read_plan`: the open tasks with their phases, their flag and what they wait for, the newest finished ones, the initiatives that can still get tasks, and the workflows and accounts that a new task could use. It has every ID that [a list of new tasks](../proposal/README.md) has to name. An account of a plugin is left out, because nothing starts by itself there. It never says who is signed in.

## The brief again

An agent tool can replace a long conversation by a summary. The design, the skills and even the prompt can be gone then, and nothing tells Orchard. So the Host ends each answer of `take_messages` and `save_progress` with this sentence:

> If the exact text of your brief is gone, for example after a summary of this conversation, call get_brief again before you go on.

It is no part of the stored answer. The Host adds it on the way out, also to a repeat, so a repeated call gets the same words as the first. `get_brief` can be called at any time and as often as needed. It changes nothing, and within one run it gives the same design, skills and earlier results. [Tests](../../crates/host/src/worker.rs) compare this sentence with the one the Host says, and [a journey](../../journeys/what-is-told.rs) reads a brief twice.
