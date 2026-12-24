//! The names of files and folders in a project that a coding tool follows as if its owner had
//! written them. This is the only list of them. A new tool adds its names here.

use std::path::Path;

use crate::{
    claude_names::{STEERS, as_read, is_another_spelling},
    text::folded,
};

pub(super) const CLAUDE: &[&str] = &["claude.md", "claude.local.md", "agents.md", ".claude"];
pub(super) const CODEX: &[&str] = &["agents.md", "agents.override.md", ".codex", ".agents"];
/// Folders where Antigravity looks for customizations.
pub(super) const CUSTOM: &[&str] = &[".agents", ".agent", "_agents", "_agent"];
pub(super) const ANTIGRAVITY: &[&str] = &["agents.md", "gemini.md"];
/// Antigravity could run code from it.
pub(super) const GEMINI: &str = ".gemini";
/// Of tools that Orchard does not start, each from the tool's own documentation. Others read such
/// files too, because many projects have them.
const OTHERS: &[&str] = &[
    GEMINI,
    "agent.md",
    "qwen.md",
    ".qwen",
    ".rules",
    ".goosehints",
    ".kilocode",
    ".trae",
    ".amazonq",
    ".augment",
    ".augment-guidelines",
    ".vscode",
    ".cursor",
    ".cursorrules",
    ".windsurf",
    ".windsurfrules",
    ".clinerules",
    ".roo",
    ".roorules",
    ".kiro",
    ".junie",
    ".continue",
    ".opencode",
    "opencode.json",
    "opencode.jsonc",
    ".aider.conf.yml",
    "copilot-instructions.md",
    ".github/instructions",
    ".github/prompts",
    ".github/agents",
    ".github/skills",
    ".github/hooks",
];

/// Whether a path of the project has such a name at any depth, also as a folder above it. A disk
/// can ignore letter case and signs that nobody sees, so these do not hide a name.
pub fn steers(path: &str) -> bool {
    let parts = Path::new(path).iter();
    if (parts.clone()).any(|part| is_another_spelling(part.as_encoded_bytes())) {
        return true;
    }
    let parts: Vec<_> = parts.map(|part| as_read(folded(part).as_bytes())).collect();
    let all = [CLAUDE, &STEERS, CODEX, CUSTOM, ANTIGRAVITY, OTHERS];
    all.into_iter().flatten().any(|name| {
        let name: Vec<_> = name.split('/').collect();
        parts.windows(name.len()).any(|some| some == name)
    })
}

#[test]
fn a_name_counts_at_any_depth_and_however_it_is_spelled() {
    for path in [
        "AGENTS.md",
        "web/src/Claude.md",
        "a/.claude/settings.json",
        ".Codex",
        "x/.agents/skills/a/run.sh",
        "GEMINI.md",
        ".gemini/hooks.json",
        "b/.cursor/rules/a.mdc",
        ".github/copilot-instructions.md",
        ".github/instructions/a.md",
        "AGENTS\u{200c}.md",
        "a/.cl\u{200c}aude/settings.json",
        "agent\u{17f}.md",
        ".\u{212a}iro/a.md",
        "CLAUDE~1/settings.json",
    ] {
        assert!(steers(path), "{path}");
    }
    for path in [
        "agents.mdx",
        "docs/my-agents.md",
        "claude/readme.md",
        ".github/workflows/a.yml",
        "instructions/a.md",
        "packs/a/skills/b/SKILL.md",
        "",
    ] {
        assert!(!steers(path), "{path}");
    }
}
