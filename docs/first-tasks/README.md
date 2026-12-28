# First tasks for Orchard, in Orchard

Each file is a design in the shape the workflows expect. Create a task in Orchard, pick the workflow named here, paste the text and approve it if you agree. Nothing here is approved yet.

| Order | Design | Workflow | Why it comes early |
|---|---|---|---|
| 1 | [Say what a new visitor should do first](first-run.md) | Small change | Small and visible. A good first real run. |
| 2 | [Compare design sections safely](compare-sections.md) | Small change | Needed before the Lead may pass small edits |

## Orchard's own checks, inside Orchard

Give Orchard's own project these checks. Copy the whole table, and paste it in the project's settings under Work, "Paste several checks". Read the fields, then save.

| Name | Command |
|---|---|
| Repository | `node scripts/check-repo.mjs` |
| Contracts | `uv run --python 3.13.12 --locked scripts/check-contracts.py` |
| Skill pack | `uv run --python 3.13.12 --no-project scripts/pack-engineering.py --check` |
| Format | `cargo fmt --all -- --check` |
| Lint | `cargo clippy --locked --workspace --all-targets --all-features -- -D warnings -F unsafe-code` |
| Rust tests, 51 files left out | `cargo test --no-fail-fast --locked --workspace --all-features --lib --test adapters --test git --test runner_contract --test contract --test extensions --test kinds --test overrides --test packs --test recover-approval --test survive-handoff --test follow-an-artifact --test hear-of-a-task --test act-only-once --test open-step-by-step --test ask-and-hear --test answer-once --test several-questions --test told-once --test one-conversation --test change-checks --test wait-for-others --test end-an-initiative --test a-right-to-open --test accept-a-list --test approve-a-design --test optional-phases --test act-on-an-artifact --test bring-in-a-kind --test name-an-entry --test act-without-asking --test make-a-kind-yours --test hear-the-outcome --test kinds-that-come-along --test pause-a-project --test archive-a-project --test name-a-project --test who-accepts --test lead-accepts --test talk-in-a-thread --test change-your-words` |
| Web, without a browser | `node web/scripts/check.mjs` |

**A pass here is not the whole suite.** A check runs in a sandbox without a network. These files cannot pass there, so the command above does not start them. None of them is skipped in silence: started there, each one fails.

| Left out | What it needs that a check does not get |
|---|---|
| `sandbox` | To start a sandbox. macOS allows none inside another, and ours on Linux neither. |
| `sandbox_linux` | The same. On macOS it is empty. |
| `second_mount` | The same |
| `agent_room` | The same |
| `only_gateway` | The same. On macOS it is empty. |
| `way_in` | The same, and `ps`. On macOS it is empty. |
| `programs` | The same |
| `checks` | The same, and `ps` |
| `port` | The same, and `nettop`. On Linux it is empty. |
| `process` | `ps`, which needs rights that no program in a sandbox gets |
| `locks` | To lock files with flags and access lists. The sandbox forbids both, because a check could keep its folders from ever being removed. |
| `sign-in` | A local port |
| `worker-tools` | A local port |
| `paid-by-use` | The same |
| `start-a-thread` | The same |
| `connected-tool` | The same, and to start a sandbox |
| `begin-a-project` | A local port |
| `first-things-first` | A local port |
| `closed-room` | The same. On macOS it is empty. |
| `run-in-a-room` | The same. On macOS it is empty. |
| `let-a-bot-merge` | A local port |
| `seven-steps` | A local port, and to start a sandbox for a project's checks |
| `what-is-told` | The same |
| `go-back` | The same |
| `killed-host` | The same, and `ps` |
| `held-checks` | The same, and `ps` |
| `room-on-the-disk` | The same |
| `plugin-runs` | The same |
| `run-through-a-plugin` | The same |
| `project-settings` | The same |
| `try-a-result` | The same, and `ps`. On macOS also `nettop`. |
| `right-repository` | The same |
| `review-a-pull-request` | The same |
| `build-on-others` | The same |
| `one-tap` | The same |
| `tries-again` | The same |
| `same-agent` | The same |
| `one-agent-per-phase` | The same |
| `ask-then-design` | The same |
| `open-as-an-artifact` | The same, and Node |
| `merged-is-live` | The same, and Node |
| `open-a-flag` | The same, with Node and Python |
| `ask-to-open` | The same, and Node |
| `show-proof` | The same, and Node |
| `private-tools` | The same |
| `long_answers` | A local port, and Codex. Without Codex it tries nothing and says so. |
| `conversations` | A local port, and Codex. Without Codex it leaves out the one test that needs it. |
| `real` | A real agent tool. Only started by hand. |
| `real-omnigent` | Omnigent, Codex and a sandbox. Only started by hand. On macOS it is empty. |
| `as-a-service` | A systemd that runs for you, where it makes units of its own. Only started by hand. On macOS it is empty. |
| `self_check` | The network, and to start a sandbox. Only started by hand. |

