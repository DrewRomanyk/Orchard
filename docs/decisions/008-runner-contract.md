# 008 · The contract between Orchard and what runs agents

Proposed, not accepted. It fills in the sketch in [decision 006](006-who-runs-agents.md). The contract is in [contracts/runner](../../contracts/runner/README.md). Nothing uses it yet. Tracked in [issue 3](https://github.com/DrewRomanyk/Orchard/issues/3). A different model reviewed the first version. This is the second, and [the last part](#what-the-review-changed) says what each addition buys.

## What changed from the sketch

- **A start has two steps,** `prepare` and `go`. In between, Orchard stores that it is about to call `go`, once for each run.
- **There is no handle.** Orchard makes up the identity of a run before anything else happens, and gives the runner a folder for its notes. So no answer can be lost that Orchard would need later, and nothing has to be replaced.
- **There are no events to follow.** Each look gives the whole state, and only log lines can be missed.
- **`hint` replaces a free message.** It says that a message waits in Orchard, and cannot be taken for an answer.

## 1. Where the line runs

| | Orchard | Runner |
|---|---|---|
| Folder | Makes one for each run, writes the saves from it, keeps unsaved edits, removes it | Works in it. Makes no copy, worktree, branch or commit. |
| Notes | Gives a private folder for them and keeps it until the run is settled | Writes down what it needs to find the run again |
| Orchard's tools | Writes the token's file, gives the command, ends the token with the run | Offers that command to this one agent |
| The owner's setup | Asks for `clean` or `owner`, as the project says | Does it or refuses |
| Sandbox | Asks for one or not. Checks have their own, outside this contract. | Puts it around the agent's commands, or refuses |
| Model and effort | Asks | Passes it on or refuses. Says which one answered, or that it does not know. |
| Accounts | Who may start what, budgets, and which account needs a tap ([003](003-dispatch.md)) | Signs in and pays. Says who pays and what it reaches. The owner confirms both. |
| Limits | Decides when to go on after one | Reports it with the reset, if known |
| Processes | Decides when to stop, and lets nobody take the place before then | Ends them and says what is left |

**What stays outside:** git, saves, checks with their sandbox and leash, budgets and the Lead's rules. A Lead is a run like any other, with its notes as the folder and the project as `readable`. The path, environment and program discovery stay inside the built-in runner. The stand-in of the demo learns its script from the Host by the run's identity, not through the contract.

### When the Host dies

| It dies | The next one knows | What it does |
|---|---|---|
| Before it stored that it calls `go` | That no agent can have started | It calls `stop` to clear up, and settles the run as lost without waiting for `nothing` |
| Around `go`, or while the agent works | The run, and its notes in `files` | It looks for the last lines, then stops |
| While it stops | The same, with what the runner found so far | It calls `stop` until the answer lets it go on |
| After that | The store's own record | Edits and folder, as today |

The notes are beside the Host, so they survive an agent's machine that loses its data. Notes that are missing or name another installation of the product lead to `unseen` and `unknown`, never to a guess.

### When a result races with the end

A runner can say `over` while the agent's last call to `finish_phase` is still on its way. This is a rule for the Host, not for runners:

1. `over` ends nothing by itself. The Host looks until `last`, so all lines are stored first. If it cannot store lines, it does not move `after` on.
2. It then lets the calls of this run that already arrived finish, and waits about 5 seconds for one on its way. All of it takes 30 seconds at most. The token stays valid until then.
3. It records the end in one transaction. The first lasting end counts: a result, a request for help, a stop by the owner, or the runner's word. Whatever comes later is refused and logged.

A stop by the owner does not wait. The same rule holds for the answer of a Lead.

## 2. What the built-in runner can promise

`nothing` is a promise about every process, and today's guard cannot give it. It looks every two seconds and once more at the stop. A process that detaches itself in between is not found. Today's code calls that `confirmed`. In this contract it is `unknown`, because `detached`: all that was ever seen has ended, no start can follow, and something could have got away.

For `nothing` it needs a fence that no process can leave: a cgroup or a container for each run on Linux, a container on a Mac. That is work of its own.

**Until then** work has to go on, as it does today. Recommended: the owner accepts this one reason, `detached`, once for the built-in runner on the Accounts page. Each run then records "accepted: detached" and never `nothing`. Every other reason needs a tap for that run. If the owner does not accept it, each run of the built-in runner ends with such a tap. This is [open](#open).

## 3. How a plugin is attached

**One Rust trait in the Host, and behind it a bridge to separate programs.** The types of the trait are the JSON of the contract.

- **The built-in runner implements the trait directly.** Its guard has to be the Host's own child, because it takes the end of the Host as its sign to stop everything.
- **Omnigent and T3 Code are separate programs,** attached the way [extensions](../../contracts/extension/README.md) are: a manifest that names a command, JSON lines, and no inherited environment. A new release of the product then needs a new plugin and no new Orchard, and a crash hits one run. They start agents and need the owner's sign-ins, so they get a kind of manifest and a consent of their own.

Each call has a time limit. When it runs out, that is "no answer" in the table of the contract.

**What would change my mind.** To the trait alone: both outside plugins end up written in Rust and released together with Orchard. To programs alone: the built-in runner has to run as another user or in a container. To a stream from the plugin: looking once a second is measurably too slow or too costly.

## 4. What each runner has today

**Exists** means tried or tested. **Documented** means only read. The built-in column is from the [code](../../crates/runner/README.md), the Omnigent one from the [trial](006-who-runs-agents.md#what-the-trial-showed) of 0.27.0 on a Mac. T3 Code was only read, on 2026-12-22: [outside agents](https://t3.codes/docs/outside-agents), [MCP servers](https://t3.codes/docs/tools), [permission modes](https://t3.codes/docs/permission-modes), [restarts](https://t3.codes/docs/updating).

| | Built-in | Omnigent | T3 Code |
|---|---|---|---|
| Orchard's folder | Exists | Exists | Documented for a project's folder. A new one for each run: not confirmed. |
| Tools for this agent only | Exists | A session got its own, with stand-in tools. That no other session can use the same agent and its tools: not confirmed. | Missing in what we read. Servers belong to a computer or a project, not to a thread. |
| `prepare` | Exists: a waiting guard | Exists: a session without a message | To try: its launch tool seems to allow a thread without a first message |
| One start for each run | The guard exists, the notes are missing | To build with notes. Whether a repeated message is noticed: not confirmed. | Documented by `clientRequestId`, but only within one session, project and computer. A new plugin process may not find it, so that is `unseen`. |
| `look`, state | Exists | Exists, from the status and the open permissions together. A killed agent and a wrong model look the same. | Documented: `needs input`, failed or stopped |
| `look`, lines | Exists while the Host lives. Keeping `sent` lines until they are confirmed is missing. | Exists in the stored history. The stream alone has gaps. | Documented: `t3_thread_read` |
| `seesSent` | Partly, as its notes say for each tool | Not confirmed | Not confirmed |
| Facts | Missing, all unknown | Exists for model, tokens and context | Missing for one run in what we read |
| `hint` | Missing. Messages wait in `take_messages`. | A message steered a running answer. It is not bound to a turn, so `hint` is not offered until it can be. | Steered or queued, for an outside program: not confirmed. Not offered. |
| `decide` | Missing. What needs a permission is refused. | Exists for its own permissions. Codex's: not tried. | Documented in the app only |
| `nothing` after `stop` | Missing, see above | An interruption exists. Closing a session against a late message: not confirmed. | Documented to stop the helpers of a thread too. Against a late start: not confirmed. |
| Clean setup | Exists. Codex still reads the owner's `AGENTS.md`, and Antigravity rules and skills. | Missing. Three switches did nothing. | Missing in what we read |
| Sandbox | Exists for Codex and Antigravity. Claude Code's was only read. | Not tried | Depends on the tool: not confirmed |
| Never starts again by itself | Exists | Not tried during work | **Against the rule by default.** It continues threads after a restart, so that has to be off. |

Neither Omnigent nor T3 Code has shown enough for a real task yet. Both need a trial of exclusive tools, one start and a final stop first.

## 5. Moving the built-in runner

Each step is one small change, and Orchard can stay at any of them. Two things keep that safe. The old columns are written until the last step, so an older record is never misread. And a step switches every place that asks one question at the same time, so two answers never exist side by side.

| Step | What has to be true | Tests that guard it |
|---|---|---|
| 1. Types, trait and [rules](../../scripts/runner_rules.py) in Rust, unused | Rust reads every example and refuses all of `refused.json`, also by rule | `check-contracts.py` on the same files |
| 2. The built-in runner implements the trait, unused by the Host | Notes are in the run's folder before each effect. The cases pass with a bench that counts real processes. `sent` lines are kept until confirmed. New cases show the tools, the folder, a sandbox that fails to start, and links or hooks in the project that would break a clean setup. | [`process`](../../crates/runner/tests/process.rs), [`adapters`](../../crates/runner/tests/adapters.rs), [`programs`](../../crates/runner/tests/programs.rs) |
| 3. The store gets the run's identity and "`go` was recorded" beside the process columns | Every question "had it a process" uses the new record in one change. Old rows count as started if they have a process, and as unknown if they are not settled. | [`answer-once`](../../journeys/answer-once.rs), above all `a_process_is_recorded_stopped_and_its_edits_kept_before_another_follows`, and [`survive-handoff`](../../journeys/survive-handoff.rs) |
| 4. Stop and repair go through `stop` | A run started the old way first gets notes made from its columns. A Host that dies in between makes them again. `detached` and its acceptance are stored as such. Edits are kept before anyone follows. | [`killed-host`](../../journeys/killed-host.rs) whole. In `process`: `a_reused_number_is_never_stopped`, `what_an_earlier_try_saw_is_stopped_although_the_group_is_gone` |
| 5. The Host follows with `look` and has the rule for the end | A finish on its way wins against `over`. Limits and the owner's stop work during a flood of lines and while a look hangs. A failed write loses no line. | [`what-is-told`](../../journeys/what-is-told.rs), `a_refused_call_still_reached_orchard`, and in `killed-host` `owner_stops` and both seeds |
| 6. The Host starts with `prepare` and `go` | "`go` was recorded" is written only while the run is still active, before `go`. The built-in's trial of programs becomes its optional call `programs`, in a copy that is thrown away. | In `killed-host`: `copied`, `guard_waits`, `process_recorded`, `agent_runs`. [`seven-steps`](../../journeys/seven-steps.rs) and [`worker-tools`](../../journeys/worker-tools.rs) |
| 7. Accounts come from `describe` | Another payer, reach or sign-in takes the owner's confirmation away. `unknown` never starts by itself, and a tap lifts no other limit. | The tests in [`accounts.rs`](../../crates/host/src/orchard/accounts.rs), [`contract`](../../crates/host/tests/contract.rs), and routing in `orchard-core` |
| 8. The old types and columns go | No row and no code needs them. The tests of behavior stay. | The full suite |

Step 6 comes after 4 and 5 on purpose: what can start a run the new way must already be able to follow and stop it. After step 8 comes the bridge, with the fake as its first plugin. Then a trial of Omnigent.

## Room for later

- **Another computer.** `place` says what kind it is, and only `local` exists. A new kind describes how the folder and the tools get there. The notes already stay with Orchard.
- **More calls.** Interrupting, changing model or effort, and listing or stopping inner agents and commands become optional calls. An old plugin does not list them and stays valid.
- **Several turns.** The run, the product's `thread` and the present `turn` have names of their own. Today a run has one turn.

## Settled for now

The project's Lead answered these after the review. The owner can change them.

1. **No run goes on while Orchard is away.** The Host stops what it finds.
2. **If a runner can never say `nothing`,** the owner may accept the risk with a recorded tap that shows the reason. The record says "accepted" and never `nothing`. No timer and no Lead may do this.
3. **A hint comes first.** An interruption follows when a real agent ignores one.
4. **Only this computer** in format 1.
5. **T3 Code gets a trial before a plugin.**

## Open

1. **May the owner accept `detached` once for the built-in runner,** instead of after each run? Recommended: yes, until it has a fence. Needed before step 4.
2. **Can a product close a session for good?** Without it, a lost start in Omnigent or T3 Code stays `unknown` until the owner takes the risk.
3. **Are 5 and 30 seconds right for a finish on its way?** They are guesses. Step 5 can measure them.

## What the review changed

The first version had thirteen cases, and a runner that started two agents and stopped one passed them all.

| Addition | What it guarantees |
|---|---|
| `run` and `files` in every call, no handle | A lost answer loses nothing. One start wins, whoever asks. |
| `because` at an `unknown` stop | The owner sees which risk a tap accepts |
| `pays` and `reach` as demands | Nothing starts on another bill or with more reach than was confirmed |
| `turn` in `hint`, and turn and text in `decide` | No message answers a question, and a late yes allows nothing else |
| `sent`, and `missing: sent` that stays | What left the computer is shown, or that it was lost |
| `last` | The Host knows when to begin the wait for a finish on its way |
| `calls` | Something new breaks no old plugin |
| [Rules](../../scripts/runner_rules.py) beside the schemas | Lines that contradict each other are refused |
| A bench that counts effects, and deaths around each one | A runner cannot pass with the right words |

Removed: the handle, free text to an agent, `queued`, and a refusal for each optional call.
