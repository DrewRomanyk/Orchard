# The workflow decides

Orchard changes where attention and context go: a person looks where their judgment counts, and each agent gets exactly what its work rests on. Here a workflow says where that is, by the owner's words of 2026-12-25 ([issue 561](https://github.com/DrewRomanyk/Orchard/issues/561)), which beat every older word. Nothing of it is built.

## The model

**Everything in a task is a phase, also the design.** A template answers four questions about each:

| | Choices | Field |
|---|---|---|
| Who makes it? | The owner, the Lead, a worker, or a source outside | `by` |
| What does it leave? | A commit, a document or a report, each with a version | `leaves` |
| Who accepts it? | The owner, the Lead, or nobody: it goes on | `accept` |
| What does a change of something else do to it? | Look again, tell, stop, ignore | `follows` |

The default has the owner's picks: accept the design, skip the plan, be in at Verify. Here with the new fields only:

```json
{ "phases": [
  { "name": "Design", "by": "lead", "leaves": "document", "accept": { "decides": "owner" },
    "parts": [{ "name": "Acceptance", "needed": true, "yours": true }] },
  { "name": "Plan", "by": "worker", "leaves": "document", "accept": { "decides": "nobody" },
    "follows": [{ "what": "Design", "then": "look_again" }] },
  { "name": "Implement", "by": "worker", "leaves": "commit",
    "accept": { "decides": "nobody", "needs": ["checks_passed"] } },
  { "name": "Review", "by": "worker", "leaves": "report",
    "accept": { "decides": "nobody", "needs": ["checks_passed", "independent_review"] } },
  { "name": "Verify", "by": "worker", "leaves": "report", "accept": { "decides": "owner" } }] }
```

Without `follows`, a phase looks again. Another template can let a worker draft the specification.

**What stays with the Host, whatever a template says:** which account may start and pay, what an agent may reach, and each action outside, such as opening or merging a pull request. No agent accepts what it made.

## 1 · What a phase leaves

- **Today** the design stands outside of the phases ([`workflow.json`](../../contracts/pack/README.md)). No phase begins before it is approved (`phase.rs`), and a question has to name an approval (`requests`). So no worker can draft a design. Every result needs a worker, a save and a commit (`results`).
- **Change:** an output is what a phase leaves, with an ID, its version and the versions that it was made from. The version is the commit, or the hash of the text, which Orchard keeps.
- **First stage, useful alone:** designs and results get outputs, and an agent can draft a design. `publications` stays the record of an accepted design, and nothing old moves. Step 5 gives all phases one record of who accepted.

## 2 · What the owner confirms

- **Today** the page "Who accepts results" confirms a workflow with its skills for a project. It counts for tasks with exactly the same `tasks.snapshot`.
- **A difference:** the task keeps that frozen snapshot. If it needs something else, the Lead's list has a difference: a phase left out or added, or other fields of one. The owner sees only that, with the reason.

