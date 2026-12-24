# MVP · Orchard helps build Orchard

Status: the Lead's plan for the night of 2026-12-21, under Drew's [mandate](../../handoff.md). Not yet accepted by Drew. [Challenged by Neon](../../reviews/mvp.md) before the Host was built. It applies the accepted [Initiative C design](../initiative-c/README.md) and adds only what the first usable loop needs.

**The claim.** Drew writes a task and its design, approves one exact revision and taps Start. An agent works in its own copy of the repository and can only talk to Orchard about that one phase. Its questions go to the project Lead first, and reach Drew's Inbox when the Lead may not or cannot answer. Drew answers, sends the work back or accepts one exact commit. Any process can die at any point without losing a message, repeating an action or widening what was approved.

**What would disprove it.** A worker approves, answers, accepts or starts anything. The Lead makes a design decision, grants a permission or accepts a result. An answer or approval starts a run. A result is accepted for a commit other than the one on screen. Work starts on a design revision nobody approved. A stopped worker still saves. A web page Drew visits can act on Orchard. Unfinished edits are silently lost or silently included.

## The loop

| Step | Drew | The Host |
|---|---|---|
| 1. Task | Picks a project and a workflow, writes the outcome and design | Saves revisions. Creates the phases the workflow lists. |
| 2. Approve | Reads r3, taps Approve r3 | Records a publication for exactly r3 and closes questions about earlier ones |
| 3. Start | Sees the account, what it can reach and what it costs, then taps Start | Checks policy, makes a private copy at the exact base commit, starts one worker |
| 4. Work | Nothing, or watches the log | Hands over the brief and messages. Saves progress as commits. Runs the project's checks on saved commits. |
| 5. Question | Answers one card, in two steps, only if the Lead passed it up | Gives it to the Lead first. Binds any answer to wording, response and publication. Delivers it to the phase. |
| 6. Continue | One tap, after seeing what the last worker did | Hands over to a new worker from the last save |
| 7. Result | Accepts this commit, or sends it back with a note | Marks the phase done for that commit, or delivers the note |

The next phase, such as review, starts from the accepted commit, on another account if Drew picks one. Only the Lead can start by itself, under the rule below. Merging stays with Drew, outside Orchard.

## Rules this adds

- **One status per phase, worked out from facts.** `core` derives it and nothing stores it: not started, working, asks you, stopped, result ready, done, blocked.
- **A worker acts only through its session.** Each run gets a random token, kept as a hash. It names one space, phase and generation. A fence ends it. Worker tokens cannot reach any owner operation. The token reaches `orchard mcp` through a private file (0600 in a 0700 folder), never through arguments or environment, which other processes can read.
- **The owner signs in with a one-time code** of 128 random bits, printed only to the terminal that runs the Host. It works once, expires after 10 minutes and locks after 5 wrong tries. The session is a cookie (`HttpOnly`, `SameSite=Strict`) and a [key that only the page has](../../decisions/004-host-access.md). The Host has them only in memory, so a restart asks for a new code.
- **Web pages cannot act on Orchard.** Every request needs the exact local host name and port. Every change also needs the exact origin and a same-origin fetch. Changes, reads and the event stream need both halves of the session. Nothing is cached or readable across origins. The content policy allows only Orchard's own files.
- **A worker never shares git with Drew.** Orchard keeps its own bare copy of each project. A worker gets a plain clone it may use as it likes. The Host never runs git inside the worker's `.git`. It reads the worker's files through its own repository and index, with hooks, filters and monitors off. Drew's repository is only read, until Drew accepts a result. Then the accepted commit is added there as the new branch `orchard/<task>-<phase>`, and nothing else is touched.
- **A save is a commit made by the Host**, with a neutral author. The order is: write the commit, record it in the database, then move Orchard's branch. A crash in between leaves a harmless extra commit or a branch the Host moves forward at startup.
- **Unfinished edits are kept as soon as a worker is confirmed stopped**, under `refs/orchard/aside/<phase>/<run>`. The order is: write the ref, record it, then clean. Drew can read them before Continue. The next worker starts from the last save.
- **Asking or finishing ends the run.** The save, the question or result, and the fence are one transaction. A worker asks at most one question per run.
- **Checks belong to a commit.** The project names its check commands. The Host runs them on a clean copy of the saved commit, without network and unable to write outside that copy, because the worker may have edited the check itself. A worker's own claim is shown as a claim. Accepting over a failed or missing check needs Drew to say so.
- **A new approval stops work on the old design.** Running workers are fenced and stopped. Undecided results are outdated. Each such phase waits for Continue. A finished phase stays done and shows which revision it was for.
- **Work can go back.** Drew can reopen a finished phase with a note. Later phases then wait until it is accepted again, and start from the new commit. A later phase that is running must be stopped first.
- **A read-only phase saves no files.** Its edits are set aside and shown.
- **Every change from the screen carries its own ID**, stored in the same transaction, so a repeat does nothing and a stale tap is refused.
- **Every change to an approved design needs Drew in the MVP.** The rule that lets a Lead pass small edits waits for its own review. The screen says which protected parts an edit touches.

