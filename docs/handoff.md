# Handoff · night of 2026-12-21

**Newer:** [the night of 2026-12-24](handoff-2026-12-24.md) holds the present state and plan, [the night before](handoff-2026-12-23.md) most of the decisions.

This is both the morning handoff for Drew and the Lead's own checkpoint. Read it first after any interruption. Update it at every merge into `next`.

## Mandate

Drew made the Lead (Claude Opus 5.6) project lead for the night and authorized completing as much as possible: an MVP with a UI, a running daemon and example packs that help build Orchard itself. Work is local only, on `next`, in worktrees as needed. Decisions we had not aligned on go in the list below. Reviews should come from another model where possible, such as Astra or Neon.

**Still not allowed:** pushing, publishing, deploying, releasing, changing global settings, buying credits, touching `main`, or letting anything run on the Claude plan without Drew's tap.

**Drew's answers:**

| Question | Answer | How the Lead applies it |
|---|---|---|
| May Orchard start real agents tonight on Drew's plans? | Yes, to test itself, without risking a ban. Use different tools for different tests. | Small real runs with Codex and Antigravity, whose rules allow a local tool to run them. Orchard does not start Claude Code tonight, because Anthropic's rule on that is unclear. |
| May open-source packages be downloaded? | Yes, only what is needed, no licensing trouble | Permissive licenses only (MIT, Apache-2.0, BSD, ISC and similar). Each is listed below. |
| Should the UI open only on this Mac? | Yes. iPhone is low priority. | Local only |
| What comes first? | All we talked about: contracts, UI, daemon, MCP, plugins, extensions, project Lead. A question goes to the Lead before the human. | The Lead moved into the MVP |

## Where things are

| Branch | What | State |
|---|---|---|
| `main` | Untouched since before this work | On GitHub |
| `next` | Everything. Review this one. | All checks pass: 515 Rust tests, 324 browser tests, 2 of the page against the real Host |
| `slice-1/*` | Nine stacked branches, one small PR each | Done and reviewed. All in `next`. |