The browser tests are left out too, because they need a browser and a local port.

### Try a result in the browser

In the settings of Orchard's own project, "Trying a result" gets these values. The page then runs with its mock, so it shows sample data and nothing that a result changed in the Host.

| Field | Value |
|---|---|
| Command that serves the page | `sh -c 'node web/scripts/offline.mjs && cd web && exec node node_modules/vite/bin/vite.js --mode mock'` |
| Address to open | `/#code=orchard-demo` |

The code belongs in the address. With `/` alone, the page asks for a one-time code that no terminal shows you. The packages come from the [downloads you prepared](#prepare-the-downloads-once).

### When to run what

Install the web packages once with `mise exec -- pnpm --dir web install --frozen-lockfile`. Then, outside Orchard's sandbox:

| When | Who | What |
|---|---|---|
| A pull request | [GitHub starts it](#github-starts-the-checks) | `mise exec -- node scripts/check.mjs --quick --browser`, [the quick check](#the-quick-check). It is no permission to merge. |
| The same by hand, while working | Its author | `mise exec -- node scripts/check.mjs --changed`. It compares with `origin/next`, so fetch that first. For a step of a stack, name the branch below it after `--changed`. Who changes the page or its tests adds `--browser`. |
| A stack | Its author | `mise exec -- node scripts/check.mjs`, once, on its top |
| What differs on a Mac | Its author, on a Mac | `mise exec -- node scripts/check.mjs --mac`. On a Mac `--changed` runs that part by itself where the change needs it, and on Linux it says so. |
| Finished pull requests, joined | The Lead | [`node scripts/join.mjs`](../../scripts/join.mjs), whose top says how. For the joint commit `check` runs everything once on Linux, and once the Mac's part on a Mac. `merge` wants both and takes neither for the other. |
| A repair of a joint commit | The Lead | Push it to the joint branch, then `check` again on both. It runs [only what the repair can affect](#after-a-repair). |
| Everything on a Mac, once a night | The Lead | `mise exec -- node scripts/check.mjs` |
| `next`, after each merge | [GitHub starts it](#github-starts-the-checks) | `mise exec -- node scripts/check.mjs --browser` |
| The `main` branch | The Lead | Only gets a commit of `next` that passed all of that |

- **A test runs on Linux only, unless it says that a Mac has to run it too.** Decide by what it reaches: the sandbox, processes, ports, locks, files, git or Safari. When in doubt, mark it. [`on-a-mac.mjs`](../../scripts/on-a-mac.mjs) shows the three marks. The repository check refuses one that nobody would heed, and tests without one beside code that differs by system.
- `--list` only says what a check would run and what not.
- A checkout never shares its Cargo target folder with another. Cargo compares only times, so a check could run the other one's code without a word.
- Nothing runs again only because `next` moved.
- After the review, everything goes into `next` through a joint check, also one pull request alone. That is the only check that runs the whole before a merge.
- If `next` is really red, `join.mjs merge` takes nothing until that is repaired or taken back. Starting its check once more takes nothing away until that has a result. Whoever merges the repair says so: `merge <number> --repairs "<how>"`. Red only by chance stops nobody, and its test gets its issue.
- If several agents share a computer, only one heavy job runs at a time. The full check is one. `--changed` is not, unless its first line says so. On Linux the full check runs beside them, [in the lane](#the-lane).
- What touches the runner, a sandbox or a shell command needs its own tests on both a Mac and Linux before it is merged. `--changed` runs only on the system it is on, and Linux names the files that a Mac has to try.
- The Rust tests run in one queue, each in a process of its own, so no test can count on another one of its file. `mise exec -- node scripts/rust-tests.mjs -- -p orchard-host --test sign-in` runs a part of them the same way.
- On a Mac a check also runs the tests of a panel's closed frame if the change needs them, without `--browser`. Elsewhere Safari's engine may not start, and then the check names it as left out.
- A changed journey runs alone, and a changed part of several journeys runs all of those.
- `--changed` leaves out `killed-host` where that seldom matters, because it takes the longest. It says so and names the command.
- No check runs the contract cases against T3 Code itself. Run them by hand before each new build for the owner, and after a change of `scripts/runner_cases.py` or `runners/t3-code`: `ORCHARD_RUNNER_BENCH=runners/t3-code/trial/bench.py mise exec -- uv run --python 3.13.12 --locked scripts/check-contracts.py RunnerCases`. That starts a second T3 Code beside the owner's and asks no model.
- `--changed` names the browser tests that fit. Add `--browser` to run them too. Which files need what is a table in [`what-to-check.mjs`](../../scripts/what-to-check.mjs). What stands in no row needs everything.

**After a change to the sandbox, to the tests or to the lists above,** commit it and run the table the way Orchard does. Outside the sandbox everything can pass while a check inside it fails. It prepares its own downloads and prints a result for each check.

```sh
mise exec -- cargo test -p orchard-runner --test self_check as_the_host -- --ignored --nocapture
```

With `as_a_worker` instead of `as_the_host`, it runs the same commands in the sandbox of a Codex worker, except the contract check, which a worker cannot run. That needs Codex and asks no model.

### The quick check

`check.mjs --quick` answers in about ten minutes whether a branch is likely to be right. It runs the formatting, the types and lint of what changed, and then as many tests as find time, in this order:

1. the new and changed tests, each once
2. the others that stand nearest to the change, or in a changed file
3. `right-repository`, `sign-in` and two files against a real Host with every change of the Host or the store, because these small ones found something again and again. The closed frame of a panel with every change that can reach it.
4. the tests that guard what the change touches: rights, the closed room, accounts, saved data and whatever goes outside. Those programs come first that take the least.
5. the new and changed tests [several times](#new-tests-run-several-times), if all else passed

[`budget.mjs`](../../scripts/budget.mjs) decides what finds time shortly before each step begins, from how long each test took on that computer.

- [`quick.mjs`](../../scripts/quick.mjs) says which tests guard what. A file that nobody knows gets all of them. A new program of tests runs with every change that has guards, until it has a place there too, also among those that guard nothing.
- **It names what it left out:** `NO TIME for` with the number of tests in each file, the six guards that take too long for each branch, and the guards of the page on the screen of a phone. The joint check runs all of them.
- **`Too large for a quick check` is red.** Then a test that the change itself touched found no time, and the whole check of the joint change decides. Do not ask for the same check again.
- **It says how many of the new and changed tests it repeated.** The joint check makes up for some of the others.
- **It can take longer than ten minutes** if Cargo builds for long, because the tests get at least four after that. The result says how long each step took.
- [The decision](../decisions/005-join.md#a-quick-check-on-a-branch) has the reasons and the price.

### After a repair

`join.mjs check` starts from the nearest commit of the branch that has a result of this computer and of the same kind. It runs what failed or did not run there, and everything that the files changed since then can reach. The rest counts as passed, and the result names the commit where it really ran.

- **The table in `what-to-check.mjs` decides, no agent.** A file that it does not know, everything in `scripts/`, a `Cargo.toml`, a lock file or `mise.toml` makes everything run. So a new test that reads a file from elsewhere needs a row for it there.
- The smallest part is a program of Rust tests or a file of page tests. If one test in it failed, all of it runs again.
- The checks that look at every file, such as the format, always run.
- `check <name> --whole` runs everything.

### A test that failed once

A whole check runs each test that failed again, in at least five copies at once, after everything else. Its report begins with `The verdict:` and names what is real first. [The decision](../decisions/005-join.md#a-test-that-failed-once) says what stays red anyway.

| It says | What to do |
|---|---|
| `passed, with 1 test that failed once` | `merge` as always. It opens the issue of the test and says so at the pull request. |
| `FAILED: 1 test failed again, which is real` | Repair the change or the test. |
| `FAILED: 1 test passed in all tries, and still counts` | Look why it counts. Then `node scripts/join.mjs chance <commit>` opens its issue, or adds to it. Repair the test. |

- **Each test has one issue for good,** with the label `chance`. A later failure is added there, and a closed one opens again. The last line of its text is for the scripts. If somebody takes that away while the issue is open, no test may fail by chance.
- After two days without a repair each report lists it as late.
- The check of `next` stays red. `node scripts/join.mjs chance next` opens the issues of what it says.
- Only tests of Rust and of the page run again. Another step that fails has no names of tests to try.
- A test may fail by chance only if `MAY_BE_CHANCE` in [`chance.mjs`](../../scripts/chance.mjs) has its file. Those are ten files about looks and focus. A test about what a tap decides or starts, or about a stranger's text, goes into another file.
- `make` and `merge` first open the issues of what failed by chance in another joint change with the same pull requests.
- A test of Rust that hangs is stopped after 15 minutes and has failed.

### The lane

On Linux [`lane.mjs`](../../scripts/lane.mjs) runs one whole check at a time and protects it from the other agents. `join.mjs check` uses it by itself. For any other commit, in a worktree that nobody changes meanwhile:

```sh
mise exec -- node scripts/lane.mjs --branch <name> --commit "$(git rev-parse HEAD)" -- node scripts/check.mjs --browser
```

| It ends with | Which means |
|---|---|
| 0 | Passed |
| 75 | Replaced by a check of the same branch that was started later. Neither a pass nor a failure. |
| 76 | No result: stopped, cut or not started |
| Another number | Failed |

- **On 16 processors** the page tests have 0 to 5, everything else in the check 6 to 13, and 14 and 15 stay free for builders. The page tests against a real Host go to whichever of the two is free first. With fewer than 16 nothing is divided, and the plugins' steps wait until Rust has ended: beside it, 2 of 6 whole checks with 10 processors missed one of their limits of a few seconds (2026-12-27).
- **Builders** start a small job with [`scripts/light`](../../scripts/light), which keeps to the free processors while a check runs, and a heavy one behind `heavy.lock`. Six small ones run at once, three while a check runs or less than 7 GB of memory is available, and one below 5 GB. The lane waits for neither.
- **What the check leaves running** is named in its output and stopped. That changes no result.
- **Not enforced, because it would need rights:** who starts something in another way can still use the lane's processors. T3 Code's agents then get what the lane leaves there, but a program from outside of your systemd shares them evenly. Nobody divides memory or the disk.

### GitHub starts the checks

Do not start a check to hand off, and do not wait for one in a shell. Push, then watch the pull request, in T3 Code with `watch_pull_request`, and end your turn.

| What | Gets on Linux |
|---|---|
| A push to a pull request into `next` | [The quick check](#the-quick-check). A newer push stops the older one. |
| A push to a draft | Nothing, and the status `Linux` stays open. The job `Not checked, because it is a draft` has a green mark all the same, so go by the status. `join.mjs make` refuses a head that nobody checked. With the label `check` it is treated like one that is finished: `gh pr edit <number> --add-label check`. Then it gets no second check once it is ready. |
| A push to a joint pull request | What [`join.mjs check`](../../scripts/join.mjs) does there |
| A merge into `next` | `check.mjs --browser`. Of those that wait, only the newest runs. |

| The status `Linux` | Which means |
|---|---|
| success | Passed. With `repeated 12 of 40` it found no time to repeat the others. It names whether a Mac still has to run its part, which never runs there. |
| failure | Failed. `gh run view <run> --log-failed` shows which steps and tests, with the end of each. At `next` it begins with `Red, and real` or `Red by chance only`. |
| error | No result: replaced or stopped. Neither a pass nor a failure. |
| open, `So far: …` | It still runs, and says what failed first or that only the repeats are left. |
| open, or none | Nobody checked it yet, or the runner refused it, was stopped, or lost it. The job `Check` says which. `gh pr checks` ends with 0 if a job was cancelled before it began, so go by the status. |

- One check runs at a time on each of the two computers, also with those that somebody starts by hand in the lane.
- To check again, take the label `check` off and put it on again, or start the run again at GitHub.
- **Nothing starts if the branch conflicts with `next`,** or goes into another branch than `next`. That is GitHub's rule for the first. For a pull request that goes into `next` only later, set the label.
- A branch without `scripts/github` has to take in `next` first.
- The whole output of the last check is in `~/.local/share/orchard-checks/work/last-check.log` on the computer that ran it, until the next one begins there. The log at GitHub names that computer under "Set up job". Nobody but the owner's Mac reaches the server's, so go by `gh run view --log-failed`.
- `workflow_dispatch` would need the workflow on `main`, so the label is the way to ask.

### New tests run several times

A test that fails now and then costs most in a joint commit. So the change that brings or changes a test repeats it, and one failure is a failure:

| What | How often |
|---|---|
| A new or altered page test, on both screen sizes | 10 times, with `--browser` |
| The page tests with the name of a changed part of the page, such as `hand-over` for `HandOver.tsx` | 3 times, with `--browser` |
| A new or altered Rust test | 5 times |

- **A test is altered if anything in its file that decides how it runs is:** its own lines, the loop or group around it, a function or value that it names, also through another one, or what runs before each test. Comments and imports between the tests do not count. Inside of one every line does, and in a text also a blank one and how deep each stands, because a program in another language can stand there. A changed helper in another file does not count, nor one that a type of the code has only for its tests.
- **The branch that brings a test repeats it,** in its own check. The joint check on Linux repeats what only the joining made different. It also repeats what a pull request brings whose own check was not good or did not repeat all, up to 40 tests of one joint change: first the new ones, then those whose own lines differ, and last those that only use what changed in their file. One that merely moved, also to another file, needs none.
- **What nobody repeated is named** as `NOT REPEATED, so played once` in the joint report, with its file and line or its name.

### Prepare the downloads once

A check cannot download anything. Do this once in your own copy of Orchard, and again when `Cargo.lock`, `web/pnpm-lock.yaml` or `scripts/check-contracts.py.lock` changes. `<project>` is the ID in the address of the project's page.

```sh
prepared="$HOME/Library/Application Support/Orchard/prepared/<project>"
mkdir -p "$prepared"
mise install
mise exec -- cargo fetch --locked
mise exec -- env XDG_CACHE_HOME="$prepared" pnpm --dir web fetch --store-dir "$prepared/pnpm-store"
mise exec -- pnpm --dir web install --frozen-lockfile
UV_CACHE_DIR="$prepared/uv" mise exec -- uv run --python 3.13.12 --locked scripts/check-contracts.py
```

Orchard copies that folder for each check. Cargo reads its downloads from your own `~/.cargo`, without writing there.

A worker does not get that folder. It installs the web packages from pnpm's usual store, which the last but one command fills, and cannot run the contract check. The [worker instructions](worker.md) list the same seven commands, and the repository check compares the two lists.
