# Where Orchard stands

As of December 29, 2026, in the middle of version 6. For whoever goes on here next, a person or an agent. If this page and the code differ, the code is right: repair the page in the same change. The [page before it](handoff-2026-12-25.md) is history.

**Orchard lets agents work on tasks whose design a person approved.** It runs on your own computer, starts the agent tools that you have, tests what they make, and asks you where a decision is yours. It is used to build itself.

**The history was moved.** This repository begins its numbers at 1 again. `old-593` means number 593 of an archive, which not everybody can read. What matters of it stands in the documents here.

## Start

- **Look at it:** the demo in the [README](../README.md#try-it) needs no account. [On a project of yours](../README.md#use-it-on-a-project-of-yours), [on Linux](start-on-linux.md), or [paid by use](pay-by-use.md) comes after that.
- **Build it further:** [AGENTS.md](../AGENTS.md), then [when to run what](first-tasks/README.md#when-to-run-what). `main` is the only trunk.

## What works

| Part | State |
|---|---|
| A task from the design to an accepted branch | With real agents: Codex and Antigravity, and one small task with Claude Code. Orchard opened and repaired pull requests of its own. |
| A failed check | Goes back to its builder by itself, three times at most, if the owner approved that with the design |
| Who decides, initiatives, threads, reviews of a pull request of somebody else | Built, with their pages. A review is copied by hand, nothing is sent. |
| [Artifacts](decisions/018-artifacts.md): pull requests, deployments, flags, tickets, Slack threads | Built. Jira and Slack were only tried against stand-ins. |
| Paid by use | The real tools worked against a stand-in gateway. Only Linux holds a run to its gateway. |
| Running agents | [Orchard starts the tools itself](decisions/006-who-runs-agents.md). You can no longer attach a third-party service that runs agents. [Older runs](use-it.md#a-newer-orchard) keep their history and block replacement until their end is confirmed. |
| Updates | There is a copy before each upgrade, and `orchard go-back`. |

## New in version 6, and not walked through by a person

Agents reviewed and tested all of it, and an agent clicked through the older part in a demo. **The owner saw an earlier part on December 27, and what they asked for there is only partly built.**

- A new task is one prompt to the Lead, also for a new project
- Several conversations beside a page, as tabs, and starting fresh with a new Lead
- [One button](decisions/017-threads.md#words-to-an-agent-at-work) for your words while an agent works: they [steer it](decisions/008-runner-contract.md#how-orchard-steers) and it goes on with its work, they wait in the queue, or they [interrupt it](decisions/003-dispatch.md#the-owner-interrupts-an-agent) and the same agent goes on with them. What it does without another choice is a setting under "Agents and plans", and what no agent has read stands above the field. Antigravity can be neither steered nor interrupted. On Linux, you cannot steer an agent on an account paid by use.
- On Linux, two Claude Code runs can build with the same tools without writing into their installation folders. An empty `.claude` folder from an earlier run may remain there. Orchard leaves it alone.
- Several questions of an agent at once
- Another model for the Lead, a project's settings in groups, and choices on a task without a window in the middle
- The Lead's suggested tasks in the picture of what waits for what
- What happens when a plan reaches its limit, chosen for each account: ask, go on at the reset, or go on at once with a lighter model or a backup account. A Claude plan always asks.
- One small chip for a ticket, a pull request, a task or a thread that Orchard knows, with the same menu everywhere
- A deployment as an artifact that says which changes it contains
- [A flag that opens step by step](decisions/020-rollout.md) by the schedule in the design. An agent can read the logs before each step. Then the flag goes out of the code, and the owner deletes it. So far only with files as the flag, its numbers and its log.
- [Optional phases and steps](decisions/003-dispatch.md#optional-phases-and-steps): a workflow can mark a part that only some tasks need. The design recommends yes or no, and the owner switches each one on or off at the approval. No workflow that comes with Orchard marks one yet.
- "Always needs a person" for the space, a project or an initiative, by action. Whatever was allowed before then waits for a tap ([021](decisions/021-needs-a-person.md)).
- A hold on the merge of one change, in Orchard or as a label at the pull request. And nothing merges by itself that was not checked and reviewed as it is ([023](decisions/023-hold-a-merge.md)).

## Not proven

- Claude Code at real work. In [five short runs with Haiku](https://github.com/Zulbi-Labs/Orchard/issues/228#issuecomment-8203722234) on a Mac it answered as a Lead, built a small task with a question in between, and tried its sandbox. In [a sixth](https://github.com/Zulbi-Labs/Orchard/issues/557#issuecomment-8226282678) it got the owner's words while it worked. Its steps after Implement never ran, and neither did a plan at its limit.
- A built-in agent at real work on Linux, a real gateway, a real company proxy
- An older Orchard with real data, brought to version 6

## Known limits

- **Only for repositories you trust.** Agents run with your sign-in. Workers and checks can read the package caches that your projects share. The [runner's notes](../crates/runner/README.md#what-each-tools-sandbox-stops) have the rest.
- Orchard does not count what an account costs that is paid by use.
- After a crash a person starts the next run. After a usage limit too, unless the owner chose something else for that account.

## Open

The issues and pull requests have the work. For now only the owner and their agents open or answer them, and [CONTRIBUTING](../CONTRIBUTING.md) says why. The large pieces:

1. [One task, many changes](proposals/many-changes.md): a change opens as a draft by itself, several pull requests in one task, and one yes that also merges. The [first step](proposals/first-step.md) says which part is built.
2. Workflows that one can change on a page. Today the settings only show them.
3. A design made together with an agent, and reviewed by agents

**After version 6:** the [roadmap](roadmap.md) has the aim and the stages.

### Open questions for the owner

None holds up the work. Decisions [004](decisions/004-host-access.md), [008](decisions/008-runner-contract.md), [011](decisions/011-changing-checks.md), [012](decisions/012-who-decides.md#open-for-drew), [013](decisions/013-far-workers.md#open-for-drew), [014](decisions/014-publishing.md#questions-for-drew), [016](decisions/016-review-of-others.md#choices-for-drew-to-confirm) and [017](decisions/017-threads.md) have parts that the owner did not confirm yet. [Decided for the owner](decided-for-the-owner.md) lists what was picked meanwhile.

## How a change gets in

- **Each change merges alone,** after a review by somebody who did not write it and a green quick check of its last commit. Data, rights and whatever starts an agent need more. [Merge a change](first-tasks/README.md#merge-a-change) has the steps, and [decision 005](decisions/005-join.md#one-change-at-a-time) the reasons.
- **Where the checks run:** a computer of the owner checks `main` after a merge ([`check.yml`](../.github/workflows/check.yml)). It refuses every pull request, because a stranger's code must not run there. Computers of GitHub check those ([`github.yml`](../.github/workflows/github.yml)). A pull request from a fork never counts as checked. What needs a Mac is [started by hand](first-tasks/README.md#the-macs-part-at-github), and Macs of GitHub play it too ([`mac.yml`](../.github/workflows/mac.yml)).
- **The limits that hold:** nothing is released, deployed or bought without the owner, and no global setting changes. Orchard starts nothing on a Claude plan without the owner's tap or an approval for exactly that work.

## Reading order

1. `crates/host/src/desk.rs`, everything that an owner and a run can do, and `tools.rs`
2. What agents are told: `packs/orchard/skills`, `packs/engineering/workflows`, `crates/host/src/orchard/brief.rs`
3. `crates/core`, then `schema.sql`, `host.sql` and `results.rs` of the store
4. `crates/host/src/orchard`: `mod.rs`, `runs.rs`, `owner.rs`, `repair.rs`
5. The [runner's notes](../crates/runner/README.md) and the [journeys](../journeys/README.md): `seven-steps`, `killed-host`, `what-is-told`
