//! Accounts that are paid by use, at the maker of a tool or through a gateway.
//!
//! Such an account keeps the command that prints a token, never a token. `orchard account` writes
//! them in a terminal, and the page cannot. They lie in the private folder, where no sandbox lets a
//! worker or a check read, because Orchard runs these commands as the owner.

mod helper;
mod setup;
mod terminal;
mod token;
mod tokens;

use std::{
    collections::{BTreeMap, HashSet},
    fs, io,
    net::Ipv6Addr,
    path::{Path, PathBuf},
};

use axum::http::{HeaderName, Uri};
use orchard_runner::{Reach, Route};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    data::{DataFolder, open_lock, private_folder, read_private, refused, replace},
    secret::hash,
};

pub use helper::token_of;
pub use setup::{Found, Setup};
pub use terminal::{Told, USAGE, run};
pub use token::{Token, new_token};
pub use tokens::Tokens;

/// The tools that can go through a gateway.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Program {
    Claude,
    Codex,
}

impl Program {
    pub fn name(self) -> &'static str {
        match self {
            Self::Claude => "Claude Code",
            Self::Codex => "Codex",
        }
    }

    /// Where its requests go without a gateway.
    pub fn own_address(self) -> &'static str {
        match self {
            Self::Claude => "https://api.anthropic.com",
            Self::Codex => "https://api.openai.com/v1",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ByUse {
    pub name: String,
    pub program: Program,
    /// Of a gateway. `None` for the maker's own.
    pub address: Option<String>,
    /// As they are called there. A run sends exactly one of these names.
    pub models: Vec<String>,
    /// What a gateway wants with each request besides the token. Never a secret.
    pub headers: BTreeMap<String, String>,
    /// A program with its arguments. No shell reads it.
    pub command: Vec<String>,
    /// Where the address is, as the owner confirmed it. Nothing starts without it, unless a proxy is
    /// on the way. Then only the proxy knows that, and nobody claims it here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub place: Option<Reach>,
    /// The only way to the address, if there is one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proxy: Option<Proxy>,
}

/// Of a company, between this computer and the internet.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Proxy {
    /// Its name and its port.
    pub server: String,
    /// Where it is, as the owner confirmed it.
    pub place: Reach,
}

impl Proxy {
    pub fn route(&self) -> Route {
        Route::Proxy {
            server: self.server.clone(),
            reach: self.place,
        }
    }

    /// What the owner has to know about where `name` leads. More of the sentence can follow.
    pub fn decides(&self, name: &str) -> String {
        let here = match self.place {
            Reach::ThisComputer => " or on this computer",
            _ => "",
        };
        format!("The proxy decides where {name} leads, also to a server inside your company{here}")
    }

    /// The name and the port in such an address. An error does not repeat it, because a password can
    /// be in there.
    pub fn server_in(address: &str) -> Result<String, &'static str> {
        if address.contains('@') {
            return Err(
                "The address of the proxy has a name or a password in it. Orchard cannot sign in \
                 at a proxy yet.",
            );
        }
        let form = "The address of the proxy has to look like http://proxy.example:3128. Orchard \
                    cannot use another kind yet.";
        let rest = address.strip_prefix("http://").ok_or(form)?;
        let server = rest.strip_suffix('/').unwrap_or(rest).to_lowercase();
        let (host, port) = server.rsplit_once(':').ok_or(form)?;
        let is_port = port
            .parse::<u16>()
            .is_ok_and(|one| one > 0 && one.to_string() == port);
        let is_name = |host: &str| {
            let plain = |b: u8| b.is_ascii_alphanumeric() || b".-_".contains(&b);
            (1..=253).contains(&host.len()) && host.bytes().all(plain)
        };
        let six = host
            .strip_prefix('[')
            .and_then(|host| host.strip_suffix(']'));
        let is_host = six.map_or_else(|| is_name(host), |six| six.parse::<Ipv6Addr>().is_ok());
        (is_port && is_host).then_some(server).ok_or(form)
    }
}

