//! Whether the owner's own setup sends a tool's requests to a gateway. A run leaves that setup out,
//! so it would go to the tool's maker instead, and nobody would notice.

use std::{path::Path, time::Duration};

use serde_json::Value;

use super::{WhyNot, probe};
use crate::text::one_line;

const LIMIT: Duration = Duration::from_secs(10);

/// Where a tool sends its requests outside of Orchard.
#[derive(Debug, PartialEq, Eq)]
pub enum Goes {
    ToItsMaker,
    /// The host of a gateway or the name of a provider, as far as the tool says it.
    Elsewhere(Option<String>),
    /// It gave no answer that Orchard understands.
    Unclear,
}

impl Goes {
    /// `other` is why the tool cannot be used besides that. With a gateway it can be signed out or
    /// have a key, and then only the gateway explains it.
    pub fn why_not(self, name: &str, other: Option<WhyNot>) -> Option<WhyNot> {
        match self {
            Self::ToItsMaker => other,
            Self::Elsewhere(place) => {
                let place = place.unwrap_or_else(|| "another address".into());
                Some(WhyNot::definite(format!(
                    "{name} is set up here to go through {place}. Orchard cannot do that yet and \
                     would go past it, so it starts nothing with {name}"
                )))
            }
            Self::Unclear => other.or_else(|| {
                Some(WhyNot::passing(format!(
                    "{name} did not say where it sends its requests"
                )))
            }),
        }
    }
}

/// The Host may have been started in a terminal that sets one of these. A run does not get them.
const CLAUDE: &[&str] = &[
    "CLAUDE_CONFIG_DIR",
    "ANTHROPIC_BASE_URL",
    "CLAUDE_CODE_USE_ANTHROPIC_AWS",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_FOUNDRY",
    "CLAUDE_CODE_USE_MANTLE",
    "CLAUDE_CODE_USE_VERTEX",
];

/// Only the text for people names the address, not the JSON.
pub fn of_claude(program: &Path) -> Goes {
    probe::ask(program, &["auth", "status", "--text"], CLAUDE, LIMIT)
        .map_or(Goes::Unclear, |answer| claude_said(&answer.out))
}

fn claude_said(text: &str) -> Goes {
    let line = |start: &str| {
        text.lines()
            .find_map(|line| line.trim().strip_prefix(start))
    };
    if let Some(provider) = line("API provider:") {
        return Goes::Elsewhere(Some(one_line(provider, 60)));
    }
    match line("Anthropic base URL:") {
        Some(url) if host(url).as_deref() == Some("api.anthropic.com") => Goes::ToItsMaker,
        Some(url) => Goes::Elsewhere(host(url)),
        None if line("Login method:").is_some() => Goes::ToItsMaker,
        None => Goes::Unclear,
    }
}

/// `doctor` also tries to reach each address. Nothing listens on this port, so that ends at once
/// and nothing leaves this computer, not even the sign-in.
const NOWHERE: &str = "http://127.0.0.1:1";

pub fn of_codex(program: &Path) -> Goes {
    let args = ["doctor", "--json", "--network-only"];
    let nowhere = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"].map(|name| (name, NOWHERE));
    probe::ask_with(program, &args, &["CODEX_HOME"], &nowhere, LIMIT)
        .map_or(Goes::Unclear, |answer| codex_said(&answer.out))
}

fn codex_said(text: &str) -> Goes {
    let Ok(report) = serde_json::from_str::<Value>(text) else {
        return Goes::Unclear;
    };
    let details = |check: &str| report["checks"][check]["details"].as_object();
    let provider = details("config.load").and_then(|config| config.get("model provider"));
    let Some(provider) = provider.and_then(Value::as_str) else {
        return Goes::Unclear;
    };
    // Its value goes on after the address, and holds no address if that has a password in it.
    let reached = details("network.provider_reachability")
        .into_iter()
        .flatten();
    let mut places = reached.filter(|(name, _)| name.ends_with(" inference URL"));
    let place = places.next().and_then(|(_, url)| host(url.as_str()?));
    match provider {
        "openai" if place.as_deref() == Some("chatgpt.com") => Goes::ToItsMaker,
        _ => Goes::Elsewhere(place),
    }
}

