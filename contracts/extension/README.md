# Extension, format 1

An extension is a program that looks at something and reports what it saw. It has no authority: it cannot start work, approve, answer or decide what a report means. [`crates/packs`](../../crates/packs/src/run.rs) runs it and checks every line. The [example](example/extension.json) counts words.

**[extension.json](extension.schema.json)** names the program and what it may report.

| Field | Meaning |
|---|---|
| `command` | Program and arguments, never a shell string. A part that starts with `./` is a file in the extension's folder. No other part may contain a path. |
| `observes` | The type of artifact it looks at |
| `reports` | The only event kinds it may report: `check_changed` and kinds of its own. Only `check_changed` means something to Orchard, and nothing reads the others yet. |

What stands outside, such as a pull request, is an [artifact](../artifact/README.md) and no extension.

## One run

1. Orchard starts the program in a folder and with an environment that Orchard chooses. Nothing is inherited, and the manifest cannot ask for more. The caller can put a sandbox in front of the command.
2. It writes one [request](request.schema.json) to standard input: a `revision` and `items`, each with a `name` and an `input` that the extension defines.
3. The program writes one [report](report.schema.json) per line to standard output, about an item at that revision. A check is `queued` or `running` as often as needed, then `pass`, `fail`, `cancelled` or `skipped` once. `output` is the end of what it printed: untrusted text, and never the result.
4. Its last line is `{"done":true}`. It then exits with 0.
5. Orchard ends its process group. A program that starts another group has to make sure it ends too, even if the program itself is killed.

**A run gives all its results or none.** A crash, no time left, over 4 MiB of output, a refused line, the same report twice, no `done` or a check without a result make a problem of the whole run. Only `queued` and `running` are passed on earlier. An item without a report means that nothing was seen there, except for a check.

## What this does not protect against

The program runs as you. Clearing the environment and ending the process group limit accidents, not a program that means harm. Run only extensions you trust, from a folder that a worker cannot change, and put a sandbox around one that runs a worker's code. Orchard does not install any.

[refused.json](refused.json) lists changes to the example that both the schemas and the program must refuse. The [tests](../../crates/packs/tests/extensions.rs) run real hostile programs.
