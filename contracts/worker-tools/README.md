# What a run can send

The input of each tool that `orchard mcp` offers and that has no contract of its own. The [Host](../../crates/host/src/tools.rs) adds the descriptions, offers a run only the tools of its role and checks every call against the schema here before anything happens. `get_brief`, `take_messages` and `read_plan` take only the [part](read_part.schema.json) of a [long answer](#a-long-answer).

| Tool | Role | Ends the run |
|---|---|---|
| [save_progress](save_progress.schema.json) | both | no |
| [attach_evidence](attach_evidence.schema.json) | worker | no |
| [request_help](../request-help/README.md) | worker | yes |
| [finish_phase](finish_phase.schema.json) | worker | yes |
| [read_artifact](read_artifact.schema.json) | both | no |
| [link_artifact](link_artifact.schema.json) | both | no |
| [wait_for](wait_for.schema.json) | worker | yes |
| [answer_question](answer_question.schema.json) | Lead | no |
| [pass_up](pass_up.schema.json) | Lead | no |
| [propose_tasks](../proposal/README.md) | Lead | no |
| [read_result](read_result.schema.json) | Lead | no |
| [answer_result](answer_result.schema.json) | Lead | no |
| [reply_to_owner](reply_to_owner.schema.json) | Lead | no |
| [finish](finish.schema.json) | Lead | yes |
| [submit_feedback](../submit-feedback/README.md) | both | no |

No field names a sender, a recipient, a phase or a kind of authority. The Host takes those from the run's token.

The listed schema is simpler than the contract, because model providers refuse references and conditions. The tool's description names those conditions, and the Host still applies all of them. It also leaves out the fields that Orchard accepts and ignores. The [checker](../../crates/host/src/schema.rs) knows only the keywords used here and refuses a schema with another one. Every limit on what a call may contain is in the schemas. Both validators check the same [limits](limits.json).

In a closed room they work for [one session](../runner/README.md#one-session-has-the-tools) of the run.

## Things outside

`read_artifact` and `link_artifact` answer with the same: the number of the reading, its age, `facts`, the events and actions of its [kind](../artifact/README.md), and `saidByOthers`. Only a [closed field](../artifact/README.md#fields) is a fact. The title, other fields and entries stand in `saidByOthers`, because anybody who can write there wrote them. The answer has at most about 12,000 bytes of entries, and says how many it left out. A run reads only what is linked to its own task, and a Lead what is linked to a task of its project. A kind that the owner did not agree to is refused, and nothing of it runs.

What changed there comes with `take_messages` in `artifacts`. Each has an ID for `handled`, as a message does.

`wait_for` saves and ends the run. It is refused before the brief and the messages were read whole, for an artifact whose news does not come to the phase, and for a `reading` that does not exist. Nothing is saved then, and the run goes on.

## The word of a review

A phase that its workflow marks as the [review](../../docs/decisions/012-who-decides.md#the-word-of-a-review) needs `review` in `finish_phase`, and its brief says so. `clear` means that nothing has to be repaired before going on, and goes only with empty `gaps`. Something small can stand in `summary`. `findings` needs at least one gap. For every other phase `review` is refused. A schema cannot see which phase it is, so these are [rules of the Host](../../crates/core/src/review.rs). Whatever does not fit proposes nothing, and the run goes on.

**The review of a pull request** can also have `findings`, a list with a weight, a text, the evidence and the place of each. One that weighs more than `small` counts like a gap. So `findings` can stand without gaps there, and `clear` beside small ones. A place has to be in the reviewed commit: the file by its real path, without git's quotes and escapes, and the line in the whole file. In a file above 2 MB no line can be named. Otherwise the answer names the first one that is not, and nothing is proposed. Every other phase is refused such a list.

## The Lead and a result

If the owner [lets the Lead accept results](../../docs/decisions/012-who-decides.md) of a phase, `take_messages` names each new one in `results`: its ID, the task, the phase and in how many `parts` it comes. The Lead reads every part with `read_result` and then answers with `answer_result`, once for each.

**Why in parts:** agent tools cut a long answer or put it into a file, and Orchard does not hear of it. Codex does so at about 10,000 tokens, Claude Code at more than 50,000 characters. So no answer with a part has more than 20,000 bytes, and **a yes is refused until this run was given every part.** Orchard keeps that in memory. After a restart the Lead calls `take_messages` and reads again.

The pieces come in this order: `phase`, `design`, `commit`, one `change` for each file, `changedTests`, `checks`, `reviews`, `steered`, `workerSays` and `workerEvidence`. What the worker says of its own work stands last and under names that say so. Evidence of an earlier save or an earlier try is left out. A text that does not fit goes on in the next part, with its name again and `continued`.

`steered` says that somebody also wrote to the agent in the product of its plugin, or that Orchard cannot tell, or not yet. It is not there if nobody did or if Orchard ran the agent itself. It sends nothing to the owner. If it turns out only after this run began to read, **the first yes is refused with that sentence**, and the next one counts. An "unknown" at the end of a run refuses nothing.

A change with more than 60,000 bytes, a file that is not text, and a change that Orchard cannot read go to the owner, so a Lead never judges what it cannot see.

A yes counts only if everything that would send it to the owner is still quiet in the step that stores it. Otherwise nothing is accepted, the answer says `with: owner` and why, and the run goes on. A yes stands: if the same run leaves the result to the owner afterwards, the answer says `accepted` and what it can do now. The tool has no word for accepting despite a check, and none for "no".

If the worker should change something, the Lead says `leave_to_owner` and writes that in `repair`: what is wrong, where, and how one sees that it is repaired. The owner finds it in the field of "Send back", marked as the Lead's, and can change or empty it. Nothing reaches a worker without their tap, and then it is what they sent. `repair` beside `accept` is refused, and nothing is accepted.

## The plan

A Lead reads its project with `read_plan`: the open tasks with their phases, their flag and what they wait for, the newest finished ones, the initiatives that can still get tasks, and the workflows and accounts that a new task could use. It has every ID that [a list of new tasks](../proposal/README.md) has to name. An account of a plugin is left out, because nothing starts by itself there. It never says who is signed in.

## A long answer

An agent tool can cut a long answer or put it into a file, and Orchard does not hear of it. Codex and Claude Code are [told to take 500,000 bytes whole](../../crates/runner/README.md#long-answers-from-orchard). For every other tool, and for anything longer, `get_brief`, `take_messages` and `read_plan` come in parts of less than 20,000 bytes. The agent calls without `part` first. Each part but the last ends with one sentence that there is more and which call brings it.

- **All parts belong to one text.** Orchard writes the brief again for each part and compares it. If it changed since part 1, the agent is told to begin again. The messages and the plan stay as they were at part 1, and news comes with the next call without `part`.
- **The same call brings the same part again.**
- **Nothing ends without the brief.** `finish_phase` and `finish` are refused until the run called `get_brief`, whatever its tool is, also for a Lead and in a thread. Work without it is work without the design.
- **Nothing ends before the last part was handed out.** `finish_phase` and `finish` are refused while a part of the brief or the messages is missing, and no message can be marked as handled or answered. The refusal names the next part. An agent can still ask for help.
- Orchard keeps in memory what was read. After a restart the agent begins again.
- That a part was handed out does not prove that a model read it.

## The brief again

An agent tool can replace a long conversation by a summary. The design, the skills and even the prompt can be gone then, and nothing tells Orchard. So the Host ends each answer of `take_messages` and `save_progress` with this sentence:

> If the exact text of your brief is gone, for example after a summary of this conversation, call get_brief again before you go on.

It is no part of the stored answer. The Host adds it on the way out, also to a repeat, so a repeated call gets the same words as the first. `get_brief` can be called at any time and as often as needed. It changes nothing, and within one run it gives the same design, skills and earlier results. [Tests](../../crates/host/src/worker.rs) compare this sentence with the one the Host says, and [a journey](../../journeys/what-is-told.rs) reads a brief twice.