**Try it:** follow [README](../README.md#try-it). The demo needs no account.

**May you use it on your own repository?** Yes, for small tasks that you watch. Read [the first tasks](first-tasks/README.md) for a good start. Not on repositories you do not trust.

## Done

| Part | Second model | Result |
|---|---|---|
| Slice 1 | Neon, later Astra | [Findings fixed](reviews/slice-1.md) |
| Packs, workflows, extensions | Neon | [11 findings fixed](reviews/mvp.md#packs-and-extensions-by-neon-at-ff19bd7). Fable read the fixes. |
| Runner and agent adapters | Neon | [17 findings fixed](reviews/mvp.md#runner-by-neon-gemini-4-neon-high-at-16f2432) |
| Web client | Astra | [All findings fixed](reviews/mvp.md#web-client-by-astra-gpt-63-astra-high-at-7aface0) |
| Store and core | Astra | [Six blockers fixed](reviews/mvp.md#store-and-core-by-astra-gpt-63-astra-high-at-3fb856f) |
| Host and the join | Astra (access), then both on the whole | [Decision 005](decisions/005-join.md) |
| Two real runs: Codex worker, Antigravity Lead and verifier | | [The first](reviews/first-real-run.md) found a real bug. In [the second](reviews/second-real-run.md) Orchard repaired itself. |
| Final council on the joined program | Neon and Astra | Both said no to real use: [12 must-fix findings](reviews/mvp.md#final-council-on-the-joined-program-at-a86d3fa) |
| Fix round, merged at `2ad142e` | Neon, Astra and Fable | All 12 fixed, then rechecked below. One smaller item is open: the Unix socket for workers. |

## The recheck of `2ad142e`, and what followed

| Reviewer | Verdict | State |
|---|---|---|
| Neon | [Security is good enough for your own trusted repositories](reviews/mvp.md#security-by-neon-gemini-4-neon-high-at-2ad142e), not for untrusted ones | Six smaller findings fixed |
| Astra | [Still hold](reviews/mvp.md#recheck-after-the-fix-round-at-2ad142e): three must-fix items | Fixed |
| Fable | [Packs hold, gaps in what workers are told](reviews/mvp.md#packs-readiness-and-takeover-by-fable-claude-fable-5-2-high) | Fixed |

**What followed, all of it on `next`:**

| What | Outcome |
|---|---|
| Neon's last look | [Fine for your own trusted repositories](reviews/mvp.md#security-of-the-newest-fixes-by-neon-gemini-4-neon-high), no must-fix |
| [Second real run](reviews/second-real-run.md) | Orchard repaired a bug of its own. Codex worked, Antigravity led and verified. |
| Orchard's own checks inside Orchard | One was red there. All seven documented checks pass now. |
| Astra's last look | [Ended without a verdict](reviews/mvp.md#last-look-at-4e66398), stopped by OpenAI's safety filter. The three problems it left are fixed. |
| Astra's final check | [Yes, for small, supervised tasks](reviews/mvp.md#final-check-of-what-an-owner-sees-at-9d11378). Its four findings are fixed. |
| Second look at those four fixes | Astra could not: OpenAI's usage limit was reached. [Neon did it](reviews/mvp.md#second-look-at-those-four-fixes-at-690456b): all four are closed, no must-fix. One of its findings is fixed, five smaller ones are open. |
| Astra's own second look | It came in after the limit had reset: [still yes](reviews/mvp.md#astras-own-second-look-at-690456b), all closed. One of its two smaller findings was fixed already, the other is now. |

**Fixed by the Lead since `2ad142e`:** the demo no longer stays half empty on a very busy computer, a branch named `orchard` in your repository no longer keeps the first phase from starting, closing the terminal window ends Orchard cleanly, and the page no longer says that a design is "not approved by" its author. No other model was asked about these four in particular.

**Nothing is running any more.** The trial data is deleted. The next step is yours: the decisions below, and the first task to approve.

If a builder has to continue: packs and texts are in "Wave 1 · packs, workflows and extensions", the Host and client thread is "Host · HTTP, sign-in, MCP bridge, then the join", the runner's is "Wave 1 · runner: worktrees, processes and agent adapters".

**Interruptions:** some hours were lost. No work was.

**A mistake of the Lead:** at 11:41 a mistyped `pkill` sent a stop signal to every process of Drew's with a "1" in its command line. The main apps stayed open. Helpers of some programs were stopped and restarted, and one builder was cut off and continued. Nothing was deleted. Since then the Lead stops processes only by a number noted at their start.

[First tasks](first-tasks/README.md) for Orchard's own project are written and wait for Drew's approval. They are also good real runs.

## Reading order

Suggested by Fable for a person who takes over the branch:

1. [README](../README.md#try-it), then the [first tasks](first-tasks/README.md)
2. [MVP plan](proposals/mvp/README.md), then decisions [005](decisions/005-join.md) and [003](decisions/003-dispatch.md)
3. [Reviews](reviews/mvp.md) and the [first real run](reviews/first-real-run.md)
4. `crates/host/src/desk.rs`, everything an owner and a run can do, and `tools.rs`
5. What agents are told: `packs/orchard/skills`, `packs/engineering/workflows`, `brief.rs`
6. `crates/core`: `phase.rs`, `question.rs`, `lead.rs`, `document.rs`
7. `crates/store/src/schema.sql`, then `results.rs`, `requests.rs`, `leads.rs`, `workers.rs`
8. `crates/host/src/orchard`: `mod.rs`, `runs.rs`, `worker.rs`, `owner.rs`, `checks.rs`, `repair.rs`
9. [Runner notes](../crates/runner/README.md), then `git/`, `sandbox.rs`, `leash.rs` and the adapters
10. [Journeys](../journeys/README.md): `seven-steps`, `killed-host`, `what-is-told`

Leave for later: Initiative C, slice 1, the engineering pack's reviews, and code that waits for a connector (`stack.rs`, `comments.rs`, parts of `actions.rs` and `events.rs`, stack-watch).

## Packages added

Each has a permissive license. In the whole dependency tree, every package offers MIT, Apache-2.0, BSD, Zlib or Unicode terms.

- **Rust:** axum, hyper, hyper-util, http-body-util, tokio (MIT). futures-util, getrandom, hmac, serde, serde_json, sha2, sqlx, tempfile, signal-hook, rustix (MIT or Apache-2.0). Only in the Host's tests: ts-rs (MIT), which writes the page's types.
- **Web:** react, react-dom, @base-ui/react, cn (MIT), class-variance-authority (Apache-2.0). For building and testing: vite, tailwindcss, @tailwindcss/oxide, @playwright/test, typescript, and the types packages (MIT, except Playwright and TypeScript with Apache-2.0).

## Drew's answers on 2026-12-22

Built so far: pnpm, and the reminder to read the brief again after a summary.

- **Decision 1: yes, and without the limit of 10.** The Lead judges when to pass a question or a struggling worker up.
- **Decision 2: the Lead should handle small edits.** The unreliable comparison has to be solved first.
- **The first task is fine, but the UI comes first.** Drew finds it not good enough and wants more mocks, with Codex, Claude, T3 Code and Chrome as inspiration. They may change the contracts.
- **Linux.** Orchard [builds there](reviews/containers.md#orchard-on-linux). The rest is open.
- **Agents on an API key count as much as those on a plan.**
- **Accounts through a gateway** are missing: the adapters leave out the owner's tool settings and pass no such variables. It needs an account type that names the gateway and how to get its token.
- **The [third UI mock](proposals/ui/README.md) answers Drew's comments on the second,** which was a good first start.
- **A Claude Lead that Drew started may start any workers,** also Claude. A project or initiative limits how many tasks run at once.
- **pnpm, not npm.** It was pinned at first, removed while there was no JavaScript package, and is back now.
- **The backlog is in [GitHub issues](https://github.com/DrewRomanyk/Orchard/issues).** The repository is private and stays so until Drew says otherwise. `main` and `next` are pushed.
- **Packages Drew allowed:** shadcn/ui, `@pierre/diffs`, `ts-rs` and `dist`. Others are fine if they are well kept and save us code. TanStack Router was allowed and tried, but our own small router needs less code ([pull request 41](https://github.com/DrewRomanyk/Orchard/pull/41)).
- **Decision 3: interrupt, do not stop.** A worker should get the new design and go on. [Issue 5](https://github.com/DrewRomanyk/Orchard/issues/5).
- **Decision 5: a question should not end a run** while other work is left. [Issue 6](https://github.com/DrewRomanyk/Orchard/issues/6).
- **Decision 6: fine for now,** and to be figured out, with the Lead looking for the cause. [Issue 11](https://github.com/DrewRomanyk/Orchard/issues/11).
- **Decision 7: containers are [compared](reviews/containers.md).** Podman on Mac and Linux it is. [Issue 24](https://github.com/DrewRomanyk/Orchard/issues/24) builds it.
- **Omnigent** can run agents on machines that keep no data. Its threads can be read and written from a phone.
- **Who runs agents: agreed,** a [contract with replaceable plugins](decisions/006-who-runs-agents.md). No more work on the built-in runner except to move it behind that contract.
- **No CI on GitHub.** Agents check their own change, one runner checks `main` afterwards, and a release is a tag on a commit that passed. See [decision 007](decisions/007-checks-and-releases.md).
- **The contract is for every harness:** Omnigent, T3 Code, and our own runner for people who use no other system.
- **The [third mock](proposals/ui/README.md) is good enough to start building.** Drew's comments on it go into a fourth.
- **The Lead leads and delegates,** following the engineering pack: one brief for each builder, heavy test suites one at a time (`lockf -k ~/.cache/orchard/heavy.lock <command>`), each in a worktree with a pull request into `next`, and a different model for the review. The Lead merges into `next`. `main` waits for Drew.
- **The owner completes an initiative** with a tap, after the Lead compared the result with the goal. Not while something is open: a warning names each open task, and confirming it drops them and stops their workers.
- **Waiting is for a point, not for a whole task.** Building waits until the other task is merged, designing waits for nothing, and the Lead can plan it differently. See [issue 12](https://github.com/DrewRomanyk/Orchard/issues/12).
- **The first Linux system is Ubuntu 24.04.5 with git 2.54.** So Orchard may refuse git older than 2.43.
- **An initiative asks by itself whether it is complete only once nothing is open.** It belongs to one project. Its tasks may wait for tasks elsewhere.
- **A new task is a prompt to the Lead.** The Lead asks, then proposes a plan with what it changes for other tasks. The task exists after Drew accepts.
- **The Lead may propose one change to many tasks,** also dropping some. One tap accepts exactly the list shown. There is no standing permission.
- **From the phone Drew talks, asks what waits, and may decide** in a thread that Orchard did not start, over a connection of its own. There Drew can make every decision that the page offers, but change no settings. Leads and workers can never decide ([issue 47](https://github.com/DrewRomanyk/Orchard/issues/47)).
- **Good defaults, and everything about the way of working can be changed.** Workflows, documents and phases come from packs. The safety rules do not.
- **One document for a task** holds the design, the build steps and the rollout ([issue 10](https://github.com/DrewRomanyk/Orchard/issues/10)). The rollout names metrics, what healthy means and when to stop, or why none are needed. What the Lead suggests for the list of tasks is a "proposal", not a "plan". A list is accepted as a whole; to change a row, Drew tells the Lead.
- **A workflow in the project settings is a template.** One of them is the default. A task gets a copy that the Lead fits to it, and the proposal says what differs and why. Changing a template changes no existing task.
- **Verify stays.** The Lead can choose how a task is verified, but not leave it out. Proposed, not yet confirmed: only Drew can take it out, and the result then says that nobody checked it.
- **Every task has a design, and Rollout is a stage only where it is needed.** A small task has a few lines, accepted together with its proposal. A flag is optional. With one, or with any other release in steps, the task gets the stage Rollout after Review and merging.
- **The design holds the whole schedule of a rollout:** steps, metrics, how long to watch at each step, when to stop, and when the flag and the old code are removed. Approving it lets Orchard go through exactly these steps by itself while the metrics are healthy. A worker or a Lead never moves a flag. Nothing of this is built, and until Orchard can read the metrics and set the flag, it asks Drew at each step. See [issue 10](https://github.com/DrewRomanyk/Orchard/issues/10).
- **An interrupted worker keeps its place** and asks after 30 minutes, or sooner if another task needs the place.
- **Allowing something once covers exactly the command shown.**
- **Questions that a tool asks by itself go to the Lead first too,** where the runner can carry them. Permissions stay with the owner.
- **Decisions 2 to 7 below:** Drew agrees with the answers of 2026-12-22. The list shows what the code does until the issues are built.

## Decisions for Drew

1. **A question may start the Lead by itself** on Codex or Antigravity once you turn a Lead on for a project, for up to 10 questions without an action from you. Its runs are not reviewed one by one. It writes only its notes, but it can read a copy of the project. On Antigravity its web search is blocked now. The proposal is in [decision 003](decisions/003-dispatch.md#a-question-may-start-the-project-lead). Claude never. This is a new exception to decision 003, based on your answer that questions go to the Lead first. Say so if you want a tap for that too.
2. **The Lead cannot pass small design edits yet.** Every change to an approved design still comes to you, until that rule has its own review.
3. **A new approval stops running workers** and makes undecided results outdated. The accepted design did not say this.
4. **Accepting a result adds a branch to your repository**, `orchard/<task>-<phase>`, and touches nothing else. You merge it yourself.
5. **A worker's question ends its run.** Continuing takes a tap, because an answer must never start work.
6. **No automatic revive of a worker in the MVP**, not even once. You had agreed to one on ChatGPT and Google plans. The store could not yet prove who had started the failed worker, so for tonight every restart is your tap. The rule stays in the design.
7. **Orchard's own checks inside Orchard leave out 29 test files**, because a check runs in a sandbox and those need to start one, open a port, lock files or see other processes. [First tasks](first-tasks/README.md#orchards-own-checks-inside-orchard) names each with its reason. Run `scripts/check.mjs` yourself before you merge anything.

## Known limits

- **Claude Code has never run through Orchard.** Its limits come from its documentation only.
- Data of an older version does not open. Start with a new data folder.
- A local program that takes Orchard's port while the Host restarts could see one run's token and what that worker sends.
- **Do not use it on repositories you do not trust.** Agents run with your sign-in, and workers and checks can read your shared package caches.
- Only used on macOS 27 with Apple silicon and Chrome. On Linux only tests ran, all on ARM.
- Before any outside connector such as GitHub: revision and connection names must be checked more strictly, because a worker sees them.
- The comparison of design sections only informs. It missed reordered sections and headings inside comments, so it must be rewritten and reviewed before a Lead may pass small edits.
- If the Host dies right after it added a branch, and you reopen that phase before the restarted Host has written it down, the page later says that Orchard did not put that branch there. Nothing is lost, and the other name works.
- The model behind a real worker is always shown as "Unknown".
- If your base branch cannot be read, the page does not say why.
- Starting a second Orchard by mistake takes five seconds to be refused.
- See also [slice 1](proposals/initiative-c/slice-1.md) and the [MVP limits](proposals/mvp/README.md#limits).
