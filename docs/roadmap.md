# Orchard’s roadmap

Orchard should be able to run its own development while you are away from your desk. Only one Host decides what may happen. Each approval applies to exactly what you saw.

This is the plan agreed on December 29, 2026. See [where Orchard stands](handoff.md) for what works today. The labels below give the current order where an older issue says otherwise.

## [Version 6](https://github.com/Zulbi-Labs/Orchard/labels/v6) · Take one task from design to merge

Give Orchard one task with one change. From the approved design through review and merge, Orchard carries out each step without manual handoffs. It stops for decisions that need your approval. Test a full review loop, check the change against the design and [prove the built-in runner on a real task](https://github.com/Zulbi-Labs/Orchard/issues/228) with your approval for that exact work. Only Orchard starts agents. A plugin cannot start one.

## [Version 6.1](https://github.com/Zulbi-Labs/Orchard/labels/v6.1) · Take several changes through one task

One task can cover several pull requests. Orchard follows the rollout you approved. It can open a flag once the changes it needs are merged and live, then clean it up afterward. You can save your own copy of a workflow without changing approved tasks, and grant one task only the actions it needs on an external artifact.

## [Version 7](https://github.com/Zulbi-Labs/Orchard/labels/v7) · Get back to a working state

Go back after a bad update or restore a backup on another disk. Both paths use the same kind of verified copy. One manual backup command waits for a quiet moment to copy saved work. See what the copy includes and which build can use it. Projects and threads come back paused. On a replacement, confirm once that the old installation is off for good. Resume one project at a time.

## [Version 8](https://github.com/Zulbi-Labs/Orchard/labels/v8) · Decide from a phone

Keep Orchard running on one always-on Linux computer. Use its page from the iPhone Home Screen over Tailscale. Pair the phone with a single-use code and revoke its access if lost. Read a thread, ask a question and confirm a decision. Choose at the computer whether the phone can merge and whether each merge requires a fresh device check. Optional alerts contain no names or work details. If the connection drops, find out whether the decision went through. A message in a thread grants no permission.

## [Version 9](https://github.com/Zulbi-Labs/Orchard/labels/v9) · Use a second computer

A worker on a second computer calls the same Host to run a check or build a change. See which machine has the work. If it disappears, keep saved work and confirm that the old run ended before starting another. The phone still talks to just one Host.

## [Later](https://github.com/Zulbi-Labs/Orchard/labels/later)

- Use Orchard for [a week of its own development](https://github.com/Zulbi-Labs/Orchard/issues/233) once decisions work from the phone.
- Build [an app for iPhone](https://github.com/Zulbi-Labs/Orchard/issues/520) after using the version 8 page on a real iPhone. Let the gaps found in daily use guide the choice between a thin native shell around the same pages and React Native.
- Add a native Mac app, import from other tools, track costs and enforce budgets.
- Extend workflows, agent choices and private bundles. Support changes, checks and flags in other systems.
- Add machines on demand. Begin hosting with a self-hosted core and PostgreSQL. A versioned API and shared projects follow.

[Upkeep](https://github.com/Zulbi-Labs/Orchard/labels/upkeep) covers tests, checks and tidying up. It belongs to no version. Features come first. At most one of four active changes goes to upkeep. Every change still needs its checks and review.

## Decisions that hold throughout

- A Lead alone never starts work on a subscription that requires your approval. [One approval can name several tasks](decisions/003-dispatch.md#a-lead-may-start-workers) if it names the plan for each.
- The Host stays awake. A worker can call it over a private network without requiring SSH.
- A message from outside only prompts Orchard to check the source. The message itself proves nothing.