| Case | Rule |
|---|---|
| What is confirmed | The workflow as it will run, with its skills, the difference and what is left out |
| What the page says | “Nobody looks at Implement. You see it at Verify.” The second sentence only if Verify must happen. |
| The owner takes the right back | It ends at once for every task, also for what a difference allows. A new right does not revive an old difference. |
| A check is missing, failed or runs | Never a yes. The owner decides. |
| No person looks anywhere | Allowed if the owner confirmed that. The default asks at the design and once at the end. |
| A run that started by itself | [012](../decisions/012-who-decides.md#what-always-goes-to-the-owner) sends its result to the owner. The confirmation replaces that. |

- **Risk:** a gap that a worker names could stay unseen, so gaps go along to every later phase and to the last acceptance.

## 3 · When something changes

- **Today** a new approval stops every worker of the task, closes its questions and outdates open results (`tasks.rs`). A phase that was accepted stays done, whatever changed.
- **Change:** by default the agent looks again. `tell` sends it along with the next messages, `stop` is today's way, and with `ignore` only the page shows it. What other people wrote outside still waits for the owner, as today.

Storing the new version, which outputs rest on the old one, and that each has to be looked at is one step. “Still fits” names the output and both versions: “Implement r12, made for design 1, fits design 2”.

| Design 2 is accepted while … | What counts |
|---|---|
| a worker builds from 1 | It hears that with its next call. `finish_phase` names the versions that it rests on, so without 2 it is refused and the run goes on. |
| a result for 1 was just stored | It stays as made for 1. Nobody accepts it before the look. |
| Implement was accepted for 1 | That stays as history. Phases after it hold until it fits 2 or has a new result. |
| several phases rest on 1 | They look in order, each for itself. If one changes its result, the later ones look at that too. |
| “still fits 2” comes after design 3 | It says nothing about 3 |
| no run is there | The look waits for one |

- **A changed result is accepted anew.** One that still fits is not, and the page says that this is the agent's word.
- **Sending back** at Verify can name the phase that has the fault.
- **Risk:** two phases that follow each other would never end, so `follows` names only earlier ones or things outside.

## 4 · Where a document comes from

- **Parts:** today seven headings stand in the code (`document.rs`), and a pack needs three of them (`pack.rs`). They move into the default template. `needed`: not empty. `yours`: each change goes to the owner. The Lead's doubts (`accept.rs`) then look for `yours` in place of Money and the like. Without any they are silent, and the page says that at the confirmation.
- **A source** is a linked artifact. Its kind answers one new question, `document`, with the text of one version, as Markdown or HTML.
- **An acceptance counts for the copy that Orchard keeps:** the text, its hash and the source's version. Agents get only that. If the source changes, a new version waits with its difference, and no agent hears of it before it is accepted.
- **HTML** is drawn like a [panel](../decisions/018-artifacts.md#a-panel-of-its-own), beside the text that agents get, because a page can hide words.
- **Kinds, in this order:** a file in the repository, read from the base branch, so a worker's own edit is no new version. Then a Google Doc, then a file in S3.

## 5 · A question holds what rests on it

- **Today** `request_help` ends the run and holds the whole phase. `blocking` is stored and changes nothing (`requests.rs`).
- **Change:** with `blocking: false` the run goes on with the worker's guess, its `safeDefault`: “I make it blue.”

| Case | Rule |
|---|---|
| What it holds | The phase that it names, or else its own. “How many people get it first?” holds the rollout and not the build. Whatever contains the guess is accepted only after the answer. |
| The answer is the guess | It is settled |
| It is another one | A later save has to name the question as settled. Reading the answer is not enough. |
| Permissions, and parts that are `yours` | It always blocks |
| The agent calls a large question small | The Lead or the owner can make it block or hold more |
| An answer to the agent got lost | The agent gives each question a name. The same name and words are the same question, so nobody is asked or paid twice. Other words replace it while it is open. |

**A tool that takes no message in the middle of its run** needs none. The reply to the agent's next `save_progress` says that an answer waits, and `finish_phase` is refused until it was read.

## 6 · Orchard's scheduler starts

**The Lead proposes, the owner accepts, Orchard starts.** “A Lead may start workers” goes from 003.

- **Today** most is there. The [list](../../contracts/proposal/README.md) names phases that start by themselves, and Orchard starts them once their waits are reached (`beforehand.rs`). There is no limit, and a list only adds tasks.
- **That work may go on is no right to spend.** “Nobody accepts it” only frees the next phase.

| Case | Rule |
|---|---|
| What gives a run | The owner's tap, their [approval beforehand](../decisions/003-dispatch.md#what-the-owner-approved-beforehand), or what 003 allows an account besides |
| `follows` | Never gives one. It reaches a run that is there, or waits. |
| Claude plan | As today: only the tap or the approval beforehand of exactly these phases, once each |
| A new version of the design | Ends the right, as today. The tap that accepts it can give a new one. |
| A list changes, splits or moves a task | Ends the rights that rested on it. The page names them, and the same tap can give new ones. |
| Limit | For a project, and if wanted for an initiative. The longest wait goes first. |
| Place and right | Taken in the step that stores the worker, as the right is today. After a crash, what may have started is settled first. |
| Who counts | Each task with a worker, until that is confirmed stopped. Taps by hand count too and may go past the limit, which the page says before. |

## 7 · Steps, drawn the same for all

- **Today** only a kind's own panel can show a course of things.
- **Change:** optional `steps` in `kind.json`. A reading says of each `todo`, `running`, `done`, `failed`, `waits` or `waits_for_you`, and one sentence about what is next. Orchard draws them like the phases of a task. The panel stays beside it.
- **Risk:** `waits_for_you` is a program's word, so it never enters “Needs you” and starts nothing.

## 8 · Every kind in a closed room

- **Today** a kind runs as the owner, with their home folder and the whole network (`program.rs`). Checks have a room on both systems (`sandbox.rs`). Only on Linux is there a way out to named servers (`way_out.rs`).
- **Change:** `kind.json` names its `hosts` and whether it reads or writes the file that the owner named. The way out is the tunnel that [010](../decisions/010-private-extensions.md#if-programs-get-a-closed-room) picked. On a Mac the room reaches one port, where Orchard answers only to the secret of this run.
- **Tokens** come from Orchard, by `tokens` of [#544](https://github.com/DrewRomanyk/Orchard/pull/544). The pull request kind needs that too, because it asks `gh` itself for a company's server.
- **Without a room** a kind runs only after a yes of its own, behind a setting that is off. A Linux can [forbid rooms](../start-on-linux.md#one-sandbox-inside-another), and then this counts too.
- **Risk:** an allowed server can still be misused. A file that an agent links must be in the project's repository, or a text could open any file.

**Measure first:** each recorded case, on both systems, with and without the room in turns, 100 times. Take the time to the answer, processor time and memory, as median and 95th percentile, and one minute with 1, 16 and 100 artifacts. Compare with the network time of the same look, and write down before what is too slow.

## 9 · Begin with a prompt

- **Today** `NewTask.tsx` wants title, outcome, workflow and design. Three buttons make things (`Sidebar.tsx`).
- **One button “New”** for project, thread and task, with the open project chosen. A task is one field that goes to the Lead. That tap [may start it](../decisions/003-dispatch.md#the-owner-writes-to-the-project-lead). “Write it myself” keeps today's form, also without a Lead.
- **Two prompts at once:** today a newer list replaces the open one, so a second wish would erase the first. Then each prompt has its own list.
- **A thread in a project:** today a thread can read the last commit of one repository, and nothing that Orchard knows about a project. Then it also reads the tasks, designs and accepted results, and takes the project's account and model.
- **The reason of [017](../decisions/017-threads.md) stays met:** a stranger's text must not travel through an agent into every project. So it is one project, chosen before the first message and never changed, and no tool writes there. The page names the company that gets this.

## 10 · The phone

Later, with a design of its own. Until then, the apps of T3 Code and Omnigent.

## Stored data

Each step that changes data takes the next free number, after a copy, as today.

| What is there | What happens |
|---|---|
| Snapshots of tasks | Not a byte changes, because settings compare them. `packs` reads what is missing as today's behavior: `stop`, the owner accepts, seven headings. |
| Phases of old tasks | No new row for the design, because waits name a phase by its position. Its versions get outputs without a phase. |
| Accepted designs and results | Keep ID, person and time. Each result gets an output that rests on its approval. |
| Open questions | Hold their whole phase, as when they were asked. `requests` is made anew, without “one for each run” and without the need for an approval, by [the rules of 017](../decisions/017-threads.md#how-it-is-stored). |
| Rights to start and to accept | Stay for exactly what they name |
| A run at work | Settled first, as after every restart |
| Kinds without `hosts` | Stand still until an update or a yes of their own. Links and rules stay and rest. |
| Threads | Belong to no project. The link gets its own table: in `phases`, a project without a task means the Lead. |

**Each upgrade is tried with** an active worker, one not confirmed stopped, a question with the Lead, an undecided result, one that was reopened, phases left out, a half-used right to start, waits and a paused project. It is cut off after each step, and `go-back` has to bring back the same data. What sections 3, 5 and 6 store in one step is cut off too, while an agent works.

## Order

Each step works alone, with every layer it needs.

| | Behavior | Rests on | Size |
|---|---|---|---|
| 1 | “New” and the prompt (9) | | Medium |
| 2 | A question does not stop the worker (5) | | Large |
| 3 | A limit on tasks at work (6) | | Small |
| 4 | Outputs with versions, and looking again (1, 3) | 2 | Large |
| 5 | Phases go on without a yes (2) | 4 | Large |
| 6 | Parts from the template, and the difference (2, 4) | 5 | Medium |
| 7 | Lists that change accepted tasks (6) | 6 | Medium |
| 8 | Closed rooms for kinds (8) | #544 | Large |
| 9 | A design from a file in the repository (4) | 4, 6, 8 | Medium |
| 10 | Google Docs, then S3 (4) | 9 | Medium each |

**Beside them, at any time:** steps (7, small), measuring the rooms (8, small) and a thread in a project (9, medium).

## Assumptions

Review comes before Verify, so the owner looks once, at the end. Plan is a phase, and for a small task the Lead proposes to leave it out.

## Questions for the owner

1. **A colleague changes the Google Doc that you approved as a design, while an agent builds from it. Does the agent go on?** Today designs live only in Orchard, so this cannot happen. It can go on with the text that you approved while you decide, or stop until you looked. **My pick:** it goes on.
2. **May an agent build on its own guess while it waits for your answer?** Today it stops at each question. Example: “Blue or green?” It makes the button blue and changes it if you say green, or it only does other work. **My pick:** the guess, but never about permissions or a part of the design that you kept for yourself, such as money.
3. **How many tasks of one project may be worked on at once, and do those count that you start by hand?** Today there is no limit. Example: the limit is two, and two agents work. You tap Start on a third task. It starts, after the page said that it is one more, or it waits. **My pick:** two. Yours count, and your tap may go past the limit.
4. **May comments that other people wrote go to the company behind a thread's account?** Today a thread can read the files of one repository, and no comments. In a thread that belongs to a project you could ask “What do the reviewers want?” Then their words go to OpenAI, for example, and one can try to steer the agent. **My pick:** not at first. The thread says how many comments there are, and you open them.