## The project Lead

Drew asked for this on 2026-12-21: a task's question goes to the project Lead before a person.

- Each project can have a Lead: an account Drew picks, working as one long-lived phase of the project. It reuses the same worker, message, save and handoff rules. Its saved files are its own notes, never the repository. It can read a copy of the project. Drew can read them. They never go into a worker's brief.
- A worker's question goes to the Lead if there is one. The Lead can do three things. It can **answer** a routine question, citing an approved design, an earlier answer or a check. It can **reword** a question and pass it to Drew with a recommendation. It can pass it on as it is.
- The Host refuses a Lead's answer to a question of kind `decision` or `permission`, or one that asks for scope. The Lead can only pass those up. It cannot change the kind, the scope or the design revision, and Drew can always read the worker's own words. A Lead's answer is stored and delivered as an interpretation, shown to Drew, and can be corrected. Nothing may treat it as a design decision. A worker can still mislabel a design question as routine. What catches that is Drew seeing every Lead answer and accepting every result.
- A question goes straight to Drew if there is no Lead or it may not start now. It moves to Drew if the Lead took it and ended without handling it, or after 15 minutes. The Lead is stopped at that deadline. A question that arrived while the Lead was busy still gets its turn. Drew can take over a question at any time.
- **Starting the Lead.** When Drew turns on a Lead, the screen says that a worker's question may start it on that account. That is Drew's consent, for that project, within its budget and a limit of 10 questions without an owner action on the project. The count is stored. It covers only questions from workers Drew started. A Lead that failed, reached a usage limit or was stopped is not started again by itself. A Claude subscription never starts by itself, so there the question goes to Drew with two choices: ask the Lead, or answer directly.
- The Lead cannot start workers, approve, accept, change a design or give itself more. Later it may pass small design edits, after that rule has its own review.

## Parts

| Part | Owns | Depends on |
|---|---|---|
| `crates/core` | Phase status, the rules for answers, approvals, the Lead and handing over, section comparison. No dependencies. Its graph of stacked branches waits for a connector. | |
| `crates/store` | Projects, tasks, documents, publications, phases, requests, answers, messages, results, checks, feedback, runs, sessions. Its rules for pull request comments wait for a connector. | core |
| `crates/runner` | Private copies and saves with git. Starting, watching and stopping one agent process. The sandbox for checks and what ends everything a check started. Adapters for a stand-in, Codex, Antigravity and Claude Code. No store. | |
| `crates/packs` | Reads and validates packs, workflows and extensions from disk. Runs an extension process and validates what it reports. The Host runs checks through the `run-checks` extension inside the check sandbox. No other extension runs yet. | core |
| `crates/host` | The `orchard` program: the owner's operations over HTTP, sign-in, event stream, worker sessions, the MCP bridge (`orchard mcp`), and the only place that joins the others | all |
| `web` | The client, built once and served by the Host. No authority. | [`types.ts`](../../../web/src/api/types.ts) |
| `packs`, `extensions` | Examples that help build Orchard | formats from `crates/packs` |

