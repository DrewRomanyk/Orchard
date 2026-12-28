# Workflows that one can edit, part 2

The pages of the workflows show phases, steps and who accepts. This says what is missing before one can also change the steps, their prompts, models and allowed actions there. Nothing of it is built or decided. It follows [who allows what](many-changes.md#who-allows-what).

**Today** a workflow is a file in a pack, and Orchard only reads it. It names no model, no tries and no actions. A task keeps the whole text it began with, and what a Lead may accept counts for exactly one text.

| In order | Store | Host | Page |
|---|---|---|---|
| **1. An own copy.** Change, add, move and remove steps, for all projects or for one | A table of own workflows: ID, project or none, number, text, ended. Each save is a new number. Nothing is overwritten. | Read and save it, with the number that was on screen. It reads the copy with the same rules as a pack. The copy counts in place of the pack's one and can be put back. | The panel gets fields and one "Save as a new version" with what changes. |
| **2. Model and tries for each step** | None beyond the text. The approval already keeps account, model, effort and tries; it needs them for each step. | The workflow only suggests. The tap names what was on screen, and the account's own rule still counts. A model that is gone is asked about and never replaced. | The model picker in the panel, and the same line at the approval |
| **3. Allowed actions for each phase:** a person, the Lead, or by itself | The ceilings "always needs a person" for space, project and initiative, each with its number | One place works out what counts: the strictest of space, project, initiative, task and workflow. An action that no level names needs the owner. Merging, publishing and releasing ask it right before they act. | Actions apart from the steps, with the level that holds one back |

**What must stay true**

- A task that exists keeps its text. A new version gives an approved task nothing new.
- A changed text needs the owner's yes again wherever a Lead accepts or something acts by itself. That follows from the fingerprint, so model, tries and actions belong into it.
- A lower level only takes away. No agent, Lead or pack can save a workflow or raise a ceiling.
- Whoever made a change never gives the independent review of it. An own copy is refused if it breaks that.
- An update of a pack never overwrites an own copy. The page says that a newer one is there and shows the difference.
- Going back to an older Orchard ends every action by itself, as it does today.

**What is there already.** The branch `workflows/own` (9ebec780d) has the table, the editor, copies for each project, and steps that the Lead puts together. It was put off, is older than phases with steps, and its last Rust build failed. Take its rules and tests for step 1 and write the rest anew. Do not merge it.

**Size.** Step 1 is large, 2 medium, 3 large. Each is a pull request of its own and useful alone. Step 3 needs a security review, because it decides what happens without a tap.

**For the owner to decide**

1. Does a copy belong to all projects or to one? Safe default: all, and a project can have its own.
2. May the Lead change steps for one task? Safe default: it suggests, and the owner sees the difference before the approval.
3. Who may "allow once" an action that no level names? Safe default: only the owner.
