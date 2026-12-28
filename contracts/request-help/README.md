# One question or several, and ways to present them

Workers ask through `request_help`, one of their [tools](../worker-tools/README.md). It saves the files, asks and ends the run. The [input schema](input.schema.json) describes what the agent writes. The [decision](decision.json) and [failed dispatch](failure.json) examples are fictional.

**What a good question has.** Look at the current state again before you involve a person. One clear question, why it matters and what happens without a reply. A decision needs a revision, alternatives with consequences and a recommendation. A permission names its scope. If nothing can run, the question need not invent choices.

**Up to five questions at once.** The run ends either way, so an agent asks everything that it knows it needs. The first question stands in the call itself, as it always did, and the others in `moreQuestions`, each with the same fields. All are kept or none. Each one is answered, passed on and corrected for itself, and the agent goes on when none is open.

**The text has to suffice for a terminal or a screen reader.** Everything from an agent is drawn as inert text. No label, link or event of an agent is ever an approval.

## What is built

- **Who gets it:** the project's Lead first, if there is one that may take it. The owner gets it otherwise, when the Lead passes it up, or after 15 minutes.
- **What it is about:** Copy `design.subjectRevision` from the brief. It names the current approval, such as `publication-2`. The example assumes approval 1 and a Scope heading. `designRef.artifactRef` names a heading of the approved design, joined by hyphens. Its `revision` is not compared. **A design decision without a `designRef` is not held back.**
- **An answer** counts only for the wording and the approval it was given for. It reaches the phase as a message. The owner’s [Answer and continue](../../docs/decisions/003-dispatch.md#an-answer-lets-its-phase-go-on) can authorize one more run. A Lead’s answer grants no start. A permission opens nothing in the sandbox. No answer grants nothing.
- **Accepted and ignored:** `presentation` and `textFormat`. `evidenceRefs` are shown as words and not checked.

## A panel beside the question, not built

`presentation` may name an [A2UI surface](https://a2ui.org/concepts/catalogs/). A restricted catalog alone is not enough, because A2UI lets a component name another catalog and passes unknown functions to the agent. So accept only one new surface with an ID that the Host assigned, made of Orchard's own parts and literal text: no bindings, data, functions, actions or Markdown. The Host checks it when it is saved, and the client before it is drawn. If that fails, show the text.
