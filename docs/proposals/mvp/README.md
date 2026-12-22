# MVP · Orchard helps build Orchard

Status: the Lead's plan for the night of 2026-12-21, under Drew's [mandate](../../handoff.md). Not yet accepted by Drew. It applies the accepted [Initiative C design](../initiative-c/README.md) and adds only what the first usable loop needs.

**The claim.** Drew writes a task and its design, approves one exact revision and taps Start. An agent works in its own copy of the repository and can only talk to Orchard about that one phase. Its questions go to the project Lead first, and reach Drew's Inbox when the Lead may not or cannot answer. Drew answers, sends the work back or accepts one exact commit. Any process can die at any point without losing a message, repeating an action or widening what was approved.

**What would disprove it.** A worker approves, answers, accepts or starts anything. The Lead makes a design decision, grants a permission or accepts a result. An answer or approval starts a run. A result is accepted for a commit other than the one on screen. Work starts on a design revision nobody approved. A stopped worker still saves. A web page Drew visits can act on Orchard. Unfinished edits are silently lost or silently included.

## The loop

| Step | Drew | The Host |
|---|---|---|
| 1. Task | Picks a project and a workflow, writes the outcome and design | Saves revisions. Creates the phases the workflow lists. |
| 2. Approve | Reads r3, taps Approve r3 | Records a publication for exactly r3 and closes questions about earlier ones |
| 3. Start | Sees the account, what it can reach and what it costs, then taps Start | Checks policy, creates a branch and worktree from the project's base, starts one worker |
| 4. Work | Nothing, or watches the log | Hands over the brief and messages. Saves progress as commits. Runs the project's checks on saved commits. |
| 5. Question | Answers one card, in two steps, only if the Lead passed it up | Gives it to the Lead first. Binds any answer to wording, response and publication. Delivers it to the phase. |
| 6. Continue | One tap, after seeing what the last worker did | Hands over to a new worker from the last save |
| 7. Result | Accepts this commit, or sends it back with a note | Marks the phase done for that commit, or delivers the note |

The next phase, such as review, starts from the accepted commit, on another account if Drew picks one. Only the Lead can start by itself, under the rule below. Merging stays with Drew, outside Orchard.

## Rules this adds

- **One status per phase, worked out from facts.** `core` derives it and nothing stores it: not started, working, asks you, stopped, result ready, done, blocked.
- **A worker acts only through its session.** Each run gets a random token, kept as a hash. It names one space, phase and generation. A fence ends it. Worker tokens cannot reach any owner operation.
- **The owner signs in with a one-time code** printed in the terminal that runs the Host. No owner secret is written to disk. Every request must carry the exact local host name, and changes must come from Orchard's own page.
- **Saves are commits made by the Host** on `orchard/<task>-<phase>`, with a neutral author. Asking a question or finishing also saves. When a worker is replaced, later edits are kept under `refs/orchard/aside/…`, shown to Drew, and the next worker starts clean.
- **Checks belong to a commit.** The project names its check commands. The Host runs them on the saved commit and records the result for that commit only. A worker's own claim is shown as a claim.
- **Every change to an approved design needs Drew in the MVP.** The rule that lets a Lead pass small edits waits for its own review. The screen says which protected parts an edit touches.

## The project Lead

Drew asked for this on 2026-12-21: a task's question goes to the project Lead before a person.

- Each project can have a Lead: an account Drew picks, working as one long-lived phase of the project. It reuses the same worker, message, save and handoff rules. Its saved files are its own notes, never the repository.
- A worker's question goes to the Lead if there is one. The Lead can do three things. It can **answer** a routine question, citing an approved design, an earlier answer or a check. It can **reword** a question and pass it to Drew with a recommendation. It can pass it on as it is.
- The Host refuses a Lead's answer to a question of kind `decision` or `permission`. The Lead can only pass those up. A Lead's answer is stored as an interpretation, shown to Drew, and can be corrected. Nothing may treat it as a design decision.
- A question reaches Drew at once if there is no Lead, if the Lead's run ends without handling it, or after a deadline. Drew can take over a question at any time.
- **Starting the Lead.** When Drew turns on a Lead, the screen says that a worker's question may start it on that account. That is Drew's consent, for that project, within its budget and a limit of 10 Lead starts without an owner action. A Claude subscription never starts by itself, so there the question shows Drew two choices: ask the Lead, or answer directly.
- The Lead cannot start workers, approve, accept, change a design or give itself more. Later it may pass small design edits, after that rule has its own review.

