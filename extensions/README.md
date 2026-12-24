# Extensions

Small programs that help build Orchard, in the [extension format](../contracts/extension/README.md). They need Node and git 2.43 or newer, and no packages. The Host runs run-checks for each of a project's checks on every new save, one check per call. Nothing runs stack-watch yet: it waits for a connector that takes its reports.

| Extension | Item | Reports |
|---|---|---|
| [run-checks](run-checks/main.mjs) | One check. `input` is `{"command": ["node", "scripts/check.mjs"]}`. | `check_changed`, first `running`, then `pass` or `fail`. A program that could not start fails too, and `output` says so. Otherwise `output` holds the last 8,000 characters. |
| [stack-watch](stack-watch/main.mjs) | One local branch the commit builds on. `input` is `null`. | `base_moved` if the branch has commits the revision lacks. `base_missing` if it is gone. Nothing if all is well. |

**run-checks is meant to run one check per call, on a freshly restored checkout, inside a sandbox.** A check runs code that a worker wrote. It has the same user and the same sandbox as run-checks, so it could attack that process directly and forge its result. Nothing in run-checks prevents that. Running one check at a time keeps it from reaching any other check. Several items in one request work, for checks you trust. Orchard's [leash](../crates/runner/README.md#the-leash) ends what a check detached, which run-checks cannot see, and makes the result count for nothing if it could not.

- The working directory is the top of a clean git checkout of the commit, named in full. Git is trusted once, at the start. After each check, run-checks compares the type, permissions and content of every file in the commit itself. If anything differs, there is no result. An edit that a check undoes before it ends is not noticed.
- Each check has its own process group, which is ended before the files are compared, and also when run-checks itself is stopped. A check that leaves a process outside its group with its output open gives no result. One that closes its output first is not noticed here, only by the leash.
- New and ignored files stay behind. A submodule with files in it is refused.
- Set `PATH` and `HOME` for the tools the check uses.

**stack-watch** reports words Orchard does not treat as facts, so they wait for a decision like a comment would. It never fetches. Run it again after a fetch or a merge.
