# 006 · Who runs agents

**Accepted by Drew on 2026-12-22,** as a contract with replaceable plugins. An alpha such as Omnigent is fine behind it, because only its plugin has to follow a change. The contract itself waits for the trial. Tracked in [issue 1](https://github.com/DrewRomanyk/Orchard/issues/1).

## Why this comes up

Orchard starts agents itself today, from nothing but the tools installed on a Mac. That passes by the owner's own tools and settings, does not run on Linux, and a worker cannot be spoken to while it works. T3 Code and Omnigent already solve most of this.

## Decision

**Orchard decides what to work on and whether it is done. Something proven runs the agents.**

| Orchard keeps | The runner keeps |
|---|---|
| Projects, initiatives, tasks and what waits for what | The agent's process and its conversation |
| Designs, approvals, questions and decisions | Sign-ins, gateways, the owner's tools and settings |
| Saved work, checks and evidence | The machine and the sandbox around the agent |
| Who may start what, limits and budgets | Messages and interruptions during a run |

One contract, three plugins: **Omnigent**, **T3 Code**, and the present runner as the simple one for a computer that has neither. Orchard shows the thread and lets the owner write in it. The runner owns it, and it can be opened there too.

Checks stay with Orchard. A runner that says "finished" never proves a result.

## What the trial showed

On 2026-12-22 GPT-6.3 Astra ran Omnigent 0.27.0 on a Mac, with Codex, throwaway files and a stand-in for Orchard's tools.

| Question | Result |
|---|---|
| Start a session from a program, with a folder, model and first message | Works. The first message goes through a route that is missing from the published description of the API. |
| Give one session Orchard's tools, with a token | Works, all four were called. **A token inside the uploaded agent can be downloaded again,** so a small launcher on the machine has to add it. |
| Send a message during the work, and interrupt | Works, without starting over. The same undocumented route. |
| Reconnect to the events | Works, but **missed events are not sent again**. Orchard has to compare with the stored history. |
| Go on after the client, the server or the machine's service restarts | Works for a session at rest. During work: not tried. |
| Tell how it ended | **Not from the status alone.** Waiting for a permission looks like resting. A killed agent and a wrong model name carry the same error code. |
| Leave out the owner's tools for one session | **Did not work** with the three switches we tried. Turning them on is the default. |
| Usage, model and context | Reported. Cost was empty. |
| Signing in to a shared server from a program, Linux, Orchard's real tools | Not tried |

T3 Code was only read, not tried. It offers threads, messages and interruption over MCP. Whether one thread can get Orchard's own tools is not confirmed.

Omnigent is also offered as a managed service, and a guide for running it yourself keeps the state in a hosted database. Such a gateway takes API keys, not personal subscriptions.

## The contract, first sketch

Worked out in [decision 008](008-runner-contract.md), which is proposed and differs in places.

One Orchard run has at most one admitted worker. Only a call to Orchard's own tools changes the state of a task, never what a runner says.

1. **Describe** what the runner can do. A missing required ability is refused before the start.
2. **Start or find** a run by Orchard's own number, so that a lost reply never starts a second worker.
3. **Look and follow**: a full picture, events after it, and a clear sign when some are missing.
4. **Send, or decide a permission.** The answer says steered, queued, declined, not supported or unknown.
5. **Stop, and say what is known.** Completed, interrupted, failed and unknown differ, and lost contact is not an ended process.

What a runner cannot tell is shown as unknown: usage, the model that answered, effort, agents and commands inside it.

## Risks

- Omnigent has projects, an inbox and schedules of its own. Two places could then claim to know the state of a task. Orchard must stay the only one, and must treat the runner's status as a report.
- Restarts and waits need one owner for each run, as [decision 001](001-boundaries.md) says. Orchard is that owner.
- With the owner's own setup, a worker has the owner's tools, including ones that send data. That is the owner's choice for each project, and the page shows it.

## Before Omnigent is used for real work

A Linux run, Orchard's real tools with a token that ends with the run, a restart during work, and signing in to a shared server. The plugin names the exact Omnigent version it was tested with, because it needs a route that Omnigent does not document. Until then the built-in runner stays the default.
