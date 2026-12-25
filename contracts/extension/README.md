# Extension, format 1

An extension is a program that looks at something and reports what it saw. It has no authority. It cannot start work, approve, answer or decide what a report means. [`crates/packs`](../../crates/packs/src/run.rs) reads it, runs it and checks every line. The [example](example/extension.json) counts words.

**[extension.json](extension.schema.json)** has `format` (1), `name`, `version`, `description` and

| Field | Meaning |
|---|---|
| `command` | Program and arguments, never a shell string. A part that starts with `./` is a file in the extension's folder. No other part may contain a path. Any other program is found through `PATH`. |
| `observes` | The type of artifact it looks at |
| `reports` | The only event kinds it may report |
| `timeLimitSeconds` | 1 to 3600 |

It may report `check_changed` and kinds of its own. Only `check_changed` means something to Orchard, and nothing reads the others yet. What stands outside, such as a pull request, is an [artifact](../artifact/README.md) and no extension.

## One run

1. Orchard starts the program in a folder and with an environment that Orchard chooses. Nothing is inherited, and relative entries of `PATH` are left out. The manifest cannot ask for more. The caller can put a wrapper, such as a sandbox, in front of the command.
2. It writes one [request](request.schema.json) to standard input: a `revision` and `items`, each with a `name` and an `input` that the extension defines.
3. The program writes one [report](report.schema.json) per line to standard output: `about` (the name of an item), `kind` and `value`. Every report is about the requested revision. A check is `queued` or `running` as often as needed, then `pass`, `fail`, `cancelled` or `skipped` once. A check may add `output`, the end of what it printed, up to 16,000 characters. It is untrusted text and never counts as the result. A check that is still `running` can add what it printed so far. If the run is stopped or takes too long, Orchard shows the last of it to the owner, and still there is no result.
4. Its last line is `{"done":true}`. It then exits with 0.
5. Orchard stops everything the program left running in its process group. A program that starts another group has to make sure it ends too, even if the program itself is killed.

Standard error is a log. Orchard keeps its end as untrusted text.

**A run gives all its results or none.** Orchard returns a problem, and no result, if the program crashes, runs out of time, prints over 4 MiB, writes a line Orchard refuses, reports the same thing twice, omits `done` or leaves a check without a result. Only `queued` and `running` are passed on earlier. An item without a report means nothing was seen there, except for a check, which always needs a result.

## What this does not protect against

The program runs as you. Clearing the environment and stopping the process group limit accidents, not a program that means harm. It could read your files or leave its process group. Run only extensions you trust, from a folder that a worker cannot change, and put a sandbox around one that runs a worker's code. Orchard does not install any.

[refused.json](refused.json) lists changes to the example that both the schemas and the program must refuse. The [tests](../../crates/packs/tests/extensions.rs) run real hostile programs.
