# Extensions

Small programs that help build Orchard, in the [extension format](../contracts/extension/README.md). They need Node and git 2.43 or newer, and no packages. Nothing runs them by itself.

| Extension | Item | Reports |
|---|---|---|
| [run-checks](run-checks/main.mjs) | One check. `input` is `{"command": ["node", "scripts/check.mjs"]}`. | `check_changed`, first `running`, then `pass` or `fail`. `cancelled` if the program could not start. `output` holds the last 8,000 characters. |
| [stack-watch](stack-watch/main.mjs) | One local branch the commit builds on. `input` is `null`. | `base_moved` if the branch has commits the revision lacks. `base_missing` if it is gone. Nothing if all is well. |

**run-checks** runs the checks in order. Give it a clean git checkout of the commit, named in full. It stops with a problem, and no result, if any file differs from that commit at the start or if a check edits a file of the commit. New and ignored files that one check leaves behind can still affect the next. Set `PATH` and `HOME` for the tools the checks use. A check runs code that a worker wrote, so run this inside a sandbox.

**stack-watch** reports words Orchard does not treat as facts, so they wait for a decision like a comment would. It never fetches. Run it again after a fetch or a merge.
