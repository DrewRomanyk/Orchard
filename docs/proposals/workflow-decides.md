# The workflow decides

A design from the owner's words of 2026-12-25 ([issue 561](https://github.com/DrewRomanyk/Orchard/issues/561)), which beat every older word. Nothing of it is built. Whoever builds a step moves what lasts into its decision.

**The line:** a template says which phases there are, what each leaves behind, who accepts it and what a change does. Orchard knows none of that by name.

**What a template never decides:** which account may start, what leaves this computer, and more rights for an agent. Who accepts is a suggestion until [the owner confirms it for the project](../decisions/012-who-decides.md#the-workflow-suggests-the-project-counts).

**Stored data:** each step takes the next free number, after a copy, as today. A task from before goes on as before: `packs` fills in what its snapshot does not say.

## 1 · The template

The default, with the owner's picks and only the new fields:

```json
{ "phases": [
    { "name": "Design", "leaves": "document", "accept": { "decides": "owner" },
      "parts": [{ "name": "Acceptance", "needed": true, "yours": true }] },
    { "name": "Plan", "leaves": "document", "accept": { "decides": "nobody" } },
    { "name": "Implement", "leaves": "commit", "accept": { "decides": "nobody", "needs": ["checks_passed"] } },
    { "name": "Review", "leaves": "report", "accept": { "decides": "nobody", "needs": ["checks_passed", "independent_review"] } },
    { "name": "Verify", "leaves": "report", "accept": { "decides": "owner" } }],
  "follows": [{ "what": "Design", "then": "look_again" }] }
```

- **Today:** in [`workflow.json`](../../contracts/pack/README.md) the design stands outside of the phases. Each phase ends with a commit (`results` in `schema.sql`), and each result waits for the owner or the Lead (`accept.rs`).
- **What a phase leaves** is a commit, a document or a report. The version of the last two is the hash of their text, which Orchard keeps.
- **`nobody`** means it goes on. If a need does not hold or a question is open, the owner decides.
- **One rule of 012 gives way:** the owner decides about each result of a run that started by itself. That stays only where no later phase has a person.
- **A project's defaults** are today's page "Who accepts results", plus `follows`. Phases are frozen with the task. The right to accept is looked up each time, so taking it back works at once.

| `then` | What happens | Today |
|---|---|---|
| `look_again` | The agent says "still fits" with a reason, or changes its work. Nothing is accepted before. | `wake` |
| `tell` | It goes along with the next messages | `batch` |
| `stop` | The worker ends, and a tap starts the next | Each approval of a design (`tasks.rs`) |
| `ignore` | Only the page shows it | `observe` |

`what` is the design, an earlier phase or the role of a linked artifact. A running agent hears it in the same run. If none runs, [the rule for awaited news](../decisions/003-dispatch.md#news-that-an-agent-waited-for) counts, so Claude needs a tap. A finished phase stays accepted if it still fits. A changed result is accepted anew.

- **Data:** `results` gets its sort, version and text. Each "still fits" is a row. Old tasks keep `stop`.
- **Risk:** "still fits" is an agent's word. The page says so, and Verify sees it. "Send back" at Verify has to offer the phase with the fault, which is today's "reopen".

## 2 · A snapshot, and a difference

- **Today:** `tasks.snapshot` is a frozen copy already. The owner can only leave out phases at the end.
- **Change:** the Lead's list can carry a difference: a phase left out or added, or another purpose, skill, acceptance or `follows`. The owner sees only that, with the reason. `core` works out template, project and task in one place, as `effective.rs` does for kinds.
- **Data:** a table `task_differences` with what the owner accepted. The snapshot never changes.
- **Risk:** who accepts counts only for tasks with the same snapshot (`counting_settings`). That goes on looking at the template, and a phase in the difference has what the owner accepted there. If fewer people look, that stands first: "Nobody verifies this." Phases that began cannot change.

## 3 · A design is an artifact

- **Today:** a design is a text in `revisions`, and an approval names one (`publications`). Seven headings stand in the code (`document.rs`), and a pack without three of them is refused (`pack.rs`).
- **Parts** come from the template. `needed`: not empty. `yours`: each change goes to the owner. The seven headings move into the default.
- **A source** is a linked artifact with the role "design". Its kind answers one new question, `document`, with the text of exactly one version, as Markdown or HTML.
- **An approval counts for the kept copy:** the text, its hash and the source's version. Agents get only that. If the source changes, a new revision waits with its difference, the approval stays, and no agent hears of it before the owner approved it. If the source is gone, the copy stays.
- **HTML** is drawn like a [panel](../decisions/018-artifacts.md#a-panel-of-its-own), without network. Beside it stands the text that agents get, because a page can hide words.

| Kind | What is different |
|---|---|
| File in the repository | Read from the base branch, so a worker's own edit is no new version |
| Google Doc | Needs a sign-in, and many can write there |
| File in S3 | The bucket may keep no versions, so the hash decides |

- **Data:** `revisions` gets the artifact and its version, empty for old ones.
- **Risk:** the Lead's doubts (`accept.rs`) look for headings such as Money, and then for `yours`. A template without any would silence them, so the owner reads that when they confirm it.

## 4 · A question holds up what rests on it

- **Today:** `request_help` always ends the run, and a run asks once. `blocking` is stored and changes nothing (`requests.rs`).
- **Change:** with `blocking: false` the run goes on with its `safeDefault`: "I make it blue." A question for a permission or about a part that is `yours` always blocks.
- **Another answer than the default** marks the saves since the question, and the agent repairs them. No result is accepted while a question is open, as today.
- **A tool that takes no message in the middle of its run** needs none. Every agent calls Orchard's tools, so the reply to its next `save_progress` says that an answer waits, and `finish_phase` is refused until it was read. If the run ends first, the next one gets it. `hint` of the runner contract would only be faster, and no plugin offers it.
- **Data:** the table `requests` is made anew without "one for each run", by [the rules of 017](../decisions/017-threads.md#how-it-is-stored).
- **Risk:** the agent calls a large question small. So the Lead and the owner can make it block.

## 5 · Orchard's scheduler starts

- **Today:** most is there. The Lead's [list](../../contracts/proposal/README.md) names phases that start by themselves, and after the owner's tap `start_what_is_approved` starts them once their waits are reached. There is no limit, and a list only adds tasks.
- **Change:** a limit on tasks at work for a project, and a smaller one for an initiative. The longest wait goes first. A list can also change, split, move and drop tasks. The Lead sees what runs and has no tool that starts.
- **Claude stays as it is:** the owner's tap, or their [approval beforehand](../decisions/003-dispatch.md#what-the-owner-approved-beforehand) of exactly these phases, once each. Never after a question, a failure or `look_again`.
- **Data:** the limit at the project, none for old ones. "A Lead may start workers" goes from 003.
- **Risk:** a question could hold a place for hours, so an ended run holds none. The owner's own tap goes past the limit.

## 6 · Steps, drawn the same for all

- **Today:** a kind has fields, and only its panel can show a course of things.
- **Change:** optional `steps` in `kind.json`, 8 at most. A reading says of each `todo`, `running`, `done`, `failed`, `waits` or `waits_for_you`, and one sentence about what is next. Orchard draws them, and the phases of a task, the same way. The panel stays beside it.
- **Data:** one column at `artifacts`, empty without steps.
- **Risk:** `waits_for_you` is a program's word. It never enters "Needs you", starts nothing and is no condition of a rule.
- **Left out:** a language for whole pages, such as A2UI.

## 7 · Every kind in a closed room

- **Today:** a kind runs as the owner, with their home folder and the whole network (`program.rs`). Checks have a room on both systems (`sandbox.rs`). A way out to named servers exists on Linux only (`way_out.rs`).
- **Change:** `kind.json` names its `hosts` and whether it reads or writes the file that the owner named. The way out is the tunnel that [010](../decisions/010-private-extensions.md#if-programs-get-a-closed-room) picked, with its list of what must fail. On a Mac the room reaches one port, where Orchard answers only to the secret of this run.
- **Tokens** come from Orchard, by `tokens` of [#544](https://github.com/DrewRomanyk/Orchard/pull/544). The pull request kind needs that too, because it asks `gh` itself for a company's server.
- **Without a room** a kind runs only after a yes of its own, behind a setting that is off. That includes a Linux that [forbids rooms](../start-on-linux.md#one-sandbox-inside-another).
- **Data:** a kind without `hosts` stands still until its update or that yes. Links and rules stay.
- **Risk:** a room does not stop misuse of an allowed server. A file that an agent links must be in the project's repository, or a text could open any file. Node's `fetch` has to be told to use a proxy, so try that first.

**Measure first:** each recorded case, on both systems, with and without the room in turns, 100 times. Take the time to the first line and to the answer, processor time and memory, as median and 95th percentile. Then one minute with 1, 16 and 100 artifacts. Compare with the network time of the same look, and write down before what is too slow.

## 8 · Begin with a prompt

- **Today:** `NewTask.tsx` wants title, outcome, workflow and design. Three buttons make things (`Sidebar.tsx`), and a thread sees no project.
- **One button "New"** for project, thread and task, with the open project chosen. A task is one field that goes to the Lead. That tap [may start it](../decisions/003-dispatch.md#the-owner-writes-to-the-project-lead), and a list comes back. "Write it myself" keeps today's form, also without a Lead.
- **Two prompts at once:** a newer list replaces the open one today, so the second wish would erase the first. A list then replaces only the one for the same message.
- **A thread in a project** reads the last commit, designs, plan and accepted results of this project. Its account and model are filled in.
- **The reason of 017 stays met:** a stranger's text must not travel through an agent into every project. So it is one project, chosen before the first message and never changed, no tool writes there, and words of others from artifacts are left out.
- **Data:** a table `thread_projects`. In `phases`, a project without a task means the Lead.
- **Risk:** more goes to the company behind the account. The page names it before the start.

## 9 · The phone

Later, with a design of its own. Until then the apps of T3 Code and Omnigent.

## Order

Each step works alone, with contract, data, Host, page and tests.

| | Behavior | Rests on | Size |
|---|---|---|---|
| A | Phases leave something and go on without a yes (1) | | Large |
| B | A question does not stop the worker (4) | | Medium |
| C | "New" and the prompt (8) | | Medium |
| D | A limit, and lists that change tasks (5) | | Medium |
| E | The agent looks again at a new version (1) | A | Medium |
| F | Parts, and the difference (2, 3) | A, D | Large |
| G | Closed rooms, measured first (7) | #544 | Large |
| H | A design from a file in the repository (3) | E, F, G | Medium |
| I | Google Docs, then S3 (3) | H | Medium each |
| J | Steps (6) | | Small |
| K | A thread in a project (8) | | Medium |

A and B take away the most taps. J and K fit in anywhere.

## Assumptions

- Review comes before Verify, so the owner looks once, at the end.
- Plan is a phase. For a small task the Lead proposes to leave it out.
- The owner or the Lead writes a design, or it has a source. No worker writes one.
- A result gets a name and a version, and does not become an artifact with a kind.

## Questions for the owner

1. **A colleague changes the Google Doc that you approved as a design, while an agent builds from it. Does the agent go on?** Today designs live only in Orchard, so this cannot happen. Either it goes on with the text that you approved, and you decide about the change. Or it stops until you looked. **My pick:** it goes on.
2. **May an agent build on its own guess while it waits for your answer?** Today it stops at each question. Example: "Blue or green?" It makes the button blue, and changes it if you say green. Or it only does work that has nothing to do with the button. **My pick:** the guess, but never about permissions or a part of the design that you kept for yourself, such as money.
3. **How many tasks of one project may be worked on at once?** Today there is no limit. Example: you accept six tasks that do not depend on each other. Without a limit six agents share this computer. With two, four tasks wait. **My pick:** two, to change for each project.
4. **May a thread that belongs to a project read what strangers wrote there, such as comments on a pull request?** Today a thread reads nothing of a project. You could ask "What do the reviewers want?", but a comment can try to steer the agent. **My pick:** not at first. It says how many comments there are, and you open them.