[`types.ts`](../../../web/src/api/types.ts) is the contract between the Host and the client. A Host test compares samples of everything the Host sends with `web/src/api/fixtures/host`, and the client's type check reads them, so the two cannot drift apart unnoticed.

## Worker tools

Offered over MCP by `orchard mcp`, which only forwards to the Host with the run's token.

| Tool | Does |
|---|---|
| `get_brief` | Task, phase, approved design with its publication, acceptance cases, last save, results of earlier phases, and the pack skills to read. Safe to repeat, and [a worker is told to](../../../contracts/worker-tools/README.md#the-brief-again) when its conversation was summarized. |
| `take_messages` | Answers, notes and check results not handled yet, as one digest with IDs. A Lead gets the questions of workers and the [news](../../../contracts/waits/README.md) of its project. |
| `save_progress` | Saves the files and marks messages handled, together. Takes a short note. |
| `request_help` | The [existing contract](../../../contracts/request-help/README.md). Saves first. The worker then ends its turn. |
| `attach_evidence` | A claim, how it was checked and what was observed, tied to the current save |
| `submit_feedback` | The [existing contract](../../../contracts/submit-feedback/README.md) |
| `finish_phase` | Saves, then proposes a result with a summary and known gaps. Never marks the phase done. |

The Lead has `get_brief`, `take_messages`, `save_progress` for its notes, `read_plan`, `propose_tasks`, `answer_question`, `pass_up`, `read_result`, `answer_result`, `reply_to_owner`, `submit_feedback` and `finish`.

## Accounts

| Account | Start | Reaches |
|---|---|---|
| Stand-in | Any time. A small script, for tests and the demo. | Its worktree |
| Codex, signed in with ChatGPT | Owner's tap | Its worktree, with the tool's own sandbox and no network. The user's other MCP servers stay off. |
| Antigravity, signed in with a Google plan | Owner's tap | The same limits through the tool's own settings. It gets a whole task, never single prompts. |
| Claude Code, signed in with a plan | Owner's tap, always | The same limits through the tool's own settings |

Orchard runs the unmodified tool with its own sign-in and never reads its credentials. Until a sandbox is shown to stop a worker from using the owner's logins, the Host treats real agents as having them, so Continue asks Drew to look at what the last one did.

## Starting, stopping and restarting

- The Host starts a small guard process, not the agent. The guard waits for a go signal. The Host records the guard's process group and start time first and then sends it. If the Host dies earlier, the guard ends without starting anything. If the Host dies later, the guard stops the agent's whole group.
- At startup the Host fences every worker that was active, stops any recorded process group that is still the same one, and confirms the stop only when nothing of it is left. Then it keeps unfinished edits, moves lagging branches forward, runs interrupted checks again and moves overdue Lead questions to Drew. It starts no worker.
- Starting first records the exact base commit and the worker, then makes the copy. Making the copy again is harmless.

## Limits

These defenses hold against a sandboxed worker and against web pages. Any program running as Drew without a sandbox can change Orchard's database, read its files or change Drew's repository directly. Orchard's files live in a private folder outside every repository to make that harder, not impossible. A process that leaves its group on purpose can outlive a stop, which is one reason for the sandbox.

## Delivery

| Wave | Pieces, built in parallel | Proof |
|---|---|---|
| 1 | store and core, runner, packs and extensions, web on fixtures | Each has its own cases against real files, processes or git |
| 2 | Host and MCP bridge, joining all of it | A journey over real HTTP with a stand-in worker process that is killed at the worst moments |
| 3 | Browser journey, Orchard's own project and tasks, reviews | The seven steps in a real browser on a desktop, and no broken layout at phone size |

Each piece is a branch in its own worktree, merged into `next` after its checks and a review by a model that did not write it.

## Not in the MVP

GitHub, PR comments and CI from outside. Small-edit approval by the Lead. Automatic starts, except the Lead's. More than one person or Host. Phone access over a network. Installing third-party packs or extensions. Merging, releasing or deploying.
