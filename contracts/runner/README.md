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
| `room`, optional | Says what has to be in the [closed room](#a-room-that-orchard-holds) around the agent | `room`, `refused` | No start |
| `models`, optional | Lists the [models of an account](#the-models-of-an-account) | `models`, `unknown` | The owner writes the name |

An account lists the optional calls it takes, and Orchard sends no others. Within format 1 nothing new is required of a call that exists, so an old plugin stays valid. What comes later is a new optional call, or an optional field in an answer, such as `asked`. An Orchard that does not know the field refuses the answer, so a plugin that sends it needs an Orchard that knows it.

**No answer is not `unknown`.** The program died, its time ran out, its line cannot be read, or the line contradicts an earlier one. Then the runner is at fault or too slow, and Orchard shows that. About the run it means only what the table says.

**One line** has at most 16 MiB and is UTF-8. Each key is there once, none that is required is missing and none is there that this format does not name. Numbers are whole and written without a point or an exponent.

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

`model` is the one that answered. A runner whose product does not always say that also names the one that was `asked` for. It can leave that out or set it to `null`, which says the same. Orchard never shows that one as the one that worked.

A line about something that left this computer is marked `sent`. The runner keeps it until it is confirmed. If it cannot, it ends the agent, and `missing` says `sent` for the rest of the run. A runner that cannot see such actions says so in `seesSent`.

`steered` says whether a person wrote to this agent in the runner's own product, because such words change its work beside the approved design. That is a message, an answer to a question of the agent, or a command that ran there. What Orchard sent never counts, and neither does a command that was refused. `true` stays true for the run, whatever comes later. `false` is a claim: the runner read everything that was written in this run so far. After a gap it says `null` until it has read that part. `null` and a missing key are both unknown. **What counts in the end is the answer that says `over`,** because somebody can write just before. A product without a place to write is always `false`. It says nothing about another session that changes the same files.

All text is untrusted, also a reason or a model's name.

## The models of an account

`models` helps the owner to choose, and it is never a limit. They can always ask for a model that is not in the list, and `prepare` says whether the runner takes it.

- **It is asked about an account, not about a run,** and only when the owner opens a list or the choice. It starts nothing and sends nothing to a model.
- **`all` is true only if the runner is sure that there are no others.** If its product shows a part of them, or a name does not fit here, it is false. Then the page says that there can be others.
- **`name` is what `prepare` takes.** It has at most 200 characters, no spaces and no special letters, and does not start with `-`, because it becomes an argument of a program. No name is there twice, and there are at most 100 of them.
- **`efforts` are those that `prepare` can ask for,** also if the product has more. An empty list says that there is no choice, and `null` that nobody knows.
- **A runner that cannot say it now** answers `unknown` with a reason, and never with an empty list.

## A room that Orchard holds

Some products cannot promise `nothing`, because what they started can outlive them. Such a runner lists `room`. Then Orchard builds a closed room, starts the runner's own `program` in it and guards it. The runner only says what has to be in there. **No owner can start an agent there yet.** Orchard asks for the room each time it asks about the account, shows it to the owner and keeps their yes. The start and the end below are built, but only Orchard's own tests open them, until a real plugin was tried. A [fake](fake/roomy.py) needs a room too.

**It is asked about an account, not about a run.** The owner confirms the account together with its room: the program and its arguments, each path and each server. Orchard asks again before each start, also when a run goes on after a stop or a question, and builds the room from what the owner confirmed. If anything differs, also where a server is, nothing starts until the owner confirms it. On a computer that cannot build a room the call is not sent, and nobody can confirm the account. The order of paths and servers means nothing, the order of arguments does. The owner has to be able to read all of it. So Orchard refuses a room with an argument or a path that has anything but printable ASCII or two spaces in a row, and one whose command as a line for a shell, or one of whose paths, has more than 1,000 characters. An account that begins or ceases to need a room is confirmed again too.

### From the start to the end

1. `prepare` puts what this one run needs into `home` inside `files`. That is the home folder in the room. It may be written to, and goes with the notes.
2. Orchard records that it is about to call `go`, and only then starts the room. From here on, nobody else starts before the room is shown to have ended.
3. `go` waits within its limit until the program in the room of just this run is ready, and only then creates a session or anything else in the product. It never looks for another place to start. It does not hold the run while it waits, so a `stop` gets past it.
4. To end the run, Orchard ends the room first, sees that nothing of it is left, and then sends `stop`. The runner cannot look into the room, so its `nothing` is about all the rest: no session that waits, no start on its way, nothing that the product could begin again.

**Once the room runs, everything in `home` is foreign.** The programs in the room write there, and the runner reads there with all the owner's rights. A link in there could lead it to the owner's private files, or make it write over one. So the runner opens nothing in there through a link, also not through a folder on the way. It goes from `home` step by step and follows no link at any of them, takes only ordinary files, and never waits for one. What it writes gets a new name that nobody can guess, and then takes its place. Where a link is in the way, a file counts as not there and `go` says `refused`. What it keeps for itself lies beside `home`, where the room sees nothing. Orchard cannot check this. [The plugin of the tests](../../journeys/run-in-a-room.rs) shows how it is done, and planted links try it.

**The place is free once both are there:** the room is shown to have ended, and `stop` says so for the rest. Neither stands for the other.

| What happens | What follows |
|---|---|
| This computer cannot build the room | Nothing is recorded or started, and Orchard says why |
| The room does not start, after Orchard recorded it | The run ends. The same proof is needed as for any other. |
| The program ends before it is ready, or later | The whole room ends with it. A `go` that finds nobody says `refused`. |
| It is never ready | `go` says `refused` before its limit is over, because it created nothing. The run fails because of its room, and its log has the last lines of the program. |
| `go` says `refused` | Orchard ends the room and sends `stop` |
| `go` gives no clear answer | [A lost start](lost-start.json), as without a room: look, never repeat it. |
| A `stop` comes before `go` was sent | It is not sent any more. After a `stop`, a runner refuses it. If the room ran by then, the place needs both proofs all the same. |
| The owner stops the run while `go` waits | Orchard ends the room at once, waits for the answer of `go`, and then sends `stop` |
| The room ends by itself during the run | Orchard looks once more, because `look` may tell how the agent ended. Otherwise the run failed. Then `stop`. |
| Nobody can show that the room has ended | The place stays taken, and the owner cannot accept that. A restart of the computer settles it. |
| Orchard ends | The room ends with it. The next start of Orchard looks at the record of the room, and then sends `stop`. |
| The product opens a second session in the room | Orchard's tools work only for the first one, see [below](#one-session-has-the-tools) |
| Orchard is older and knows no rooms | It sends `go` without one, and the runner refuses |

### One session has the tools

A product can have more than one session in a room, each with Orchard's tools and the same token. The first one that calls a tool has them until the room ends. A call from another one is refused: nothing happens, its agent reads why, and the owner reads it in the run's log. Anybody in the room may ask for the list of tools. A run that goes on later has a new room, a new token and a new session.

**A session is what the product calls one,** in `_meta.sessionId` of each call. `orchard mcp` passes on a hash of it. So these are the same session: a helper of the agent, which has an `orchard mcp` of its own, and an agent that the product ended in a long pause and started again. MCP has no such field, but Codex sends it.

**A product that names none keeps its tools.** All calls without a name count as one session, and the log says that Orchard cannot tell a second one apart. This rule is against mix-ups, so it must not break an honest run. A name that is empty, longer than 1,000 bytes or no text counts as none. If the first call had a name and a later one has none, or the other way round, the later one is refused.

This separates sessions, not programs. Whoever can start programs freely in the room can also read the token, and can be the first.

### What is in it

**Always, and never the owner's own:** a network with nothing but itself, terminals, devices, a temporary folder and the home folder above. Beside them are the system's programs, the run's own folders and Orchard's tools. Where a computer cannot give that, nothing starts. A runner that needs a program of the system, such as `tmux`, looks for it in `describe` and says in `ready` that it is missing.

**No way out but the servers.** Each is one name with one port. The owner also confirms where it is: on the internet, in their own network, or on this computer. If the name leads elsewhere later, Orchard does not connect. Programs in the room find the way out through the usual variables for a proxy, such as `HTTPS_PROXY`. A program that ignores them reaches nothing.

**Behind a company's proxy,** the owner starts Orchard with `--room-proxy http://proxy.example:3128`. Nothing takes one from the environment, and a runner can neither name nor see it. Orchard still connects directly to a server that it finds in the owner's own network or on this computer. Every other one goes through the proxy, also one whose name nobody here knows, because often only the proxy can look it up. The owner confirms the proxy with its place and reads which servers go through it. The way belongs to the server: if it fails, the other one is not tried. Another proxy, none, or a server that changed its way is another room. The proxy itself is refused as a server, also under another name that Orchard finds leading there, before the start and at each direct connection. A name that only the proxy knows could still lead to the proxy, and nothing here can tell. If the proxy is on this computer, a server with the number of Orchard itself is refused too.

A server that was confirmed as near and is not found for a moment changes nothing. Nothing starts until Orchard finds it again, and the owner is not asked. They are asked if it is found somewhere else.

**Nothing of the owner's can be written to.** That holds for a sign-in too, and a runner has to keep to two rules about it. A program that renews a sign-in uses up the old one, puts a new file in its place, and fails at that in a room. Then the owner has to sign in again. So a runner names the file only to read, and never the server that renews it. Orchard cannot know which server that is, so nothing here checks it. Before a start it makes sure that the sign-in still lasts. [Decision 008](../../docs/decisions/008-runner-contract.md#a-room-that-the-host-holds) has what was tried.

This is what Orchard refuses. [refused-rooms.json](refused-rooms.json) has a case for each, or the test of the files on disk does.

| Refused | Because |
|---|---|
| The home folder, or a folder with it inside | It holds the owner's sign-ins and private files |
| Orchard's data and private folders, also the runner's own one | They hold the tokens of other runs and what the runner signs in with |
| The folder of another plugin | It can hold what that plugin knows, and none of it is this one's business |
| `/proc`, `/sys`, `/dev`, `/run` and `/var/run` | A service behind a socket there would work for the agent outside the room |
| `/tmp`, `/etc`, `/etc/hosts` and `/usr` as a whole | Every room has its own there, and this would cover it. Something inside can be named. |
| A path through a link, or to something that is not there | It could lead elsewhere at the next start |
| Anything to write | See above. What an agent leaves there would also reach the next run. |
| A variable | It could hold a sign-in, and the owner would have to read it to agree |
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
