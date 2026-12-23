# Language servers

Recommended, not required. A language server knows which function a name means. Text search does not: Orchard has two functions called `move_branch`, and only the server lists the callers of the right one.

| Tool | Setup |
|---|---|
| Both servers | `brew install rust-analyzer typescript-language-server` |
| Claude Code | `claude plugin install rust-analyzer-lsp@claude-plugins-official` and the same for `typescript-lsp`. Start a new session. |
| Codex | Has none of its own. Install [mcpls](https://github.com/bug-ops/mcpls) (MIT or Apache 2.0) and run `codex mcp add mcpls -- ~/.local/bin/mcpls`. |
| Antigravity | The same bridge: `agy mcp add mcpls ~/.local/bin/mcpls`. A run without a screen also needs the permission `mcp(mcpls/*)`. |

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

**An early empty answer means nothing.** The Rust server needs up to a minute after it starts. In Claude Code it then says "no references" as if there were none. The bridge says that it is still starting. Ask again before you rely on it.

Workers that Orchard starts do not have this yet, because they run without the owner's tools. See [issue 4](https://github.com/DrewRomanyk/Orchard/issues/4).

Tried on 2026-12-22 with Claude Code, Codex 0.179.0, Antigravity and mcpls 0.11.0, on one Rust function each. TypeScript was tried through the bridge alone.