/// Only the host, because the rest of an address can hold a password or a key.
fn host(url: &str) -> Option<String> {
    let rest = url.trim().split_once("://")?.1;
    let end = rest.find(|c: char| "/?#".contains(c) || c.is_whitespace());
    let host = &rest[..end.unwrap_or(rest.len())];
    let host = host.rsplit_once('@').map_or(host, |(_, host)| host);
    let plain = |c: char| c.is_ascii_alphanumeric() || ".-:[]".contains(c);
    (!host.is_empty() && host.len() <= 253 && host.chars().all(plain)).then(|| host.to_lowercase())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn at(place: &str) -> Goes {
        Goes::Elsewhere(Some(place.into()))
    }

    /// Lines from 2.1.357.
    #[test]
    fn claude_code_names_a_gateway_in_its_text() {
        let plan = "Login method: Claude Max account\n";
        assert_eq!(claude_said(plan), Goes::ToItsMaker);
        for (url, goes) in [
            ("https://api.anthropic.com", Goes::ToItsMaker),
            ("https://gateway.example/anthropic", at("gateway.example")),
            ("http://***@127.0.0.1:8080/key", at("127.0.0.1:8080")),
            (
                "https://api.anthropic.com.example",
                at("api.anthropic.com.example"),
            ),
            (
                "https://api.anthropic.com@gateway.example",
                at("gateway.example"),
            ),
            ("something new", Goes::Elsewhere(None)),
        ] {
            let said = format!("{plan}Anthropic base URL: {url}\n");
            assert_eq!(claude_said(&said), goes, "{url}");
        }
        let cloud = "API provider: Amazon Bedrock\nAWS region: us-east-1\n";
        assert_eq!(claude_said(cloud), at("Amazon Bedrock"));
        assert_eq!(claude_said(""), Goes::Unclear);
        assert_eq!(claude_said("{\"loggedIn\": true}"), Goes::Unclear);
    }

    /// Parts of a report from 0.180.0.
    #[test]
    fn codex_names_a_gateway_in_its_report() {
        let said = |provider: &str, name: &str, url: &str| {
            let url = format!("{url} connect failed (required)");
            let report = json!({ "checks": {
                "config.load": { "details": { "model provider": provider } },
                "network.provider_reachability": { "details": {
                    format!("{name} inference URL"): url,
                    "reachability mode": "ChatGPT auth",
                }},
            }});
            codex_said(&report.to_string())
        };
        let own = "https://chatgpt.com/backend-api/<redacted>";
        assert_eq!(said("openai", "ChatGPT", own), Goes::ToItsMaker);
        let gateway = "https://gateway.example/v1/<redacted>";
        for (provider, name) in [
            ("company", "company API"),
            ("openai", "openai API"),
            ("openai", "ChatGPT"),
        ] {
            assert_eq!(
                said(provider, name, gateway),
                at("gateway.example"),
                "{name}"
            );
        }
        let hidden = said("openai", "openai API", "<redacted>");
        assert_eq!(hidden, Goes::Elsewhere(None));
        assert_eq!(said("company", "company API", own), at("chatgpt.com"));
        assert_eq!(codex_said("{}"), Goes::Unclear);
        assert_eq!(codex_said("error: unrecognized subcommand"), Goes::Unclear);
    }

    #[test]
    fn the_owner_never_reads_more_than_the_host_of_an_address() {
        let secret = "https://made-up:secret@gateway.example/secret?key=secret";
        let why =
            claude_said(&format!("Anthropic base URL: {secret}")).why_not("Claude Code", None);
        assert_eq!(
            why.unwrap().text,
            "Claude Code is set up here to go through gateway.example. Orchard cannot do that yet \
             and would go past it, so it starts nothing with Claude Code"
        );
    }
}
