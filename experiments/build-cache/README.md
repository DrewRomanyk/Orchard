# Build cache trial · review before pushing

This is a timing experiment on the public repository. It has no authority to approve a change. The only trigger is a push to `o/build-cache-trial` by the reviewer after the queue and 6.1 are clear. No release, queue or production workflow changes. No separate service, shared target, test result reuse or artifact upload. No hosted observations from the trial yet.

## Who could change what runs

[Decision 005](../../docs/decisions/005-join.md#githubs-own-computers-check-pull-requests) trades a fresh build for isolation. Its earlier tool experiment cut setup from 56 s to 13–21 s by overlapping downloads. Keeping other crates saved 49 s in one local try. [#61](https://github.com/Zulbi-Labs/Orchard/issues/61) asks for a private target, trust boundary, eviction, misleading timestamp checks and a measured net gain. The Bazel 215→2 s sample in `o/bazel-comparison` hit one PC's local disk. It timed no transfer.

* A contributor can control code, tests, manifests, build scripts, tools and workflow edits on a branch. A saved build script or proc macro can run during compilation. Objects and incremental data can enter the Host and test binaries. A cached test executable can fake a pass. A release that restored any of these could ship the wrong program. Treat every readable cache as public, including to forks.
* GitHub scopes [pull request caches](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching) to the merge ref. The dangerous exception here is code checked out by a dispatch **on main**. The try, whole rehearsal and Mac workflows can execute branch code there. Its cache scope follows the triggering ref. Read-only repository permissions alone do not remove cache write access. Commits 69b940ba5, d57a70fe4, 40866d6eb and 2d7504817 explicitly disabled it for try, Mac, queue and whole. At df7a8980d, github.yml and check.yml have no cache action and omit cache-mode. The queue hands its Linux build to jobs in the same attempt.
* A writer to the trial branch or compromised seed tool can influence this experiment. Only the two hosted seed jobs get [write-only cache access](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#cache-mode). Other jobs get read or none. Keys bind the trial, run, attempt, SHA and mode. Only a full hit matching the seed's separate SHA-256 output can supply the inner tar. No prefix restore. Digest checks detect damage, not a dishonest producer. No production reader exists. Retention and eviction still consume the repository's shared cache quota.
* For any later adoption, allow writes only from reviewed, protected main pushes on clean hosted machines. Never run PR code there. Keep dispatches, PRs and forks unable to seed anything trusted. Grant queue jobs read at most, keep releases entirely cold with fresh targets and cache-mode none, and prohibit other main-scoped writes. Separate cache versions by platform, image, toolchain, lockfile, flags, features and profile. Require a trusted digest outside the cache and discard partial restores. A name alone cannot enforce trust. Do not adopt until those boundaries and [#61](https://github.com/Zulbi-Labs/Orchard/issues/61)'s invalidation and deliberate-failure probes are verified.

## Before the trial

Elapsed seconds from the start of Review to the end of Orchard queue. The columns after Build are maxima within each concurrent group. These three runs had different changes and repeats.

| Run | Total | Build | Rust | Host | Pages | Mac Rust |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [#749](https://github.com/Zulbi-Labs/Orchard/actions/runs/53170646921) | 1736 | 407 | 1177 | 575 | 599 | 829 |
| [#754](https://github.com/Zulbi-Labs/Orchard/actions/runs/53175606476) | 1346 | 555 | 669 | 528 | 510 | — |
| [#756](https://github.com/Zulbi-Labs/Orchard/actions/runs/53210712760) | 1505 | 411 | 961 | 863 | 700 | 835 |

In #756 the 378 s Build step included 374.5 s for Rust tests, overlapping 15.9 s for Vite. Three Mac jobs independently compiled for 617.0, 510.4 and 461.4 s. [Draft #704](https://github.com/Zulbi-Labs/Orchard/pull/704) would put all Rust work on one Mac and everything else on another. The companion workflow is absent. No Mac time is credited to these Linux changes.

## Five slowest tests

Maximum observed seconds per distinct test, ranked across all three runs. Each Rust step logs its five longest invocations. A missing entry means no reported duration. The five largest observed times all came from Rust. Six processes can overlap, so these numbers include contention and cannot be added. [Seconds](seconds.json) separately records medians of the visible Rust invocations from #756 only.

| Test | #749 | #754 | #756 | Work observed in source |
| --- | ---: | ---: | ---: | --- |
| ask-to-open · approval_table::each_effect_of_an_approval_matches_what_happens | 504.5 | 433.6 | 470.8 | Tests permission rows and hold states. In #756 five simultaneous repeats took 461.9–470.8 each after a 248.2 s first run. |
| hold-a-merge · orders::a_hold_has_no_memory_after_a_link | 258.6 | 228.1 | 332.0 | Enumerates event orders starting with Link. |
| ask-and-hear · a_replacement_is_not_a_withdrawal_at_any_stage_of_a_merge | 280.2 | — | — | 192 combinations, each creating a new World, accepting earlier phases and starting the last phase. |
| hold-a-merge · orders::a_hold_has_no_memory_after_good_checks | 233.6 | 218.7 | 273.1 | Enumerates orders starting with ChecksGood. Both order tests prepare once and reuse transitions, copying the desk for each replay. |
| what-is-told · every_tap_is_for_the_screen_it_was_made_on | 212.7 | 187.8 | 262.7 | One long journey with a shared scripted Place and Host. |

In #756 the fifth longest was draft-from-a-design · a_merge_review_says_what_the_tap_can_do at 229.4 s. It recreates a reviewed change for four combinations of acceptance and automatic merge. The strongest setup candidate across the runs is the repeated World in [check_replacement](../../journeys/ask-and-hear.rs). Profile copying a pristine fixture before the combinations diverge. Preserve independent writable databases, Hosts, Git histories and browser sessions. No fixture saving has been measured.

In #756 Rust 9 spent 522.9 s on first plays and 389.8 s on repeats. Host 2 spent 377.4 s on first plays and 427.4 s repeating the phone case at requests.spec.ts:125. Desktop took 415.3 s on Host 1. The immutable build and page are already shared. Tool installation and unpacking took 27 s combined on Rust 9 and 22 s on Host 2.

## C · Estimated gain from splitting by time

**A median paired saving of 97 s across three historical workloads.** For the 25:05 example the estimate is 23:06, saving 1:59. These estimates use hindsight. No proposed split ran on GitHub.

| Run | Observed queue | Estimated queue | Estimated saving | Last Rust finish after Build | Last Host finish after Build |
| --- | ---: | ---: | ---: | ---: | ---: |
| #749 | 28:56 | 27:19 | 97.4 s | 1180 → 1082.6 s | 578 → 578 s |
| #754 | 22:26 | 22:26 | 0 s | 671 → 671 s | 531 → 531 s |
| #756 | 25:05 | 23:06 | 119.1 s | 963 → 843.9 s | 865 → 622.5 s |

Run `mise exec -- node experiments/build-cache/estimate.mjs` to reproduce. [Recorded inputs](runs.json) use the successful jobs of each linked run. Times ending in End are elapsed seconds since Review began. Each part in numerical order records its finish relative to Build completion, first-pass seconds and repeat seconds. The last two values come from the final “What ran” log summary. No repeat step means zero. The Linux result and final decision tails include their scheduling gaps.

1. Keep all 12 first Rust assignments. Give the longest complete repeat group to the shortest first pass, the next longest to the next shortest, and so on. For each part subtract its former repeat time and add the reassigned time. Leave transfers, scheduling and all retries in place, including the 110.7 s retry on Rust 4 in #749. In #756 Rust 1 becomes the last part at 469 − 134.4 + 509.3 = 843.9 s after Build.
2. Only #756 repeated Host tests. Give each of five parts two desktop and two phone copies, estimated at (415.3 + 427.4) / 5 = 168.54 s apiece. This assumes linear cost, including browser startup. Rust still determines the finish even if Host repeats move as two intact groups to the two shortest Host first passes, though that would save only 106.7 s overall.
3. Compare the last Rust and Host finishes with every other Linux job. Add the Linux result tail, wait for the later of that and Mac Result, then add the decision tail. For #756 this gives max(482 + 843.9 + 15, 890) + 45 = 1385.9 s. Compute each saving before taking its median. The difference of the two medians is a separate statistic.
4. Test times may change with competing work. A real scheduler would need historical predictions and handling for unseen tests. #754 had no repeats to move. The model credits no gain for redistributing individual Rust copies, which [divide.mjs](divide.mjs) retains as an offline prototype. No cache or Mac improvement is counted.

## What to measure

* The [workflow](../../.github/workflows/build-cache-trial.yml) runs two seed jobs followed by 45 build jobs on GitHub Ubuntu, at most five concurrently. It checks for queue refs before checkout, before each build and every 45 s during compilation. This is best effort. It cannot reserve an empty queue or instantly interrupt setup and cache transfers.
* Seeds build the unedited tree. Both remove workspace products with cargo clean by package. B saves the incremental directories separately before cleaning and includes them beside the dependencies. All measurements start on clean runners. Compare today, A and B with three independent builds per edit and cache condition. Cold lookups deliberately miss. A warm miss, digest error, unpack failure or failed cached build falls back to a fresh target and cannot count as a hit. Measure seed packing and saving separately from read-only consumer costs. Check the actual save logs and the two output digests.
* Each changed build backdates one marker in store, Host or web to 2001, checks its presence in the binary or bundle and prints a target inventory digest. Compare digests to cold controls. This is no proof of complete invalidation. The workflow runs the full Linux Build commands and pack, omitting publication. No warm build runs the suite.
* Read the job step times and TRIAL JSON lines from this run’s logs. Reject incomplete, failed, retried or mismatched samples. For A and B replace the #756 build interval including lookup, restore, verification and packing. Keep its original upload time, all dependent jobs and their start lags. Linux Build began 71 s after Review. Recompute the last Linux finish including pages and service, add Linux Result, compare with Mac Result at 890 s, then add the 45 s final decision gap and job. Keep the 25:05 baseline reproducible to the second. Scheduling, cache eviction, failures and any Mac speedup remain separate.
