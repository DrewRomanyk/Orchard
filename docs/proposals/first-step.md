# The first step: one change that repairs itself

Step 1 of [one task, many changes](many-changes.md): what fails goes back to the agent, agents check and review by themselves, and the owner is asked once. **[Part 1](#the-cut) is built.** Drafts, one yes that also merges, and several changes come later.

**A try** begins when Orchard sends work back after a no, and ends with the next result. The first build is none. A change has three, shared by its checks and its reviewers.

## What the owner sees

A small task with "Build a change", which is Implement, Verify and Review. A decision can take two taps, because merging and asking for changes open a second step.

| | Decisions of the owner today | After |
|---|---|---|
| All goes well | **5:** Approve and start, accept Implement, accept Verify, "Accept and open the pull request" at Review, merge | **3:** Approve and start, "Accept and open the pull request", merge |
| A check fails twice, each time differently | **7:** also "Ask for changes" twice, with words | **3.** The page says "Try 2 of 3: *Unit tests* failed" and keeps each try. |
| The plan runs out in the middle | **6:** also Continue, once somebody notices | **3.** "Goes on at 14:00" |
| The third try fails | **4** by then, and the owner still decides | **1** by then. "Needs you" shows what failed each time, what was changed, and the Lead's advice. The owner asks for changes, accepts anyway or changes the design. |

Beside "Approve and start" stands: "Codex builds, verifies and reviews. After a no it tries again, 3 times at most, so up to 12 runs. A run that was interrupted goes on, 10 times at most in all. The Lead looks once if the tries are not enough." The number can be changed there, also to 0, which is today's way. Before part 3 a try is one run, because Verify and Review do not look again by themselves. So part 1 says up to 6 runs.

## What is there today

- **The Lead wakes only for decisions already:** a worker's question, a result that it may accept, or the owner's tap ([`leads.rs`](../../crates/store/src/leads.rs)). News never starts it, and nothing is held back to be bundled. Each time is a new session with its skill (6.6 KB), its notes, at most 30 news, the last 20 messages and a copy of the project. The plan, if it asks, has up to 100 open tasks. Orchard counts no tokens.
- **What the Lead lacks:** used-up tries never wake it. It gets nothing from "Approve and start", because such a run counts as one that began by itself (`may_take_from`). On a Claude plan it never wakes without a tap.
- **Nothing goes on after a limit, a refusal, a crash or a lost run** until the owner taps. The stored ending is only "failed" for a limit, a refusal and a crash alike, with a sentence and the time of a limit. Closing Orchard is stored as "stopped", with only a sentence that says why.
- **A worker has no time limit.** Only a Lead and a thread have one.
- **A failed check starts nothing** without part 1. The owner has to accept despite it, or ask for changes. What failed after the run waits for the next worker.
- **A right to start** is one row in `beforehand` with one start for each phase that it names. The next worker of a phase uses that start up, in the step that stores that worker.
- **The next phase needs an accepted result,** so Verify and Review wait for a tap although they may start.

## Rules

| What ended | A try? | Who acts next | Right to start |
|---|---|---|---|
| A required check failed, and all have ended | Yes | The builder, from its save, with the output | The yes, while tries are left |
| A reviewer ends with `findings` | Yes | The builder, then Verify and Review again | The same |
| The agent ended without a result or a question | Yes | The same phase | The same |
| The third try failed, the same check failed twice with the same words, or a try changed no file | | The Lead once, then the owner | The yes names the Lead |
| Going round in circles: 90 minutes without a new save, or 4 hours in all | | Orchard stops it and keeps the work, then as above | The same |
| The plan is used up | No | Orchard at the reset, or at once on a second account that the yes names | The yes |
| No connection, or the provider is too busy | No | Orchard after 1, 5 and 15 minutes | The yes |
| Orchard or the computer stopped, or the tool crashed | No | Orchard, once the old run is proven gone and its edits are kept | The yes |
| The tool is signed out | No | The owner signs in. It goes on if it is the same person. | The yes |
| The model refused, or an action was not allowed | No | The owner at once. Never other words or another account. | A tap |
| A check was stopped or skipped, or has no result | No | The owner | A tap |

- **Three interruptions in a row without a new save, or ten under one yes,** go to the owner. So the yes names every run that it can lead to.
- **"The same words"** leaves out numbers and paths. A repeat that this misses costs one more try.
- **"Changed no file" compares commits.** It does not count for a check that fails after a try that only had to end with a result: that one did what it was for. An edit that was made and undone in one try counts as a change, which costs one more try.
- **Checks that still run need nobody.** The task stands under "Being worked on" until they have ended, and the owner can decide before that.
- **Only the last phase that changes files is repaired.** "Fix a bug" saves a failing test in Reproduce on purpose, so that phase stays the owner's.
- **The Lead advises and starts nothing.** After 15 minutes the owner has it in any case. A conflict or a finished stage wakes it only once later steps bring them.

## Data and rights

- **The yes gets a number of tries,** and later a second account with its person. A new table, `went_on`, has a row for each run that Orchard started after another: the yes, the reason with the checks that failed, and which try of the yes it is, or none. The run before is the one with the next smaller number. `runs` keeps its ending and gets the reason beside it, such as a limit, a refusal or a closed Orchard.
- **"Tried" and "started" are one step.** That a repair is due follows from the checks, the yes and the rows. One transaction compares them again, puts the result aside, writes the row and makes the worker.
- **The yes has to outlive its phases.** Today `end_because` passes over a yes whose phases all began, `ask_first` refuses to take it back while the last one works, and `started_on` ends it when another account starts.
- **What Orchard sends back is no word of the owner,** and a finding is a reviewer's claim. The brief says whose it is.
- **An old yes has 0 tries,** and so has a tap from an old page. A task under way stays as it is until the owner approves a design for it again. Going back to an older copy ends every yes, as today.
- **Decisions to change:** [003](../decisions/003-dispatch.md) (a yes covers no restart, a limit never means another account) and [012](../decisions/012-who-decides.md) (each repair has a tap, the Lead gets nothing from a run that began by itself).

| Case that has to fail | What happens |
|---|---|
| A new version of the design comes while a repair is due | The yes has ended, so nothing starts. The result stays readable. |
| Orchard dies right before or after that step | Before: the next Host does it once. After: the run is lost, and goes on within the same try. Until part 2 that needs Continue. |
| Two starts at once, or the owner's tap at the same moment | The first one stored counts, and the other is refused |
| The owner takes the yes back | Nothing more starts. A run at work goes on, with "Stop" beside it. |
| A check of an older commit fails late, or the owner runs one again | Only the newest attempt on the commit of the result counts |
| Somebody else is signed in at the reset | The yes ends, and the page says why |

## The cut

Each part is tried through the page, with a real Host and played agents.

| | What is visible | Mostly touches | Size | Journey |
|---|---|---|---|---|
| 1 | **A failed check goes back.** The number beside "Approve and start", also in the Lead's list. "Try 2 of 3". The owner still accepts each phase. | `beforehand` in core, store and Host, `workers.rs`, `schema.sql`, `brief.rs`, `Approve.tsx`, `Proposal.tsx`, `PhasePanel.tsx` | Large | New `tries-again`, with each case above, and a crash point in `killed-host` |
| 2 | **An interrupted run goes on.** "Goes on at 14:00", a second account, and an end to circles | `runs.rs` in store and Host, `through.rs`, `beforehand`, `handoff.rs`, `Approve.tsx` | Large | New `goes-on`: limit, second account, restart, crash loop, the tenth restart, circles, refusal |
| 3 | **The owner is asked once.** Implement and Verify go on without a tap. Findings go back, and both look again. | `accept.rs`, `who_accepts.rs`, `results.rs`, `wishes.rs`, the workflow, `Result.tsx` | Large | `one-tap`: from one approval to the pull request, with findings in between |
| 4 | **The proof stands beside that question:** pictures, numbers, a page to try | What `results/proof` has | Medium | Its `show-proof` |
| 5 | **The Lead looks before the owner,** also at questions of approved runs. Until then both go to the owner. | `lead.rs`, `leads.rs`, the Lead's skill, `Lead.tsx` | Medium | New cases in `lead-accepts`, also on a Claude plan |

**The same agent goes on** (the owner, 2026-12-26) is built with Codex and Claude Code, for a tap of the owner and for a try: a repair continues the conversation of the agent that built it. Otherwise a new one takes over from the saved work. Part 2 can ask [the same rule](../decisions/003-dispatch.md#the-same-agent-goes-on). See [which agent does what](many-changes.md#which-agent-does-what).

Part 4 depends on no other, so a second builder can take it at any time. In part 3:

- A result that nobody looked at is stored as accepted by `checks`, never by the owner. It needs every check passed, so a project without checks keeps today's taps.
- Verify gets a closing word like Review. Its gaps go along to the owner's question.
- The branch in the owner's folder moves only with the owner's yes. A standing right to open pull requests would refuse such a task today, so it asks for the owner's yes on the final commit.

| Begun branch | Take | Leave |
|---|---|---|
| `results/proof` | All. About 30 files conflict with `next`, and its data needs the next free number. | |
| `workflows/own` | "Nobody accepts" with its right for each task, gaps that go along, and the mark `approved` on a worker. By hand, because its last state never compiled. | Steps in the settings, tasks without a design, steps put together by the Lead |
| `docs/workflow-decides` | That work which may go on is no right to spend | Outputs with versions. One change needs none. |

## Questions for the owner

None. These defaults can change later without moving data: three tries, waiting at a limit unless a second account is named, one look of the Lead, and the two time limits, which nobody has measured. "Ask for changes" after the third try gives one more run, as today.
