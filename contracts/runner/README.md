# Runner, format 1

A runner starts agents for Orchard and says what it sees of them. Omnigent, T3 Code and Orchard's own built-in runner each get a plugin that speaks this contract. Proposed. The Host does not use it yet. [Decision 008](../../docs/decisions/008-runner-contract.md) has the reasons and the steps to get there.

**The idea.** What a runner says is a report. Only a call to [Orchard's own tools](../worker-tools/README.md), with the token of that run, changes a task. So a runner may lose lines, be away or be wrong about the end, and no work is lost or accepted by mistake. Two things must never go wrong: a run starts at most one agent, and nobody takes its place while something of it may still run.

## The calls

[Requests](request.schema.json) and [answers](answer.schema.json) are JSON, one per line, in the same order. Every call about a run carries `run`, an identity that Orchard never gives out twice, and `files`, a folder on Orchard's disk for the runner's own notes. A runner can die at any time, and a new one goes on from these two alone.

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

An account lists the optional calls it takes, and Orchard sends no others. Within format 1 nothing is added to a call that exists. What comes later is a new optional call, so an old plugin stays valid.

## What a runner promises

- **An account ID stands for one fixed profile:** who is signed in, who pays and where the data goes. If one of them changes, it gets a new ID, and the owner confirms that.
- **`prepare` is a list of demands.** What a runner cannot meet or does not know, it refuses. `go` compares again. The same demands twice are fine. Other demands under the same `run` are refused.
- **One call at a time owns a run,** across all processes. Reading the notes, deciding, writing and acting belong together. A second call waits a moment and then says `unknown`, or `unseen`. So a call that lost its time can change nothing after a newer one.
- **It writes down first, then acts.** So a second `go` starts no other agent, and what a stop found is not lost with the program that led there. Notes that are torn, missing or about another run lead to `refused` or `unknown`, never to a guess.
- **`nothing` is final.** Nothing of the run is running, waiting or on its way, and nothing of it can ever start again, also when `go` was never confirmed. Anything less is `something` or `unknown`, with a reason. Helpers and commands that the agent started belong to the run.
- **Only this run's agent gets Orchard's tools.** The runner passes on the path of the token's file and never opens, copies or shows the file.
- **Only Orchard starts.** A runner never repeats, resumes or replaces a run by itself.
- **A permission or question has an ID of its own** for one action of one turn. `decide` and `answer` repeat the text that was shown, and count once. A `hint` carries no words, starts no turn and answers nothing.
- **A permission never comes as a question.** Only the owner decides one, but the project's Lead may answer a question. A runner that cannot tell them apart says `permission`.

## States that look alike

| Not the same | How to tell |
|---|---|
| Waiting and over | A runner looks for open permissions and questions before it says `over`, whatever its product calls the status. |
| Away and ended | `unseen` says nothing about the agent. The run stays active and its tool calls count. |
| Over and gone | `over` is about the agent's turn. Only `stop` says what is left. |
| Completed and done | `completed` means that the agent stopped talking. Only a call to Orchard's tools hands something in. |
| Unknown and none | `null` is unknown. `0` is a claim. Every key has to be there. |

## The log and its gaps

State and facts are whole in each `seen`. Only lines can go missing, and then `missing` says so. Orchard stores the lines together with `next` and asks for what comes `after` it. That also confirms them, so it asks once more after the last one.

A line about something that left this computer is marked `sent`. The runner keeps it until it is confirmed. If it cannot, it ends the agent, and `missing` says `sent` for the rest of the run. A runner that cannot see such actions says so in `seesSent`.

All text is untrusted, also a reason or a model's name.

## Examples and cases

[A whole run](example.json), [a lost start](lost-start.json), [missing lines](missed-lines.json), [a wait that looks idle](permission-looks-idle.json) and [lost contact](lost-contact.json). [refused.json](refused.json) and [refused-stories.json](refused-stories.json) list what must be refused, by a schema or by the [rules](../../scripts/runner_rules.py) about how lines fit together. The sentences under `then` are not checked yet.

[runner_cases.py](../../scripts/runner_cases.py) drives any runner as a separate program. What really happened comes from a [bench](fake/bench.py) beside it, never from the runner. The [fake](fake/runner.py) passes, also [with an honest limit](fake/limited.py). [Versions that each break one rule](fake/broken.py) must be caught.

```sh
ORCHARD_RUNNER_BENCH=path/bench.py mise exec -- uv run --python 3.13.12 --locked scripts/check-contracts.py RunnerCases
```

A runner is ready when each skipped case has a written reason. The fake runs no real process, so these are not covered yet: that the agent can use the tools, works in its folder, and that the sandbox and a clean setup hold.
