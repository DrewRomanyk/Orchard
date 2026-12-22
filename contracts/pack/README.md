# Pack, format 1

A pack hands out text: skills and workflows. It runs nothing, sets nothing and grants nothing. [`crates/packs`](../../crates/packs/src/pack.rs) reads it. The [example](example/pack.json) is fictional.

```text
example/
  pack.json                                   what the pack contains
  skills/write-changelog/SKILL.md             one method
  workflows/describe-a-release/workflow.json  one recipe
  workflows/describe-a-release/design.md      the text a new design starts from
```

**[pack.json](pack.schema.json)** has `format` (1), `name`, `version`, `description`, `skills` and `workflows`. The last two list folder names, never paths. Only what is listed is loaded. `leadSkill` is optional and names the listed skill meant for a project's Lead.

**SKILL.md** starts with `name`, equal to its folder, and a quoted one-line `description`. It is the only file in its folder, because a worker receives this text and nothing beside it.

**[workflow.json](workflow.schema.json)** has `version`, `name`, `description` and ordered `phases`. A design is approved before the first one starts. Each phase has

| Field | Meaning |
|---|---|
| `name` | Short and unique in the workflow |
| `purpose` | What to do, clear enough for a worker who has only the brief |
| `readOnly` | True if the phase reports findings and must not change files |
| `skills` | Skills of this pack to read first |
| `proof` | What must be shown before the phase can end |
| `earlierResults` | Optional. The names of the earlier phases whose results the worker gets. Left out, it gets all of them. `[]` gives it none. |

**design.md** needs the headings `## Outcome`, `## Acceptance` and `## Scope`. It may add `## Money`, `## Permissions`, `## Personal data` and `## Release`. These seven are protected: the client says when an edit touches one. Other headings are allowed. Each protected heading is written exactly like this, once. Nothing in the template may hide or repeat one. So a heading that says one of them in another way, or in a quote or list, is refused. So are code blocks, HTML with its comments, a first line `---`, and text directly above a line of `-` or `=`.

## Rules

- A task keeps a snapshot of its workflow and the text of the skills it names. Changing or removing the pack does not change the task.
- A pack is refused as a whole, with the file and the reason. Other packs still load. If two packs have the same name, the first folder given to Orchard keeps it.
- Refused: an unknown field, `null` for a field that is not there, a file over 64 KiB, a control character, a hidden character or direction mark, and an extra file beside a listed `SKILL.md` or `workflow.json`. Hidden files and folders the pack does not list are ignored.
- A file Orchard reads, and every folder on the way to it, must not be a link. The pack's own folder may be reached through one. Links in ignored places are neither followed nor refused.
- Names and other one-line texts have no spaces around them and no line or paragraph separators. Names in one list must differ by more than capitals.
- At most 64 skills, 32 workflows and 12 phases.

[refused.json](refused.json) lists changes to the example that both the schema and the loader must refuse. The [loader's tests](../../crates/packs/tests/packs.rs) add what a schema cannot see, such as links, missing folders and an earlier result of a phase that comes later.
