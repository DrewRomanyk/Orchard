# Should Orchard use a code graph?

[Combined decision report](report.html) · [Engineering pack evidence](README.md)

**Keep targeted search as the default.** CodeGraph returned more text than focused search on this small Rust project, and missed two important references. Keep the option to test graph navigation for unfamiliar cross-module tasks in a larger repository. This trial measured retrieval, not model billing or the effect of a skill on task completion.

## Where context went

The parent conversation before this evaluation contained 153 shell activity records. From the request to set up the local repository through the previous report there were 87. Five commands explicitly displayed Rust source through `cat` or `head`, sometimes mixed with other output. This narrow count excludes tools in other threads, source embedded in edits, tests and indirect reads. It measures the opportunity for this specific use of graph lookup, not all code work.

Of 384,653 characters of captured command output in that window, 262,487 belonged to lines at least 80 characters long after trimming. Within that subset 141,119 characters (54%) were in lines seen verbatim in an earlier command. Counted exact untrimmed lines, excluding newlines and repeats first introduced inside the same command. Seven activity records were flagged truncated. These are visible-output proxies. Repeated instructions, evidence for independent reviewers, session recovery and test results can be necessary. Neither cost nor a recoverable token percentage follows from these counts.

Start each continuation with the latest decision, revision, changed paths, outstanding checks and links to the evidence. Read a full document again if it changed or if the decision needs the original. For a fresh reviewer, keep prior answers out of a blind pass. Keep the long evidence in artifacts and pass along the specific question and relevant excerpts.

## Measured comparison

Used `@colbymchenry/codegraph@1.6.7` via a temporary npm prefix, with Node from mise for the launcher, on Apple silicon. Copied 59 nonignored files including pending changes into a disposable Git repository. Four Rust files (452 lines), one JavaScript file and one Python file were indexed. No existing checkout, T3 registration or user skills were changed by the trial. Disabled telemetry for the benchmark and used temporary local homes and stdio sessions. The repository contains a substantial amount of Markdown, which this index did not cover.

Seven independent requests asked for a known Rust method's definition and direct call sites. Counted the resulting text with tiktoken 0.14.0, `o200k_base`. No model ran these searches. The counts exclude assistant output, input instructions, tool definitions, transport, caching, retries and any additional verification. They do not represent provider invoices.

| Method | Whole files | Focused | MCP | Sites shown |
|---|---:|---:|---:|---:|
| `approve_implementation` | 1,820 | 626 | 901 | 7 of 9 |
| `advance_design` | 1,820 | 299 | 491 | 5 of 5 |
| `pending` | 1,820 | 272 | 478 | 6 of 6 |
| `acknowledge` | 1,820 | 180 | 322 | 2 of 2 |
| `ancestors` | 550 | 319 | 333 | 6 of 6 |
| `depends_on` | 550 | 203 | 271 | 4 of 4 |
| `evaluate` | 798 | 323 | 391 | 7 of 7 |
| **Total** | **9,178** | **2,222** | **3,187** | **37 of 39** |

- **Whole files** concatenates each relevant definition and caller file once per problem. The same files count again for another problem. With perfect reuse, reading the four distinct Rust files once was 3,168 tokens. The 65% improvement over repeated full reads depends heavily on this baseline.
- **Focused** uses `rg -n -t rust` for the definition and dot calls, plus the method body through its matching indentation with `sed`. This includes the search hit and returned body, but no wasted searches. Exact names, unique method definitions and simple Rust layout favor this path.
- **MCP** uses the default `codegraph_explore` tool over a prebuilt index with just the method name. Count both listed callers and grouped test locations. All seven bodies appeared. The graph omitted two [concurrent approval calls](../../../../journeys/recover-approval.rs) inside `tokio::try_join!` at lines 58–59. Both the CLI caller list and MCP result missed them. The index reported no direct tests for that method despite the journey exercising it. Do not infer that all Rust macros fail from this one case.

Median of per-method medians over five warm repetitions was 1.5 ms for an existing MCP connection and 21.7 ms for three local search subprocesses. That comparison includes process startup only on the search side. It omits MCP setup, indexing and model turns. The first initialization took 1.34 s and the initial database occupied about 0.43 MB. These timings cannot establish which agent finishes faster.

## Five simultaneous worktrees

Used one disposable root and four linked Git worktrees, each with a local index and a separate `codegraph serve --mcp --path <root>` client. A CLI query in an uninitialized linked tree failed explicitly. Five rounds inserted or renamed one uncommitted caller of `ancestors` per tree using distinct markers. Every round queried the method immediately and again after a 250 ms pause. The final quiet check followed an additional three seconds.

| Probe | Current marker anywhere in reply | Current caller listed as a graph edge | Responses with a freshness warning |
|---|---:|---:|---:|
| Immediate | 1 / 25 | 0 / 25 | 21 / 25 |
| After a 250 ms pause | 2 / 25 | 0 / 25 | 25 / 25 |
| After edits settled | 5 / 5 | 5 / 5 | 0 / 5 |
| Explicit sync, separate sequence | 5 / 5 | 5 / 5 | 5 / 5 |

The few early matches were in current source excerpts. Four immediate responses omitted the new caller without warning. No marker from another tree appeared in 55 watcher replies. After restoring the files all five queries dropped the markers. This exercise covered a burst of edits, not large branch switches, network filesystems or every possible race.

Five separate synchronous refreshes in a single watched tree took 523–537 ms each, median 527 ms. The watcher reported lock contention, temporarily disabled itself, then re-armed. A subsequent edit appeared after 3.5 seconds. Across five resident daemons one process snapshot totaled about 796 MiB of RSS. RSS double-counts shared pages. It is not an estimate of exclusive memory or a linear capacity forecast. The trial watchers were stopped and the disposable binaries and checkouts removed.

## How to run it if a larger project warrants a trial

Pin the tested tool version with mise on each machine. Share the version, exclusions and cases through Git. Build a disposable index in each active worktree only when a structural query needs it. Resolve the exact checkout root and pass it to the client. Avoid a central mutable database for uncommitted work and skip unconditional checkout hooks. Let the watcher batch ordinary edits, with a single writer for explicit refreshes. Read changed files directly and cross-check consequential impact claims with the compiler, focused search or tests. Reject graph-only evidence for approval, release or deletion.

Compare matched tasks with and without the index across unfamiliar entry points, cross-file reasoning, real edits and rapid branch changes. Include wrong turns, cached and uncached input, tool schemas, missed callers, time to verified completion, installation and resident resource use. Adopt only where total context falls without losing correctness. A version shared across machines does not guarantee identical indexes.

## Checking the supplied comparison

Only CodeGraph was run here. Other entries are documentation checks.

- [CodeGraph](https://github.com/colbymchenry/codegraph) describes a debounced watcher and stale-file warnings. The local trial contradicts the claim that every query is fresh.
- [Codebase Memory MCP](https://github.com/DeusData/codebase-memory-mcp) documents separate linked worktrees and uncommitted change detection. That leaves open how quickly a particular query catches up. Consider this for service and infrastructure tracing.
- [Graphify](https://github.com/Graphify-Labs/graphify) supports mixed documents and an optional watch command. A committed graph is not necessary for that use case. Avoid treating a shared snapshot as the current state of an editing worktree.
- [SpannerCG](https://github.com/cloudspannerecosystem/spannercg) supports shared publication, optional SCIP information and local Spanner Omni experiments. A shared published graph can help team-wide navigation at a known revision. It does not include arbitrary local edits. No cloud price assumption was needed here.
