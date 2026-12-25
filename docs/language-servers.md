# Language servers

Recommended, not required. A language server knows which function a name means. Text search does not: Orchard has two functions called `move_branch`, and only the server lists the callers of the right one.

| Tool | Setup |
|---|---|
| Both servers | `brew install rust-analyzer typescript-language-server` |
| The bridge | [mcpls](https://github.com/bug-ops/mcpls) (MIT or Apache 2.0) in `~/.local/bin` |
| Claude Code | `claude mcp add -s user mcpls -- ~/.local/bin/mcpls`, then start a new session |
| Codex | `codex mcp add mcpls -- ~/.local/bin/mcpls` |
| Antigravity | `agy mcp add mcpls ~/.local/bin/mcpls`. A run without a screen also needs the permission `mcp(mcpls/*)`. Orchard does not use Antigravity while this entry is there, also if it is disabled. |

The bridge offers 31 tools. These four are enough and keep its descriptions short. On a Mac, save this as `~/Library/Application Support/mcpls/mcpls.toml`:

```toml
[mcp]
location_format = "relative"
tools = { enabled = ["workspace_symbol_search", "get_definition", "get_references", "get_diagnostics"] }

[[lsp_servers]]
language_id = "rust"
command = "rust-analyzer"
file_patterns = ["**/*.rs"]
start = "on_demand"
idle_stop_seconds = 900

[[lsp_servers]]
language_id = "typescript"
command = "typescript-language-server"
args = ["--stdio"]
file_patterns = ["**/*.ts", "**/*.tsx"]
start = "on_demand"
idle_stop_seconds = 900
```

**Do not use Claude Code's own plugin for Rust,** `rust-analyzer-lsp`. For up to a minute after it starts it answers "no references" as if there were none, and Claude Code has no setting to wait. The bridge holds the first answer until the server has read the project, which took about ten seconds here. If a result says `indexing_in_progress: true`, ask again.

Workers that Orchard starts do not have this yet, because they run without the owner's tools. See [issue 4](https://github.com/DrewRomanyk/Orchard/issues/4). In this repository a worker, or anybody else, can run `node scripts/callers.mjs <file> <name>…`, which starts the right server, waits until its answer is sure, prints who uses the name and ends it again.

Tried on 2026-12-22 with Claude Code, Codex 0.179.0, Antigravity and mcpls 0.11.0, on one Rust function each, all three through the bridge. TypeScript was tried with the bridge alone.
