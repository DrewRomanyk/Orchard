# Workflows that one can edit, part 2

The pages of the workflows show phases, steps and who accepts. This says what is missing before one can also change the steps, their prompts, models and allowed actions there. Nothing of it is built. It follows [who allows what](many-changes.md#who-allows-what).

**Today** a workflow is a file in a pack, and Orchard only reads it. It names no model, no tries and no actions. A task keeps the whole text it began with, and what a Lead may accept counts for exactly one text.

| In order | Store | Host | Page |
|---|---|---|---|
| **0. The ceilings.** "Always needs a person" for each action, in the space, a project or an initiative | The ceilings, each with its number | One place works out what counts, and the strictest level wins. Every action that can happen by itself today asks it right before it acts. | A switch for each action in the settings of each level, and the task says which level asked for the tap |
| **1. An own copy.** Change, add, move and remove steps, for all projects or for one | A table of own workflows: ID, project or none, number, text, ended. Each save is a new number. Nothing is overwritten. | Read and save it, with the number that was on screen. It reads the copy with the same rules as a pack. The copy counts in place of the pack's one and can be put back. | The panel gets fields and one "Save as a new version" with what changes. |
| **2. Model and tries for each step** | None beyond the text. The approval already keeps account, model, effort and tries; it needs them for each step. | The workflow only suggests. The tap names what was on screen, and the account's own rule still counts. A model that is gone is asked about and never replaced. | The model picker in the panel, and the same line at the approval |
| **3. Allowed actions for each phase:** a person, the Lead, or by itself | What the owner allowed once or for one task | The place from step 0 also takes the workflow and the task into account. An action that no level names needs the owner. | Actions apart from the steps, with the level that holds one back |

**What must stay true**

- A task that exists keeps its text. A new version gives an approved task nothing new.
- A changed text needs the owner's yes again wherever a Lead accepts or something acts by itself. That follows from the fingerprint, so model, tries and actions belong into it.
- A lower level only takes away. No agent, Lead or pack can save a workflow or raise a ceiling.
- Whoever made a change never gives the independent review of it. An own copy is refused if it breaks that.
- An update of a pack never overwrites an own copy. The page says that a newer one is there and shows the difference.
- Going back to an older Orchard ends every action by itself, as it does today.

**What is there already.** The branch `workflows/own` (9ebec780d) has the table, the editor, copies for each project, and steps that the Lead puts together. It was put off, is older than phases with steps, and its last Rust build failed. Take its rules and tests for step 1 and write the rest anew. Do not merge it.

**Order and size.** The ceilings come first, as a pull request of their own. They need no editor and only take away, and nothing more should merge by itself before they exist. Step 0 is medium, 1 large, 2 medium, 3 large. Each is useful alone. Steps 0 and 3 need a security review, because they decide what happens without a tap.

## Decided

"Round four" is `docs/proposals/rethink/agreed.md` on the branch `design/rethink`. The lead of version 6 took these answers from Drew's words on 2026-12-28.

1. **A copy counts for all projects, and a project can have its own.** Source: round four, point 2, where everything else is "customizable per workflow/project/space within ceilings".
2. **The Lead may put together its own steps for one task, and only suggests them.** The owner sees the difference at the approval. Source: Drew on 2026-12-25, "nah you give a prompt to project lead and it uses the workflow templates if it wants to, or YOLOs its own", and round four, point 2: a lower level "can only tighten".
3. **Only the owner may allow an action that no level names,** once or for this task. Source: round four, point 2, locked.
