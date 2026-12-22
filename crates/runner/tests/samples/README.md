# Samples of tool output

- `*.capture.jsonl` were recorded from real runs on 2026-12-21 and 22 with codex-cli 0.179.0 and agy 1.6.1, and 1.6.2 for `antigravity-refused-tools`. Paths, IDs and the long list of tools were replaced afterwards. `codex-usage-limit` is from a run that started when the plan's limit was already reached.
- `antigravity-hook-input.capture.json` is what agy 1.6.2 gave our hook on 2026-12-22 before it would have started a helper agent. Paths, IDs and the task were replaced.
- `*.documentation.jsonl` are not recordings. They were written by hand from the [Codex](https://learn.chatgpt.com/docs/non-interactive-mode) page and its [item types](https://github.com/openai/codex/blob/main/sdk/typescript/src/items.ts), the [Claude Code](https://code.claude.com/docs/en/agent-sdk/typescript) message types and the [Antigravity](https://antigravity.google/docs/cli/headless/) headless page. Claude Code was never run with a model for this.
