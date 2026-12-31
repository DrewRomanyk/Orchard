//! Asking the owner's command for a token.

use std::{
    env, fmt,
    io::ErrorKind,
    process::Stdio,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

use orchard_runner::run_to_end;

const LONGEST: usize = 16 * 1024;

/// Nothing prints it by mistake. It is never stored.
#[derive(Clone, PartialEq, Eq)]
pub struct Token(String);

impl Token {
    pub fn new(text: &str) -> Self {
        Self(text.into())
    }

    pub fn text(&self) -> &str {
        &self.0
    }

    /// A Claude plan has rules of its own for what may start by itself, and an account that is paid by
    /// use does not follow them. So no tool gets a token that can be the one of a plan. A
    /// [workload token](https://platform.claude.com/docs/en/manage-claude/workload-identity-federation)
    /// of the Claude API begins in the same way. Nobody can tell the two apart, so that one is
    /// refused too.
    pub fn for_tool(self) -> Result<Self, String> {
        if self.0.contains("sk-ant-oat") {
            return Err(
                "The command printed a token that begins like the one of a Claude plan. Orchard \
                 cannot tell whether it is one, and a plan does not count as paid by use. It needs \
                 an API key, or a token of your gateway."
                    .into(),
            );
        }
        Ok(self)
    }

    #[cfg(test)]
    pub(super) fn made_up(text: &str) -> Self {
        Self(text.into())
    }
}

impl fmt::Debug for Token {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Token(…)")
    }
}

/// Runs the command as the owner's terminal would, only without a shell. The error is one sentence
/// for the owner, without anything that the command said, because that can hold a secret. Setting `stop` ends it with all that it started. Blocks.
pub fn new_token(command: &[String], limit: Duration, stop: &AtomicBool) -> Result<Token, String> {
    let (program, args) = command.split_first().ok_or("There is no command.")?;
    let mut asked = orchard_runner::guard::own::command(program);
    asked.args(args).stdin(Stdio::null());
    if let Some(home) = env::home_dir() {
        asked.current_dir(home);
    }
    let answer = match run_to_end(asked, limit, stop) {
        Ok(Some(answer)) => answer,
        Ok(None) if stop.load(Ordering::Relaxed) => {
            return Err("The command for the token was ended.".into());
        }
        Ok(None) => {
            let limit = limit.as_secs();
            return Err(format!(
                "The command for the token did not end within {limit} seconds. {TRY}"
            ));
        }
        Err(error) if error.kind() == ErrorKind::NotFound => {
            return Err(format!(
                "The command for the token cannot start, because there is no program {program}."
            ));
        }
        Err(_) => return Err(format!("The command for the token cannot start. {TRY}")),
    };
    match answer.code {
        Some(0) => one_token(&answer.out),
        Some(code) => Err(format!(
            "The command for the token failed (code {code}). {TRY}"
        )),
        None => Err(format!("The command for the token was stopped. {TRY}")),
    }
}

const TRY: &str = "Run it in a terminal.";

fn one_token(said: &str) -> Result<Token, String> {
    let said = said.trim();
    let why = if said.is_empty() {
        "printed nothing"
    } else if said.starts_with(['{', '[']) {
        "printed JSON, and only the token may be there. `sh -c` with a pipe can cut it out"
    } else if said.contains(['\n', '\r']) {
        "printed more than one line, and only the token may be there"
    } else if said.contains(['"', '\\']) {
        // JSON writes these in another way, so Orchard would not know the token again in what a
        // tool says. No kind of token has them.
        "printed a quotation mark or a backslash, and only the token may be there"
    } else if !said.bytes().all(|b| b.is_ascii_graphic()) || said.len() > LONGEST {
        "printed something that is no token"
    } else {
        return Ok(Token(said.into()));
    };
    Err(format!("The command for the token {why}. {TRY}"))
}

#[cfg(test)]
mod tests {
    use std::time::Instant;

