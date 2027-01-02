# Host journeys and cache reuse

This extends [the first experiment](../README.md) on the same revision, df7a8980d250f507316aae1cbdff4534d417dd72. See [the results](RESULTS.md).

## Reproduction

On Linux x86-64, use the pinned mise versions, the pinned Cargo and pnpm downloads, a standalone Bazel 9.4.0 with its JDK on PATH, Python 3, GNU tar and time, Git and the Chromium headless shell installed by the locked Playwright at `~/.cache/ms-playwright/chromium_headless_shell-1260`. This assumes no system Chrome at the paths in web/playwright.config.ts. From the experiment branch run `mise exec -- experiments/bazel-775/long/reproduce`. The local free-space guard assumes the same PC. The only writes to Git metadata are two disposable detached worktrees. No remote action cache. Bazel can download the declared dependencies and toolchains.

The driver prints its private directory, uses Orchard's heavy lock for each build or test invocation, and yields between invocations. A file named `pause` there holds the next invocation. The driver removes build directories and worktrees on exit and leaves the logs and setup there. Keep logs private. The helpers are for those disposable directories only. Do not run one against a working checkout.

## What the graph covers

- The Rust side uses rules_rust 0.76.3, Rust 1.95.0 and crate_universe from the workspace manifests. The disposable Linux graph omits the macOS git dependency on sysinfo to avoid fetching it during splicing. The native Host binary uses the real core, store, runner and packs libraries. Its debug build script emits the lists in OUT_DIR. Bazel stages symlinks, which the script skips. The genrule copies the demo tree, checks its count and makes the generated include paths relative. It does not change build.rs.
- Each journey compiles its actual integration test file and shared helpers. The launcher checks the exact test name exists before running just that case. It lays out a writable test root with target/debug/orchard, packs, run-checks, Git and Node. Node lives in a temporary mise installation because the Host restricts the tools visible to project checks. No real agent account or owner's home is needed.
- Vite builds with the generated TypeScript, web sources, config, mock imports and a tar of the frozen pnpm installation. Playwright runs a single desktop file against this dist, real Host, a disposable Git repository and scripted agents. Its fixture imports the browser helpers and mock even for this real Host test. The test carries the Chromium bundle, page, fixtures, panel policy and kinds. The tar files are local inputs. Rebuild them after changing the lockfile, pnpm, platform or browser. No dependency installation or browser download is timed.
- Git helpers and templates, shell utilities, C tools, system libraries, fonts and the kernel remain platform inputs. The Linux sandbox restricts writes and stages declared files. It can still read absolute paths. Separate HOME directories and writable roots limit accidental reuse. They cannot prove isolation on an arbitrary worker.

## Reading the timings

The two controls use the same case names, same test sources, four build jobs and one test at a time. Cargo runs the repository's process-per-test runner, including its warm cargo test --no-run and discovery. Both desktop paths invoke Playwright directly with one worker. Bazel has separate output roots, servers and homes per location. All three start with dependency downloads available. Bazel clean discards previous outputs before each measured build. Lock wait, installation, cleanup, dependency seeding and cache copying are excluded from GNU time wall seconds.

For each repeat, A starts with an empty local disk cache. B reads that cache. Before any consumer writes, C gets a separate directory of hard links to A's immutable cache objects. C has the same bytes and a new source, output and home path. This measures local reuse only. The checkouts share libraries, CPU, kernel, filesystem cache, UID, PATH, tools and a download directory. A real second computer would have to transfer the artifacts and prove its platform and toolchain match.

Count only disk hits and local Linux sandbox processes in the build event runner counts. Internal symlinks and runfiles are separate. Test invocations are separate too. results.py checks the case labels, Linux sandbox strategy and absence of cached passes. The negative probes keep their logs for checking why each one failed. A failed command alone is not evidence for the intended fault.
