//! Whether the owner's own setup sends a tool's requests through a gateway or a proxy. A run leaves
//! that setup out, so it would go straight to the tool's maker, and nobody would notice. Only what
//! an organization manages holds for a run too, and no tool says which of the two it is.

use std::{path::Path, time::Duration};

use serde_json::Value;

use super::{ByUse, WhyNot, codex::quoted, probe};
use crate::text::one_line;

const LIMIT: Duration = Duration::from_secs(10);

/// Where a tool sends its requests outside of Orchard.
#[derive(Debug, PartialEq, Eq)]
pub enum Goes {
    ToItsMaker,
    /// The host of a gateway or a proxy or the name of a provider, as far as the tool says it.
    Elsewhere(Option<String>),
    /// To the right address, but with a token or a key of somebody else, who would pay then.
    WithAnother(&'static str),
    /// It gave no answer in time.
    Silent,
    /// It gave one that Orchard does not understand. The owner can `look` at it with this.
    Unclear {
        look: &'static str,
    },
}

impl Goes {
    /// `other` is why the tool cannot be used besides that. With a gateway it can be signed out or
    /// have a key, and then only the gateway explains it.
    pub fn why_not(self, name: &str, other: Option<WhyNot>) -> Option<WhyNot> {
        match self {
            // For a plan, `other` says that it is not signed in with that.
            Self::ToItsMaker | Self::WithAnother(_) => other,
            Self::Elsewhere(place) => {
                // The name of a proxy or of a cloud provider has a space in it.
                let is_gateway = place.as_ref().is_none_or(|place| !place.contains(' '));
                let place = place.unwrap_or_else(|| "another address".into());
                let hope = match is_gateway {
                    true => {
                        ". A run on your plan would go past that, so Orchard starts none. Add an \
                         account for the gateway in a terminal, with `orchard account add`"
                    }
                    false => {
                        ". Orchard does not support that yet, so it starts nothing on your plan"
                    }
                };
                let text = format!("{name} is set up here to go through {place}{hope}");
                Some(WhyNot::definite(text))
            }
            Self::Silent => other.or_else(|| Some(WhyNot::slow(name))),
            // Asking again does not help against an old version or a broken settings file.
            Self::Unclear { look } => other.or_else(|| {
                Some(WhyNot::definite(format!(
                    "{name} did not say where it sends its requests. Update {name}, or run \
                     `{look}` to see what is wrong"
                )))
            }),
        }
    }
}

impl Goes {
    /// The same for an account with an address of its own, once the tool was told to go there.
    pub fn why_not_there(self, name: &str, address: &str) -> Option<WhyNot> {
        match self {
            Self::Elsewhere(place) => {
                let place = place.unwrap_or_else(|| "another address".into());
                let own = host(address).unwrap_or_default();
                Some(WhyNot::definite(format!(
                    "Settings on this computer that no run can change send {name} through {place} \
                     instead of {own}"
                )))
            }
            Self::WithAnother(what) => Some(WhyNot::definite(format!(
                "Settings on this computer that no run can change give {name} {what}, so this \
                 account would not be the one that pays"
            ))),
            goes => goes.why_not(name, None),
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
    "HTTPS_PROXY",
    "https_proxy",
    "HTTP_PROXY",
    "http_proxy",
];

/// Without it, this mere question already says hello to its maker.
pub const QUIET: (&str, &str) = ("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");

const LOOK_AT_CLAUDE: Goes = Goes::Unclear {
    look: "claude auth status --text",
};
const LOOK_AT_CODEX: Goes = Goes::Unclear {
    look: "codex doctor",
};

/// Only the text for people names the address, not the JSON.
pub fn of_claude(program: &Path) -> Goes {
    probe::ask_with(
        program,
        &["auth", "status", "--text"],
        CLAUDE,
        &[QUIET],
        LIMIT,
    )
    .map_or(Goes::Silent, |answer| claude_said(&answer.out))
}

/// Whether Claude Code would go straight to this address if a run asks it to. Settings that an
/// organization manages win over that. It gets no setup of the owner's and sends nothing.
pub fn claude_to(program: &Path, address: &str) -> Goes {
    let set = [
        ("CLAUDE_CONFIG_DIR", "/dev/null/none"),
        ("ANTHROPIC_BASE_URL", address),
        QUIET,
    ];
    let args = ["auth", "status", "--text"];
    probe::ask_with(program, &args, &[], &set, LIMIT)
        .map_or(Goes::Silent, |answer| claude_goes_to(address, &answer.out))
}

fn claude_goes_to(address: &str, text: &str) -> Goes {
    // This question gives it none. Each of these replaces the token of the account in one of the
    // two headers or in both. What stands behind the colon is the name of a setting, but it is not
    // repeated, because a later version could show more there.
    for (start, what) in [
        ("Auth token:", "a token of their own"),
        ("API key:", "an API key of their own"),
    ] {
        if text.lines().any(|line| line.trim().starts_with(start)) {
            return Goes::WithAnother(what);
        }
    }
    let start = "Anthropic base URL:";
    let place = |line: &str| {
        line.trim()
            .strip_prefix(start)
            .map(str::trim)
            .map(String::from)
    };
    match (claude_said(text), text.lines().find_map(place)) {
        // No proxy, and the whole address, because two gateways can share a host.
        (Goes::ToItsMaker, Some(place)) if place == address => Goes::ToItsMaker,
        (Goes::ToItsMaker, Some(place)) => Goes::Elsewhere(host(&place)),
        (Goes::Elsewhere(there), Some(place)) if place == address && there == host(address) => {
            match text.lines().any(|line| line.trim().starts_with("Proxy:")) {
                true => Goes::Elsewhere(Some("a proxy".into())),
                false => Goes::ToItsMaker,
            }
        }
        (Goes::ToItsMaker, None) => LOOK_AT_CLAUDE,
        (goes, _) => goes,
    }
}

fn claude_said(text: &str) -> Goes {
    let line = |start: &str| {
        text.lines()
            .find_map(|line| line.trim().strip_prefix(start))
    };
    if let Some(provider) = line("API provider:") {
        return Goes::Elsewhere(Some(one_line(provider, 60)));
    }
    let gateway = line("Anthropic base URL:").map(host);
    match (gateway, line("Proxy:")) {
        (Some(place), _) if place.as_deref() != Some("api.anthropic.com") => Goes::Elsewhere(place),
        (_, Some(proxy)) => {
            let place = host(proxy).map(|place| format!("the proxy {place}"));
            Goes::Elsewhere(place.or_else(|| Some("a proxy".into())))
        }
        (Some(_), None) => Goes::ToItsMaker,
        (None, None) if line("Login method:").is_some() => Goes::ToItsMaker,
        (None, None) => LOOK_AT_CLAUDE,
    }
}

/// `doctor` also tries to reach each address. Nothing listens on this port, so that ends at once
/// and nothing leaves this computer but a question for the name of OpenAI's server. Without a network
/// it still takes some seconds.
const NOWHERE: &str = "http://127.0.0.1:1";

pub fn of_codex(program: &Path) -> Goes {
    let args = ["doctor", "--json", "--network-only"];
    let nowhere = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"].map(|name| (name, NOWHERE));
    probe::ask_with(program, &args, &["CODEX_HOME"], &nowhere, LIMIT)
        .map_or(Goes::Silent, |answer| codex_said(&answer.out))
}

fn codex_said(text: &str) -> Goes {
    let Some((provider, url)) = codex_reports(text) else {
        return LOOK_AT_CODEX;
    };
    let place = host(&url);
    match (&*provider, place.as_deref()) {
        // The second one is for whoever is signed in with an API key.
        ("openai", Some("chatgpt.com" | "api.openai.com")) => Goes::ToItsMaker,
        _ => Goes::Elsewhere(place),
    }
}

/// The provider and what the report has of its address. That goes on after the address, and is no
/// address if there is a password in it.
fn codex_reports(text: &str) -> Option<(String, String)> {
    let report: Value = serde_json::from_str(text).ok()?;
    let details = |check: &str| report["checks"][check]["details"].as_object();
    let provider = details("config.load")?.get("model provider")?.as_str()?;
    let reached = details("network.provider_reachability")
        .into_iter()
        .flatten();
    let mut places = reached.filter(|(name, _)| name.ends_with(" inference URL"));
    let url = places.next().and_then(|(_, url)| url.as_str());
    Some((provider.into(), url.unwrap_or_default().into()))
}

/// Codex keeps its own names for the usual providers, so the one of an account gets another.
pub const PROVIDER: &str = "model_provider=\"orchard\"";

/// `more` is what else to say about it.
pub fn provider(address: &str, headers: &[(String, String)], more: &str) -> String {
    let headers = headers.iter();
    let headers: Vec<_> = headers
        .map(|(name, value)| format!("{}={}", quoted(name), quoted(value)))
        .collect();
    format!(
        "model_providers.orchard={{name=\"Orchard\",base_url={},wire_api=\"responses\",\
         http_headers={{{}}}{more}}}",
        quoted(address),
        headers.join(",")
    )
}

/// Whether Codex would go straight to this address if a run asks it to. It gets no setup of the
/// owner's, reaches nothing, and needs no token for the question.
pub fn codex_to(program: &Path, by_use: &ByUse) -> Goes {
    let provider = provider(&by_use.address, &by_use.headers, "");
    let args = ["doctor", "--json", "--network-only"];
    let args = [&args[..], &["--config", PROVIDER, "--config", &provider]].concat();
    let mut set = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"]
        .map(|name| (name, NOWHERE))
        .to_vec();
    // It has to be a folder that is there. Nobody keeps settings in this one.
    set.push(("CODEX_HOME", "/dev"));
    probe::ask_with(program, &args, &[], &set, LIMIT).map_or(Goes::Silent, |answer| {
        codex_goes_to(&by_use.address, &answer.out)
    })
}

fn codex_goes_to(address: &str, text: &str) -> Goes {
    let Some((provider, url)) = codex_reports(text) else {
        return LOOK_AT_CODEX;
    };
    // The first part of the path is all that it says of it.
    let shown = url.split("<redacted>").next().unwrap_or_default();
    let shown = shown.to_lowercase();
    let whole = format!("{}/", address.trim_end_matches('/')).to_lowercase();
    match provider == "orchard" && shown.ends_with('/') && whole.starts_with(&shown) {
        true => Goes::ToItsMaker,
        false => Goes::Elsewhere(host(&url)),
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
        assert_eq!(claude_said(""), LOOK_AT_CLAUDE);
        assert_eq!(claude_said("{\"loggedIn\": true}"), LOOK_AT_CLAUDE);
    }

    /// Lines from 2.1.357 too.
    #[test]
    fn an_account_with_an_address_of_its_own_is_only_sent_there() {
        let own = "https://gateway.example/anthropic";
        let line = |url: &str| format!("Anthropic base URL: {url}\nNot logged in. Run claude\n");
        let maker = "https://api.anthropic.com";
        for address in [own, maker] {
            assert_eq!(claude_goes_to(address, &line(address)), Goes::ToItsMaker);
        }
        for (address, text, goes) in [
            (own, line(maker), at("api.anthropic.com")),
            (maker, line(own), at("gateway.example")),
            (
                own,
                line("https://gateway.example/other"),
                at("gateway.example"),
            ),
            (own, line(own) + "Proxy: http://a.example", at("a proxy")),
            (
                own,
                "API provider: Amazon Bedrock".into(),
                at("Amazon Bedrock"),
            ),
            (
                own,
                "Login method: Claude Max account".into(),
                LOOK_AT_CLAUDE,
            ),
            (own, "something new".into(), LOOK_AT_CLAUDE),
        ] {
            assert_eq!(claude_goes_to(address, &text), goes, "{text}");
        }
        // With the settings of an organization that sets the variable or has a command.
        for (said, what) in [
            ("Auth token: ANTHROPIC_AUTH_TOKEN\n", "a token of their own"),
            ("Auth token: apiKeyHelper\n", "a token of their own"),
            ("API key: ANTHROPIC_API_KEY\n", "an API key of their own"),
        ] {
            let text = format!("{said}Anthropic base URL: {own}\n");
            assert_eq!(claude_goes_to(own, &text), Goes::WithAnother(what));
            let why = Goes::WithAnother(what).why_not_there("Claude Code", own);
            assert_eq!(
                why.unwrap().text,
                format!(
                    "Settings on this computer that no run can change give Claude Code {what}, so \
                     this account would not be the one that pays"
                )
            );
        }
        let why = at("other.example").why_not_there("Claude Code", own);
        assert_eq!(
            why.unwrap().text,
            "Settings on this computer that no run can change send Claude Code through \
             other.example instead of gateway.example"
        );
    }

    /// Lines from 2.1.357 too.
    #[test]
    fn claude_code_names_a_proxy_in_its_text() {
        let plan = "Login method: Claude Max account\n";
        let proxy = "Proxy: http://***@127.0.0.1:9999/\n";
        let through = at("the proxy 127.0.0.1:9999");
        assert_eq!(claude_said(&format!("{plan}{proxy}")), through);
        let own = "Anthropic base URL: https://api.anthropic.com\n";
        assert_eq!(claude_said(&format!("{plan}{own}{proxy}")), through);
        let gateway = "Anthropic base URL: https://gateway.example\n";
        let both = format!("{plan}{gateway}{proxy}");
        assert_eq!(claude_said(&both), at("gateway.example"));
        assert_eq!(claude_said(&format!("{plan}Proxy: new")), at("a proxy"));
    }

    /// Parts of one from 0.180.0.
    fn report(provider: &str, name: &str, url: &str) -> String {
        let url = format!("{url} connect failed (required)");
        let report = json!({ "checks": {
            "config.load": { "details": { "model provider": provider } },
            "network.provider_reachability": { "details": {
                format!("{name} inference URL"): url,
                "reachability mode": "ChatGPT auth",
            }},
        }});
        report.to_string()
    }

    #[test]
    fn codex_goes_only_to_the_address_of_its_account() {
        let own = "https://gateway.example/codex/v1";
        let shown = "https://gateway.example/codex/<redacted>";
        let goes = |address: &str, provider: &str, url: &str| {
            codex_goes_to(address, &report(provider, "orchard API", url))
        };
        for (address, url) in [
            (own, shown),
            ("https://Gateway.example/codex", shown),
            (
                "https://gateway.example",
                "https://gateway.example/<redacted>",
            ),
            (
                "http://127.0.0.1:80/v1",
                "http://127.0.0.1:80/v1/<redacted>",
            ),
        ] {
            assert_eq!(goes(address, "orchard", url), Goes::ToItsMaker, "{address}");
        }
        for (address, provider, url, place) in [
            (
                own,
                "orchard",
                "https://other.example/codex/<redacted>",
                "other.example",
            ),
            (
                own,
                "orchard",
                "https://gateway.example/other/<redacted>",
                "gateway.example",
            ),
            (
                own,
                "orchard",
                "https://gateway.example/co<redacted>",
                "gateway.example",
            ),
            (own, "company", shown, "gateway.example"),
        ] {
            assert_eq!(goes(address, provider, url), at(place), "{provider} {url}");
        }
        assert_eq!(goes(own, "orchard", "<redacted>"), Goes::Elsewhere(None));
        assert_eq!(codex_goes_to(own, "{}"), LOOK_AT_CODEX);
    }

    #[test]
    fn codex_names_a_gateway_in_its_report() {
        let said = |provider: &str, name: &str, url: &str| codex_said(&report(provider, name, url));
        let own = "https://chatgpt.com/backend-api/<redacted>";
        assert_eq!(said("openai", "ChatGPT", own), Goes::ToItsMaker);
        let by_key = "https://api.openai.com/v1/<redacted>";
        assert_eq!(said("openai", "openai API", by_key), Goes::ToItsMaker);
        assert_eq!(said("company", "company API", by_key), at("api.openai.com"));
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
        let broken = r#"{"checks": {"config.load": {"status": "fail", "details": {
            "error": "invalid configuration"}}}}"#;
        for said in [broken, "{}", "error: unrecognized subcommand"] {
            assert_eq!(codex_said(said), LOOK_AT_CODEX, "{said}");
        }
    }

    #[test]
    fn the_owner_never_reads_more_than_the_host_of_an_address() {
        let secret = "https://made-up:secret@gateway.example/secret?key=secret";
        let why =
            claude_said(&format!("Anthropic base URL: {secret}")).why_not("Claude Code", None);
        assert_eq!(
            why.unwrap().text,
            "Claude Code is set up here to go through gateway.example. A run on your plan would go \
             past that, so Orchard starts none. Add an account for the gateway in a terminal, with \
             `orchard account add`"
        );
        for place in ["Amazon Bedrock", "the proxy 127.0.0.1:9999"] {
            assert_eq!(
                at(place).why_not("Claude Code", None).unwrap().text,
                format!(
                    "Claude Code is set up here to go through {place}. Orchard does not support \
                     that yet, so it starts nothing on your plan"
                )
            );
        }
    }
}