/// Words in the name of a header that carries a secret.
const SECRET: [&str; 13] = [
    "apikey",
    "auth",
    "authentication",
    "authorization",
    "cookie",
    "credential",
    "credentials",
    "jwt",
    "key",
    "pat",
    "password",
    "secret",
    "token",
];

/// How the ID of each of them begins.
pub const BY_USE: &str = "by-use-";

/// What no network of its own stops. It follows the name of the tool.
pub const CAN_STILL: &str = "can still use other programs on this computer to send something: \
    through a service such as Docker or systemd, or by changing a file that another program runs \
    later.";

/// What the owner reads about a proxy before a yes, and with the account.
pub const CAN_READ: &str = "If this proxy opens encrypted connections, its operator can read your \
    token and work, change replies and steer the agent. Orchard cannot tell whether it does this.";

/// Why an account with a proxy is for Linux only.
pub const NOT_HELD: &str = "An account with a proxy works only on Linux. On this system Orchard \
    cannot make sure that its tool uses the proxy and nothing else.";

/// The names of accounts that are there anyway, in small letters.
const TAKEN: [&str; 4] = ["claude code", "codex", "antigravity", "stand-in"];

fn id_of(name: &str, program: Program, address: Option<&str>) -> String {
    let bill = serde_json::to_string(&(name, program, address)).expect("text is JSON");
    format!("{BY_USE}{}", &hash(&bill)[..12])
}

fn is_line(text: &str, most: usize) -> bool {
    !text.trim().is_empty() && text.len() <= most && !text.chars().any(char::is_control)
}

impl ByUse {
    /// Another address is another bill, so it is another account and starts without a budget.
    pub fn id(&self) -> String {
        id_of(&self.name, self.program, self.address.as_deref())
    }

    /// What a run of it gets. The first model does the work.
    pub fn for_runs(&self) -> orchard_runner::ByUse {
        let address = self.address.as_deref();
        orchard_runner::ByUse {
            address: address.unwrap_or(self.program.own_address()).into(),
            headers: self.headers.clone().into_iter().collect(),
            model: self.models.first().cloned().unwrap_or_default(),
            id: serde_json::to_string(self).expect("an account is JSON"),
        }
    }

    /// The only server that a run of it needs, with its port.
    pub fn server(&self) -> String {
        let address = self.for_runs().address;
        let uri = address.parse::<Uri>().unwrap_or_default();
        let port = match uri.scheme_str() {
            Some("http") => 80,
            _ => 443,
        };
        let host = uri.host().unwrap_or_default().to_lowercase();
        format!("{host}:{}", uri.port_u16().unwrap_or(port))
    }

    /// How a run gets there. `None` if the owner has not confirmed that yet.
    pub fn route(&self) -> Option<Route> {
        match &self.proxy {
            None => self.place.map(Route::Direct),
            Some(proxy) => Some(proxy.route()),
        }
    }

