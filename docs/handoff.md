# Where Orchard stands

At `9fdb5deb`, December 25, 2026. What was decided on the way is in [decided for the owner](decided-for-the-owner.md). Older handoffs are in git, last at the same commit.

**The limits that hold:** the repository is private. Changes go into `next` by pull request, and `main` waits for the owner. Nothing is released, deployed or bought, and no global setting changes. Orchard starts nothing on a Claude plan without the owner's own tap or an approval for exactly that work.

## Start

- **Look at it:** the demo in the [README](../README.md#try-it) needs no account.
- **Work with it:** [on a project of yours](../README.md#use-it-on-a-project-of-yours), [on Linux](start-on-linux.md), or [paid by use](pay-by-use.md).
- **On the owner's Mac:** `~/.cache/orchard/first-run/START.md` leads through the first working day with T3 Code. Build `b3055209` is in use. The newer `f7ccfa61` waits beside it for `update`, which copies the data first. `back` undoes it.
- **Build it further:** [AGENTS.md](../AGENTS.md), then [the first tasks](first-tasks/README.md).

## What runs

| Part | State |
|---|---|
| A task from the design to the merge | Works with real agents: Codex and Antigravity built in, and Codex through a second T3 Code. Orchard opened and repaired pull requests of its own. |
| Who decides, pausing, initiatives, waits, lists of the Lead | Built, with their pages. Until the owner chooses otherwise, every result comes to them. |
| Reviewing a stranger's pull request, connected tools, threads | Built. A review is copied by hand, nothing is sent. |
| Paid by use | Works with the real tools against a stand-in gateway. A run is held to its gateway on Linux only. |
| What a worker shows, and "Try it" | Pictures, videos, tables, charts, texts and pages with a result ([019](decisions/019-proof.md)). "Try it" on a Mac and on Linux |
| Closed rooms and Omnigent | Linux only. One small run with a real model worked. |
| A flag that opens by itself | By the steps that the owner approved with the design, and off when a number turns bad ([020](decisions/020-rollout.md)). So far only with files as the flag and its numbers. |
| "Always needs a person" | For the space, a project or an initiative, by action. Whatever was allowed before then waits for a tap ([021](decisions/021-needs-a-person.md)). |
| Upgrades | The data has number 45. There is a copy before each upgrade, and `orchard go-back`. |
| Checks | The whole check at `931b987c` on Linux: 3,313 passed, none failed. The Mac ran its part. |

## Not proven

- Claude Code, built in or through T3 Code, and Antigravity on Linux
- A real gateway, a real company proxy, a shared Omnigent
- The owner's own T3 Code and data with a newer build
- Any real agent at work on Linux with a built-in tool ([420](https://github.com/DrewRomanyk/Orchard/issues/420))

## Known limits

- **Only for repositories you trust.** Agents run with your sign-in, and workers and checks can read your shared package caches.
- Names of revisions and connections have to be checked more strictly, because a worker sees them ([26](https://github.com/DrewRomanyk/Orchard/issues/26) has this and the other small findings).
- The comparison of design sections only informs. It misses reordered sections, so it must be rewritten before a Lead may pass small edits ([10](https://github.com/DrewRomanyk/Orchard/issues/10)).
- Whoever may write to a run in Omnigent can get past the agent's sandbox ([426](https://github.com/DrewRomanyk/Orchard/issues/426)). It needs an account of its own there.
- Through T3 Code and Antigravity, builds before `f7ccfa61` can lose the middle of a design above about 10,000 characters.
- Orchard does not count what an account costs that is paid by use.

## Open questions for the owner

None holds up the work.

| Question | What the Lead would do |
|---|---|
| May Ubuntu's settings change on the machine with Orchard? Accounts paid by use and closed rooms need [two lines in system files](start-on-linux.md#one-sandbox-inside-another), which open parts of the kernel to every program there. | Yes, if only the owner uses it |
| After each run through T3 Code the owner reads the log to its end and ticks a box. May that be easier after a run that ended in order? | Leave it |
| Which shared Omnigent is meant, may a run's history lie there, and can Orchard get an account of its own? | |
| May Orchard accept a phase by itself if every check passed and no gap is named? | Yes, off until set for one phase, never for a review or the last phase |
| May a Lead that runs on the Claude plan accept results, or be started for one if you agreed with the task? | Yes to the first |
| Are the [six choices](decisions/016-review-of-others.md#choices-for-drew-to-confirm) for reviews right? Is copying the text enough, and may it end with a sentence that a model wrote it? | Yes to all |
| May a repair start without a tap after a "no" of the Lead? | No answer needed until somebody misses it |
| A thread's answer is only bold in the list, without a notification. Enough? | Yes |
| One commit under your name for each pull request? | Yes, see 35 and 36 |
| How may agents work on machines that can vanish? | See [decision 013](decisions/013-far-workers.md#open-for-drew) |
| What should an installed Orchard do first? | An installable page and notifications are there |

## Reading order

1. `crates/host/src/desk.rs`, everything that an owner and a run can do, and `tools.rs`
2. What agents are told: `packs/orchard/skills`, `packs/engineering/workflows`, `brief.rs`
3. `crates/core`, then `schema.sql`, `host.sql` and `results.rs` of the store
4. `crates/host/src/orchard`: `mod.rs`, `runs.rs`, `owner.rs`, `repair.rs`
5. The [runner's notes](../crates/runner/README.md) and the [journeys](../journeys/README.md): `seven-steps`, `killed-host`, `what-is-told`
