# Runner, format 1

A runner starts agents for Orchard and says what it sees of them. Omnigent and T3 Code each have a plugin that speaks this contract. Orchard starts and ends agents through it, each after a tap of the owner. [Decision 008](../../docs/decisions/008-runner-contract.md) has the reasons.

**The idea.** What a runner says is a report. Only a call to [Orchard's own tools](../worker-tools/README.md), with the token of that run, changes a task. So a runner may lose lines, be away or be wrong about the end, and no work is lost or accepted by mistake. Two things must never go wrong: a run starts at most one agent, and nobody takes its place while something of it may still run.

## The calls

[Requests](request.schema.json) and [answers](answer.schema.json) are JSON, one line each, with at most 16 MiB. Every call about a run carries `run`, an identity that never comes back, and `files`, a folder for the runner's own notes. A runner can die at any time, and a new one goes on from these two alone.

| Call | Does | Answers | No answer means |
|---|---|---|---|
| `describe` | Lists accounts and what each can do | Each ability is `yes`, `no` or `unknown` | Not ready |
| `prepare` | Gets one run ready and starts no agent | `prepared`, `refused`, `unknown` | Ask the same again |
| `go` | Starts the agent, **once** for each run | `started`, `refused`, `unknown` | `unknown`. Look, and never repeat it. |
| `look` | Tells the state and facts now, and the log since a place | `seen`, `unseen` | `unseen` |
| `stop` | Closes the run for good | `nothing`, `something`, `unknown` | `unknown`. Ask again. |
| `hint`, optional | Tells the running turn that a message waits in `take_messages` | `taken`, `outdated`, `unknown` | `unknown` |
| `decide`, optional | Settles one permission, as the owner chose | `taken`, `outdated`, `unknown` | `unknown`. Look. |
| `answer`, optional | Answers one question that the product itself asked | `taken`, `outdated`, `unknown` | `unknown`. Look. |
| `room`, optional | Says what has to be in the [closed room](#a-room-that-orchard-holds) around the agent | `room`, `refused` | No start |
| `models`, optional | Lists the [models of an account](#the-models-of-an-account) | `models`, `unknown` | The owner writes the name |

An account lists the optional calls it takes, and Orchard sends no others. Within format 1 nothing new is required of a call that exists. An Orchard that does not know a new optional field refuses the answer, so a plugin that sends one needs a newer Orchard.

**No answer is not `unknown`.** The program died, its time ran out, its line cannot be read, or it contradicts an earlier one. Then the runner is at fault or too slow, and Orchard shows that. About the run it means only what the table says.

## What a runner promises

- **An account ID stands for one fixed profile:** who is signed in, who pays and where the data goes. If one of them changes, it gets a new ID, and the owner confirms that.
- **`prepare` is a list of demands.** What a runner cannot meet or does not know, it refuses. `go` compares again. Other demands under the same `run` are refused.
- **One call at a time owns a run,** across all processes. A second call waits a moment and then says `unknown`, or `unseen`. So a call that lost its time can change nothing after a newer one. A `look` owns the run only while it reads, never while it waits, so a `stop` gets past it.
- **It writes down first, then acts.** So a second `go` starts no other agent. Notes that are torn, missing or about another run lead to `refused` or `unknown`, never to a guess.
- **`nothing` is final.** Nothing of the run is running, waiting or on its way, and nothing of it can ever start again, also when `go` was never confirmed. Helpers and commands that the agent started belong to the run. Anything less is `something` or `unknown`, with a reason.
- **Only this run's agent gets Orchard's tools.** The runner passes on the path of the token's file and never opens, copies or shows it.
- **Only Orchard starts.** A runner never repeats, resumes or replaces a run by itself. The one exception is a product that goes on by itself with a run that is not over, such as after its own restart. It stays the same run with one agent. `describe` says so in `goesOn`, and a line of the kind `problem` says when it happened. Before a runner says `over` or `nothing`, the product has to confirm that it can no longer do this, and then the runner looks again. That holds after a crash or a `stop` that did not get through, too. The runner's own note proves nothing.
- **A permission or question has an ID of its own** for one action of one turn. `decide` and `answer` repeat the text that was shown and count once. A `hint` carries no words, starts no turn and answers nothing.
- **A permission never comes as a question.** Only the owner decides one, but the project's Lead may answer a question. A runner that cannot tell them apart says `permission`.

## States that look alike

| Not the same | How to tell |
|---|---|
| Waiting and over | A runner looks for open permissions and questions before it says `over`, whatever its product calls the status. |
| Away and ended | `unseen` says nothing about the agent. The run stays active and its tool calls count. |
| Over and gone | `over` is about the agent's turn, and stays. Only `stop` says what is left. |
| Completed and done | `completed` means that the agent stopped talking. Only a call to Orchard's tools hands something in. |
| Unknown and none | `null` is unknown. `0` is a claim. An end, turn or thread can become known, or unknown again, but never another one. |
| Late and wrong | Calls can overlap. An answer has to fit what Orchard knew when it sent the request. So `started` may arrive after a `stop` that was sent later. |

## The log and its gaps

State and facts are whole in each `seen`. Only lines can go missing, and then `missing` says so. Asking for what comes `after` a place confirms the lines before it, so Orchard asks once more after the last one.

- `model` is the one that answered. If a product does not always say that, `asked` names the one that was asked for. Orchard never shows that one as the one that worked.
- A line about something that left this computer is marked `sent`, and the runner keeps it until it is confirmed. If it cannot, it ends the agent, and `missing` says `sent`. A runner that cannot see such actions says so in `seesSent`.
- `steered` says whether a person wrote to this agent in the runner's own product: a message, an answer or a command that ran. What Orchard sent never counts. `true` stays true. `false` is a claim that the runner read everything written in this run so far. `null` and a missing key are unknown. **What counts is the answer that says `over`,** because somebody can write just before.

All text is untrusted, also a reason or a model's name.

## The models of an account

`models` helps the owner to choose and is never a limit: they can ask for any name, and `prepare` says whether the runner takes it. It is asked when the owner opens the list, and sends nothing to a model.

- `all` is true only if the runner is sure that there are no others.
- `name` is what `prepare` takes, and `efforts` are those that it can ask for. An empty list says that there is no choice, and `null` that nobody knows.
- A runner that cannot say it now answers `unknown`, never an empty list.

## Planned: going on with a conversation

**Not built.** Orchard starts a new agent for each run of a plugin, and the page says so. T3 Code keeps a thread and Omnigent a session, so both could go on with one. It would need, without a change of what is required today:

- an ability of its own in the account's list of optional calls (`goesOn` already means something else), so that Orchard asks no other plugin for it,
- a demand in `prepare` that names the earlier run, and a refusal if its conversation is not there, or if account, model or rights cannot be those of the new run,
- a call that removes a conversation for good,
- and a look at what `nothing` promises: that nothing of a run can start again. It has to stay true of the run, while its conversation can be used by a later one. T3 Code archives the thread for this today.

An Orchard that does not know these fields refuses such an answer, so a plugin sends them only to a newer one.

## A room that Orchard holds

Some products cannot promise `nothing`, because what they started can outlive them. Such a runner lists `room`. Then Orchard builds a closed room, starts the runner's own `program` in it and guards it. The runner only says what has to be in there. **No owner can start an agent there yet:** only Orchard's own tests open it, until a real plugin was tried.

**It is asked about an account, not about a run.** The owner confirms the program with its arguments, each path and each server. Orchard asks again before each start, and if anything differs, nothing starts until the owner confirms it. The owner has to be able to read all of it, so an argument or a path may hold only printable ASCII, and at most 1,000 characters.

### From the start to the end

1. `prepare` puts what this one run needs into `home` inside `files`. That is the home folder in the room.
2. Orchard records that it is about to call `go`, and only then starts the room.
3. `go` waits within its limit until the program in the room of just this run is ready, and only then creates anything in the product. It does not hold the run while it waits, so a `stop` gets past it.
4. To end the run, Orchard ends the room first, sees that nothing of it is left, and then sends `stop`. The runner's `nothing` is about all the rest: no session that waits, no start on its way, nothing that the product could begin again.

**Once the room runs, everything in `home` is foreign.** The runner reads there with all the owner's rights, so a link could lead it to a private file, or make it write over one. It goes from `home` step by step and follows no link at any of them, takes only ordinary files, and never waits for one. What it writes gets a new name that nobody can guess, and then takes its place. Where a link is in the way, a file counts as not there and `go` says `refused`. What it keeps for itself lies beside `home`. Orchard cannot check this. [The plugin of the tests](../../journeys/run-in-a-room.rs) shows how it is done.

**The place is free once both are there:** the room is shown to have ended, and `stop` says so for the rest. Neither stands for the other.

| What happens | What follows |
|---|---|
| This computer cannot build the room | Nothing is recorded or started, and Orchard says why |
| The room does not start, or its program ends | The whole room ends. A `go` that finds nobody says `refused`. |
| It is never ready | `go` says `refused` before its limit is over, because it created nothing |
| `go` gives no clear answer | [A lost start](lost-start.json), as without a room: look, never repeat it |
| A `stop` comes before `go` was sent | It is not sent any more, and a runner refuses it |
| The owner stops the run while `go` waits | Orchard ends the room at once, waits for the answer of `go`, and then sends `stop` |
| The room ends by itself during the run | Orchard looks once more for how the agent ended, and then sends `stop` |
| Nobody can show that the room has ended | The place stays taken until the computer starts again. The owner cannot accept that. |
| Orchard ends | The room ends with it. The next start looks at its record, and then sends `stop`. |
| Orchard is older and knows no rooms | It sends `go` without one, and the runner refuses |

### One session has the tools

A product can have more than one session in a room. The first one that calls a tool has the tools until the room ends. A call from another one is refused, and the owner reads it in the run's log. Anybody in the room may ask for the list of tools.

A session is what the product names in `_meta.sessionId` of each call, as Codex does. A helper of the agent is the same one. All calls without a name count as one session, and the log says that Orchard cannot tell a second one apart. If some calls have a name and others none, the later kind is refused. This rule is against mix-ups: whoever can start programs in the room can also read the token.

### What is in it

**Always, and never the owner's own:** a network with nothing but itself, terminals, devices, a temporary folder and the home folder above. Beside them are the system's programs, the run's own folders and Orchard's tools. A runner that needs a program of the system looks for it in `describe` and says in `ready` that it is missing.

**No way out but the servers.** Each is one name with one port, and the owner confirms where it is: on the internet, in their own network, or on this computer. If the name leads elsewhere later, Orchard does not connect. Programs find the way out through `HTTPS_PROXY` and the like, and one that ignores them reaches nothing.

**Behind a company's proxy** the owner starts Orchard with `--room-proxy http://proxy.example:3128`. A runner can neither name nor see it. What Orchard finds in the own network or on this computer it reaches directly, and everything else through the proxy. Another proxy, or a server that changed its way, is another room for the owner to confirm. The proxy itself is refused as a server, but a name that only the proxy knows could still lead to it.

**Nothing of the owner's can be written to, also no sign-in.** A program that renews a sign-in uses up the old one and cannot save the new one in a room, and then the owner has to sign in again. So a runner names the file only to read, never names the server that renews it, and makes sure before a start that the sign-in still lasts. Orchard cannot check this.

Orchard refuses these. [refused-rooms.json](refused-rooms.json) has the cases.

| Refused | Because |
|---|---|
| The home folder, Orchard's own folders, or a folder with one of them inside | They hold sign-ins, tokens and private files |
| The folder of another plugin | It is none of this one's business |
| `/proc`, `/sys`, `/dev`, `/run` and `/var/run` | A service behind a socket there would work for the agent outside the room |
| `/tmp`, `/etc`, `/etc/hosts` and `/usr` as a whole | Every room has its own. Something inside can be named. |
| A path through a link, or to something that is not there | It could lead elsewhere at the next start |
| A variable | It could hold a sign-in |

These rules catch a runner that names too much. They hold back none that means harm, because its program already runs as the owner. They do not look inside a folder that is named: a socket in there would still answer.

## A runner as a program

A folder with a [runner.json](plugin.schema.json) names the program, as [the fake's](fake/runner.json) does. It says how the program is started and nothing about accounts or permissions.

- **One process for each call.** It gets one request on standard input, writes one line on standard output and ends with exit code 0. Any other end is no answer, also after a line that reads well. Orchard then ends its process group. A plugin that needs something to go on asks its product to do it, or starts it in a session of its own. That goes on only once Orchard has read the answer. After any other end, an answer that it cannot read, or `refused`, and if Orchard ends or gives the call up, everything ends that the call started, also in another session. A Mac cannot find what is in another session once the program has ended by itself, also after `refused`. While the program still runs, it finds that too, unless it lost its parent, hides `ORCHARD_PLUGIN_START` and works outside the folder of its run. Programs of macOS itself hide it, and those that change their title. So what is started has to be in the notes before, and a plugin that refuses has to end it itself. If the program of a `go` ended by itself there without an answer that can be read, `nothing` and `detached` prove nothing: the runner could have lost the one thing that it needs to know. They count again once a `look` showed the agent as `working` or `waiting`. Otherwise [the owner looks first](../../docs/decisions/008-runner-contract.md#when-a-start-or-a-look-goes-wrong).
- **Nothing is inherited.** It gets `PATH`, `ORCHARD_PLUGIN_DATA` and the variables that `environment` names. A `go` also gets `ORCHARD_PLUGIN_START`, which has another value for each start. Leave it to what is started: on a Mac Orchard finds an agent by it that lost its parent. The owner agrees to these names before the first run, and after each change of the plugin. It works in its own folder, not in the project's.
- **`ORCHARD_PLUGIN_DATA` is its one folder for good,** open to the owner's account only and kept by updates. Here belong a sign-in and a list of what the plugin made in its product. `signIn` names the plugin's own sign-in program, and Orchard shows the owner the command to run by hand. Nothing from a sign-in may appear in an answer, a log or the notes of a run.
- **No worker may write to the folder with the plugin's program.** Orchard looks before each start that its files are the ones that the owner agreed to, and that none is a link. That is [a look and no lock](../../docs/decisions/008-runner-contract.md#what-the-owner-agrees-to): a call that was just compared can still run what changes right then. So the folder does not belong in a temporary one such as `/tmp`, where some agents can write. It holds at most 1,000 files with 10 MB, and a usual `node_modules` is refused. A plugin writes nothing into it either. Python needs `-B` for that.
- **Standard error is for people.** When a call fails, its end goes to `last-error.txt` in the plugin's own folder, and nowhere else. What the owner should read goes into a `why` or a line of the log.

## Examples and cases

[A whole run](example.json), [a lost start](lost-start.json), [missing lines](missed-lines.json), [a wait that looks idle](permission-looks-idle.json), [lost contact](lost-contact.json), [a start that is heard late](late-start.json) and [a turn that gets its name later](named-later.json). The files `refused*.json` list what must be refused, by a schema or by the [rules](../../scripts/runner_rules.py) between lines. The sentences under `then` are not checked yet.

[runner_cases.py](../../scripts/runner_cases.py) drives any runner as Orchard does. What really happened comes from a [bench](fake/bench.py) beside it, never from the runner. The [fake](fake/runner.py) passes, also [with an honest limit](fake/limited.py) and [with a room](fake/roomy.py). [Versions that each break one rule](fake/broken.py) must be caught.

```sh
ORCHARD_RUNNER_BENCH=path/bench.py mise exec -- uv run --python 3.13.12 --locked scripts/check-contracts.py RunnerCases
```

A bench with nothing real behind it can say with `at_once` how many cases run beside each other. A runner is ready when each skipped case has a written reason. The cases do not cover that the agent can use the tools and works in its folder, or that the sandbox and a clean setup hold.
