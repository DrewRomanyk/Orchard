# Runner, format 1

A runner starts agents for Orchard and says what it sees of them. Omnigent, T3 Code and Orchard's own built-in runner each get a plugin that speaks this contract. Proposed. The Host does not use it yet. [Decision 008](../../docs/decisions/008-runner-contract.md) has the reasons and the steps to get there.

**The idea.** What a runner says is a report. Only a call to [Orchard's own tools](../worker-tools/README.md), with the token of that run, changes a task. So a runner may lose lines, be away or be wrong about the end, and no work is lost or accepted by mistake. Two things must never go wrong: a run starts at most one agent, and nobody takes its place while something of it may still run.

## The calls

[Requests](request.schema.json) and [answers](answer.schema.json) are JSON, one per line, in the same order. Every call about a run carries `run`, an identity that Orchard makes up and never gives out twice, and `files`, a folder that Orchard keeps for the runner's own notes. A runner can die at any time, and a new one goes on from these two alone.

| Call | Does | Answers | No answer means |
|---|---|---|---|
| `describe` | Lists accounts, who pays, what they reach and what they can do | Each ability is `yes`, `no` or `unknown` | Not ready |
| `prepare` | Gets one run ready and starts no agent | `prepared`, `refused` | Ask the same again |
| `go` | Starts the agent, **once** for each run | `started`, `refused`, `unknown` | `unknown`. Look, and never repeat it. |
| `look` | Tells the state and facts now, and the log since a place | `seen`, `unseen` | `unseen` |
| `stop` | Closes the run for good | `nothing`, `something`, `unknown` | `unknown`. Ask again. |
| `hint`, optional | Tells the running turn that a message waits in `take_messages` | `taken`, `outdated`, `unknown` | `unknown` |
| `decide`, optional | Settles one permission, as the owner chose | `taken`, `outdated`, `unknown` | `unknown`. Look. |

**New calls.** An account lists the optional calls it takes, and Orchard sends no others. Within format 1 nothing is added to a call that exists. What comes later is a new optional call, so an old plugin stays valid.

## What a runner promises

- **`prepare` is a list of demands.** It names the account, who pays and what it reaches as the owner confirmed them, the setup, sandbox, model, folder and tools. What a runner cannot meet or does not know, it refuses. `go` compares again. The same demands twice are fine. Other demands under the same `run` are refused.
- **It writes down first, then acts.** A runner notes that it starts before it starts, so a second `go` never starts another agent. It notes what it found before it ends anything, because afterwards nothing may lead there.
- **`nothing` is final.** Nothing of the run is running, waiting or on its way, and nothing of it can ever start again, also when `go` was never confirmed. Anything less is `something` or `unknown`, with a reason. Helpers and commands that the agent started belong to the run.
- **Only this run's agent gets Orchard's tools.** The runner passes on the path of the token's file and never opens, copies or shows the file.
- **Only Orchard starts.** A runner never repeats, resumes or replaces a run by itself.
- **A permission has an ID of its own** for one action of one turn. `decide` repeats the text that the owner saw, and it counts once. A `hint` carries no words, starts no turn and answers nothing. A question that the product itself asks is answered in the product's own window.

## States that look alike

| Not the same | How to tell |
|---|---|
| Waiting and over | A runner looks for open permissions and questions before it says `over`, whatever its product calls the status. |
| Away and ended | `unseen` says nothing about the agent. The run stays active and its tool calls count. |
| Over and gone | `over` is about the agent's turn. Only `stop` says what is left. |
| Completed and done | `completed` means that the agent stopped talking. Only a call to Orchard's tools hands something in. |
| Unknown and none | `null` is unknown. `0` is a claim. Every key has to be there. |

## The log and its gaps

State and facts are whole in each `seen`. Only lines can go missing, and then `missing` says so. Orchard stores the lines together with `next` and asks for what comes `after` it. That also confirms them.

A line about something that left this computer is marked `sent`. The runner keeps it until it is confirmed. If it cannot, it ends the agent, and `missing` says `sent` for the rest of the run. A runner that cannot see such actions says so in `seesSent`.

All text is untrusted, also a reason or a model's name.

## Examples and cases

[A whole run](example.json), [a lost start](lost-start.json), [missing lines](missed-lines.json), [a wait that looks idle](permission-looks-idle.json) and [lost contact](lost-contact.json). [refused.json](refused.json) lists changes that must be refused, by a schema or by the [rules](../../scripts/runner_rules.py) about how lines fit together. The sentences under `then` are not checked, because the Host does not do them yet.

[runner_cases.py](../../scripts/runner_cases.py) drives any runner as a separate program and kills it in between. What really started, ran and was allowed comes from a [bench](fake/bench.py) beside it, never from the runner. The [fake](fake/runner.py) passes. [Versions of it that each break one rule](fake/broken.py) must be caught.

```sh
ORCHARD_RUNNER_BENCH=path/bench.py mise exec -- uv run --python 3.13.12 --locked scripts/check-contracts.py RunnerCases
```

What a bench does not offer shows as skipped. A runner is ready when each skipped case has a written reason. The fake runs no real process, so these are not covered yet: that the agent can use the tools, works in its folder, and that the sandbox and a clean setup hold.
