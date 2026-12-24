//! What the owner's own setup of a tool says about a gateway: its address and the command for its
//! token. Nothing else is taken from there, and a token that lies there is never passed on.

use std::{env, fs, io, path::PathBuf};

use serde_json::Value;

use super::Program;

/// One settings file of a tool.
pub struct Setup {
    program: Program,
    file: PathBuf,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Found {
    pub address: Option<String>,
    pub command: Option<Vec<String>>,
    /// There is a token itself, or the name of a variable that has one.
    pub fixed: bool,
    /// There are headers. Some setups keep a token in one, so nobody reads what they say.
    pub headers: bool,
}

impl Setup {
    /// Where the owner's terminal lets the tool look.
    pub fn of(program: Program) -> Option<Self> {
        let (folder, usual, file) = match program {
            Program::Claude => ("CLAUDE_CONFIG_DIR", ".claude", "settings.json"),
            Program::Codex => ("CODEX_HOME", ".codex", "config.toml"),
        };
        let own = env::var_os(folder).filter(|own| !own.is_empty());
        let folder = match own {
            Some(own) => own.into(),
            None => env::home_dir()?.join(usual),
        };
        Some(Self::at(program, folder.join(file)))
    }

    pub fn at(program: Program, file: PathBuf) -> Self {
        Self { program, file }
    }

    pub fn place(&self) -> String {
        self.file.display().to_string()
    }

    /// The error repeats nothing of the file.
    pub fn read(&self) -> Result<Found, String> {
        let text = match fs::read_to_string(&self.file) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Found::default()),
            text => text.map_err(|_| format!("Orchard cannot read {}.", self.place()))?,
        };
        let settings: Option<Value> = match self.program {
            Program::Claude if text.trim().is_empty() => return Ok(Found::default()),
            Program::Claude => serde_json::from_str(&text).ok(),
            Program::Codex => toml::from_str(&text).ok(),
        };
        let settings =
            settings.ok_or_else(|| format!("Orchard does not understand {}.", self.place()))?;
        Ok(match self.program {
            Program::Claude => of_claude(&settings),
            Program::Codex => of_codex(&settings),
        })
    }
}

fn text(value: &Value) -> Option<String> {
    let text = value.as_str()?.trim();
    (!text.is_empty()).then(|| text.into())
}

fn of_claude(settings: &Value) -> Found {
    let set = &settings["env"];
    let has = |name: &str| text(&set[name]).is_some();
    Found {
        address: text(&set["ANTHROPIC_BASE_URL"]),
        // Claude Code gives it to a shell.
        command: text(&settings["apiKeyHelper"])
            .map(|line| vec!["/bin/sh".into(), "-c".into(), line]),
        fixed: has("ANTHROPIC_AUTH_TOKEN") || has("ANTHROPIC_API_KEY"),
        headers: has("ANTHROPIC_CUSTOM_HEADERS"),
    }
}

fn of_codex(settings: &Value) -> Found {
    let chosen = settings["model_provider"].as_str().unwrap_or("openai");
    let provider = &settings["model_providers"][chosen];
    let has = |name: &str| !provider[name].is_null();
    let headers = provider["http_headers"].as_object();
    let in_header = headers.is_some_and(|all| {
        let mut names = all.keys();
        names.any(|name| name.eq_ignore_ascii_case("authorization"))
    });
    let command = text(&provider["auth"]["command"]).map(|program| {
        let args = provider["auth"]["args"].as_array().into_iter().flatten();
        let args = args.filter_map(|arg| arg.as_str().map(String::from));
        [program].into_iter().chain(args).collect()
    });
    let address = text(&provider["base_url"]).or_else(|| {
        // The provider that is built in has its own place for it.
        (chosen == "openai").then(|| text(&settings["openai_base_url"]))?
    });
    Found {
        address,
        command,
        fixed: has("env_key") || has("experimental_bearer_token") || in_header,
        headers: has("http_headers") || has("env_http_headers"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(program: Program, text: &str) -> Result<Found, String> {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("settings");
        fs::write(&file, text).unwrap();
        Setup::at(program, file).read()
    }

    #[test]
    fn both_tools_name_a_gateway_and_the_command_for_its_token() {
        let claude = r#"{ "apiKeyHelper": "gateway-login token | jq -r .token", "model": "x",
            "env": { "ANTHROPIC_BASE_URL": "https://gateway.example/anthropic" } }"#;
        let found = read(Program::Claude, claude).unwrap();
        let line = "gateway-login token | jq -r .token";
        let command = ["/bin/sh", "-c", line].map(String::from).to_vec();
        assert_eq!(
            found,
            Found {
                address: Some("https://gateway.example/anthropic".into()),
                command: Some(command),
                ..Found::default()
            }
        );
        let codex = r#"
            model_provider = "company"
            [model_providers.other]
            base_url = "https://other.example"
            [model_providers.company]
            base_url = "https://gateway.example/v1"
            [model_providers.company.auth]
            command = "gateway-login"
            args = ["token", "--quiet"]"#;
        let found = read(Program::Codex, codex).unwrap();
        let command = ["gateway-login", "token", "--quiet"].map(String::from);
        assert_eq!(
            found,
            Found {
                address: Some("https://gateway.example/v1".into()),
                command: Some(command.to_vec()),
                ..Found::default()
            }
        );
    }

    #[test]
    fn a_token_that_lies_there_is_noticed_and_never_repeated() {
        for (program, text) in [
            (
                Program::Claude,
                r#"{"env": {"ANTHROPIC_AUTH_TOKEN": "made-up",
                    "ANTHROPIC_CUSTOM_HEADERS": "x-token: made-up"}}"#,
            ),
            (
                Program::Codex,
                "model_provider = 'a'\n[model_providers.a]\n\
                 experimental_bearer_token = 'made-up'\nhttp_headers = { a = 'made-up' }",
            ),
            (
                Program::Codex,
                "model_provider = 'a'\n[model_providers.a]\n\
                 http_headers = { authorization = 'Bearer made-up' }",
            ),
        ] {
            let found = read(program, text).unwrap();
            assert!(found.fixed && found.headers, "{program:?}");
            assert!(!format!("{found:?}").contains("made-up"), "{found:?}");
            let broken = read(program, &format!("{text} }}}}")).unwrap_err();
            assert!(broken.contains("does not understand"), "{broken}");
            assert!(!broken.contains("made-up"), "{broken}");
        }
    }

    #[test]
    fn a_setup_without_a_gateway_says_nothing() {
        let nowhere = Setup::at(Program::Codex, "/no-such-folder/config.toml".into());
        assert_eq!(nowhere.read(), Ok(Found::default()));
        for (program, text) in [
            (Program::Claude, ""),
            (Program::Claude, r#"{"model": "opus"}"#),
            (Program::Codex, "model = 'a'"),
            (
                Program::Codex,
                "[model_providers.unused]\nbase_url = 'https://gateway.example'",
            ),
        ] {
            assert_eq!(read(program, text), Ok(Found::default()), "{text}");
        }
        let own = "openai_base_url = 'https://gateway.example/v1'";
        let found = read(Program::Codex, own).unwrap();
        assert_eq!(found.address.as_deref(), Some("https://gateway.example/v1"));
    }
}
