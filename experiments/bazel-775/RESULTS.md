# Keep Cargo and pnpm

On df7a8980d250f507316aae1cbdff4534d417dd72, isolate generation first (#777), then compare affected checks with full checks in shadow mode (#776). Do not switch Orchard to Bazel on this evidence. The smaller generator plus a local selector was faster in all five cases. Both approaches need to know about readers outside Rust's module graph. Removing the generated file can eliminate its Git conflicts independently of Bazel. It cannot settle two migrations claiming store version 118.

## Measured seconds to a result

Linux x86-64 on one shared PC. Each cell is a median of three serial invocations, with the individual elapsed seconds in parentheses. A dash means not measured. Minutes are the sum of the observations in that row, including retries (none). Rows with different coverage have different totals.

| Method | Clean | Unchanged | Contract | Web | Migration | Minutes |
|---|---:|---:|---:|---:|---:|---:|
| Current full slice | 124.63 (121.15, 127.81, 124.63) | 10.20 (10.11, 10.20, 10.53) | 19.32 (19.32, 18.62, 19.43) | 10.69 (10.86, 10.69, 10.07) | 29.43 (24.59, 29.43, 30.75) | 9.64 |
| Current --changed projection | — | 0.03 (0.03, 0.03, 0.03) | 9.24 (9.24, 9.15, 9.35) | 0.17 (0.17, 0.17, 0.18) | 23.13 (22.64, 23.13, 23.34) | 1.62 |
| Bazel | 83.60 (83.31, 83.60, 84.57) | 0.19 (0.30, 0.19, 0.18) | 9.42 (9.42, 9.30, 9.67) | 0.34 (0.39, 0.34, 0.34) | 25.83 (25.32, 25.95, 25.83) | 5.98 |
| Small generator + local selection | 70.01 (69.45, 70.01, 70.27) | 0.04 (0.05, 0.04, 0.04) | 4.64 (4.64, 4.58, 4.75) | 0.19 (0.23, 0.19, 0.19) | 16.04 (14.00, 16.22, 16.04) | 4.51 |
| nextest, full slice | — | 18.56 (12.36, 19.28, 18.56) | — | — | — | 0.84 |
| Primed sccache, full slice | 113.55 (116.49, 113.55, 112.84) | 10.73 (10.73, 10.57, 10.93) | — | — | — | 6.25 |

Clean means empty target or Bazel clean with downloads, installed web packages, filesystem cache and Bazel server available. Each edit starts from a passing base, with the base restored between edits. Wall times exclude preparation, lock wait, resets, probes and validation. Jobs used the heavy lock, four Cargo jobs, at most four Rust tests per target at a time and one Bazel test target at a time. The first combined clean Cargo sample ran at ordinary priority, the repeat harness used nice +10. Shared load varied. No ratios here predict queue speed.

The sccache seed took 126.49 seconds with 144 misses. All three subsequent fresh targets hit 144 of 144 eligible compilations, the warm runs requested none. The local cache used 90 MiB. The median improvement over a fresh full slice was 11.08 seconds. For #61, confirm any gain on real checkouts, including adverse timestamps and changed flags, before sharing even registry products. Nextest supplied process isolation Orchard already has. The narrower runner-only selection in #63 is outside this slice and would not change full queue checks.

## What each edit reached

The full slice always ran 294 core tests, 42 store tests, the real export test and 20 Node tests. All three clean graphs used the same test names. Rust library tests only. The reduced graph retained 134 of 191 lockfile packages, all at the original versions and checksums. The local projection uses whatToCheck and reachesProgram with the corresponding file diffs and a fixed Cargo feature set. Timings omit the rest of check.mjs, including git discovery, lint, builds outside these targets and browser tests.

| Input | Current --changed projection | Bazel | Local selection |
|---|---|---|---|
| Clean | — | All | All |
| Same passing base | None | None | None |
| Host NOT_READ and corresponding generated diff | Export, talk | Store scanner, export, talk | Store scanner, export, talk |
| Page refusal matching | Talk | Talk | Talk |
| Store version 118 and new SQLite index | Store, export | Store including scanner | Store including scanner, export |

Bazel reused 0, 4, 2, 3 and 2 of four test targets respectively, in every round. The exporter is a build action. On the migration Bazel rebuilt the export binary and reused the generation result. The local selector reran generation, compared the output bytes and reused the page result. Both paid for a dependency on store because the Rust exporter reads LONGEST_FOR_LEAD.

## Decision boundary

This first comparison excludes the [stage two follow-up](long/RESULTS.md). It included no Host journeys, browser execution, second worktree, remote worker, Mac, CI, actual merge, queue wait, conflict count or runner-minute extrapolation. The full control is the entire tested slice. No estimate of savings against a 20–40 minute queue run follows from this experiment. The competing designs both need explicit handling of non-code inputs. Bazel would also add a second toolchain and dependency graph, Rust build-script settings, test wrappers, runfiles and browser packaging. Keep broader coverage when dependencies are uncertain.

## Faults, each tried once per applicable path

The control was the complete slice at the same faulty inputs. Both Bazel and local selection caught every observed failure. Restoring the base passed on all three, with generated bytes equal to the tracked reference.

| Mutation | Full slice | Bazel | Local selection | --changed projection |
|---|---|---|---|---|
| Show four newest steps instead of five on a clean build, then rerun unchanged | Talk test 11 failed twice | Same | Same | Web diff failed. Empty diff missed it |
| Make NOT_READ equal NOT_ANSWERED | Talk test 8 failed | Same | Same | Same |
| Combine a new NOT_READ prefix and a web normalization that rewrites just that prefix | Both halves green alone, test 8 failed together | Same | Same | Same |
| Index a missing column | 32 store failures | Same names | Same names | Same names |
| Remove contracts/waits/cases.json | Core compile failed | Missing declared input | Missing input while hashing | Core compile failed |
| Add an unaccounted review_rights reference in Host types | Only the store repair scanner failed | Same | Same | Missed it |

The last probe uses a string in a dead function to trip the existing source scanner. It changes no authority. The empty-diff case simulated a failing reference by supplying the selector with no paths while retaining the broken web source. It shows why prior passing evidence matters. These are limitations of the projected selection, not failures observed in the live queue. The string edits and version bump are synthetic. No production database was touched.

All timed harness invocations together took 45.73 local runner minutes including the one cache fill, negative probes and base restores. That total excludes initial setup and debugging, including an empty Bazel glob and a wrong test module name corrected before measurement. The preliminary split Cargo invocation took 145.08 seconds and rebuilt shared dependencies. The table uses one combined Cargo graph. No retries were needed for the recorded passing samples.
