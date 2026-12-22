# First real run · 2026-12-22, 01:11 to 01:18

A throwaway project with one function, the workflow "Build a change", a worker on Codex (ChatGPT plan), and a project Lead and a verifier on Antigravity (Google plan). The Lead agent for this night acted as the owner, with Drew's permission. No Claude Code run.

| Step | What happened |
|---|---|
| Implement, first worker | Codex read the brief, asked one routine question and its run ended after 23 seconds |
| The Lead | The question started Antigravity by itself. It read the project, answered with the README and the design as its basis, wrote its notes and finished in about one minute. |
| Implement, second worker | One tap. Codex got the answer, wrote three tests that failed on the old code, fixed the code in three saves, attached evidence and proposed a result after about a minute. |
| Checks and acceptance | Orchard ran the project's tests on the exact commit. Accepting added one branch to the project and changed nothing else. |
| Verify | Antigravity tested the accepted commit, broke it in a temporary copy to see each test fail, and passed all three cases. **It also found a real regression that the builder had missed:** "state-of-the-art" became "stateoftheart". |
| Afterwards | No agent process was left. `main` and the working folder of the project were unchanged. |

## What only a real run could show

| Observation | Impact | Next |
|---|---|---|
| Codex could not run `node`. The Homebrew program needs a settings file that the sandbox hides. | It lost several attempts before finding another copy and a way around it | Give workers the same tools that checks get, and say in the brief which ones work |
| `git` in the worker's folder printed errors about a cache file | Noise, and one failed command | Point workers to a git that works there |
| The verifier's feedback: a read-only phase says files are not saved, yet evidence needs a save first | One refused call | Correct the skill and the tool's text |
| A finish was refused because the summary was longer than 1,200 characters | One more turn | Say the limit in the tool's description |
| The owner sees the worker's full instructions above every result | Hides what matters | Fold them |
| The Lead's settled answer shows "In their own words" instead of the answer | The owner cannot judge it from the Inbox | Show the words |
| Feedback from workers is stored, and no screen shows it | It would never be read | Show it |

This is one small task on one Mac. It shows that the pieces work together with real agents. It says little about long tasks, large repositories or cost.
