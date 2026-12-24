# Runner, format 1

A runner starts agents for Orchard and says what it sees of them. Omnigent, T3 Code and Orchard's own built-in runner each get a plugin that speaks this contract. Proposed. Orchard can [talk to such a program](#a-runner-as-a-program) and starts and ends agents through it, each after a tap of the owner. [Decision 008](../../docs/decisions/008-runner-contract.md) has the reasons and the steps to get there.

**The idea.** What a runner says is a report. Only a call to [Orchard's own tools](../worker-tools/README.md), with the token of that run, changes a task. So a runner may lose lines, be away or be wrong about the end, and no work is lost or accepted by mistake. Two things must never go wrong: a run starts at most one agent, and nobody takes its place while something of it may still run.

## The calls

[Requests](request.schema.json) and [answers](answer.schema.json) are JSON, one line each. Every call about a run carries `run`, an identity that Orchard never gives out twice, and `files`, a folder on Orchard's disk for the runner's own notes. It goes when the run is settled, and the folder around it stays the same one for good. A runner can die at any time, and a new one goes on from these two alone.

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
| `room`, optional | Says what has to be in the closed room around the agent | `room`, `refused` | No start |

An account lists the optional calls it takes, and Orchard sends no others. Within format 1 nothing is added to a call that exists. What comes later is a new optional call, so an old plugin stays valid.

**No answer is not `unknown`.** The program died, its time ran out, its line cannot be read, or the line contradicts an earlier one. Then the runner is at fault or too slow, and Orchard shows that. About the run it means only what the table says.

**One line** has at most 16 MiB and is UTF-8. Each key is there once, none is missing and none is added. Numbers are whole and written without a point or an exponent.

## What a runner promises

- **An account ID stands for one fixed profile:** who is signed in, who pays and where the data goes. If one of them changes, it gets a new ID, and the owner confirms that.
- **`prepare` is a list of demands.** What a runner cannot meet or does not know, it refuses. `go` compares again. The same demands twice are fine. Other demands under the same `run` are refused.
- **One call at a time owns a run,** across all processes. Reading the notes, deciding, writing and acting belong together. A second call waits a moment and then says `unknown`, or `unseen`. So a call that lost its time can change nothing after a newer one. A `look` owns the run only while it reads, never while it waits, so a `stop` gets past it.
- **It writes down first, then acts.** So a second `go` starts no other agent, and what a stop found is not lost with the program that led there. Notes that are torn, missing or about another run lead to `refused` or `unknown`, never to a guess.
- **`nothing` is final.** Nothing of the run is running, waiting or on its way, and nothing of it can ever start again, also when `go` was never confirmed. `prepare` and `go` are refused from then on. Anything less is `something` or `unknown`, with a reason. Helpers and commands that the agent started belong to the run.
- **Only this run's agent gets Orchard's tools.** The runner passes on the path of the token's file and never opens, copies or shows the file.
- **Only Orchard starts.** A runner never repeats, resumes or replaces a run by itself.
- **There is one exception.** A product may go on by itself with a run that is not over: after an interruption, such as a restart of its own, or when something ends that the agent itself started and waited for. It stays the same run, with one turn, the same tools and never more than one agent at a time. `describe` says so in `goesOn`, for the owner to see before the first run, and a line of the kind `problem` says when it happened. Before a runner says `over` or `nothing`, it makes sure that the product can no longer do this, and then looks again. Its own note that it is about to close the run proves nothing. Only what the product confirmed counts, also after a crash or a `stop` that did not get through.
- **A permission or question has an ID of its own** for one action of one turn. `decide` and `answer` repeat the text that was shown, and the turn if it is known by now. They count once. A run may ask for a million characters in all, because Orchard never forgets an ID while the run is open. A `hint` carries no words, starts no turn and answers nothing.
- **A permission never comes as a question.** Only the owner decides one, but the project's Lead may answer a question. A runner that cannot tell them apart says `permission`.

## States that look alike

| Not the same | How to tell |
|---|---|
| Waiting and over | A runner looks for open permissions and questions before it says `over`, whatever its product calls the status. |
| Away and ended | `unseen` says nothing about the agent. The run stays active and its tool calls count. |
| Over and gone | `over` is about the agent's turn. Only `stop` says what is left. It stays over. An unknown end can become known, and a known one unknown again, but never another one. |
| Completed and done | `completed` means that the agent stopped talking. Only a call to Orchard's tools hands something in. |
| Unknown and none | `null` is unknown. `0` is a claim. A turn or thread can become known, or unknown again, but never another one. |
| Late and wrong | Calls can overlap. An answer has to fit what Orchard knew when it sent the request, not what it learned since. So `started` may arrive after a `stop` that was sent later. |

## The log and its gaps

State and facts are whole in each `seen`. Only lines can go missing, and then `missing` says so. Orchard stores the lines together with `next` and asks for what comes `after` it. That also confirms them, so it asks once more after the last one.

A line about something that left this computer is marked `sent`. The runner keeps it until it is confirmed. If it cannot, it ends the agent, and `missing` says `sent` for the rest of the run. A runner that cannot see such actions says so in `seesSent`.

All text is untrusted, also a reason or a model's name.

## A room that Orchard holds

Some products cannot promise `nothing`, because what they started can outlive them. Such a runner lists `room`. Then Orchard builds a closed room, starts the runner's own `program` in it and guards it. The runner only says what has to be in there. **Orchard does not do this yet.** Until then it never sends the call. The call, its rules and a [fake](fake/roomy.py) that needs a room are here to be judged first.

- **It is asked about an account, not about a run.** The owner confirms the account together with its room: the program and its arguments, each path and each server. Orchard asks again before each start. If anything differs, nothing starts until the owner confirms it.
- **The order.** `prepare` puts what this one run needs into `home` inside `files`. That is the home folder in the room. Then Orchard starts the room, and only then sends `go`. For a stop, Orchard ends the room first and then sends `stop`.
- **What else is in it:** the system's programs, the run's own folders and Orchard's tools. There is no field for variables, because one could hold a sign-in.
- **No way out but the servers.** Each is one name with one port.

This is what Orchard refuses. [refused-rooms.json](refused-rooms.json) has a case for each, or the test of the files on disk does.

| Refused | Because |
|---|---|
| The home folder, or a folder with it inside | It holds the owner's sign-ins and private files |
| Orchard's data and private folders, also the runner's own one | They hold the tokens of other runs and the part of a sign-in that renews it |
| The folder of another plugin | Whoever changes it acts as the owner |
| `/proc`, `/sys`, `/dev`, `/run` and `/var/run` | A service behind a socket there would work for the agent outside the room |
| A path through a link, or to something that is not there | It could lead elsewhere at the next start |
| More than one file to write, or a folder to write | What the agent leaves there reaches the next run |
| A file to write that is the program, or is in something only there to read | One run could change what the next one starts |
| A server, path, program or argument that the owner did not confirm | The owner agreed to another room |

These rules catch a runner that names too much. They hold back no runner that means harm, because its program already runs as the owner. They also do not look inside a folder that is named. A socket in there would still answer.

## A runner as a program

A folder with a [runner.json](plugin.schema.json) names the program. [The fake's](fake/runner.json) is an example, and [refused-plugins.json](refused-plugins.json) lists what is refused. It says how the program is started and nothing about accounts or permissions. Those come from `describe` and from the owner. A [bundle](../bundle/README.md) can point to such a folder.

- **One process for each call.** It gets one request on standard input, writes one line on standard output and ends. So a `stop` never waits behind a `look`, and what has to last goes into `files`.
- **It ends with exit code 0.** Any other end is no answer, also after a line that reads well, because nobody knows what it still wanted to do. So is a second line, or one without its end.
- **Its process group ends with the call.** Orchard kills what is left when the answer is there or the time is up. A plugin that starts something that has to go on, asks its product to do it.
- **Nothing is inherited.** It gets `PATH`, `ORCHARD_PLUGIN_DATA` and the variables that `environment` names. The owner sees these names and agrees before it runs for the first time, and again after each change of the plugin. Names that start with `ORCHARD_` cannot be asked for. It works in its own folder, not in the project's.
- **It has one folder for good.** `ORCHARD_PLUGIN_DATA` is its full path. It is there before the first call, only the owner's account can open it, and an update of the plugin keeps it. Here belong a sign-in and a list of what the plugin made in its product. The plugin's own sign-in program gets it the same way: `signIn` names it, and Orchard shows the owner the whole command to run by hand. Nothing from a sign-in may appear in an answer, a log or the notes of a run. `files` stay what they are, and go when the run is settled.
- **No worker may write to the folder with the plugin's program,** because whoever can change the program acts as the owner. Orchard looks before each start that its files are the ones that the owner agreed to, and that none is a link. So the folder may hold at most 1,000 files with 10 MB together. A usual `node_modules` is refused, because it is full of links. `.git` at the top and files called `.DS_Store` do not count, and neither `command` nor `signIn` may name them. That is no protection against somebody who can write there. So a plugin writes nothing into this folder either. Python needs `-B` for that.
- **Standard error is for people.** When a call fails, Orchard writes the end of it to `last-error.txt` in the plugin's own folder, over the one before. No log and no page shows it, because it can hold more than the plugin meant to say. They show the exit code and that place. What the owner should read goes into a `why` or a line of the log.

## Examples and cases

[A whole run](example.json), [a lost start](lost-start.json), [missing lines](missed-lines.json), [a wait that looks idle](permission-looks-idle.json), [lost contact](lost-contact.json), [a start that is heard late](late-start.json) and [a turn that gets its name later](named-later.json). [refused.json](refused.json), [refused-rooms.json](refused-rooms.json), [refused-stories.json](refused-stories.json) and [refused-lines.json](refused-lines.json) list what must be refused, by a schema or by the [rules](../../scripts/runner_rules.py) about how a line is written and fits the others. The sentences under `then` are not checked yet.

[runner_cases.py](../../scripts/runner_cases.py) drives any runner as Orchard does, with a new process for each call. What really happened comes from a [bench](fake/bench.py) beside it, never from the runner. The [fake](fake/runner.py) passes, also [with an honest limit](fake/limited.py) and [with a room](fake/roomy.py). [Versions that each break one rule](fake/broken.py) must be caught.

```sh
ORCHARD_RUNNER_BENCH=path/bench.py mise exec -- uv run --python 3.13.12 --locked scripts/check-contracts.py RunnerCases
```

A runner is ready when each skipped case has a written reason. The fake runs no real process, so these are not covered yet: that the agent can use the tools, works in its folder, and that the sandbox and a clean setup hold.
