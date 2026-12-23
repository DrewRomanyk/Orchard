# 008 · The contract between Orchard and what runs agents

Proposed, not accepted. It fills in the sketch in [decision 006](006-who-runs-agents.md). The contract is in [contracts/runner](../../contracts/runner/README.md). Nothing uses it yet. Tracked in [issue 3](https://github.com/DrewRomanyk/Orchard/issues/3).

## What changed from the sketch

- **A start has two steps,** `prepare` and `go`, instead of a search by Orchard's number. The built-in runner needs it, because the Host records the guard before the agent runs. Omnigent has it too: a session does nothing before its first message.
- **There are no events to follow.** Each look gives the whole state, and only log lines can be missed. A plugin may listen to a stream inside, and the Host never depends on one.
- **Left out until something needs them:** an interruption without a stop, the lists of inner agents and commands with ways to open and stop them, cost, and changing the model during a run.

## 1. Where the line runs

| | Orchard | Runner |
|---|---|---|
| Folder | Makes one for each run, writes the saves from it, keeps unsaved edits, removes it | Works in it. Makes no copy, worktree, branch or commit. |
| Orchard's tools | Writes the token's file, gives the command, ends the token with the run | Offers that command to this one agent |
| The owner's tools and settings | Asks for `clean` or `owner`, as the project says | Does it or refuses. Says in `reach` what comes through anyway. |
| Sandbox | Asks for one or not. Checks have their own, outside this contract. | Puts it around the agent's commands, or refuses |
| Model and effort | Asks | Passes it on or refuses. Says which one answered, or that it does not know. |
| Accounts | Who may start what, budgets, and that a Claude plan needs a tap ([003](003-dispatch.md)) | Signs in and pays. Says whose plan it believes it uses. The owner confirms that. |
| Limits | Decides when to go on after one | Reports it with the reset, if known. Never starts again by itself. |
| Processes | Decides when to stop, and lets nobody take the place before `nothing` is left | Ends them and says what is left |
| Programs for commands | Names those of the project's checks and puts the answer into the brief | Finds them and tries them |

**The folder is on a disk that both see.** Orchard and the agent's machine are therefore the same computer in format 1.

**What stays outside:** git, saves, checks with their sandbox and leash, budgets, the Lead's rules and its deadlines, and the 30 seconds an agent may talk on after it handed in. A Lead is a run like any other, with its notes as the folder and the project as `readable`. Which script a stand-in plays is a choice of the demo. The Host passes it as the stand-in's `model`.

### When the Host dies

| It dies | The next one has | What it does |
|---|---|---|
| Before `prepare` | No handle | Nothing ran. It settles the run as lost. |
| After `prepare`, before the handle is stored | No handle | The same. What was prepared never starts: the built-in guard ends itself, and an Omnigent session stays empty. |
| Around `go`, or while the agent works | The handle | It looks and stops. The built-in runner's agent died with the Host, so its look says `over` and `unknown`. |
| While it stops something | The newest handle, which names what was left | It calls `stop` until nothing is left |
| After that | The store's own record | Edits and folder, as today |

Today's Host ends every run it finds. An agent that outlives the Host could go on instead. That is [question 1](#left-open).

## 2. How a plugin is attached

**Recommended: one Rust trait in the Host, and behind it a bridge to separate programs.** The trait has the seven calls, and its types are the JSON of the contract.

- **The built-in runner implements the trait directly.** Its guard has to be the Host's own child, because it takes the end of the Host as its sign to stop everything. A program in between adds one more thing that can die and protects nothing.
- **Omnigent and T3 Code are separate programs,** attached the way [extensions](../../contracts/extension/README.md) are: a folder with a manifest that names a command, JSON lines, and no inherited environment. A new release of the product then needs a new plugin and no new Orchard, a crash hits one run, and the plugin can be written in the language of the product's own client.

It is not simply an extension. An extension looks once and reports, with a clean environment and a time limit. A runner acts, starts agents and needs the owner's sign-ins. So it gets its own kind of manifest and its own consent. Packs stay data and can hold no plugin. Like an extension, a plugin runs as the owner, so only a trusted one may be connected.

**What would change my mind**

- To the trait alone: if both outside plugins end up written in Rust and released together with Orchard, or if the owner would never install one separately.
- To programs alone: if the built-in runner has to run as another user or in a container of its own.
- To a stream from the plugin: if looking once a second is measurably too slow or too costly with many runs.

## 3. What each runner has today

**Exists** means tried or tested. **Documented** means only read. The built-in column is from the [code](../../crates/runner/README.md), the Omnigent one from the [trial](006-who-runs-agents.md#what-the-trial-showed) of 0.27.0 on a Mac. T3 Code was only read, on 2026-12-22: [outside agents](https://t3.codes/docs/outside-agents), [MCP servers](https://t3.codes/docs/tools), [permission modes](https://t3.codes/docs/permission-modes), [restarts](https://t3.codes/docs/updating).

| | Built-in | Omnigent | T3 Code |
|---|---|---|---|
| `describe` | Exists: `available` | Exists for the machine. Whether an account is ready: not confirmed. | Documented for providers and models. Whether one is ready: not confirmed. |
| Orchard's folder | Exists | Exists | Documented for a project's folder. A new folder for each run needs a project of its own: not confirmed. |
| Orchard's tools for one run | Exists | Exists with stand-in tools. The real ones: not tried. | Documented for all threads or one project, missing for one thread. A project for each run might do: not confirmed. |
| `prepare` | Exists: a waiting guard | Exists: a session without a message | Missing. A thread starts with its prompt, so the handle is a request ID chosen before. |
| `go` | Exists | Exists, on a route that is not documented | Documented: `t3_thread_launch` |
| After a lost `go` | Exists: the agent dies with the Host | Not confirmed: look for the message in the stored history | Documented: list by `clientRequestId`. An empty list can mean that it is still on its way, so that is `unseen`. |
| `look`, state | Exists. It never waits. | Exists, from the status and the open permissions together. A killed agent and a wrong model look the same, so both are `failed` for an `unknown` reason. | Documented: `needs input`, failed or stopped. Telling a permission from a question: not confirmed. |
| `look`, log | Exists. Gone after a restart of the Host. | Exists in the stored history. The stream alone has gaps. | Documented: `t3_thread_read`. A place to go on from: not confirmed. |
| Facts | Missing, all unknown | Exists for model, tokens and context. The effort is only the one asked for. No list proves that no command runs. | Missing for one run in what we read |
| `send` | Missing. Messages wait in `take_messages`. | Exists, steers. Not documented. | Documented. Steered or queued, for an outside program: not confirmed. |
| `decide` | Missing. A tool that needs a permission is refused and the run fails. | Exists for Omnigent's own permissions. Codex's own: not tried. | Documented in the app. For an outside program: not confirmed. |
| `stop` | Exists, and it can tell what is left | Exists as an interruption. That nothing is left: not confirmed. | Documented. That nothing is left: not confirmed. |
| Clean setup | Exists. Codex still reads the owner's `AGENTS.md`, and Antigravity rules and skills. | Missing. Three switches did nothing. | Missing in what we read. Its servers come on top of the owner's. |
| The owner's setup | Missing | Exists, the default | Documented, the default |
| Sandbox | Exists for Codex and Antigravity. Claude Code's was only read. | Not tried | Depends on the tool: not confirmed |
| Never starts again by itself | Exists | Not tried during work | **Against the rule by default.** It continues threads after a restart, so that setting has to be off. |

So the first use of Omnigent and T3 Code can only be with the owner's setup. A project with a clean one, and work that comes from outside content, stays with the built-in runner.

## 4. Moving the built-in runner

Each step is one small change without a change in what anyone sees. It begins at the end of a run, because `stop` needs only what is stored, and works back to the start. The existing tests keep their text. If a step has to change one, it is no longer only a move.

| Step | Its own proof | Tests that guard it |
|---|---|---|
| 1. The types and the trait in `crates/runner`, unused | Rust reads every example and refuses every entry of `refused.json`, as [extensions](../../crates/packs/tests/extensions.rs) do | `check-contracts.py` on the same files |
| 2. The built-in runner implements the trait, unused by the Host. A small test program speaks JSON lines for it. | The cases pass with stand-in agents. New cases show that the agent reaches the tools and its folder. | [`process`](../../crates/runner/tests/process.rs), [`adapters`](../../crates/runner/tests/adapters.rs), [`programs`](../../crates/runner/tests/programs.rs) |
| 3. The store keeps a runner's name and a handle, in place of the process group and what was left running | A handle written before a restart is read after it, and a newer one replaces it | [`answer-once`](../../journeys/answer-once.rs), above all `a_process_is_recorded_stopped_and_its_edits_kept_before_another_follows`, and [`survive-handoff`](../../journeys/survive-handoff.rs) |
| 4. Repair and `make_sure` use `stop` | A run whose program ignores signals is stopped after a restart through the handle alone | [`killed-host`](../../journeys/killed-host.rs) whole. In `process`: `a_reused_number_is_never_stopped`, `what_an_earlier_try_saw_is_stopped_although_the_group_is_gone` |
| 5. The Host follows and ends a run with `look` and `stop`. The runner takes over one that the Host started the old way. | A flood of lines arrives once and in order, and the end after the last of them | [`what-is-told`](../../journeys/what-is-told.rs), `a_refused_call_still_reached_orchard`, and in `killed-host` `owner_stops` and both seeds |
| 6. The Host starts with `prepare` and `go`. Trying programs moves into `prepare`, after the token is made. The stand-in's script becomes its model. | Killed after `prepare` and before the handle is stored, nothing ran | In `killed-host`: `copied`, `guard_waits`, `process_recorded`, `agent_runs`. [`seven-steps`](../../journeys/seven-steps.rs), above all `the_demo_does_what_the_owner_answered`, and [`worker-tools`](../../journeys/worker-tools.rs) |
| 7. The Accounts page uses `describe` | A runner that says `unknown` for who pays starts only on a tap | The tests in [`accounts.rs`](../../crates/host/src/orchard/accounts.rs), [`contract`](../../crates/host/tests/contract.rs), and routing in `orchard-core` |
| 8. What the Host no longer calls is private to the runner | The Host builds without `Waiting`, `Run`, `Adapter` and `Recorded` | The full suite |

Step 3 changes the data format. The [README](../../README.md#not-built-yet) already tells people to start with a new data folder then.

After step 8 comes the bridge to separate programs, with the fake as its first plugin and time limits for each call. Then Omnigent. A different model reviews the contract before step 1.

## Left open

1. **May a run go on while Orchard is away?** Recommended: not in the first version. The Host stops what it finds, as today. Later yes, for a runner that keeps it, because the bridge to Orchard's tools already finds a Host that started again.
2. **What if a runner can never say that nothing is left?** Then the phase stays blocked. Recommended: the owner may say "I looked, it is gone" with a tap that shows the reason. The old token is dead by then and the next worker gets its own folder, so the risk is a program that goes on using the computer or the owner's logins. No timer and no Lead may do this.
3. **Is a steered message enough for a new design ([issue 5](https://github.com/DrewRomanyk/Orchard/issues/5)), or is an interruption needed?** Recommended: try the message first. It changed the course of a running answer in the trial. Add `interrupt` when a real agent ignores one.
4. **May a runner be on another computer than Orchard?** Recommended: no in format 1. It needs a way to move the folder and the tools, which is a design of its own.
5. **Does T3 Code fit at all?** Tools for one run and a stop that is certain are both unproven. Recommended: a trial with these two questions, before anyone writes the plugin.
