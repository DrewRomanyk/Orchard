# Second real run: Orchard repairs itself · 2026-12-22, 10:47 to 11:14

The first change to Orchard that was made with Orchard. It worked on a copy of this repository at `4e66398`, with the workflow "Fix a bug", Codex as the worker (ChatGPT plan), and Antigravity as project Lead and verifier (Google plan). The Lead agent for this night acted as the owner, with Drew's permission. No Claude Code run.

**The bug:** a run whose only tool call was refused ended with "The agent never reached Orchard."

| Step | What happened |
|---|---|
| Reproduce, Codex | Found the line, saved one test that fails for this reason only, and ruled out the next likely cause with an experiment. It named what it did not cover. |
| Fix, Codex | Moved one write to the place that every tool call passes. Then it asked about the point that the design left open, and its run ended. |
| The Lead, Antigravity | Started by itself. It saw a decision for the owner and did not answer it. It put the question in plain words, kept both options and gave its advice. |
| The owner | Answered with one tap, continued with another |
| Fix, second worker | Checked the repair against the answer and proposed it |
| Verify, Antigravity | Replayed the report before and after the repair, with six variations and restarts. All passed after it, and the right ones failed before it. |
| Accept | Two branches were added to the copy. Its `next` and its files did not change. |

The Lead agent read the change, corrected one comment that the verifier had named, and took it into `next`.

**Not covered by the repair:** a call that the bridge refuses by itself, such as an unknown tool or more than 1 MB, never arrives at Orchard. Such a run still ends with the old sentence. Runs from before the repair keep their old text.

## What only this run could show

| Observation | Impact | Next |
|---|---|---|
| Orchard's own Rust check was red inside Orchard for every task. Three new tests need rights that a check does not have. | Each result had to be accepted "despite the checks" | Fixed. A test that is started by hand runs the seven documented checks as the Host does, and all pass. |
| `git`, `uv` and tests that start Node did not work at once in Codex's sandbox | Retries. The workers reported all three through the feedback tool, with what each cost. | Fixed. The same checks pass in Codex's sandbox, except the one that needs a download. |
| The Lead repeated its advice and explained its rules | One question filled two screens | The skill asks for less |
| The page said that Antigravity can search the web, which was blocked by then | Wrong information for the owner | Fixed |

It says little about long tasks, several workers at once, or cost.
