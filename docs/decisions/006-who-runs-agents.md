# 006 · Who runs agents

**Proposed on 2026-12-22 by the Lead. Waits for Drew.** Tracked in [issue 1](https://github.com/DrewRomanyk/Orchard/issues/1).

## Why this comes up

Orchard starts agents itself today, from nothing but the tools installed on a Mac. That passes by the owner's own tools and settings, does not run on Linux, and a worker cannot be spoken to while it works. T3 Code and Omnigent already solve most of this.

## Proposal

**Orchard decides what to work on and whether it is done. Something proven runs the agents.**

| Orchard keeps | The runner keeps |
|---|---|
| Projects, initiatives, tasks and what waits for what | The agent's process and its conversation |
| Designs, approvals, questions and decisions | Sign-ins, gateways, the owner's tools and settings |
| Saved work, checks and evidence | The machine and the sandbox around the agent |
| Who may start what, limits and budgets | Messages and interruptions during a run |

One contract, three adapters: **Omnigent**, **T3 Code**, and the present runner as the simple one for a computer that has neither. Orchard shows the thread and lets the owner write in it. The runner owns it, and it can be opened there too.

Checks stay with Orchard. A runner that says "finished" never proves a result.

## What we know, from documentation only

| | Omnigent | T3 Code |
|---|---|---|
| Licence | Apache 2.0 | MIT |
| State | Alpha, releases often, API without a promise to stay stable | No promise for outside use either |
| Start, follow, message, interrupt | HTTP API with an event stream | MCP endpoint, events and the `t3 thread` command |
| Linux | Yes, also on machines that are thrown away | Yes, without a screen |
| Orchard's tools for one session | Yes, MCP servers per session | Not confirmed |
| Accounts | API key, gateway or subscription | The sign-ins of the installed tools |
| A program signing in | Only a proxy header or a browser session is described | OAuth, for up to 30 days |

Omnigent is also offered as a managed service, and a guide for running it yourself keeps the state in a hosted database. Such a gateway takes API keys, not personal subscriptions.

## Risks

- Omnigent has projects, an inbox and schedules of its own. Two places could then claim to know the state of a task. Orchard must stay the only one, and must treat the runner's status as a report.
- Restarts and waits need one owner for each run, as [decision 001](001-boundaries.md) says. Orchard is that owner.
- With the owner's own setup, a worker has the owner's tools, including ones that send data. That is the owner's choice for each project, and the page shows it.

## What would prove this wrong

The [trial](https://github.com/DrewRomanyk/Orchard/issues/2) fails if a session cannot get Orchard's tools, cannot be found again after a restart, or cannot be started by a program without borrowing a browser session. Until it ran, no more work goes into the built-in runner.
