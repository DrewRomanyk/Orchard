# Stage two

**Partly.** Keep Cargo and pnpm. Generate the TypeScript separately (#777), derive Rust reachability from Cargo, explicitly register non-Rust readers and compare proposed skips against full runs (#776). Try sharing trusted build products on identical workers before maintaining a second build graph. The reason to revisit Bazel is repeated cold compilation on interchangeable workers. Measure how much of the actual queue that accounts for first. This experiment does not price transfer, CI setup or merge conflicts.

## Build once, run everywhere on this PC

Median seconds of three serial runs followed by observations. [Reproduction and method](README.md).

| Location | Build | Disk hits per build | Four tests together | Reused passes |
|---|---:|---:|---:|---:|
| A, worktree with empty action cache | 214.77 (216.72, 209.70, 214.77) | 0/212 | 24.68 (24.56, 24.68, 25.95) | 0/12 |
| B, other worktree | 1.86 (1.91, 1.86, 1.77) | 212/212 | 24.68 (24.68, 24.50, 24.97) | 0/12 |
| C, archive in another home | 1.79 (2.07, 1.75, 1.79) | 212/212 | 25.15 (25.15, 24.39, 25.24) | 0/12 |

The denominator excludes 718 internal operations. All builds produced the same 212 non-internal actions. In the first round Git moved from the system PATH into the test data after A's build and before any measured Bazel test. The added runfiles did not invalidate any of B or C's 212 actions. The two other rounds had the final declaration throughout. A real machine transfer was simulated only by changing paths and homes on this same Ubuntu installation. A local disk hit has no network cost.

Cache the compiled binaries and generated assets only with matching, trusted build inputs and platform. All four long targets carry external and no-cache tags. Timed tests also disabled test result caching explicitly. Every test ran under linux-sandbox. Git operations, Host ports, nested project sandboxes, scheduling of stand-ins, crash recovery, browser state and local tools can all vary independently of the declared source. Three green runs do not make a previous green result valid merge evidence.

## Warm individual invocations

Median seconds with all three observations. Each cell includes command startup and fixture setup. The current runner does discovery. Bazel sets up runfiles and a private writable copy of the data and browser. The desktop case is Playwright's main-path.spec.ts against a real Host. The Rust rows are one named case in each file, not the entire integration test binaries.

| Case | Current | Bazel |
|---|---:|---:|
| right-repository, Git and acceptance | 2.99 (2.97, 2.99, 3.07) | 3.01 (3.01, 3.01, 3.24) |
| one-agent-per-phase, scripted agent continuing | 3.26 (3.30, 3.26, 3.26) | 3.39 (3.42, 3.34, 3.39) |
| killed-host, interrupted edit and restart | 8.55 (8.53, 8.61, 8.55) | 8.22 (8.15, 8.22, 8.55) |
| Desktop, empty Orchard through accepted branch | 8.23 (10.10, 8.23, 8.19) | 10.98 (10.35, 10.98, 11.32) |

These samples support a build reuse argument. There is no consistent speedup on the tests themselves. There is no cold Cargo comparison in this stage. The control built once to prepare the warm cases. Stage one's smaller cold comparison cannot be extrapolated to this graph.

## What changed the build keys

Each probe cleaned B's outputs and started from a fresh copy of the corresponding A cache. These are measured perturbations of a pinned toolchain. The variable was added for the experiment. The project does not need it.

| Change in B | Median build seconds and samples | Hits every time |
|---|---:|---:|
| Absolute worktree path in an unused client environment variable | 1.64 (1.64, 1.66, 1.58) | 212/212 |
| Same name and value explicitly added via --action_env | 207.99 (204.70, 207.99, 209.62) | 50/212 |
| One extra --cfg for the right-repository Rust target | 3.96 (4.24, 3.96, 3.85) | 211/212 |

Changing location alone worked. Adding a path to the shared action environment invalidated 162 actions, even without a source edit. This isolates the effect of declaring an extra environment entry. It does not separate its presence from the value being absolute. Keep path-dependent configuration local to the few actions that need it, and model tools that actually affect results. An undeclared tool change can also give a false hit.

## What failed when inputs went missing

These are individual negative checks, not timed samples. The suite kept the Host's own restrictions. The launching shell checks the named case exists so a rename cannot silently select zero Rust tests.

| Omitted declaration | Observation |
|---|---|
| Git journey, packs/engineering/pack.json | Host named the missing pack and stopped |
| Scripted phase, packs/orchard/pack.json | Host named the missing pack and stopped |
| Restart, extensions/run-checks/main.mjs | Checks were unknown. The Host refused acceptance with HTTP 422 |
| Desktop, web/tests/host/proxy.ts | Playwright failed to load the fixture |
| Demo packaging, story.json excluded from the glob | **Wrong success** building the lists. The output contained 93 entries. Only comparison with Cargo's 94 caught it. This probe built the lists alone |

There was another wrong success while bringing up the graph. On symlink inputs build.rs produced an empty list and the Host still compiled. The final graph copies the tree and checks the count against staged files. The demo probe also checks sorted names against Cargo's independent list. A count against the declared subset alone cannot protect an omitted file. Vite required mock/vite.ts even for a production build. Placing Node outside the temporary mise installation also led to unknown results until the tool was in a location the Host permits.

**Stage one faults repeated in the extended graph.** Showing four steps instead of five passed all four long targets but failed talk test 11 twice, including the unchanged retry. Equating the two Rust refusal strings failed talk test 8. The Rust prefix and web normalization each passed alone and failed test 8 together. The invalid SQLite index produced 32 missing-column diagnostics. The store scanner caught the extra review_rights reference in Host types. Deleting contracts/waits/cases.json stopped the core build. All eight targets passed on restoration. These were targeted probes. Only the four-step fault also ran all four long cases. No broader fault coverage is implied.

## Adding a crate, a journey and a page

Measured changes to declarations and selectors, counting each nonblank line added or edited once. Product implementations, test bodies, the standard test headers and the generated lockfile are common to both approaches and excluded. Raw counts depend on formatting, so the declarations are named here too.

| Synthetic addition | Common Cargo lines | Current scripts | Bazel after the macros |
|---|---:|---|---|
| Independent orchard-growth library with one unit test | 10, workspace membership and package manifest | 2 selector edits and 1 new check of selection | 0 handwritten, 2 generated declarations |
| New Host integration test connecting one Git project | 3 for its test entry | 0 | 1 journey call naming file and exact case |
| New Playwright Host file opening the repository chooser | 0 | 0 | 1 desktop call naming file |
| Total besides product and test bodies | 13 | 2 code + 1 test | 2 code + 2 generated |

The first repository check with the new crate failed on contracts/waits/cases.json. It expects every crate to be covered. The probe added growth to that mapping and to the direct crate path rule, and added a selector example. The repository check passed. The existing journey and Playwright conventions covered the new files. Both runners passed all three new tests. This is a marginal cost after writing the macros. A new fixture shape or a new kind of program would need its own inputs and launcher.

The short generator reads cargo metadata --no-deps and emits a library and unit test only for dependency-free conventional libraries. crate_universe supplies external crates, while the workspace's own targets and runtime data need separate handling. Cargo metadata can also supply source roots, integration test targets, editions, direct dependencies and feature information with the resolved graph. It cannot tell which case starts the Host, which packs it opens, which checks need a sandbox, or which page imports a fixture at runtime. The SQL files, demo staging, export step, toolchain settings, Host layout, Vite inputs and Playwright runtime are explicit. The broad globs trade some invalidation for fewer declarations. A production generator would also have to handle build scripts, platform dependencies, proc macros, dev dependencies and features.

## What could disappear

**Nothing can be removed from the current check on the strength of four cases.** There is no whole script to delete. The first column below counts nonblank lines excluding standalone comments at df7a8980d2. The other columns are an estimate of code that could be replaced after a full migration. They are gross counts, before paying for equivalent behavior. See count.py for ranges and counting convention.

| File | Measured lines | Replaceable code | Replaceable tests | What would take their place |
|---|---:|---:|---:|---|
| scripts/what-to-check.mjs | 110 | 90 | 0 | Lines 20–76, 97–135, 144–157, 163–171. Targets for all checks, reverse dependencies over both revisions and a conservative fallback for missing inputs |
| scripts/check.mjs | 920 | 14 | 0 | 92, 94, 451–459, 467–470. Selection adapter and ordering the page and Host builds through dependencies |
| scripts/rust-files.mjs | 36 | 4 | 0 | 52–55. Only testsWith, once the service selector can query the graph too |
| scripts/check-repo.mjs | 254 | 0 | 45 | 138–184. Replace the selector examples with graph tests including exclusions. Keep the external reader audit |
| scripts/check.test.mjs | 1,176 | 0 | 0 | Still tests scheduling, coverage, evidence and retries. Some expectations change |
| scripts/rust-tests.mjs and rust-tests.test.mjs | 207 + 283 | 0 | 0 | Discovery, process isolation, time budgets, long cases first, serial demo runs, Mac marks, partitions, untried cases and evidence |
| scripts/nearest.mjs and nearest.test.mjs | 80 + 89 | 0 | 0 | Nearest function and case selection inside a target |
| **Conditional total** | | **108** | **45** | No net savings implied |

The inventory leaves near, quick, strict, guards, programs, repeat, chance, divide, weights, failed-pages, lane, merge, the GitHub adapters, worker checks, data numbering, contract checks, browser coverage and permissions in place. BUILD rules do not know Orchard's merge or retry policy. A target for a whole journey file also loses the ability to choose or repeat individual cases unless something enumerates them.

**New measured surface.** The first slice has 124 lines across the module, BUILD and two launchers. This extension adds 72 lines of declarations, 43 of macros, 22 of launcher and 5 of package and browser staging. That is 266 lines supporting only a slice, plus a limited 20-line prototype generator. These counts omit the benchmark driver, materializing the exporter crate root, preparing the Linux manifest, tool installation, generated outputs and all product test bodies. The added test wrappers are infrastructure, not new behavior tests. A production migration also needs platform toolchains, source and runtime input discovery, stale graph checks, negative tests, reporting and cache trust policy. No estimate is assigned to that work.

## Limits

No Mac, second physical computer, alternate compiler installation, remote cache, CI, production queue, full journey suite, phone, WebKit, service, release build, real agent account, conflict counts or flake-rate estimate. The compiler probe changes one rustc option. The local home simulation uses identical dependency and browser archives. Timings do not include bootstrapping a new worker or transporting artifacts. The Linux-only graph and the gold linker warning from stage one remain limitations. No timing here predicts the duration of a 20–40 minute joined check.
