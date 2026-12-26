//! Tokens for runs. Whoever asks at the same moment shares one, and nobody gets it later. Orchard
//! writes none down. It only remembers the last ones while it runs, to know them in what a tool says.

use std::{
    cmp::Reverse,
    collections::{HashMap, VecDeque},
    sync::{
        Arc, Mutex, PoisonError, Weak,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use tokio::sync::OnceCell;

use super::{Token, new_token};

/// Nobody can sign in anywhere meanwhile, because the owner may be away.
const LIMIT: Duration = Duration::from_secs(60);

/// More than all runs of a day use at the same time.
const REMEMBERED: usize = 200;

/// A shorter one is no secret, and would be found in any text. As much of a longer one is enough to
/// know it.
const SHORTEST: usize = 8;

type Asked = OnceCell<Result<Token, String>>;

#[derive(Default)]
pub struct Tokens {
    /// By command. Only while somebody waits for it.
    asked: Mutex<HashMap<Vec<String>, Weak<Asked>>>,
    /// The newest is the last.
    given: Mutex<VecDeque<Token>>,
    stop: Arc<AtomicBool>,
}

impl Tokens {
    /// A token from this command. It began to run after this call, or runs at this moment.
    pub async fn fresh(&self, command: &[String]) -> Result<Token, String> {
        let asked = {
            let mut all = self.asked.lock().unwrap_or_else(PoisonError::into_inner);
            all.retain(|_, asked| asked.strong_count() > 0);
            // One that is over may be older than the reason to ask again.
            let running = all.get(command).and_then(Weak::upgrade);
            let running = running.filter(|asked| !asked.initialized());
            running.unwrap_or_else(|| {
                let asked = Arc::default();
                all.insert(command.to_vec(), Arc::downgrade(&asked));
                asked
            })
        };
        let answer = asked.get_or_init(|| async {
            let (command, stop) = (command.to_vec(), self.stop.clone());
            tokio::task::spawn_blocking(move || new_token(&command, LIMIT, &stop))
                .await
                .unwrap_or_else(|_| Err("The command for the token was lost.".into()))
        });
        let answer = answer.await.clone();
        if let Ok(token) = &answer {
            self.know(token.clone());
        }
        answer
    }

    /// So that [`Self::hide`] finds it, also if something else than a command of the owner's gave it.
    pub fn know(&self, token: Token) {
        let mut given = self.given.lock().unwrap_or_else(PoisonError::into_inner);
        if token.text().len() >= SHORTEST && !given.contains(&token) {
            given.push_back(token);
        }
        if given.len() > REMEMBERED {
            given.pop_front();
        }
    }

    /// The text without any token. A gateway can repeat the one that it refuses, and the tool then
    /// prints that. Somebody may have cut the text by now, so the start of one is enough. Nothing
    /// on the way cuts off the start of what a tool says about itself.
    pub fn hide(&self, text: &str) -> String {
        let given = self.given.lock().unwrap_or_else(PoisonError::into_inner);
        let mut shown = String::new();
        let mut rest = text;
        loop {
            let starts = given.iter().filter_map(|token| {
                let at = rest.find(&token.text()[..SHORTEST])?;
                let both = rest[at..].bytes().zip(token.text().bytes());
                Some((at, both.take_while(|(a, b)| a == b).count()))
            });
            // Tokens can begin in the same way, and then the longest is the right one.
            let first = starts.min_by_key(|(at, length)| (*at, Reverse(*length)));
            let Some((at, length)) = first else {
                return shown + rest;
            };
            shown.extend([&rest[..at], "(a token)"]);
            rest = &rest[at + length..];
        }
    }

    /// Ends every command that runs. There are no tokens any more.
    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use std::{fs, time::Instant};

    use super::*;

    fn counting(folder: &std::path::Path, then: &str) -> Vec<String> {
        let runs = folder.join("runs");
        // On a Mac `wc` puts blanks before the number.
        let script = format!(
            "echo >> '{0}'; {then}; echo $(($(wc -l < '{0}')))",
            runs.display()
        );
        ["sh", "-c", &script].map(String::from).into()
    }

    #[tokio::test]
    async fn who_asks_at_the_same_moment_shares_a_token_and_the_next_one_gets_a_new_one() {
        let folder = tempfile::tempdir().unwrap();
        let command = counting(folder.path(), "sleep 1");
        let tokens = Tokens::default();
        let ask = || tokens.fresh(&command);
        let (one, two, three) = tokio::join!(ask(), ask(), ask());
        let shared = one.unwrap();
        assert_eq!((shared.text(), &two.unwrap()), ("1", &shared));
        assert_eq!(three.unwrap(), shared);
        assert_eq!(ask().await.unwrap().text(), "2");
        tokens
            .asked
            .lock()
            .unwrap()
            .retain(|_, one| one.strong_count() > 0);
        assert!(
            tokens.asked.lock().unwrap().is_empty(),
            "nobody gets it later"
        );
    }

    #[tokio::test]
    async fn no_text_shows_a_token_that_was_given() {
        let folder = tempfile::tempdir().unwrap();
        let tokens = Tokens::default();
        let command = counting(folder.path(), "printf made-up-");
        for _ in 0..=REMEMBERED {
            tokens.fresh(&command).await.unwrap();
        }
        let hidden = tokens.hide("No made-up-201, made-up-2 or 'made-up-3'.");
        assert_eq!(hidden, "No (a token), (a token) or '(a token)'.");
        assert_eq!(tokens.given.lock().unwrap().len(), REMEMBERED);
    }

    #[test]
    fn a_piece_of_a_token_is_hidden_too() {
        let tokens = Tokens::default();
        let given = ["eyJhbGciOiJSUzI1NiJ9.one-1", "eyJhbGciOiJSUzI1NiJ9.two-2"];
        tokens
            .given
            .lock()
            .unwrap()
            .extend(given.map(Token::made_up));
        for (text, hidden) in [
            ("401: eyJhbGciOiJSUzI1NiJ9.one-1!", "401: (a token)!"),
            ("401: eyJhbGciOiJSUzI1NiJ9.tw…", "401: (a token)…"),
            ("401: eyJhbGci", "401: (a token)"),
            ("401: eyJhbGc…", "401: eyJhbGc…"),
            ("é eyJhbGciOé", "é (a token)é"),
            ("eyJhbGciOiJSUzI1NiJ9.two-2eyJhbGciO", "(a token)(a token)"),
        ] {
            assert_eq!(tokens.hide(text), hidden);
        }
    }

    #[tokio::test]
    async fn a_failure_is_shared_too_and_the_next_one_tries_again() {
        let folder = tempfile::tempdir().unwrap();
        let once = folder.path().join("once");
        let script = format!(
            "[ -e '{0}' ] && exec echo made-up; sleep 0.5; echo > '{0}'; exit 4",
            once.display()
        );
        let command: Vec<String> = ["sh", "-c", &script].map(String::from).into();
        let tokens = Tokens::default();
        let (one, two) = tokio::join!(tokens.fresh(&command), tokens.fresh(&command));
        assert!(one.unwrap_err().contains("(code 4)"));
        assert!(two.unwrap_err().contains("(code 4)"));
        assert_eq!(tokens.fresh(&command).await.unwrap().text(), "made-up");
    }

    #[tokio::test]
    async fn a_host_that_closes_leaves_no_command_behind() {
        let folder = tempfile::tempdir().unwrap();
        let command = counting(folder.path(), "sleep 30");
        let tokens = Arc::new(Tokens::default());
        let asked = tokio::spawn({
            let tokens = tokens.clone();
            async move { tokens.fresh(&command).await }
        });
        while !fs::exists(folder.path().join("runs")).unwrap() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let began = Instant::now();
        tokens.stop();
        assert!(asked.await.unwrap().is_err());
        assert!(began.elapsed() < Duration::from_secs(5));
    }
}