    use super::*;

    fn ask(command: &[&str], limit: u64) -> Result<Token, String> {
        let command: Vec<String> = command.iter().map(ToString::to_string).collect();
        new_token(
            &command,
            Duration::from_secs(limit),
            &AtomicBool::new(false),
        )
    }

    fn shell(script: &str) -> Result<Token, String> {
        ask(&["sh", "-c", script], 20)
    }

    #[test]
    fn a_command_gives_its_token_and_a_pipe_can_cut_it_out() {
        let token = ask(&["printf", "%s\\n", " made-up "], 20).unwrap();
        assert_eq!(token.text(), "made-up");
        assert!(!format!("{token:?}").contains("made-up"));
        let cut = shell("echo '{\"access_token\":\"made-up\"}' | cut -d'\"' -f4").unwrap();
        assert_eq!(cut.text(), "made-up");
    }

    #[test]
    fn anything_else_is_no_token_and_the_reason_repeats_nothing_of_it() {
        for (script, says) in [
            ("", "printed nothing"),
            ("echo", "printed nothing"),
            ("echo one; echo two", "more than one line"),
            ("printf 'one\\rtwo'", "more than one line"),
            ("echo '{\"access_token\":\"one\"}'", "printed JSON"),
            ("echo '\"made-up\"'", "a quotation mark"),
            ("printf '%s' 'made\\up'", "a quotation mark"),
            ("echo Bearer one", "no token"),
            ("printf 'on\\033e'", "no token"),
            ("head -c 20000 /dev/zero | tr '\\0' a", "no token"),
            ("echo one; echo two >&2; exit 3", "failed (code 3)"),
            ("kill -9 $$", "was stopped"),
        ] {
            let why = shell(script).unwrap_err();
            assert!(why.contains(says), "{script}: {why}");
            assert!(!why.contains("one ") || why.contains("one line"), "{why}");
            assert!(!why.contains("two") && !why.contains("aaa"), "{why}");
        }
        let why = ask(&["no-such-program"], 20).unwrap_err();
        assert!(why.contains("no program no-such-program"), "{why}");
    }

    #[test]
    fn the_token_of_a_claude_plan_is_none_for_any_tool() {
        let plan = Token::made_up("sk-ant-oat01-made-up");
        let why = plan.for_tool().unwrap_err();
        assert!(why.contains("like the one of a Claude plan") && !why.contains("made-up"));
        for other in ["sk-ant-api03-made-up", "made-up"] {
            let token = Token::made_up(other).for_tool();
            assert_eq!(token.unwrap().text(), other);
        }
    }

    #[cfg_attr(on_a_mac_too, doc = "A command is ended with all that it started")]
    #[test]
    fn a_token_counts_although_something_that_was_left_behind_holds_the_output_open() {
        let began = Instant::now();
        let token = shell("echo made-up; sleep 8 &").unwrap();
        assert_eq!(token.text(), "made-up");
        assert!(began.elapsed() < Duration::from_secs(6));
    }

    #[cfg_attr(on_a_mac_too, doc = "A command is ended with all that it started")]
    #[test]
    fn a_command_that_waits_for_somebody_is_ended_with_all_that_it_started() {
        let folder = tempfile::tempdir().unwrap();
        let late = folder.path().join("late");
        let script = format!("(sleep 2; echo > '{}') & cat; wait", late.display());
        let began = Instant::now();
        let why = ask(&["sh", "-c", &script], 1).unwrap_err();
        assert!(why.contains("within 1 seconds"), "{why}");
        let command = ["sh", "-c", &script].map(String::from);
        let long = Duration::from_secs(20);
        let why = new_token(&command, long, &AtomicBool::new(true)).unwrap_err();
        assert!(why.contains("was ended"), "{why}");
        assert!(began.elapsed() < Duration::from_secs(2));
        std::thread::sleep(Duration::from_millis(2500));
        assert!(!late.exists());
    }
}
