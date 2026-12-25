//! `orchard account`, for the owner in a terminal.

use std::{
    collections::BTreeMap,
    fmt::{self, Write as _},
    io::{self, BufRead, Write},
    path::Path,
    sync::{Arc, atomic::AtomicBool},
    time::Duration,
};

use orchard_runner::{OnlyGateway, Reach};

use super::{ByUse, CAN_READ, CAN_STILL, Found, Kept, NOT_HELD, Program, Proxy, Setup, new_token};
use crate::{PORT, link::port_in};

/// Some commands wait for the owner in a browser the first time.
const LIMIT: Duration = Duration::from_secs(120);

pub const USAGE: &str = "\
  orchard account add <claude|codex> --model <name> [--name <name>] [--address <url>]
                      [--header <name=value>] [--place <internet|own-network|this-computer>]
                      [--proxy <http://host:port>]
                      [--data <folder>] [-- <command>]
      Keep an account that is paid by use, at a gateway or at the maker of the tool. Orchard keeps
      the command that prints a fresh token, never a token. It shows the account and asks you.
      Then it runs the command once and saves if a token came. Restart Orchard to use it.
      --model        a model as it is called there. Can be repeated. The first one does the work.
      --address      of the gateway, or `maker` for none. Without it, Orchard takes the one in the
                     settings file of the tool.
      --header       one that the gateway wants with each request, never a secret. Can be repeated.
      --place        where the address is. Without it, Orchard looks and shows what it found.
      --proxy        the one of your company, if this computer reaches the address only through it.
                     Not together with --place. On Linux only, and without a sign-in.
      -- <command>   a program with its arguments, without a shell. For a pipe write
                     -- sh -c '<commands>'. Without it, Orchard looks into that file too.

  orchard account list [--data <folder>]
  orchard account remove <name> [--data <folder>]
      Show such accounts, or take one away.
";

/// Why the command did not do what it should.
#[derive(Debug, PartialEq, Eq)]
pub enum Told {
    Usage(String),
    Failed(String),
}

impl From<io::Error> for Told {
    fn from(error: io::Error) -> Self {
        Self::Failed(error.to_string())
    }
}

fn failed<T>(why: impl Into<String>) -> Result<T, Told> {
    Err(Told::Failed(why.into()))
}

/// `args` is what follows `orchard account`. `setup` finds the owner's own setup of a tool, and
/// `find` where a server is. `stop` is called right before the command runs, and what it gives is set
/// when the owner ends that.
pub fn run(
    args: impl IntoIterator<Item = String>,
    standard: Option<&Path>,
    setup: impl FnOnce(Program) -> Option<Setup>,
    find: impl FnOnce(&str) -> Option<Reach>,
    stop: impl FnOnce() -> io::Result<Arc<AtomicBool>>,
    answers: &mut impl BufRead,
    out: &mut impl Write,
) -> Result<(), Told> {
    let asked = Asked::from_args(args.into_iter())?;
    let data = asked.data.as_deref().map(Path::new).or(standard);
    let data = data.ok_or_else(|| Told::Usage("There is no home folder, so say --data.".into()))?;
    let kept = Kept::of(data)?;
    match asked.what {
        What::List => {
            let all = kept.read()?;
            if all.fit.is_empty() && all.unusable.is_empty() {
                writeln!(out, "There is no account that is paid by use.")?;
            }
            for one in &all.fit {
                writeln!(out, "{}", Shown(one, &Sources::default()))?;
            }
            for one in &all.unusable {
                writeln!(
                    out,
                    "{}\n  Nothing starts on it. {}\n  Add it again with this name, or take it away \
                     with `orchard account remove {}`.\n",
                    one.name,
                    one.why,
                    quoted(&one.name)
                )?;
            }
        }
        What::Remove(name) => {
            if !kept.read()?.has(&name) {
                return failed(format!("There is no account that is called {name:?}."));
            }
            kept.remove(&name)?;
            writeln!(
                out,
                "{name} is gone once you restart Orchard. Your gateway and its sign-in stay."
            )?;
        }
        What::Add(new) => add(new, &kept, setup, find, stop, answers, out)?,
    }
    Ok(())
}

fn add(
    new: New,
    kept: &Kept,
    setup: impl FnOnce(Program) -> Option<Setup>,
    find: impl FnOnce(&str) -> Option<Reach>,
    stop: impl FnOnce() -> io::Result<Arc<AtomicBool>>,
    answers: &mut impl BufRead,
    out: &mut impl Write,
) -> Result<(), Told> {
    let (mut account, sources) = new.with(setup(new.program))?;
    if let Some(why) = account.misfit() {
        return Err(Told::Usage(why));
    }
    let server = account.server();
    if let Some(proxy) = &new.proxy {
        if !OnlyGateway::EXISTS {
            return Err(Told::Usage(NOT_HELD.into()));
        }
        let place = find(proxy).ok_or_else(|| {
            Told::Usage(format!(
                "Orchard cannot find your proxy {proxy}. Is the name right, and is this computer in \
                 the network where it works?"
            ))
        })?;
        let server = proxy.clone();
        account.proxy = Some(Proxy { server, place });
    } else {
        account.place = new.place.or_else(|| find(&server));
    }
    if account.route().is_none() {
        return Err(Told::Usage(format!(
            "Orchard cannot find out where {server} is. Say it with --place: `internet`, \
             `own-network` for one at home, at work or behind a tunnel, or `this-computer`. If this \
             computer gets there only through a proxy, name that one with --proxy instead."
        )));
    }
    let port = port_in(&kept.private).unwrap_or(PORT);
    if let Some(why) = never(&account, port, OnlyGateway::EXISTS) {
        return Err(Told::Usage(why));
    }
    writeln!(out, "{}", Shown(&account, &sources))?;
    writeln!(out, "{}\n", held_to(&account, OnlyGateway::EXISTS))?;
    if sources.headers {
        writeln!(
            out,
            "Your own setup of {} also sends headers. Orchard does not read them, because a token \
             can be there. If the gateway needs one that is no secret, name it with --header.\n",
            account.program.name()
        )?;
    }
    if kept.read()?.has(&account.name) {
        writeln!(out, "It replaces the account that has this name now.")?;
    }
    writeln!(
        out,
        "Orchard keeps this command and never a token. It runs the command as you, now once and \
         later whenever an agent needs a token."
    )?;
    if let Some(proxy) = &account.proxy {
        writeln!(out, "\nYour proxy {}: {CAN_READ}\n", proxy.server)?;
    }
    write!(out, "Run it and save the account? [y/N] ")?;
    out.flush()?;
    let mut answer = String::new();
    answers.read_line(&mut answer)?;
    if !matches!(answer.trim(), "y" | "Y" | "yes") {
        writeln!(out, "Nothing was run or saved.")?;
        return Ok(());
    }
    let token = new_token(&account.command, LIMIT, &*stop()?);
    match token.and_then(|token| token.for_tool()) {
        Err(why) => return failed(format!("{why} Nothing was saved.")),
        // Not where it stands, because that would show it.
        Ok(token) if account.holds(&token) => {
            return failed(
                "The token that came stands in the account itself, so it is a fixed one. Orchard \
                 keeps none, so nothing was saved. It needs a command that gets a fresh one.",
            );
        }
        Ok(_) => {}
    }
    kept.save(&account)?;
    writeln!(
        out,
        "A token came, and the account is saved. Restart Orchard to use it."
    )?;
    Ok(())
}

struct Asked {
    data: Option<String>,
    what: What,
}

enum What {
    List,
    Remove(String),
    Add(New),
}

/// What the owner typed about a new account.
struct New {
    program: Program,
    name: Option<String>,
    address: Option<String>,
    models: Vec<String>,
    headers: BTreeMap<String, String>,
    command: Option<Vec<String>>,
    place: Option<Reach>,
    /// Its name and its port.
    proxy: Option<String>,
}

impl Asked {
    fn from_args(mut args: impl Iterator<Item = String>) -> Result<Self, Told> {
        let usage = |why: &str| Told::Usage(why.into());
        let mut what = match args.next().as_deref() {
            Some("list") => What::List,
            Some("remove") => {
                let name = args.next().filter(|name| !name.starts_with("--"));
                What::Remove(name.ok_or_else(|| usage("Say which account to remove."))?)
            }
            Some("add") => What::Add(New {
                program: match args.next().as_deref() {
                    Some("claude") => Program::Claude,
                    Some("codex") => Program::Codex,
                    _ => return Err(usage("Say `claude` or `codex` after `add`.")),
                },
                name: None,
                address: None,
                models: Vec::new(),
                headers: BTreeMap::new(),
                command: None,
                place: None,
                proxy: None,
            }),
            _ => return Err(usage("Say `add`, `list` or `remove` after `account`.")),
        };
        let mut data = None;
        while let Some(flag) = args.next() {
            if let ("--", What::Add(new)) = (flag.as_str(), &mut what) {
                new.command = Some(args.collect());
                break;
            }
            let mut value = || {
                let value = args.next().filter(|value| value != "--");
                value.ok_or_else(|| Told::Usage(format!("{flag} needs a value.")))
            };
            match (flag.as_str(), &mut what) {
                ("--data", _) => data = Some(value()?),
                ("--name", What::Add(new)) => new.name = Some(value()?),
                ("--address", What::Add(new)) => new.address = Some(value()?),
                ("--model", What::Add(new)) => new.models.push(value()?),
                ("--place", What::Add(new)) => {
                    let word = value()?;
                    let known = PLACES.iter().find(|(_, one, _)| *one == word);
                    let why = "--place is `internet`, `own-network` or `this-computer`.";
                    new.place = Some(known.ok_or_else(|| usage(why))?.0);
                }
                ("--proxy", What::Add(new)) => {
                    new.proxy = Some(Proxy::server_in(&value()?).map_err(usage)?);
                }
                ("--header", What::Add(new)) => {
                    let header = value()?;
                    // What stands there can be a secret, so it is not repeated.
                    let (name, value) = header
                        .split_once('=')
                        .ok_or_else(|| usage("--header needs a name, `=` and a value."))?;
                    new.headers.insert(name.trim().into(), value.trim().into());
                }
                _ => {
                    // Whoever forgets `--` could have typed a secret here.
                    let why = if flag.starts_with("--") && !flag.contains('=') {
                        format!("`orchard account` does not know {flag} here.")
                    } else {
                        "There is a word too much. The command for the token stands after `--`."
                            .into()
                    };
                    return Err(Told::Usage(why));
                }
            }
        }
        if let What::Add(New {
            place: Some(_),
            proxy: Some(_),
            ..
        }) = what
        {
            return Err(usage(
                "--place says where the address is. Behind a proxy only the proxy knows that, so \
                 leave out one of them.",
            ));
        }
        Ok(Self { data, what })
    }
}

/// Which values the owner did not type.
#[derive(Default)]
struct Sources {
    address: Option<String>,
    command: Option<String>,
    headers: bool,
}

impl New {
    /// The owner's own setup fills in what they left out. A command from there is only for the
    /// address from there, so its token never goes anywhere else. Without an address there, nobody
    /// knows where it belongs.
    fn with(&self, setup: Option<Setup>) -> Result<(ByUse, Sources), Told> {
        let mut sources = Sources::default();
        let (mut address, mut command) = (self.address.clone(), self.command.clone());
        if let Some(setup) = setup.filter(|_| address.is_none() || command.is_none()) {
            let place = setup.place();
            let found = setup.read().map_err(Told::Failed)?;
            sources.headers = found.headers && self.headers.is_empty();
            if command.is_none() {
                command = Some(self.command_of(&found, &place)?);
                sources.command = Some(place.clone());
            }
            if address.is_none() && found.address.is_some() {
                address = found.address;
                sources.address = Some(place);
            }
        }
        // The owner's terminal can name a gateway in a way that is not seen here. So nobody
        // guesses where a token goes.
        let address = address.ok_or_else(|| {
            Told::Usage("Say the --address of the gateway, or `--address maker` for none.".into())
        })?;
        let address = (address != "maker").then(|| address.trim_end_matches('/').to_owned());
        let host = address.as_deref().and_then(|address| {
            let rest = address.split_once("://")?.1;
            rest.split('/').next()
        });
        let name = self.name.clone().unwrap_or_else(|| {
            let host = host.unwrap_or("paid by use");
            let name = format!("{}, {host}", self.program.name());
            name.chars().take(60).collect()
        });
        let account = ByUse {
            name,
            program: self.program,
            address,
            models: self.models.clone(),
            headers: self.headers.clone(),
            command: command
                .ok_or_else(|| Told::Usage("Say the command for the token after `--`.".into()))?,
            place: None,
            proxy: None,
        };
        Ok((account, sources))
    }

    fn command_of(&self, found: &Found, place: &str) -> Result<Vec<String>, Told> {
        let same = |typed: &String| {
            let there = found.address.as_deref().unwrap_or_default();
            typed.trim_end_matches('/') == there.trim_end_matches('/')
        };
        match &found.command {
            Some(_) if found.address.is_none() => Err(Told::Usage(format!(
                "{place} has a command for a token, but does not say for which address. So say \
                 --address, and the command after `--`."
            ))),
            Some(command) if self.address.as_ref().is_none_or(same) => Ok(command.clone()),
            Some(_) => failed(format!(
                "The command for a token in {place} belongs to another address. Say the command \
                 for this one after `--`."
            )),
            None if found.fixed => failed(format!(
                "{place} has a fixed token and no command that prints one. Orchard keeps no \
                 token, so it cannot take that. If your gateway has a command that prints a fresh \
                 token, say it after `--`."
            )),
            None => Err(Told::Usage(format!(
                "{place} names no command for a token, so say it after `--`."
            ))),
        }
    }
}

/// Each kind of place, as the owner types it and as it is shown.
const PLACES: [(Reach, &str, &str); 3] = [
    (Reach::Outside, "internet", "on the internet"),
    (Reach::OwnNetwork, "own-network", "in your own network"),
    (Reach::ThisComputer, "this-computer", "on this computer"),
];

/// Why no run could ever get to this account. `port` is Orchard's own.
fn never(account: &ByUse, port: u16, is_enforced: bool) -> Option<String> {
    let (server, route) = (account.server(), account.route()?);
    if account.proxy.is_some() {
        if !is_enforced {
            return Some(NOT_HELD.into());
        }
        let why = OnlyGateway::never(&server, &route, port)?;
        return Some(format!("{why}. Leave out --proxy, or name another one."));
    }
    let host = server.rsplit_once(':').map_or("", |(host, _)| host);
    if ["localhost", "127.0.0.1", "[::1]"].contains(&host)
        && account.place != Some(Reach::ThisComputer)
    {
        return Some(format!(
            "{server} is on this computer, so --place is `this-computer`."
        ));
    }
    let why = OnlyGateway::never(&server, &route, port).filter(|_| is_enforced)?;
    Some(format!("{why}. Let the gateway listen at another number."))
}

/// `is_enforced` if this system can do it.
fn held_to(account: &ByUse, is_enforced: bool) -> String {
    let (name, server) = (account.program.name(), account.server());
    if let Some(Proxy { server: proxy, .. }) = &account.proxy {
        return format!(
            "During a run, Orchard keeps {name} from every address but {server}, and gets there only \
             through your proxy {proxy} at the place above. The proxy decides where {server} leads, \
             also to a server inside your company, and Orchard cannot check or prevent that. If the proxy moves \
             to another kind of place, add the account again. {name} {CAN_STILL}"
        );
    }
    match is_enforced {
        true => format!(
            "During a run, Orchard keeps {name} from every address but {server}, and that only at the \
             place above. If it moves to another kind of place, add the account again. {name} {CAN_STILL}"
        ),
        false => format!(
            "Not enforced here: {name} is told to use only {server}, but on this system Orchard \
             cannot keep it from other addresses, and does not look again where {server} leads. On \
             Linux it does both."
        ),
    }
}

struct Shown<'a>(&'a ByUse, &'a Sources);

impl fmt::Display for Shown<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let Self(account, sources) = self;
        let from = |source: &Option<String>| match source {
            Some(place) => format!("\n           from {place}"),
            None => String::new(),
        };
        let address = match &account.address {
            Some(address) => format!("{address}{}", from(&sources.address)),
            None => format!("{}, without a gateway", account.program.own_address()),
        };
        let mut command = String::new();
        for word in &account.command {
            write!(command, "{} ", quoted(word))?;
        }
        writeln!(f, "{}", account.name)?;
        writeln!(f, "  Tool     {}", account.program.name())?;
        writeln!(f, "  Address  {address}")?;
        let shown = |place: Reach| {
            let known = PLACES.iter().find(|one| one.0 == place);
            known.map_or("", |one| one.2)
        };
        if let Some(place) = account.place {
            writeln!(f, "  Place    {}", shown(place))?;
        }
        if let Some(Proxy { server, place }) = &account.proxy {
            writeln!(f, "  Proxy    {server}, {}", shown(*place))?;
        }
        writeln!(f, "  Models   {}", account.models.join(", "))?;
        for (name, value) in &account.headers {
            writeln!(f, "  Header   {name}: {value}")?;
        }
        let from = from(&sources.command);
        writeln!(f, "  Command  {}{from}", command.trim_end())
    }
}

