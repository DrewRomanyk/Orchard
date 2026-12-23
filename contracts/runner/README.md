# Runner, format 1

A runner starts agents for Orchard and says what it sees of them. Omnigent, T3 Code and Orchard's own built-in runner each get a plugin that speaks this contract, and the Host knows nothing else about them. Proposed. The Host does not use it yet. [Decision 008](../../docs/decisions/008-runner-contract.md) has the reasons, what each runner can do and the steps to get there.

**The idea.** A runner's word is a report. Only a call to [Orchard's own tools](../worker-tools/README.md), with the token of that run, changes a task. So a runner may lose lines, be away or be wrong about the end, and no work is lost or accepted by mistake. Two things must never go wrong: one run has at most one agent, and nobody takes a run's place while something of it may still run.

## The calls

[Requests](request.schema.json) and [answers](answer.schema.json) are JSON. A separate program gets one request per line on standard input and gives one answer per line on standard output, in the same order. Orchard starts it once for each run. It can die at any time, and a new one goes on from the handle alone.

| Call | Does | Answers | No answer means |
|---|---|---|---|
| `describe` | Lists accounts, whether they are ready and what each can do | `yes`, `no` or `unknown` for each ability | Not ready |
| `prepare` | Gets one run ready and starts no agent | `prepared` with a handle, or `refused` | Ask again. Whatever the first try left never starts. |
| `go` | Starts the agent, **once** | `started`, `refused`, `unknown` | `unknown`. Look, and never call it again. |
| `look` | Tells the state now, the facts so far and the log since a place | `seen` or `unseen` | `unseen` |
| `send` | Brings the agent a message | `steered`, `queued`, `refused`, `not_supported`, `unknown` | `unknown` |
| `decide` | Settles one permission, as the owner chose | `taken`, `outdated`, `not_supported`, `unknown` | `unknown`. Look. |
| `stop` | Ends everything of the run and says what is left | `nothing`, `something`, `unknown` | `unknown`. Ask again. |

**The handle comes before the start.** Orchard stores it, then calls `go`. After a crash or a lost answer the handle leads to the one agent there can be. A runner that only starts and creates in one step picks its own request ID as the handle.

**`prepare` is a list of demands.** A runner that cannot meet one, or does not know whether it can, refuses. Orchard compares with `describe` before it offers the start, and the runner looks again right before it. Anything that is only nice to have is no demand and shows as unknown.

## States that look alike

| Not the same | How to tell |
|---|---|
| Waiting and done | `waiting` names each permission or question. A runner looks for those before it says `over`, whatever its product calls the status. |
| Away and ended | `unseen` says nothing about the agent. The run stays active and its tool calls count. |
| Turn over and gone | `over` is about the agent's turn. Only `stop` with `nothing` says that nothing is left, and only then may another worker start. |
| Completed and done | `completed` means that the agent stopped talking. A run that never handed anything in through Orchard's tools has failed. |
| Unknown and none | `null` is unknown. `0` is a claim. Every key has to be there, so nobody forgets to say which. |

## The log and its gaps

Everything that matters is whole in each `seen`: state and facts. Only log lines can go missing. Orchard keeps the lines together with `next` and asks for what comes after it. A runner that is not sure to have them all sets `missed`, and the log shows the gap. Orchard looks until no line is left before it settles a run that is over.

A line about what an agent sent out of this computer must never be dropped in silence. A runner that cannot keep one ends the run.

## Rules without a field

- **The token stays in its file.** The runner passes on the path in `tools.args` and never opens, copies or shows the file. The program it starts there reads it.
- **Orchard is the only one that starts again.** A runner never repeats, resumes or replaces a run by itself.
- **A message that counts goes through Orchard.** `send` only says that one waits in `take_messages`. So a repeated or lost `send` does no harm, and Orchard knows what was read. Orchard sends no such hint while a run waits, because it could be taken for the answer.
- **Only the owner's tap leads to `decide`.** It covers one request. It approves no design and no result.
- **All text is untrusted,** also a reason or the name of a model.

## Examples

`orchard` is a request, `runner` its answer, `agent` a call to Orchard's own tools, and `then` says what follows from it. The two kinds of JSON are checked. What `then` says is not, because the Host does not do it yet.

- [A whole run](example.json) with a message and a permission
- [The answer to a start is lost](lost-start.json)
- [Lines are missing after a reconnect](missed-lines.json)
- [A wait for a permission looks idle](permission-looks-idle.json)
- [The runner cannot be reached](lost-contact.json)

[refused.json](refused.json) lists changes to the first of these that must be refused.

## Cases for every runner

[runner_cases.py](../../scripts/runner_cases.py) speaks to any runner as a separate program, kills it in between and compares what it says. `scripts/check-contracts.py` runs the cases against a [fake](fake/runner.py), and then against ten versions of it that each break one rule and must be caught.

```sh
ORCHARD_RUNNER_BENCH=path/bench.json mise exec -- uv run --python 3.13.12 --locked scripts/check-contracts.py RunnerCases
```

A [bench](fake/bench.json) names the command and the first message that makes an agent finish, work on, ask, talk, crash or vanish. An agent it cannot offer leaves a case out, which shows as skipped. A runner is ready only when none is skipped without a written reason.

**Not covered yet:** that the agent reaches Orchard's tools, works in its folder, and that the sandbox and a clean setup hold. The fake has no agent that could show it. The first bench with a real process adds these.
