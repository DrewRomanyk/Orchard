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
| Go on after the client, the server or the machine's service restarts | Works for a session at rest. During work: see the second trial. |
| Tell how it ended | **Not from the status alone.** Waiting for a permission looks like resting. A killed agent and a wrong model name carry the same error code. |
| Leave out the owner's tools for one session | **Did not work** with the three switches we tried. Turning them on is the default. |
| Usage, model and context | Reported. Cost was empty. |
| Signing in to a shared server from a program, Linux, Orchard's real tools | Not tried |

T3 Code was tried a day later, see [below](#what-the-t3-code-trial-showed).

Omnigent is also offered as a managed service, and a guide for running it yourself keeps the state in a hosted database. Such a gateway takes API keys, not personal subscriptions.

## What the second trial showed

On the same day Astra tried the open questions on a Mac with the same release, again only with Codex and stand-ins. Omnigent runs Codex in two ways, and they differ a lot: `codex` through the SDK and `codex-native`.

| Question | Result |
|---|---|
| Questions and permissions of Codex | **Native: they come through, and `codex_method` tells them apart.** A question that blocks survived a restart of the server. One that does not block vanishes when the turn ends, and a late answer gets the same "accepted" as a good one. **SDK: a question is plain text, and permissions are off.** |
| Close a session for good | **No.** After a stop and after archiving, a message that was on its way still started work. After deleting, none did. But a command whose Codex had been killed ran on after the session was deleted, when Omnigent had nothing left to show. |
| Tools for one agent only | **No.** A second session used the same uploaded agent and its tool. |
| Leave out the owner's setup | With a home folder of its own, the global tools, skills and instructions we planted stayed out. Those in the project came in. |
| Restart during work | Client and server: the work went on, once. The service on the machine: the command ended, but its result was lost and the status stayed "running". |
| Prepare without starting anything | **Native: no.** Creating the session already started Codex, without a message. |
| Change the model | Native: works. **SDK: two turns that asked for one model were recorded by Codex as another.** Changed effort: not confirmed. |
| The route for messages | Omnigent's own Python client uses the same undocumented one. |

**So Omnigent stays a trial.** With the way we used it, a stop could say "nothing is left" while a command still runs, and one agent could use the tools of another.

**An idea that is not tried:** Orchard starts a small Omnigent of its own for each run, with a home folder of its own, inside the same guard and sandbox as the built-in runner. Then only that run can reach its tools, and ending the guard ends everything on Linux. It does not help where a shared Omnigent has to be used.

## What the T3 Code trial showed

On 2026-12-22 and 23 Claude Opus 5.6 tried T3 Code 0.1.17 on a Mac. Restarts, crashes and most stops ran in a second copy with its own data, with a stand-in agent that uses no model. Tools, folder, permission and stop were repeated with Antigravity in the owner's copy. Codex and Claude were not started.

| Question | Result |
|---|---|
| Reach it from a program | Over MCP at `/mcp`, after one OAuth sign-in that the owner approves. It lasts 30 days, has five levels and can be taken back, which worked at once. **No level is limited to one project:** each sees all threads. A token from `t3 auth session issue` is refused there. |
| Orchard's folder | A thread works in exactly the folder of its project. **Orchard's folder is a repository of its own, so each run needs a project.** T3 takes another folder only if it is a Git worktree of the project. It makes no worktree or branch, but hidden checkpoint commits under `refs/t3`. Deleting the project removes it and its threads from the list and leaves the folder. |
| Tools for one thread only | **Not by itself, but a launcher can do it.** T3 gives tools to a project, and a second thread there got them too. But each agent has `T3CODE_THREAD_ID` in its environment. A launcher that compares it gave the tools to the run's thread and to no other, also with Antigravity. |
| Prepare without starting | Works. A thread without a message starts no process. |
| Start once | Works with the same `clientRequestId`: five processes at once, a plugin killed before the answer, and a restart of T3 led to one start. **The key belongs to the sign-in.** After a new sign-in the same key started a second agent. So the plugin starts in two steps and notes the thread in between. Another message under the same key is dropped without a word. |
| Tell how it ended | Completed, failed, stopped and cut off by a restart differ. A wrong model is refused at the start. Waiting shows as `running` with a count of open requests. |
| Questions and permissions | Told apart. A question waited eight hours and was then answered over MCP, once. **A permission can only be decided in the app.** |
| Stop | The agent and its foreground command end. **A command that detached itself lives on,** also after archiving, and with the stand-in after a forced stop and deleting the project. |
| Never start again | An archived thread refused every late message and did not come back after a restart. **By default T3 continues running threads after a restart.** With `continueThreadsAfterServerUpdate` off for the project it did not. MCP cannot change that setting. |

**So a plugin can be built, with limits:** full access is needed at the sign-in and for the agent, and `stop` says `detached` on a Mac. T3 may continue a run that is not over, and the plugin archives the thread before it says `over`. So the owner's setting can stay on. The launcher protects against mix-ups, not against an agent that wants in: with full access it can read files and T3's list of threads. T3 also gives every agent its own tools, which can start more threads.

**Claude through T3 starts only with a tap of the owner.** Drew decided this on 2026-12-23. Starting a task or a Lead is the approval, so the page says plainly that the tap starts an agent, with which account and which way: "Start with Claude, through T3 Code". In the first version each run through a plugin starts with a tap. Later [003](003-dispatch.md) counts here too: a Lead that the owner started may start workers, also Claude. A message from outside, a restart after a failure or a task that has become ready never does.

Why it was a question: T3 [says](https://t3.codes/docs/faq) that it stays within the terms of Claude Code. Anthropic [does not permit](https://code.claude.com/docs/en/legal-and-compliance) third-party developers to route requests through plan credentials on behalf of their users, and does not prevent a user from signing in to the unmodified Claude Code. Its limits assume "ordinary, individual usage". Neither page says whether a program of the owner's own may start such threads.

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

A final stop and tools for one agent only, both shown to hold. Then a Linux run, Orchard's real tools with a token that ends with the run, and signing in to a shared server. The plugin uses `codex-native`, never the SDK way, and names the exact Omnigent version it was tested with. Until then the built-in runner stays the default.
