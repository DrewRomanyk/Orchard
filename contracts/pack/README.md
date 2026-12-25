# Pack, format 1

A pack hands out text: skills and workflows. It runs nothing, sets nothing and grants nothing. [`crates/packs`](../../crates/packs/src/pack.rs) reads it. The [example](example/pack.json) is fictional.

```text
example/
  pack.json                                   what the pack contains
  skills/write-changelog/SKILL.md             one method
  workflows/describe-a-release/workflow.json  one recipe
  workflows/describe-a-release/design.md      the text a new design starts from
```

**[pack.json](pack.schema.json)** lists the folders of its `skills` and `workflows` by name, never by path. Only what is listed is loaded. `leadSkill` names the listed skill meant for a project's Lead.

**SKILL.md** starts with `name`, equal to its folder, and a quoted one-line `description`. It is the only file in its folder, because a worker receives this text and nothing beside it.

**[workflow.json](workflow.schema.json)** has ordered `phases`. A design is approved before the first one starts. What the names of a phase's fields do not say:

| Field | Meaning |
|---|---|
| `purpose` | What to do, clear enough for a worker who has only the brief |
| `readOnly` | True if the phase reports findings and must not change files |
| `skills` | Skills of this pack to read first |
| `proof` | What must be shown before the phase can end |
| `earlierResults` | The earlier phases whose results the worker gets. Left out, it gets all of them. `[]` gives it none. |
| `review` | This phase is the [independent review](../../docs/decisions/012-who-decides.md#what-makes-a-review-independent) of what earlier phases changed. It has to be `readOnly` and come after one that may change files. Its result ends with [one word](../../docs/decisions/012-who-decides.md#the-word-of-a-review), `clear` or `findings`. |
| `accept` | [Who should accept its result](#who-decides) |

**design.md** needs the headings `## Outcome`, `## Acceptance` and `## Scope`. It may add `## Money`, `## Permissions`, `## Personal data` and `## Release`. These seven are protected: the client says when an edit touches one. So each is written exactly like this, once, and whatever could hide or repeat one is refused: the same heading in another form, code blocks, HTML, a first line `---`, and text directly above a line of `-` or `=`. Other headings are allowed.

Write the template as hints for whoever fills it in. While a section still says exactly what the template said, the page names it beside the approval. That refuses nothing.

## Who decides

A workflow can suggest who approves the design and who accepts each result:

```json
"design": { "decides": "owner" }
"accept": { "decides": "lead_when_sure", "needs": ["checks_passed"] }
```

**It is only a suggestion.** For results it counts once the owner chose it for a project, on the page "Who accepts results". For the design nothing acts on it yet, so the owner approves every design. [Decision 012](../../docs/decisions/012-who-decides.md) has the rules.

| `decides` | |
|---|---|
| `owner` | The owner. Leaving out `design` or `accept` means the same. |
| `lead_when_sure` | The project's Lead, and the owner if something hints at a doubt |
| `lead` | The project's Lead |

`needs` says what has to hold for exactly the result's commit before the Lead may accept. It is required for a Lead, and `[]` says on purpose that nothing is needed beyond the rules that always hold.

| `needs` | |
|---|---|
| `checks_passed` | The project has checks, and all of them passed |
| `independent_review` | The phase with `review` ended with `clear`. That phase can name it for itself, and so can a later one, until a phase may change files again. |

A phase is accepted before the next one starts, so the phase that makes a change can only ask for checks.

## Rules

- A task keeps a snapshot of its workflow and the text of the skills it names. Changing or removing the pack does not change the task.
- A pack is refused as a whole, with the file and the reason. Other packs still load. If two have the same name, the first folder given to Orchard keeps it.
- Refused: an unknown field, `null` for a field that is not there, a file over 64 KiB, a control or hidden character, a link on the way to a file that Orchard reads, and an extra file beside a listed `SKILL.md` or `workflow.json`. Names in one list must differ by more than capitals. Hidden files and folders the pack does not list are ignored.

[refused.json](refused.json) lists changes to the example that both the schema and the loader must refuse. The [loader's tests](../../crates/packs/tests/packs.rs) add what a schema cannot see.