    /// Why this cannot be an account, in one sentence.
    fn misfit(&self) -> Option<String> {
        if !is_line(&self.name, 60) || self.name.trim() != self.name {
            return Some("The name needs one line of at most 60 characters.".into());
        }
        if TAKEN.contains(&&*self.name.to_lowercase()) {
            return Some(format!("{} is the name of another account.", self.name));
        }
        if let Some(why) = self.address.as_deref().and_then(wrong_address) {
            return Some(why);
        }
        if let Some(proxy) = &self.proxy {
            if self.place.is_some() {
                return Some(
                    "It has a proxy and also a place for its address. Behind a proxy, only the \
                     proxy knows where the address leads."
                        .into(),
                );
            }
            if Proxy::server_in(&format!("http://{}", proxy.server)).as_ref() != Ok(&proxy.server) {
                return Some("Its proxy is not a name with a port.".into());
            }
        }
        if self.models.is_empty() {
            return Some("Name at least one model with --model, as the gateway calls it.".into());
        }
        let word = |model: &String| {
            (1..=200).contains(&model.len()) && model.bytes().all(|b| b.is_ascii_graphic())
        };
        if let Some(model) = self.models.iter().find(|model| !word(model)) {
            return Some(format!("{model:?} is not the name of a model."));
        }
        let mut seen = HashSet::new();
        if let Some(model) = self.models.iter().find(|model| !seen.insert(*model)) {
            return Some(format!("The model {model} is there twice."));
        }
        for (name, value) in &self.headers {
            if HeaderName::try_from(name.as_str()).is_err() {
                return Some(format!("{name:?} is not the name of a header."));
            }
            let small = name.to_lowercase();
            let said = value.to_lowercase();
            let is_token = ["bearer ", "basic "]
                .iter()
                .any(|word| said.starts_with(word));
            if is_token || small.split(['-', '_']).any(|word| SECRET.contains(&word)) {
                return Some(format!(
                    "The header {name} sounds like a secret. Orchard keeps none, and sends the \
                     token by itself."
                ));
            }
            if !is_line(value, 500) || !value.is_ascii() {
                return Some(format!("The header {name} needs one line of plain text."));
            }
        }
        let program = self.command.first().map_or("", String::as_str);
        // A path from here would lead somewhere else when Orchard runs it.
        if program.is_empty() || program.contains('/') && !program.starts_with('/') {
            return Some(
                "The command for the token needs a program, by its name or its whole path.".into(),
            );
        }
        if self.has_fixed_token() {
            return Some(
                "The command prints words that stand in it, and Orchard takes them for a \
                 fixed token. It keeps none. It needs a command that gets a fresh one."
                    .into(),
            );
        }
        let shown = |c: char| !c.is_control() || matches!(c, '\n' | '\t');
        (!self.command.iter().all(|word| word.chars().all(shown)))
            .then(|| "The command for the token has a character that no terminal shows.".into())
    }
}

impl ByUse {
    /// Whether the command prints its own words, also as a part of the line for a shell. This helps
    /// against a mistake and guards nothing: it does not know every way to write a word, such as
    /// `cat <<X` or `python3 -c`. Where the token stands in the account, [`Self::holds`] finds it.
    fn has_fixed_token(&self) -> bool {
        let prints = |program: &str| {
            let name = program.rsplit('/').next();
            name.is_some_and(|name| ["echo", "printf"].contains(&name))
        };
        let is_fixed = |part: &str| {
            let mut words = part.split_whitespace();
            let first = words.find(|word| !["exec", "command", "(", "{"].contains(word));
            let first = first.unwrap_or_default().trim_start_matches('(');
            // What goes into a file or to the terminal is no token.
            prints(first) && !part.contains(['$', '`', '>'])
        };
        // Such as `-lc`.
        let takes_line =
            |flag: &str| flag.starts_with('-') && !flag.starts_with("--") && flag.ends_with('c');
        match &self.command[..] {
            [program, ..] if prints(program) => true,
            [_, args @ ..] => {
                let flag = args.iter().position(|arg| takes_line(arg));
                let line = flag.and_then(|at| args.get(at + 1));
                line.is_some_and(|line| line.split([';', '&', '|', '\n']).any(is_fixed))
            }
            _ => false,
        }
    }

    /// Whether this token stands in anything that would be kept.
    fn holds(&self, token: &Token) -> bool {
        let headers = self.headers.iter().flat_map(|(name, value)| [name, value]);
        let all = self.command.iter().chain(&self.models).chain(headers);
        let proxy = self.proxy.iter().map(|proxy| &proxy.server);
        let mut all = all.chain(&self.address).chain(proxy).chain([&self.name]);
        all.any(|word| word.contains(token.text()))
    }
}