/// As the owner would type it.
fn quoted(word: &str) -> String {
    let plain = |c: char| c.is_ascii_alphanumeric() || "-_./:=,@%+".contains(c);
    if !word.is_empty() && word.chars().all(plain) {
        return word.into();
    }
    format!("'{}'", word.replace('\'', r"'\''"))
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    struct Desk(tempfile::TempDir);

    impl Desk {
        fn new() -> Self {
            Self(tempfile::tempdir().unwrap())
        }

        fn data(&self) -> std::path::PathBuf {
            self.0.path().join("data")
        }

        /// What the owner's own setup of Claude Code says.
        fn setup(&self, text: &str) {
            fs::write(self.0.path().join("settings"), text).unwrap();
        }

        fn run(&self, args: &[&str], answer: &str) -> (Result<(), Told>, String) {
            let mut out = Vec::new();
            let file = self.0.path().join("settings");
            let outcome = run(
                args.iter().map(ToString::to_string),
                Some(&self.data()),
                |program| Some(Setup::at(program, file)),
                |server| (!server.starts_with("nowhere.")).then_some(Reach::Outside),
                || Ok(Arc::default()),
                &mut answer.as_bytes(),
                &mut out,
            );
            (outcome, String::from_utf8(out).unwrap())
        }

        fn kept(&self) -> Vec<ByUse> {
            Kept::of(&self.data()).unwrap().read().unwrap().fit
        }

        fn why(&self, args: &[&str], answer: &str) -> String {
            match self.run(args, answer).0.unwrap_err() {
                Told::Usage(why) | Told::Failed(why) => why,
            }
        }
    }

    const ADD: [&str; 5] = ["add", "claude", "--model", "main.models.opus", "--"];

    #[test]
    fn an_account_is_shown_tried_and_saved_and_its_token_is_nowhere() {
        let desk = Desk::new();
        let args = [
            "add",
            "codex",
            "--name",
            "Work",
            "--address",
            "https://gateway.example/v1/",
            "--model",
            "a",
            "--model",
            "b",
            "--header",
            "x-mode=coding=yes",
            "--",
            "sh",
            "-c",
            "echo made-$((1 + 1))-up",
        ];
        let (outcome, said) = desk.run(&args, "y\n");
        assert_eq!(outcome, Ok(()));
        for line in [
            "  Tool     Codex\n",
            "  Address  https://gateway.example/v1\n",
            "  Place    on the internet\n",
            "  Models   a, b\n",
            "  Header   x-mode: coding=yes\n",
            "  Command  sh -c 'echo made-$((1 + 1))-up'\n",
            "A token came, and the account is saved. Restart Orchard to use it.",
        ] {
            assert!(said.contains(line), "{line:?} in {said}");
        }
        assert_eq!(desk.kept().len(), 1);
        let (_, list) = desk.run(&["list"], "");
        assert!(list.starts_with("Work\n"), "{list}");
        for file in fs::read_dir(desk.data().join("private")).unwrap() {
            let text = fs::read_to_string(file.unwrap().path()).unwrap();
            assert!(!text.contains("made-2-up"), "{text}");
        }
        assert!(!said.contains("made-2-up") && !list.contains("made-2-up"));
        assert!(desk.why(&["remove", "work"], "").contains("no account"));
        assert_eq!(desk.run(&["remove", "Work"], "").0, Ok(()));
        assert_eq!(desk.kept(), []);
    }

    #[test]
    fn nothing_runs_or_stays_without_a_yes_or_without_a_token() {
        let desk = Desk::new();
        let marker = desk.0.path().join("ran");
        let script = format!("echo one > '{}'; echo one $((1 + 1))", marker.display());
        let maker = ["--address", "maker", "--"];
        let args = [&ADD[..4], &maker, &["sh", "-c", &script]].concat();
        for answer in ["", "\n", "n\n", "sure\n"] {
            let (outcome, said) = desk.run(&args, answer);
            assert_eq!(outcome, Ok(()));
            assert!(said.ends_with("Nothing was run or saved.\n"), "{said}");
            assert!(said.contains("https://api.anthropic.com, without a gateway"));
            assert!(!marker.exists());
        }
        let why = desk.why(&args, "y\n");
        assert!(why.contains("no token") && why.ends_with("Nothing was saved."));
        assert!(marker.exists());
        assert_eq!(desk.kept(), []);
    }

    #[test]
    fn the_owners_own_setup_fills_in_the_address_and_the_command() {
        let desk = Desk::new();
        desk.setup(
            r#"{"apiKeyHelper": "echo made-$((1 + 1))-up | cat", "env": {
                "ANTHROPIC_BASE_URL": "https://gateway.example/anthropic",
                "ANTHROPIC_CUSTOM_HEADERS": "x-token: secret"}}"#,
        );
        let (outcome, said) = desk.run(&ADD[..4], "y\n");
        assert_eq!(outcome, Ok(()), "{said}");
        let place = desk.0.path().join("settings").display().to_string();
        let command = "'echo made-$((1 + 1))-up | cat'";
        for line in [
            format!("  Address  https://gateway.example/anthropic\n           from {place}\n"),
            format!("  Command  /bin/sh -c {command}\n           from {place}\n"),
            "also sends headers".into(),
        ] {
            assert!(said.contains(&line), "{line:?} in {said}");
        }
        assert!(!said.contains("secret:") && !said.contains("x-token"));
        assert_eq!(desk.kept()[0].name, "Claude Code, gateway.example");
        // Its token is for that address alone.
        let other = [&ADD[..4], &["--address", "https://other.example"]].concat();
        let why = desk.why(&other, "y\n");
        assert!(why.contains("belongs to another address"), "{why}");
        let maker = [&ADD[..4], &["--address", "maker"]].concat();
        let why = desk.why(&maker, "y\n");
        assert!(why.contains("belongs to another address"), "{why}");
        let same = [
            &ADD[..4],
            &["--address", "https://gateway.example/anthropic/"],
        ]
        .concat();
        assert_eq!(desk.run(&same, "n\n").0, Ok(()));
    }

    #[test]
    fn a_command_for_an_unknown_address_is_not_taken() {
        let desk = Desk::new();
        desk.setup(r#"{"apiKeyHelper": "gateway-login"}"#);
        for address in [&[][..], &["--address", "maker"]] {
            let args = [&ADD[..4], address].concat();
            let why = desk.why(&args, "y\n");
            assert!(why.contains("does not say for which address"), "{why}");
        }
    }

    #[test]
    fn a_token_that_stands_in_the_account_is_not_shown_and_not_saved() {
        let desk = Desk::new();
        let maker = ["--address", "maker", "--"];
        for command in [
            &["echo", "secret-1"][..],
            &["sh", "-c", "echo secret-1"],
            &["bash", "-lc", "cd /; echo secret-1"],
        ] {
            let (outcome, said) = desk.run(&[&ADD[..4], &maker, command].concat(), "y\n");
            let Err(Told::Usage(why)) = outcome else {
                panic!("{outcome:?}")
            };
            assert!(why.contains("a fixed token") && !why.contains("secret-1"));
            assert_eq!(said, "");
        }
        desk.setup(
            r#"{"apiKeyHelper": "echo secret-1",
                "env": {"ANTHROPIC_BASE_URL": "https://gateway.example"}}"#,
        );
        let (outcome, said) = desk.run(&ADD[..4], "y\n");
        assert!(outcome.is_err() && said.is_empty(), "{said}");
        // With others, only the run shows it.
        let header = ["--header", "x-mode=secret-1"];
        let hidden = ["sh", "-c", "a=secret-; echo ${a}1"];
        for args in [
            [&ADD[..4], &maker, &["sh", "-c", "a=secret-1; echo $a"]].concat(),
            [&ADD[..4], &header, &maker, &hidden].concat(),
            [&ADD[..3], &["secret-1"], &maker, &hidden].concat(),
        ] {
            let why = desk.why(&args, "y\n");
            assert!(why.contains("stands in the account itself"), "{why}");
            assert!(!why.contains("secret-1"), "{why}");
        }
        assert_eq!(desk.kept(), []);
    }

    #[test]
    fn an_account_with_the_token_of_a_claude_plan_is_not_saved_whatever_its_address() {
        let desk = Desk::new();
        for address in ["maker", "https://gateway.example"] {
            let command = ["sh", "-c", "a=sk-ant-; echo ${a}oat01-made-up"];
            let args = [&ADD[..4], &["--address", address, "--"], &command].concat();
            let why = desk.why(&args, "y\n");
            assert!(why.contains("like the one of a Claude plan"), "{why}");
            assert!(!why.contains("oat01") && why.ends_with("Nothing was saved."));
        }
        assert_eq!(desk.kept(), []);
    }

    #[test]
    fn a_fixed_token_in_the_owners_setup_is_said_and_never_taken() {
        let desk = Desk::new();
        desk.setup(
            r#"{"env": {"ANTHROPIC_BASE_URL": "https://gateway.example",
                "ANTHROPIC_AUTH_TOKEN": "made-up"}}"#,
        );
        let (outcome, said) = desk.run(&ADD[..4], "y\n");
        let Err(Told::Failed(why)) = outcome else {
            panic!("{outcome:?}")
        };
        assert!(why.contains("has a fixed token and no command"), "{why}");
        assert!(!why.contains("made-up") && said.is_empty());
        assert_eq!(desk.kept(), []);
        // A command that the owner types is enough.
        let typed = [&ADD[..], &["sh", "-c", "echo other-$((1 + 1))"]].concat();
        let (outcome, said) = desk.run(&typed, "y\n");
        assert_eq!(outcome, Ok(()));
        assert!(said.contains("https://gateway.example\n") && !said.contains("made-up"));
    }

    #[test]
    fn what_is_missing_or_wrong_is_said_before_anything_runs() {
        let desk = Desk::new();
        for (args, says) in [
            (&["add"][..], "`claude` or `codex`"),
            (&["add", "agy"], "`claude` or `codex`"),
            (&["show"], "`add`, `list` or `remove`"),
            (&["remove"], "which account"),
            (&["add", "claude", "--model"], "--model needs a value"),
            (&["add", "claude", "--model", "a"], "names no command"),
            (
                &["add", "claude", "--model", "a", "--", "true"],
                "--address",
            ),
            (
                &["add", "claude", "--address", "maker", "--", "true"],
                "at least one model",
            ),
            (
                &["add", "claude", "--address", "maker", "--model", "a", "--"],
                "needs a program",
            ),
            (&["list", "--model", "a"], "does not know --model here"),
            (&["add", "claude", "--token=made-up"], "a word too much"),
            (&["add", "claude", "made-up"], "a word too much"),
            (&["add", "claude", "--header", "made-up"], "a name, `=`"),
            (&["add", "claude", "--place", "home"], "`own-network`"),
            (
                &["add", "claude", "--proxy", "http://a:made-up@b.example:1"],
                "cannot sign in at a proxy yet",
            ),
            (
                &["add", "claude", "--proxy", "https://made-up.example:1"],
                "http://proxy.example:3128",
            ),
            (
                &[
                    "add",
                    "claude",
                    "--place",
                    "internet",
                    "--proxy",
                    "http://b.example:1",
                ],
                "leave out one of them",
            ),
            (
                &[
                    "add",
                    "claude",
                    "--address",
                    "https://nowhere.example",
                    "--model",
                    "a",
                    "--",
                    "true",
                ],
                "find out where nowhere.example:443 is",
            ),
        ] {
            let why = desk.why(args, "y\n");
            assert!(why.contains(says), "{args:?}: {why}");
            assert!(!why.contains("made-up"), "{why}");
        }
        assert_eq!(desk.kept(), []);
    }

    #[test]
    fn what_no_run_could_reach_is_not_added() {
        let at = |address: &str, place| ByUse {
            address: Some(address.into()),
            place: Some(place),
            ..super::super::tests::account()
        };
        let here = Reach::ThisComputer;
        for (address, place, on_linux, elsewhere) in [
            ("http://localhost", here, Some("below 1024"), None),
            (
                "http://127.0.0.1:4777/v1",
                here,
                Some("Orchard itself"),
                None,
            ),
            ("http://localhost:4000", here, None, None),
            ("https://gateway.example", Reach::Outside, None, None),
            (
                "http://localhost:4000",
                Reach::Outside,
                Some("on this computer"),
                Some("on this computer"),
            ),
        ] {
            for (is_enforced, says) in [(true, on_linux), (false, elsewhere)] {
                let why = never(&at(address, place), PORT, is_enforced);
                match (says, &why) {
                    (Some(says), Some(why)) => assert!(why.contains(says), "{why}"),
                    (says, why) => assert_eq!((says, why), (None, &None), "{address}"),
                }
            }
        }
        // Both before anything is asked or run.
        let desk = Desk::new();
        let args = "add codex --address http://localhost:4000 --model a --place internet -- true";
        let (outcome, said) = desk.run(&args.split(' ').collect::<Vec<_>>(), "y\n");
        assert!(matches!(outcome, Err(Told::Usage(_))) && said.is_empty());
    }

    #[test]
    fn a_proxy_is_confirmed_with_its_place_and_the_address_is_never_looked_up() {
        let desk = Desk::new();
        let add = |address: &str, proxy: &str, answer: &str| {
            let args = format!(
                "add codex --name Work --address {address} --proxy {proxy} --model a -- sh -c"
            );
            let args = args.split(' ').map(Into::into);
            let mut out = Vec::new();
            let outcome = run(
                args.chain(["echo made-$((1 + 1))-up".to_owned()]),
                Some(&desk.data()),
                |_| None,
                |server| {
                    assert!(
                        server.ends_with("proxy.example:3128"),
                        "looked for {server}"
                    );
                    (!server.starts_with("no-")).then_some(Reach::OwnNetwork)
                },
                || Ok(Arc::default()),
                &mut answer.as_bytes(),
                &mut out,
            );
            (outcome, String::from_utf8(out).unwrap())
        };
        let (address, proxy) = ("https://gateway.invalid/v1", "http://proxy.example:3128");
        let (outcome, said) = add(address, proxy, "y\n");
        if !OnlyGateway::EXISTS {
            assert_eq!(outcome, Err(Told::Usage(NOT_HELD.into())));
            assert_eq!((said, desk.kept()), (String::new(), vec![]));
            return;
        }
        assert_eq!(outcome, Ok(()), "{said}");
        assert!(said.contains("  Proxy    proxy.example:3128, in your own network\n"));
        assert!(!said.contains("  Place "), "{said}");
        let decides = "The proxy decides where gateway.invalid:443 leads, also to a server inside";
        assert!(said.contains(decides), "{said}");
        // Right before the yes.
        let last = format!("Your proxy proxy.example:3128: {CAN_READ}\n\nRun it and save");
        assert!(said.contains(&last), "{said}");
        let account = desk.kept().remove(0);
        let proxy = Proxy {
            server: "proxy.example:3128".into(),
            place: Reach::OwnNetwork,
        };
        assert_eq!((account.place, account.proxy), (None, Some(proxy)));

        for (address, proxy, says) in [
            (
                address,
                "http://no-proxy.example:3128",
                "cannot find your proxy no-",
            ),
            (
                "http://localhost:4000",
                "http://proxy.example:3128",
                "Leave out --proxy",
            ),
            (
                "https://0x7f000001",
                "http://proxy.example:3128",
                "in its usual form",
            ),
        ] {
            let (outcome, said) = add(address, proxy, "y\n");
            let Err(Told::Usage(why)) = outcome else {
                panic!("{outcome:?}")
            };
            assert!(why.contains(says) && said.is_empty(), "{why}");
        }
    }

    #[test]
    fn one_that_cannot_be_used_is_listed_and_goes_like_any_other() {
        let desk = Desk::new();
        let args = "add claude --address https://a.example --name New --model a -- sh -c";
        let args: Vec<_> = args.split(' ').chain(["echo made-$((1 + 1))-up"]).collect();
        assert_eq!(desk.run(&args, "y\n").0, Ok(()));
        let file = desk.data().join("private/accounts.json");
        let good = fs::read_to_string(&file).unwrap();
        let old = r#"[{"name": "My old", "token": "made-up"},"#;
        fs::write(&file, good.replacen('[', old, 1)).unwrap();
        let (_, list) = desk.run(&["list"], "");
        for line in [
            "New\n",
            "My old\n  Nothing starts on it. A part of it is missing",
            "`orchard account remove 'My old'`",
        ] {
            assert!(list.contains(line), "{line:?} in {list}");
        }
        assert!(!list.contains("made-up"), "{list}");
        assert_eq!(desk.run(&["remove", "My old"], "").0, Ok(()));
        let (_, list) = desk.run(&["list"], "");
        assert!(
            list.starts_with("New\n") && !list.contains("My old"),
            "{list}"
        );
    }

    #[test]
    fn a_password_in_an_address_or_a_proxy_is_not_listed() {
        let desk = Desk::new();
        let command = ["sh", "-c", "echo made-$((1 + 1))-up"];
        let args = [
            &ADD[..4],
            &["--name", "Work", "--address", "maker", "--"],
            &command,
        ]
        .concat();
        assert_eq!(desk.run(&args, "y\n").0, Ok(()));
        let file = desk.data().join("private/accounts.json");
        let good = fs::read(&file).unwrap();
        for (server, address, says) in [
            (
                "me:s3cret@b.example:1",
                "https://a.example",
                "Its proxy is not a name with a port.",
            ),
            (
                "b.example:1",
                "https://me:s3cret@a.example",
                "The address has a name or a password in it. Leave that out.",
            ),
        ] {
            let mut all: serde_json::Value = serde_json::from_slice(&good).unwrap();
            all[0].as_object_mut().unwrap().remove("place");
            all[0]["address"] = address.into();
            all[0]["proxy"] = serde_json::json!({ "server": server, "place": "outside" });
            fs::write(&file, all.to_string()).unwrap();
            let (_, list) = desk.run(&["list"], "");
            let expected = format!(
                "Work\n  Nothing starts on it. {says}\n  Add it again with this name, or take it \
                 away with `orchard account remove Work`.\n\n"
            );
            assert_eq!(list, expected);
        }
    }

    #[test]
    fn the_owner_says_where_an_address_is_and_reads_what_holds() {
        let desk = Desk::new();
        let args =
            "add claude --address https://nowhere.example --model a --place own-network -- sh -c";
        let args: Vec<_> = args.split(' ').chain(["echo made-$((1 + 1))-up"]).collect();
        let (outcome, said) = desk.run(&args, "y\n");
        assert_eq!(outcome, Ok(()));
        assert!(said.contains("  Place    in your own network\n"), "{said}");
        let account = &desk.kept()[0];
        assert_eq!(account.place, Some(Reach::OwnNetwork));
        assert!(said.contains(&held_to(account, OnlyGateway::EXISTS)));
        let held = held_to(account, true);
        assert!(
            held.contains("from every address but nowhere.example:443"),
            "{held}"
        );
        assert!(held_to(account, false).starts_with("Not enforced here"));
    }
}
