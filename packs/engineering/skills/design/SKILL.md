---
name: design
description: "Use when choosing a product interaction, comparing prototypes or defining acceptance cases for a user decision. Skip settled behavior and bug reproduction."
---

Find the current journey, the painful moment and the person affected. Separate observed evidence from guesses. Reuse the project's interaction patterns and fixtures.

For a consequential choice, put the baseline and materially different alternatives side by side with the same realistic data. Show what happens on the awkward path, such as a stale approval or a lost connection. Make a disposable prototype when the interaction matters and access allows. Keep it outside production paths.

Recommend one option. Explain who benefits, what gets worse and which decision would change the recommendation. Turn the choice into observable cases. Identify which need human judgment.

Return a reviewable reference with a revision, scope, exclusions and acceptance cases. If a decision is needed, use `request_help` where available or ask in text. Identify the exact revision and link the design when available. Give the question, recommendation, safe default if nobody answers, what can continue and what stays on hold. Silence never approves the recommendation. The choice must be understandable without the visual. Distinguish proposed from approved. Only treat an authorized decision tied to this scope and revision as approval. If the reference changes materially, identify the affected cases and reopen that decision.

After approval, pass the selected revision and cases to `plan` if dependencies need coordination, or `implement` for a direct change.