/// A token goes there with each request, so nobody on the way may read it.
fn wrong_address(address: &str) -> Option<String> {
    let parsed = address.parse::<Uri>().ok();
    let host = parsed.as_ref().and_then(Uri::host).unwrap_or_default();
    // An address can hold a password or a key, so none of these repeats it.
    let why = if address.contains('@') {
        "The address has a name or a password in it. Leave that out."
    } else if address.contains(['?', '#']) || address.len() > 500 || host.is_empty() {
        "The address has to look like https://gateway.example/path."
    } else {
        match parsed.as_ref().and_then(Uri::scheme_str) {
            Some("https") => return None,
            Some("http") if ["localhost", "127.0.0.1"].contains(&host) => return None,
            Some("http") if host == "[::1]" => "Write localhost instead of [::1] in the address.",
            _ => "The address has to begin with https://, because the token goes there.",
        }
    };
    Some(why.into())
}

/// The accounts of one data folder.
pub struct Kept {
    private: PathBuf,
}

/// What stands in the file. Each account is read alone, so one that does not fit takes no other away.
#[derive(Debug, Default, PartialEq)]
pub struct All {
    pub fit: Vec<ByUse>,
    pub unusable: Vec<Unusable>,
}

impl All {
    fn has(&self, name: &str) -> bool {
        self.fit.iter().any(|one| one.name == name)
            || self.unusable.iter().any(|one| one.name == name)
    }
}

/// An account that nothing can start on until the owner adds it again.
#[derive(Debug, PartialEq)]
pub struct Unusable {
    /// Or its number in the file, if it has none.
    pub name: String,
    pub why: String,
    pub is: Is,
}

/// How much of such an account is known.
#[derive(Debug, PartialEq)]
pub enum Is {
    /// All its settings, so what the owner allowed there still holds once it can be used.
    Read(Box<ByUse>),
    /// Only which one it is.
    Known { id: String, program: Program },
    /// Not even that.
    Unknown,
}

/// How the owner names it. `at` is its place in the file.
fn label(entry: &Value, at: usize) -> String {
    let name = entry["name"].as_str().filter(|name| is_line(name, 60));
    name.map_or_else(|| format!("Entry {}", at + 1), Into::into)
}

fn judge(entry: &Value, at: usize) -> Result<ByUse, Unusable> {
    let name = label(entry, at);
    let Ok(account) = ByUse::deserialize(entry) else {
        let program = Program::deserialize(&entry["program"]).ok();
        let address = match &entry["address"] {
            Value::Null => Some(None),
            address => address.as_str().map(Some),
        };
        let of = entry["name"].as_str().zip(program).zip(address);
        return Err(Unusable {
            name,
            // The words of the error could quote what is there.
            why: "A part of it is missing, or is one that this Orchard does not know.".into(),
            is: of.map_or(Is::Unknown, |((name, program), address)| Is::Known {
                id: id_of(name, program, address),
                program,
            }),
        });
    };
    match account.misfit() {
        None => Ok(account),
        Some(why) => Err(Unusable {
            name,
            why,
            is: Is::Read(Box::new(account)),
        }),
    }
}

impl Kept {
    /// Also makes the folder. A Host may run with it.
    pub fn of(data: &Path) -> io::Result<Self> {
        let private = DataFolder::prepare(data)?.join("private");
        private_folder(&private)?;
        Ok(Self { private })
    }

    fn file(&self) -> PathBuf {
        self.private.join("accounts.json")
    }

    pub fn read(&self) -> io::Result<All> {
        let mut all = All::default();
        for (at, entry) in self.entries()?.iter().enumerate() {
            match judge(entry, at) {
                Ok(account) => all.fit.push(account),
                Err(unusable) => all.unusable.push(unusable),
            }
        }
        Ok(all)
    }

