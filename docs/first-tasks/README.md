# First tasks for Orchard, in Orchard

Each file is a design in the shape the workflows expect. Create a task in Orchard, pick the workflow named here, paste the text and approve it if you agree. Nothing here is approved yet.

| Order | Design | Workflow | Why it comes early |
|---|---|---|---|
| 1 | [Say what a new visitor should do first](first-run.md) | Build a change | Small and visible. A good first real run. |
| 2 | [Compare design sections safely](compare-sections.md) | Build a change | Needed before the Lead may pass small edits |

## Orchard's own checks, inside Orchard

Give Orchard's own project these checks. Copy the whole table, and paste it in the project's settings under Work, "Paste several checks". Read the fields, then save.

| Name | Command |
|---|---|
| Repository | `node scripts/check-repo.mjs` |
| Contracts | `uv run --python 3.13.12 --locked scripts/check-contracts.py` |
| Skill pack | `uv run --python 3.13.12 --no-project scripts/pack-engineering.py --check` |
| Format | `cargo fmt --all -- --check` |
| Lint | `cargo clippy --locked --workspace --all-targets --all-features -- -D warnings -F unsafe-code` |
| Rust tests, 53 files left out | `cargo test --no-fail-fast --locked --workspace --all-features --lib --test adapters --test git --test runner_contract --test contract --test extensions --test kinds --test overrides --test packs --test recover-approval --test survive-handoff --test follow-an-artifact --test hear-of-a-task --test act-only-once --test open-step-by-step --test ask-and-hear --test answer-once --test several-questions --test told-once --test one-conversation --test change-checks --test wait-for-others --test end-an-initiative --test a-right-to-open --test accept-a-list --test optional-phases --test act-on-an-artifact --test bring-in-a-kind --test name-an-entry --test act-without-asking --test make-a-kind-yours --test hear-the-outcome --test kinds-that-come-along --test pause-a-project --test taken-up-again --test archive-a-project --test name-a-project --test at-a-limit --test who-accepts --test lead-accepts --test talk-in-a-thread --test change-your-words --test interrupt-an-agent` |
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
| `every-claude-start-asks` | The same |
| `after-a-limit` | The same |
| `same-agent` | The same |
| `interrupt-and-go-on` | The same |
| `one-agent-per-phase` | The same |
| `open-as-an-artifact` | The same, and Node |
| `merged-is-live` | The same, and Node |
| `review-loop` | The same, and Node |
| `open-a-flag` | The same, with Node and Python |
| `ask-to-open` | The same, and Node |
| `show-proof` | The same, and Node |
| `private-tools` | The same |
| `long_answers` | A local port, and Codex. Without Codex it tries nothing and says so. |
| `conversations` | A local port, and Codex. Without Codex it leaves out the one test that needs it. |
| `real` | A real agent tool. Only started by hand. |
| `as-a-service` | A systemd that runs for you, where it makes units of its own. So checks play it only on GitHub's computers, and you start it by hand. On macOS it is empty. |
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
| A pull request | [GitHub starts it](#github-starts-the-checks) | `mise exec -- node scripts/check.mjs --quick --browser`, [the quick check](#the-quick-check) |
| The same by hand, while working | Its author | `mise exec -- node scripts/check.mjs --changed`. It compares with `origin/main`, so fetch that first. For a step of a stack, name the branch below it after `--changed`. Who changes the page or its tests adds `--browser`. |
| A stack | Its author | `mise exec -- node scripts/check.mjs`, once, on its top |
| What differs on a Mac | Its author, on a Mac | `mise exec -- node scripts/check.mjs --mac`. On a Mac `--changed` runs that part by itself where the change needs it, and on Linux it says so. |
| A reviewed pull request | The keeper of `main` | [`node scripts/merge.mjs merge <number>`](#merge-a-change) |
| Everything on a Mac, once a night | The Lead | `mise exec -- node scripts/check.mjs` |
| The Mac's part of a pull request that alters how an agent starts, and of `main` | The keeper of `main` | `mise exec -- node scripts/merge.mjs mac <number> --at-github`, `mac main --at-github`, or `mac <commit> --at-github` for an older state of `main`. [GitHub's Macs](#the-macs-part-at-github) play it. Without the last word it plays on your own Mac. |
| `main`, after each merge | [GitHub starts it](#github-starts-the-checks) | `mise exec -- node scripts/check.mjs --browser` |

- **A test runs on Linux only, unless it says that a Mac has to run it too.** A mark belongs to one test: one that can really end in another way there, because of the sandbox, processes, ports, locks, rights, links or spellings of files, the system's own git or Safari, where no other marked test shows the same already. A whole file has one only if nearly every test in it needs it. When in doubt about the sandbox, about ending processes or about locks, mark it. [`on-a-mac.mjs`](../../scripts/on-a-mac.mjs) shows the marks. The repository check refuses one that nobody would heed, one for a whole file in which nothing differs by system, and code that differs without a marked test.
- `--list` only says what a check would run and what not.
- A checkout never shares its Cargo target folder with another. Cargo compares only times, so a check could run the other one's code without a word.
- Nothing runs again only because `main` moved, and nobody takes in `main` unless Git reports a conflict.
- **Play no test under load on purpose while the whole suite of `main` runs on the same computer.** Its result then says nothing.
- If several agents share a computer, only one heavy job runs at a time. The full check is one. `--changed` is not, unless its first line says so. On Linux the full check runs beside them, [in the lane](#the-lane).
- What touches the runner, a sandbox or a shell command needs its own tests on both a Mac and Linux before it is merged. `--changed` runs only on the system it is on, and Linux names the files that a Mac has to try.
- The Rust tests run in one queue, each in a process of its own, so no test can count on another one of its file. `mise exec -- node scripts/rust-tests.mjs -- -p orchard-host --test sign-in` runs a part of them the same way.
- On a Mac a check also runs the tests of a panel's closed frame if the change needs them, without `--browser`. Elsewhere Safari's engine may not start, and then the check names it as left out.
- A changed journey runs alone, and a changed part of several journeys runs all of those.
- `--changed` leaves out `killed-host` where that seldom matters, because it takes the longest. It says so and names the command.
- `--changed` names the browser tests that fit. Add `--browser` to run them too. Which files need what is a table in [`what-to-check.mjs`](../../scripts/what-to-check.mjs). What stands in no row needs everything.

**After a change to the sandbox, to the tests or to the lists above,** commit it and run the table the way Orchard does. Outside the sandbox everything can pass while a check inside it fails. It prepares its own downloads and prints a result for each check.

```sh
mise exec -- cargo test -p orchard-runner --test self_check as_the_host -- --ignored --nocapture
```

With `as_a_worker` instead of `as_the_host`, it runs the same commands in the sandbox of a Codex worker, except the contract check, which a worker cannot run. That needs Codex and asks no model.

### Merge a change

[`merge.mjs`](../../scripts/merge.mjs) merges one pull request into `main` and refuses with one sentence that says what is missing. Run it in a copy that stands at `origin/main`. `status` shows what is in the way of each open one, and which commit of `main` passed everything, among the last 50.

`merge` and `mac` take only an open pull request from a branch of this repository, opened by somebody who may write to it. `mac` also takes `main` and each commit that `main` itself once was at, but none from inside a branch that was merged. Do not name one from before 2026-12-27: most have no Mac's part yet, and they leave files behind that stop the next run. Without `--at-github`, `mac` runs that code on your own computer. If GitHub does not answer, that is a no. Somebody else's work comes in on a branch of your own, once you have read it.

1. **The author** pushes. The quick check has to be green on exactly the last commit.
2. **A reviewer** who did not write it reads it and leaves a comment that begins like this. In the second line they answer whether it alters what may start, who may do what or how data is kept, also by a test that asks for less:

   ```text
   Review at <the whole ID of the commit> by <who>: nothing open
   Strict: no
   ```

   The second line has nothing but `no` or the areas, and the reasons stand below it. Each area that it names counts, also behind a "no". Afterwards `node scripts/merge.mjs status <number>` says if it was read as more than the files ask for.

   Any other end than "nothing open" stops the merge until the same reader says "nothing open" of that commit or a later one. So does every other comment, because it may say no. Begin yours with "Answer" if it says nothing against the merge.

3. **The keeper of `main`** merges it. GitHub then checks the whole of `main`.

| It is | Then it also needs |
|---|---|
| strict, by its files or because somebody said so | `Strict review at …` in the first line and `Strict: data, rights, start` in the second, with those that it alters. Its quick check runs every test that guards these, without a limit of time. Of the scripts that decide what merges their own tests run anyway. |
| strict for `start` | The Mac's part |
| a repair, after `main` was red for more than an hour, or [a guarding test](#a-guarding-test-that-failed) closed it | `--repairs "<how>"`, and the commit where the fault began. Nothing else merges then. |

- [`strict.mjs`](../../scripts/strict.mjs) says which files make a change strict. Who sees that one is and the files do not say so puts the line `Strict: rights` into the text of the pull request, then takes the label `check` off and puts it on again.
- A pull request that has all of another open one of this repository in it waits for that one.
- A new file in `crates/` counts as all three, and afterwards by its place in that table.
- **If your change made `main` red,** you repair it. If that takes long, take the change out of `main` first and bring it again later, with a new review and quick check.
- **A failed quick check stops the merge,** whoever made the fault. Nothing passes yet because `main` has it too, and a failed test of the areas above never will.
- A review and the Mac's part also count after `main` was merged in without a conflict. After anything else somebody reads the pull request again, and the Mac's part runs again. It also does once somebody pushed over the branch, so merge `main` and do not force. A commit on which a test failed in the Mac's part stays red: `mac` names the tests and does not run them again there. Only a commit with the repair helps, and the Mac's part has to pass there or later before the change merges, also if it needs none. If it says "No result", run it again. The quick check always has to be of the last commit.
- **Data:** raise `VERSION` in `crates/store/src/lib.rs` with every change of the schema, with the name of the change behind it in the same line. If Git reports a conflict there, take in `main` and the next free number.
- [The decision](../decisions/005-join.md#one-change-at-a-time) has the reasons and the price.

### The quick check

`check.mjs --quick` answers in about ten minutes whether a branch is likely to be right. It runs the formatting, the types and lint of what changed, the new and changed tests, and then as many others as find time, in this order:

1. the new and changed tests, each once, however long they take
2. the others that stand nearest to the change, or in a changed file
3. `right-repository`, `sign-in` and two files against a real Host with every change of the Host or the store, because these small ones found something again and again. Tests against a real Host that expect words which the change altered on the page. The closed frame of a panel with every change that can reach it.
4. the tests that guard what the change touches: rights, the closed room, accounts, saved data and whatever goes outside. Those programs come first that take the least.
5. the new and changed tests [several times](#new-tests-run-several-times), if all else passed

[`budget.mjs`](../../scripts/budget.mjs) decides what finds time shortly before each step begins, from how long each test took on that computer.

- [`quick.mjs`](../../scripts/quick.mjs) says which tests guard what. A file that nobody knows gets all of them. A new program of tests runs with every change that has guards, until it has a place there too, also among those that guard nothing.
- **It names what it left out:** `NO TIME for` with the number of tests in each file, the six guards that take too long for each branch, and the guards of the page on the screen of a phone. The whole check of `main` runs all of them.
- **It says how many of the new and changed tests it repeated.**
- **It can take longer than ten minutes** if Cargo builds for long, because the tests get at least four after that, if a change touches many tests, and if it is [strict](#merge-a-change). The result says how long it took, and each step.
- [The decision](../decisions/005-join.md#a-quick-check-on-a-branch) has the reasons and the price.

### A test that failed once

A whole check runs each test that failed again, in at least five copies at once, after everything else. Its report begins with `The verdict:` and names what is real first. [The decision](../decisions/005-join.md#a-test-that-failed-once) says what stays red anyway.

| It says | What to do |
|---|---|
| `FAILED: 1 test failed again, which is real` | Repair the change or the test. |
| `FAILED: 1 test passed in all tries, and still counts` | Look why it counts. Then `node scripts/merge.mjs chance <commit>` opens its issue, or adds to it. Repair the test. |

- **Each test has one issue for good,** with the label `chance`. A later failure is added there, and a closed one opens again. The last line of its text is for the scripts.
- After two days without a repair each report lists it as late.
- The check of `main` stays red, but one that is `Red by chance only` stops no merge, unless [a guarding test](#a-guarding-test-that-failed) is among it. `node scripts/merge.mjs chance main` opens the issues of what it says.
- Only tests of Rust and of the page run again. Another step that fails has no names of tests to try.
- A test may fail by chance only if `MAY_BE_CHANCE` in [`chance.mjs`](../../scripts/chance.mjs) has its file. Those are ten files about looks and focus. A test about what a tap decides or starts, or about a stranger's text, goes into another file.
- A test of Rust that hangs is stopped after 15 minutes and has failed.

### A guarding test that failed

A test guards something if [its file says so](../../scripts/guards.mjs). If one fails in GitHub's whole run of `main`, this decides whether anything but a repair merges. `node scripts/merge.mjs status` names the test and what has to be done, and `merge` says it too.

| What happened | Merging |
|---|---|
| It failed once, and only by chance | **Closed until it passed 20 times at rest.** The run starts that by itself some seconds after its end, and it takes up to about 40 minutes. All 20 pass: merging opens again. If nothing started, `status` prints the line that does. |
| It failed in a repeat | Closed until a change names the cause, and then a whole run is green with that change in it and this test passes there, also if the test fails anew meanwhile. No later pass at rest takes that back. |
| It failed a second time, at another commit of `main` or when somebody started the whole run of the same one again, whether by chance, for real or in a repeat | Closed until a change names the cause. If one of the failures was more than chance, also a whole green run with that change in it |
| The whole run says `Red, and real` | Closed until a whole run at a later commit is green, and this very test passed in it, on the same screen. `Red by chance only` is not green. Another try at the same commit ends nothing, because it only shows that the test passes now and then. It is enough only where no test failed for real: a build broke, a part was missing, or more than three tests failed by chance. As long as nothing ended it and the test itself has not passed there again, it is one failure, however many commits saw it. If it really fails once more after that, it failed a second time |
| Nobody can read which test it was, or how a repeat ended | Closed, also if the test failed nowhere else. A cause and a green run open it as above. Right after a red run the names are only some seconds late. If they never come, the keeper of `main` decides with the lead, and until 100 newer commits are in, each merge needs `--repairs`. |

- **A change names the cause** with a line in its text: ``Cause of `<file> › <test>`: <what it was>``. It needs a strict review that has such a line too, with why that is proven. Mostly the change is also the repair. "Nobody found it" is no cause. A reviewer who does not find it proven leaves that line out. It explains only what failed before it, and no failure of its own. What somebody edits after the merge does not count, and neither does an edited review, so write a new one.
- **A green run says it by the line of the test in its log.** "Not tried" or skipped is no pass, and neither is a log that nobody can read. After a repair by a named cause each screen that played the test before has to pass in one green run. If the test has another name or is gone since, only a change that names the cause opens.
- **Do not stop a run that repeats, and do not start it again.** If nobody can say what it found, that closes as well. If GitHub itself lost the computer, the keeper of `main` decides with the lead.
- It repeats the whole file, and only the test if one round takes more than 90 seconds. Nobody chooses that.
- **What the owner's computer finds closes nothing,** and is no first failure either. It gets its issue and its repair.
- It repeats only tests of Rust and of the page, and only at GitHub. What stands in `web/tests/panel` stays closed, and the keeper of `main` decides with the lead. A change that names the cause opens it too, once a whole run is green with it.
- **The Mac's part is not in this yet.** If a guarding test fails there, `status` says that `main` is red on a Mac, and `merge` does not stop. The keeper then lets nothing merge but its repair.
- The test gets its issue all the same, with `node scripts/merge.mjs chance <commit>`. `status` says if it has none yet. The rule looks at the last 100 commits of `main`, and of older failures only the issue knows.
- A demo and the owner's own Orchard still need one commit on which everything passed: at GitHub, on the owner's computer and on a Mac. `status` names the newest.

### The lane

On Linux [`lane.mjs`](../../scripts/lane.mjs) runs one whole check at a time and protects it from the other agents. For a commit of your own, in a worktree that nobody changes meanwhile:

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

### Try single tests at GitHub

If the places of your own computer are taken, [`try.mjs`](../../scripts/try.mjs) plays single tests on one of GitHub's. Push the commit first, to a branch without a pull request or to a draft, which starts no check. Then start one of these in the background, go on with something else and read its few lines once it ended:

```sh
mise exec -- node scripts/try.mjs journeys/answer-once.rs
mise exec -- node scripts/try.mjs "journeys/one-tap.rs it_works" --times 5
mise exec -- node scripts/try.mjs web/tests/browser/ask.spec.ts --project phone --times 5
mise exec -- node scripts/try.mjs "scripts/merge.test.mjs nothing merges that is a draft"
```

- **It is no check.** It writes nothing at the commit, and no merge counts it. Whatever it says, the change still needs its quick check.
- Nobody has to ask GitHub how far it is. The script waits, until the next hour if everybody together asked GitHub too much, and ends with 0 if nothing failed, 1 if something did, 2 if the order was wrong and 3 without a result. It names the failed tests, and each name that fitted no test, which is no result. The whole log is in `~/.cache/orchard/tries`.
- A test in Rust has to build first, each time from nothing. On 2026-12-28 a program of ten journeys took 4.1 minutes, of which 2 for the tools, 1.8 to build and 20 seconds to play. A file of the page five times took 1.2 minutes, and all tests of `merge.mjs` 1.8. None waited for a computer.
- At most four run at once for everybody. None begins while the running checks may want all of GitHub's computers, and the youngest one ends if a job of a check has to wait. It then starts again by itself. The whole of `main` counts only with the computers that it has, because it holds its other jobs back on purpose. `node scripts/try.mjs --waits` says how many tries of a computer had to wait for checks, and how long.
- What needs more than 4 processors still needs your own computers. What differs on a Mac needs one, or [the whole Mac's part at GitHub](#the-macs-part-at-github).

### The Mac's part at GitHub

```sh
node scripts/merge.mjs mac <number> --at-github
```

It works from any computer, returns at once and names the run. Several changes can play at the same time, and those that find no Mac wait at GitHub. One change takes 13 to 16 minutes if its four Macs are free.

| The status `Mac` names GitHub's Macs and says | Then |
|---|---|
| `Passed the Mac's part: …` | It counts for the merge as one from the owner's Mac. With "Not tried there" the end of the log names tests that only an owner's Mac proves. If the change touches what they are about, play the part there too, without `--at-github`. |
| `Failed: …` | The commit stays red. The end of the log of the run's job `Result` shows what failed, and the log of the part's own job all that it said. To look at it by hand, run the test on a Mac of your own. |
| `No result: not tried there: …` | A test says that it cannot try something on GitHub's Macs, and nobody has decided that this may be missing. Play the part on an owner's Mac, and see [the decision](../decisions/005-join.md#githubs-macs-play-the-macs-part). |
| `No result: …` and anything else | Start it again with the same command. Do not start only the failed jobs again at GitHub, because that gives no result. |

- `node scripts/wait.mjs run <number>` waits for its end without asking GitHub much. It says only whether the run ended well. The status at the commit says more.
- [The decision](../decisions/005-join.md#githubs-macs-play-the-macs-part) says who may write this result and why `merge.mjs` believes it.

### GitHub starts the checks

Do not start a check to hand off, and do not wait for one in a shell. Push, then watch the pull request, in T3 Code with `watch_pull_request`, and end your turn.

**Do not ask GitHub again and again, in no loop and with no `--watch`.** All agents on all computers share 5,000 questions in an hour, and once they are used up nobody can read a result or merge. `gh run watch` asked 24 times in 15 seconds (2026-12-29), so one alone can use up the whole hour. `gh run view <run> --json status` costs two, and a loop that asks every 15 seconds takes 480. If you have to wait without T3 Code, start `node scripts/wait.mjs pull <number>` or `node scripts/wait.mjs run <number>` in the background. It asks nearly nothing, says how that ended, and ends with 0 only if the check left "passed" at the commit, not if only its run is green. If nobody checks the commit, it says so and ends with 3.

| What | Gets on Linux |
|---|---|
| A push to a pull request into `main` | [The quick check](#the-quick-check), on a computer with the label `orchard-quick`. A newer push stops the older one. |
| A push to a draft | Nothing, and the status `Linux` stays open. The job `Not checked, because it is a draft` has a green mark all the same, so go by the status. `merge.mjs` refuses a head that nobody checked. With the label `check` it is treated like one that is finished: `gh pr edit <number> --add-label check`. Marking it as ready starts nothing, so set the label then too if nobody checked it yet. |
| A merge into `main` | `check.mjs --browser`, on [GitHub's own computers](../decisions/005-join.md#githubs-own-computers-check-pull-requests), with the status `Linux at GitHub`. One goes on to its end, and of those that wait only the newest runs. **It alone closes and opens merging.** |
| Every night, or `gh workflow run check.yml -f commit=<the whole ID>` | The same run on the owner's one computer with the label `orchard-whole`, with the status `Linux`. Without a commit it is the newest. It has to be one that `main` itself was at. `scripts/github/runner.sh whole <computer>` gives the label to another computer. **It only tells.** Ask for it before a demo. |

| The status `Linux` | Which means |
|---|---|
| success | Passed. With `repeated 12 of 40` it found no time to repeat the others, and with `all of data, rights` it ran every test that guards these. It names whether the Mac's part matters for the change, which never runs there. After a change that nothing with tests reads, such as one of documents, it says `0 tests, because this change needs none`. |
| failure | Failed. `gh run view <run> --log-failed` shows which steps and tests, with the end of each. At `main` it begins with `Red, and real` or `Red by chance only`. |
| error | No result: replaced or stopped. Neither a pass nor a failure. |
| open, `So far: …` | It still runs, and says what failed first or that only the repeats are left. |
| open, or none | Nobody checked it yet, or the runner refused it, was stopped, or lost it. The job `Check` says which. `gh pr checks` ends with 0 if a job was cancelled before it began, so go by the status. |

- One check runs at a time on each of the two computers, also with those that somebody starts by hand in the lane.
- **Once the repository is public, a pull request is checked on [GitHub's own computers](../decisions/005-join.md#githubs-own-computers-check-pull-requests),** and the job `Result` says how it ended. Its log names a part that is missing. Each part has a job with its own log. The Mac's part [plays apart from it](#the-macs-part-at-github). Everything above stays true but for the computer.
  - To run one part by hand, for example the second of five with the tests in Rust: `mise exec -- node scripts/check.mjs --quick --browser --part rust:2/5 --tell <file>`. It counts as no check.
  - A pull request from a fork gets its result only in the log, and no status, so it cannot be merged. Read it, push it to a branch here and open a pull request from that.
  - A new step of `check.mjs` needs a place in [`divide.mjs`](../../scripts/divide.mjs), or every divided check stops.
- **`main` is red if GitHub's whole run is,** and only a later pass of that run ends it. Look at the run "GitHub's computers" of that commit: its job `Result` has the failed tests, and the job of the part has their whole output. `merge.mjs status` also says how the last whole run on the owner's computer ended, which closes nothing.
- **Whether both played the same:** `mise exec -- node scripts/github/names.mjs <commit>` writes the tests of each run with how they ended into a file, and says what stands in only one of them. The sums in the status can match although the tests differ. `light` always differs, because GitHub's computers have too few processors. The tests of Orchard as a service are only there, and it says so without counting them.
- To check again, take the label `check` off and put it on again, or start the run again at GitHub, with all of its jobs. Only the failed ones give no result on GitHub's own computers.
- **Nothing starts if the branch conflicts with `main`,** or goes into a branch that `check.yml` does not name. That is GitHub's rule for the first. For a pull request that goes into `main` only later, set the label.
- A branch without `scripts/github` has to take in `main` first.
- The whole output of the last check is in `~/.local/share/orchard-checks/work/last-check.log` on the computer that ran it, until the next one begins there. The log at GitHub names that computer under "Set up job". Nobody but the owner's Mac reaches the server's, so go by `gh run view --log-failed`.

### New tests run several times

A test that fails now and then costs most in `main`, where it stands in the way of everybody. So the change that brings or changes a test repeats it, and one failure is a failure:

| What | How often |
|---|---|
| A new or altered page test, on both screen sizes | 10 times, with `--browser` |
| The page tests with the name of a changed part of the page, such as `hand-over` for `HandOver.tsx` | 3 times, with `--browser` |
| A new or altered Rust test | 5 times |

- **A test is altered if anything in its file that decides how it runs is:** its own lines, the loop or group around it, a function or value that it names, also through another one, or what runs before each test. Comments and imports between the tests do not count. Inside of one every line does, and in a text also a blank one and how deep each stands, because a program in another language can stand there. A changed helper in another file does not count, nor one that a type of the code has only for its tests.
- **The branch that brings a test repeats it,** in its own check: first the new ones, then those whose own lines differ, and last those that only use what changed in their file. One that merely moved, also to another file, needs none.
- **What found no time to repeat is counted** in the status and named behind `Repeated:` in the result.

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
