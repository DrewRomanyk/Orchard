//! Names at the top of a worker's folder that mean something to Claude Code or its sandbox.

/// What steers the next run.
pub const STEERS: [&str; 2] = [".claude", ".mcp.json"];

/// What Claude Code's sandbox forbids there by itself, as of its package 0.0.84.
pub const FORBIDDEN: [&str; 10] = [
    ".bash_profile",
    ".bashrc",
    ".gitconfig",
    ".gitmodules",
    ".idea",
    ".profile",
    ".ripgreprc",
    ".vscode",
    ".zprofile",
    ".zshrc",
];

/// Whether its sandbox puts an empty file there while a command runs.
pub fn is_forbidden(name: &[u8]) -> bool {
    let name = as_read(name);
    STEERS.iter().chain(&FORBIDDEN).any(|one| *one == name)
}

/// Whether a Mac or Windows can take this for one of [`STEERS`], although it is spelled in another
/// way. On this disk it may be a file like any other, so a worker could make it.
pub fn is_another_spelling(name: &[u8]) -> bool {
    // Windows gives these short names to the two.
    let short = |start: &str, end: &str, name: &str| {
        let number = name.strip_prefix(start).and_then(|n| n.strip_suffix(end));
        number.is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
    };
    let read = as_read(name);
    let one_of_them = STEERS.contains(&&*read);
    let itself = STEERS.iter().any(|one| one.as_bytes() == name);
    (one_of_them && !itself) || short("claude~", "", &read) || short("mcp~", ".jso", &read)
}

/// The name as a disk reads it that ignores letter case, and signs that nobody sees, as older Macs
/// do. Git guards `.git` against the same.
pub fn as_read(name: &[u8]) -> String {
    let name = String::from_utf8_lossy(name);
    let seen = name.chars().filter(|c| {
        !matches!(c, '\u{200c}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{206a}'..='\u{206f}' | '\u{feff}')
    });
    seen.map(|c| match c {
        '\u{17f}' => 's',
        '\u{212a}' => 'k',
        c => c.to_ascii_lowercase(),
    })
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn another_spelling_is_known_and_the_name_itself_is_none() {
        for name in [
            ".CLAUDE",
            ".Claude",
            ".MCP.json",
            ".mcp.j\u{17f}on",
            ".cl\u{200c}aude",
            "CLAUDE~1",
            "MCP~2.JSO",
        ] {
            assert!(is_another_spelling(name.as_bytes()), "{name}");
        }
        for name in [
            ".claude",
            ".mcp.json",
            ".claude2",
            "claude",
            "claude~",
            "claude~old",
        ] {
            assert!(!is_another_spelling(name.as_bytes()), "{name}");
        }
        assert!(is_forbidden(b".CLAUDE") && is_forbidden(b".bashrc"));
        assert!(!is_forbidden(b".editorconfig"));
    }
}