    fn entries(&self) -> io::Result<Vec<Value>> {
        let path = self.file();
        if !fs::exists(&path)? {
            return Ok(Vec::new());
        }
        let text = read_private(&path)?;
        serde_json::from_str(&text).map_err(|error| {
            // Its own words could quote what is there.
            let (path, line) = (path.display(), error.line());
            refused(format!(
                "{path} is not a list of accounts: line {line} does not fit."
            ))
        })
    }

    /// Two commands at once do not lose what the other one wrote. What this Orchard cannot use stays as
    /// it is, because another one may.
    fn change(&self, without: &str, new: Option<&ByUse>) -> io::Result<()> {
        let lock = open_lock(&self.private.join("accounts-lock"))?;
        lock.lock()?;
        let all = self.entries()?.into_iter().enumerate();
        let all = all.filter(|(at, entry)| label(entry, *at) != without);
        let mut all: Vec<_> = all.map(|(_, entry)| entry).collect();
        all.extend(new.map(|new| serde_json::to_value(new).expect("an account is JSON")));
        let text = serde_json::to_string_pretty(&all).expect("accounts are JSON");
        // More would not be read again.
        if text.len() > 60 * 1024 {
            return Err(refused("These are too many accounts.".into()));
        }
        replace(&self.file(), &text)
    }

    /// One with the same name goes.
    pub fn save(&self, new: &ByUse) -> io::Result<()> {
        if let Some(why) = new.misfit() {
            return Err(refused(why));
        }
        self.change(&new.name, Some(new))
    }

