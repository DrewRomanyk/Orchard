# 006 · Who runs agents

> **Replaced on 2026-12-29:** the owner decided that [Orchard runs agents only by itself](https://github.com/DrewRomanyk/Orchard/issues/285). The plugins for T3 Code and Omnigent are gone, and the contract follows. This page keeps what the trials showed.

**Accepted by Drew on 2026-12-22,** as a contract with replaceable plugins, see issue old-1. An alpha such as Omnigent is fine behind it, because only its plugin has to follow a change.

**Orchard decides what to work on and whether it is done. Something proven runs the agents.** Starting tools by itself passes by the owner's own tools and settings, and a worker cannot be spoken to while it works. T3 Code and Omnigent already solve most of this.

| Orchard keeps | The runner keeps |
|---|---|
| Projects, initiatives, tasks and what waits for what | The agent's process and its conversation |
| Designs, approvals, questions and decisions | Sign-ins, gateways, the owner's tools and settings |
| Saved work, checks and evidence | The machine and the sandbox around the agent |
| Who may start what, limits and budgets | Messages and interruptions during a run |

One contract, three plugins: Omnigent, T3 Code, and the present runner for a computer that has neither. [Decision 008](008-runner-contract.md) has the contract. Checks stay with Orchard, and a runner that says "finished" never proves a result.

## What the trial showed

Omnigent 0.27.0 on a Mac on 2026-12-22, with Codex, throwaway files and stand-ins, in two trials.

- **Works:** starting a session from a program, a message during the work, reconnecting, and going on after a restart of the client or server. After one of the machine's service during work, the result was lost and the status stayed "running". The route for messages is not documented, but Omnigent's own client uses it. Missed events are not sent again, so Orchard compares with the stored history.
- **It cannot close a session for good.** After a stop and after archiving, a message on its way still started work. After deleting, a command whose Codex had been killed ran on.
- **Tools for one agent only: no.** A second session used the same uploaded agent and its tool. A token inside that agent can be downloaded again, so a launcher on the machine has to add it.
- **The status alone does not say how it ended.** Waiting for a permission looks like resting.
- **The owner's setup** stays out only with a home folder of its own.
- **`codex-native` tells questions from permissions. The SDK way does not,** has permissions off, and recorded another model than the one asked for. With `codex-native`, creating the session already starts Codex.

## What a small Omnigent for each run showed

On 2026-12-24, 0.27.0 with `codex-native` in a closed room on Ubuntu 24.04 under WSL. Orchard's guard was the real one, the rest stand-ins.

- **A final stop: yes, through the guard,** also for a process that had detached itself. Omnigent's own stop is still not final.
- **Tools for one agent only: yes between runs and people, no between two sessions of the same person on the same host.** Orchard [closes that gap](008-runner-contract.md#a-room-that-the-host-holds).
- **After a crash or a stop the status is wrong:** still "running" with nothing running. The guard counts and not the status.
- Each run takes 0.8 to 0.9 GB of memory.

**The private form** runs the whole Omnigent in the room and loses the reason for it: no sign-in, no rules from an admin, no page where people see all sessions. **The shared form** runs only its host there and signs in to a server elsewhere. Its price:

- The history lies on the shared server, with commands and their output.
- The room holds the person's sign-in to that server.
- After the stop, the person can go on with the conversation on another machine, without Orchard's tools (read, not tried).
- Each run leaves one offline host in the person's list.

**Recommendation, not yet decided:** build only the shared form, as a trial on Linux, once there is a shared server to use it with. The [plugin](https://github.com/DrewRomanyk/Orchard/blob/077ad65a2/runners/omnigent/README.md) names the version it was tested with. It sets `approvals_reviewer = "user"`, or Codex lets a second model decide a permission, and uses an agent of Orchard's own, because the built-in one brings a terminal without a sandbox.

**Before it is used for real work:** Orchard's real tools with a token that ends with the run, and signing in to a real shared server. **Never shown:** a company's single sign-on or model gateway, Claude, a Mac, a reboot, a full disk, many runs at once. Such a gateway takes API keys, not personal subscriptions.

## What the T3 Code trial showed

T3 Code 0.1.17 on a Mac on 2026-12-22 and 23, with a stand-in agent, and with Antigravity in the owner's copy. Codex and Claude were not started.

- **Over MCP, after one sign-in** that lasts 30 days and can be taken back. No level is limited to one project: each sees all threads.
- **Each run needs a project of its own,** because Orchard's folder is a repository. T3 writes hidden commits under `refs/t3` there.
- **Tools for one thread only: with a launcher** that compares `T3CODE_THREAD_ID`. That protects against mix-ups and not against an agent that wants in: with full access it can read files and T3's list of threads. T3 also gives every agent its own tools, which can start more threads.
- **Start once: yes,** with the same `clientRequestId`. The key belongs to the sign-in, so the plugin first makes an empty thread, notes it, and then sends into it.
- **A permission can only be decided in the app.** A question can be answered over MCP.
- **A command that detached itself lives on** after a stop, so `stop` says `detached` on a Mac.
- **An archived thread never starts again.** By default T3 continues running threads after a restart, so the plugin archives before it says `over`.

**Claude through T3 starts only with a tap of the owner.** Drew decided this on 2026-12-23. The tap says "Start with Claude, through T3 Code". A message from outside, a restart after a failure or a task that has become ready never does. T3 [says](https://t3.codes/docs/faq) that it stays within the terms of Claude Code. Anthropic [does not permit](https://code.claude.com/docs/en/legal-and-compliance) third-party developers to route requests through plan credentials on behalf of their users, and does not prevent a user from signing in to the unmodified Claude Code. Neither says whether a program of the owner's own may start such threads.

## Risks

- Omnigent has projects, an inbox and schedules of its own. Orchard must stay the only place that knows the state of a task.
- With the owner's own setup, a worker has the owner's tools, including ones that send data. That is the owner's choice for each project, and the page shows it.
