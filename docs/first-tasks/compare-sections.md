# Compare design sections safely

## Outcome

Orchard can tell for certain when an edit to an approved design touches only wording outside the protected parts. Whenever it cannot be certain, it says that a protected part changed.

## Acceptance

- Each edit that the review on 2026-12-22 found is reported as protected: reordered sections, a heading ending in `#`, changed spaces inside code or at a line break, a changed link definition that a protected section uses, a heading inside a comment, list or quote, look-alike and styled headings, and a code block inside a list before a heading.
- A changed Outcome is reported as protected, like the other six sections that the [pack contract](../../contracts/pack/README.md) names.
- For ten thousand random edits to random documents, a change to any character that a reader of a protected section can see is never reported as unprotected.
- A pure typo fix in a section named Notes is reported as unprotected.
- Two texts of 2 MB each are compared within one second.

## Scope

`crates/core/src/document.rs` and its tests. The result still only informs. Giving the Lead the right to pass an edit is a separate task with its own approval.

## Approach

Prefer refusing to understand over understanding more Markdown. If a document uses anything outside a small, listed set of constructs, every change to it counts as protected. `core` has no dependencies, so there is no Markdown library.