## Parts

| Part | Owns | Depends on |
|---|---|---|
| `crates/core` | Phase status, answer and approval rules, section comparison, workflow checks. No dependencies. | |
| `crates/store` | Projects, tasks, documents, publications, phases, requests, answers, results, runs, sessions | core |
| `crates/runner` | Worktrees and saves with git. Starting, watching and stopping one agent process. Adapters for a stand-in, Codex and Claude Code. No store. | |
| `crates/packs` | Reads and validates packs, workflows and extensions from disk. Runs an extension process and validates what it reports. | |
| `crates/host` | The `orchard` program: HTTP, sign-in, event stream, worker sessions, the MCP bridge (`orchard mcp`), and the only place that joins the others | all |
| `web` | The client. No authority. | [`types.ts`](../../../web/src/api/types.ts) |
| `packs`, `extensions` | Examples that help build Orchard | formats from `crates/packs` |

[`types.ts`](../../../web/src/api/types.ts) is the contract between the Host and the client. A Host test writes real responses to `web/src/api/fixtures`, and the client's type check reads them, so the two cannot drift apart unnoticed.

## Worker tools

Offered over MCP by `orchard mcp`, which only forwards to the Host with the run's token.

| Tool | Does |
|---|---|
| `get_brief` | Task, phase, approved design with its publication, acceptance cases, last save, and which pack skills to read |
| `take_messages` | Answers, notes and check results not handled yet, as one digest with IDs |
| `save_progress` | Saves the files and marks messages handled, together. Takes a short note. |
| `request_help` | The [existing contract](../../../contracts/request-help/README.md). Saves first. The worker then ends its turn. |
| `attach_evidence` | A claim, how it was checked and what was observed, tied to the current save |
| `submit_feedback` | The [existing contract](../../../contracts/submit-feedback/README.md) |
| `finish_phase` | Saves, then proposes a result with a summary and known gaps. Never marks the phase done. |

The Lead has `get_brief`, `take_messages`, `save_progress` for its notes, `answer_question`, `pass_up`, `submit_feedback` and `finish`.

## Accounts

| Account | Start | Reaches |
|---|---|---|
| Stand-in | Any time. A small script, for tests and the demo. | Its worktree |
| Codex, signed in with ChatGPT | Owner's tap | Its worktree, with the tool's own sandbox and no network. The user's other MCP servers stay off. |
| Antigravity, signed in with a Google plan | Owner's tap | The same limits through the tool's own settings. It gets a whole task, never single prompts. |
| Claude Code, signed in with a plan | Owner's tap, always | The same limits through the tool's own settings |

Orchard runs the unmodified tool with its own sign-in and never reads its credentials. Until a sandbox is shown to stop a worker from using the owner's logins, the Host treats real agents as having them, so Continue asks Drew to look at what the last one did.

## Delivery

| Wave | Pieces, built in parallel | Proof |
|---|---|---|
| 1 | store and core, runner, packs and extensions, web on fixtures | Each has its own cases against real files, processes or git |
| 2 | Host and MCP bridge, joining all of it | A journey over real HTTP with a stand-in worker process that is killed at the worst moments |
| 3 | Browser journey, Orchard's own project and tasks, reviews | The seven steps in a real browser on a desktop and a phone size |

Each piece is a branch in its own worktree, merged into `next` after its checks and a review by a model that did not write it.

## Not in the MVP

GitHub, PR comments and CI from outside. Small-edit approval by the Lead. Automatic starts, except the Lead's. More than one person or Host. Phone access over a network. Installing third-party packs or extensions. Merging, releasing or deploying.