    pub fn remove(&self, name: &str) -> io::Result<()> {
        self.change(name, None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    pub(super) fn account() -> ByUse {
        ByUse {
            name: "Work".into(),
            program: Program::Claude,
            address: Some("https://gateway.example/anthropic".into()),
            models: vec!["main.models.opus".into()],
            headers: BTreeMap::from([("x-mode".into(), "coding".into())]),
            command: vec!["gateway-login".into(), "token".into()],
            place: Some(Reach::Outside),
            proxy: None,
        }
    }

    #[test]
    fn a_run_needs_exactly_one_server() {
        for (address, server) in [
            (Some("https://Gateway.Example/v1"), "gateway.example:443"),
            (Some("https://gateway.example:8443"), "gateway.example:8443"),
            (Some("http://localhost:4000/v1"), "localhost:4000"),
            (Some("http://127.0.0.1"), "127.0.0.1:80"),
            (Some("https://[fd00::1]/v1"), "[fd00::1]:443"),
            (None, "api.anthropic.com:443"),
        ] {
            let address = address.map(Into::into);
            assert_eq!(
                ByUse {
                    address,
                    ..account()
                }
                .server(),
                server
            );
        }
    }

    #[test]
    fn another_address_is_another_account_and_any_change_ends_an_approval() {
        let same = |change: fn(&mut ByUse)| {
            let mut other = account();
            change(&mut other);
            let runs = other.for_runs().id == account().for_runs().id;
            (other.id() == account().id(), runs)
        };
        assert_eq!(same(|_| {}), (true, true));
        assert_eq!(same(|a| a.address = None), (false, false));
        assert_eq!(same(|a| a.program = Program::Codex), (false, false));
        assert_eq!(same(|a| a.models.push("b".into())), (true, false));
        assert_eq!(same(|a| a.command.push("b".into())), (true, false));
        assert_eq!(same(|a| a.headers.clear()), (true, false));
        let maker = ByUse {
            address: None,
            ..account()
        };
        assert_eq!(maker.for_runs().address, "https://api.anthropic.com");
    }

    #[test]
    fn an_account_comes_back_as_it_was_saved_and_one_name_is_one_account() {
        let data = tempfile::tempdir().unwrap();
        let kept = Kept::of(&data.path().join("data")).unwrap();
        assert_eq!(kept.read().unwrap(), All::default());
        let other = ByUse {
            name: "Other".into(),
            ..account()
        };
        kept.save(&account()).unwrap();
        kept.save(&other).unwrap();
        let newer = ByUse {
            address: None,
            ..account()
        };
        kept.save(&newer).unwrap();
        assert_eq!(kept.read().unwrap().fit, [other.clone(), newer]);
        kept.remove("Work").unwrap();
        assert_eq!(kept.read().unwrap().fit, [other]);
    }

    #[test]
    fn one_that_does_not_fit_takes_no_other_away_and_can_be_repaired() {
        let data = tempfile::tempdir().unwrap();
        let kept = Kept::of(&data.path().join("data")).unwrap();
        let old = ByUse {
            name: "Old".into(),
            address: Some("http://[::1]:4000".into()),
            place: None,
            ..account()
        };
        let mut later = serde_json::to_value(account()).unwrap();
        later["name"] = "Later".into();
        later["made-up"] = "made-up".into();
        let of_later = ByUse {
            name: "Later".into(),
            ..account()
        };
        let nameless = serde_json::json!({ "token": "made-up" });
        let all = serde_json::json!([old, later, nameless, account()]);
        kept.save(&account()).unwrap();
        fs::write(kept.file(), all.to_string()).unwrap();

        let read = kept.read().unwrap();
        assert_eq!(read.fit, [account()]);
        let [first, second, third] = &read.unusable[..] else {
            panic!("{read:?}")
        };
        assert_eq!(first.name, "Old");
        assert!(first.why.contains("Write localhost"), "{first:?}");
        assert_eq!(first.is, Is::Read(Box::new(old.clone())));
        let known = Is::Known {
            id: of_later.id(),
            program: Program::Claude,
        };
        assert_eq!((&*second.name, &second.is), ("Later", &known));
        assert_eq!((&*third.name, &third.is), ("Entry 3", &Is::Unknown));
        let said = format!("{} {}", second.why, third.why);
        assert!(!said.contains("made-up"), "{said}");

        // Another change leaves them as they are.
        kept.remove("Work").unwrap();
        assert_eq!(kept.entries().unwrap(), all.as_array().unwrap()[..3]);
        kept.remove("Entry 3").unwrap();
        let repaired = ByUse {
            address: Some("http://localhost:4000".into()),
            place: Some(Reach::ThisComputer),
            ..old
        };
        kept.save(&repaired).unwrap();
        kept.save(&of_later).unwrap();
        let read = kept.read().unwrap();
        assert_eq!(
            (read.fit, read.unusable),
            (vec![repaired, of_later], vec![])
        );
    }

    #[test]
    fn a_proxy_belongs_to_the_account_and_never_stands_beside_a_place_for_the_address() {
        let direct = account();
        let proxied = ByUse {
            place: None,
            proxy: Some(Proxy {
                server: "proxy.example:3128".into(),
                place: Reach::OwnNetwork,
            }),
            ..account()
        };
        assert_eq!(proxied.misfit(), None);
        let route = Route::Proxy {
            server: "proxy.example:3128".into(),
            reach: Reach::OwnNetwork,
        };
        assert_eq!(proxied.route(), Some(route));
        assert_eq!(direct.route(), Some(Route::Direct(Reach::Outside)));
        // The same account with the same budget, but nothing that was approved holds.
        assert_eq!(proxied.id(), direct.id());
        assert_ne!(proxied.for_runs().id, direct.for_runs().id);

        let both = ByUse {
            place: Some(Reach::Outside),
            ..proxied.clone()
        };
        let mut odd = proxied.clone();
        odd.name = "Odd".into();
        odd.proxy.as_mut().unwrap().server = "me:made-up@proxy.example:3128".into();
        let data = tempfile::tempdir().unwrap();
        let kept = Kept::of(&data.path().join("data")).unwrap();
        assert!(kept.save(&both).is_err());
        kept.save(&proxied).unwrap();
        assert_eq!(kept.read().unwrap().fit, [proxied]);
        let all = serde_json::json!([both, odd]);
        fs::write(kept.file(), all.to_string()).unwrap();
        let read = kept.read().unwrap();
        let why: Vec<_> = read.unusable.iter().map(|one| &*one.why).collect();
        assert!(read.fit.is_empty() && why[0].contains("a proxy and also a place"));
        assert_eq!(why[1], "Its proxy is not a name with a port.");
        // An old one without a place does not become one with a proxy.
        let old = ByUse {
            place: None,
            ..direct
        };
        assert_eq!(old.route(), None);
    }

    #[test]
    fn a_proxy_is_a_plain_address_with_a_port_and_no_password() {
        for (address, server) in [
            ("http://proxy.example:3128", "proxy.example:3128"),
            ("http://Proxy.example:80/", "proxy.example:80"),
            ("http://10.0.0.1:8080", "10.0.0.1:8080"),
            ("http://[::1]:3128", "[::1]:3128"),
        ] {
            assert_eq!(Proxy::server_in(address), Ok(server.into()));
        }
        for bad in [
            "http://me:made-up@proxy.example:3128",
            "http://made-up.example",
            "http://made-up.example:",
            "http://made-up.example:0",
            "http://made-up.example:03128",
            "http://made-up.example:+80",
            "http://made-up.example:70000",
            "http://made-up.example:3128/path",
            "http://made-up.example:3128?a",
            "http://made-up example:3128",
            "http://:3128",
            "http://[made-up]:3128",
            "https://made-up.example:3128",
            "socks5://made-up.example:1080",
            "made-up.example:3128",
            "none",
        ] {
            let why = Proxy::server_in(bad).unwrap_err();
            assert!(!why.contains("made-up"), "{why}");
        }
    }

    #[test]
    fn a_file_that_others_can_open_or_that_is_no_list_gives_no_account() {
        use std::os::unix::fs::PermissionsExt;
        let data = tempfile::tempdir().unwrap();
        let kept = Kept::of(&data.path().join("data")).unwrap();
        kept.save(&account()).unwrap();
        let open = |mode| fs::set_permissions(kept.file(), fs::Permissions::from_mode(mode));
        open(0o644).unwrap();
        let why = kept.read().unwrap_err().to_string();
        assert!(why.contains("Other people"), "{why}");
        open(0o600).unwrap();
        fs::write(kept.file(), r#"[{"token":"made-up""#).unwrap();
        let why = kept.read().unwrap_err().to_string();
        assert!(why.contains("line 1 does not fit"), "{why}");
        assert!(!why.contains("made-up"), "{why}");
        // Nothing overwrites what the owner may still want to look at.
        assert!(kept.save(&account()).is_err());
    }

    #[test]
    fn a_token_goes_only_to_an_address_that_nobody_can_listen_in_on() {
        for good in [
            "https://gateway.example",
            "https://gateway.example:8443/ai/v1/",
            "http://localhost:4000/v1",
            "http://127.0.0.1:4000",
        ] {
            assert_eq!(wrong_address(good), None, "{good}");
        }
        // A run in a network of its own has it only by the other two names.
        let why = wrong_address("http://[::1]:4000").unwrap();
        assert!(why.contains("Write localhost"), "{why}");
        for bad in [
            "http://gateway.example",
            "http://localhost.example",
            "http://127.0.0.1.example",
            "ftp://gateway.example",
            "gateway.example",
            "https://",
            "",
            "https://me:made-up@gateway.example",
            "https://gateway.example/?key=made-up",
            "https://gateway.example/#made-up",
            "https://gateway.example/a b",
            "https://gateway.example/\n",
        ] {
            let why = wrong_address(bad).expect(bad);
            assert!(!why.contains("made-up"), "{why}");
        }
    }

    #[test]
    fn what_does_not_fit_is_said_and_not_saved() {
        let with = |change: fn(&mut ByUse)| {
            let mut one = account();
            change(&mut one);
            one.misfit().unwrap_or_default()
        };
        assert_eq!(account().misfit(), None);
        // Whole words count, so these are no secrets.
        for name in ["x-portkey-provider", "x-author", "x-max-tokens"] {
            let mut one = account();
            one.headers.insert(name.into(), "1".into());
            assert_eq!(one.misfit(), None, "{name}");
        }
        let mut asks = account();
        asks.command = ["sh", "-c", "echo $(gateway-login)"]
            .map(String::from)
            .into();
        assert_eq!(asks.misfit(), None);
        for (says, change) in [
            ("name", (|a| a.name = " Work".into()) as fn(&mut ByUse)),
            ("name", |a| a.name = "Wo\u{1b}rk".into()),
            ("name of another", |a| a.name = "claude Code".into()),
            ("at least one model", |a| a.models.clear()),
            ("not the name of a model", |a| a.models[0] = "a b".into()),
            ("there twice", |a| a.models.push(a.models[0].clone())),
            ("sounds like a secret", |a| {
                a.headers.insert("X-Api-Key".into(), "1".into());
            }),
            ("sounds like a secret", |a| {
                a.headers.insert("authorization".into(), "1".into());
            }),
            ("sounds like a secret", |a| {
                a.headers.insert("X_PAT".into(), "1".into());
            }),
            ("a fixed token", |a| {
                a.command = vec!["echo".into(), "1".into()];
            }),
            ("a fixed token", |a| {
                a.command = vec!["/usr/bin/printf".into(), "1".into()];
            }),
            ("a fixed token", |a| {
                a.command = ["/bin/sh", "-c", " echo 1 | cat"].map(String::from).into();
            }),
            ("sounds like a secret", |a| {
                a.headers.insert("x-gateway".into(), "Bearer 1".into());
            }),
            ("not the name of a header", |a| {
                a.headers.insert("a: b".into(), "1".into());
            }),
            ("one line", |a| {
                a.headers.insert("x-a".into(), "1\nx-b: 2".into());
            }),
            ("needs a program", |a| a.command.clear()),
            ("needs a program", |a| a.command[0] = "./here".into()),
            ("no terminal shows", |a| a.command[1] = "\u{1b}[2J".into()),
        ] {
            let why = with(change);
            assert!(why.contains(says), "{says}: {why}");
        }
    }

    #[test]
    fn a_token_is_found_in_the_name_of_the_proxy_too() {
        let account = ByUse {
            place: None,
            proxy: Some(Proxy {
                server: "made-up.example:3128".into(),
                place: Reach::Outside,
            }),
            ..account()
        };
        assert!(account.holds(&Token::made_up("made-up")));
        assert!(!account.holds(&Token::made_up("another")));
    }

    #[test]
    fn a_line_that_prints_a_fixed_token_is_known_and_no_other() {
        let is_fixed = |command: &[&str]| {
            let command = command.iter().map(ToString::to_string).collect();
            let account = ByUse {
                command,
                ..account()
            };
            account.has_fixed_token()
        };
        for line in [
            "echo made-up",
            "cd /; echo made-up",
            "true && /bin/echo made-up",
            "echo made-up; exit",
            "true\nprintf made-up",
            "exec echo made-up",
            "(echo made-up)",
        ] {
            assert!(is_fixed(&["sh", "-c", line]), "{line}");
        }
        for command in [
            &["bash", "-lc", "echo made-up"][..],
            &["env", "bash", "-c", "echo made-up"],
        ] {
            assert!(is_fixed(command), "{command:?}");
        }
        for line in [
            "gateway-login token --json | jq -r .token",
            "echo Signing in >&2; gateway-login token",
            "echo > /tmp/began; gateway-login token",
            "echo $(gateway-login token)",
        ] {
            assert!(!is_fixed(&["sh", "-c", line]), "{line}");
        }
        assert!(!is_fixed(&["gateway-login", "--sync", "echo"]));
    }
}
