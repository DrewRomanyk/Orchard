use std::{
    env,
    path::{Path, PathBuf},
    time::Duration,
};

use serde_json::{Value, json};

use super::{
    Adapter, Answered, Assignment, Availability, ByUse, Ending, Exit, Failure, Kind, LineKind,
    LogLine, Model, Reader, Reset, Stream, Trouble, WhyNot, at, check, environment, failure,
    gateway, has, installed, instructions_stay_inside, models, probe, spellings, steers,
    takes_any_case, text,
};
use crate::{
    claude_names::STEERS,
    error::{Result, refused},
    run::Launch,
    toolbox::tool_folders,
};

/// Anthropic's Claude Code. Checked against 2.1.354 without a model run, so the limits below are
/// what its documentation says. The owner's tap that every run needs is the Host's to enforce.
pub struct Claude {
    pub program: PathBuf,
    /// `None` for the owner's own plan.
    pub by_use: Option<ByUse>,
}

const OWN: &[&str] = &["CLAUDE_CONFIG_DIR"];

/// The only tools of its own it gets. Leaving out `Agent` leaves out subagents.
const TOOLS: &str = "Bash,Read,Edit,Write";

/// Without the owner's own setup, and without anybody who could answer it.
const ALONE: [&str; 13] = [
    "--print",
    "--output-format",
    "stream-json",
    "--verbose",
    "--restricted",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--no-chrome",
    "--no-session-persistence",
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
];

/// Files of people and of other programs, and terminals, where the owner may type a password.
#[cfg(not(target_os = "linux"))]
const CLOSED: &[&str] = &[
    "/Users",
    "/Volumes",
    "/private/tmp",
    "/private/var/tmp",
    "/private/var/folders",
    // Settings and data of servers that Homebrew installed.
    "/opt/homebrew/etc",
    "/opt/homebrew/var",
    "/usr/local/etc",
    "/usr/local/var",
    "/dev/tty*",
    "/dev/ptmx",
];

/// Instead of loading the project's instructions, it reads them with its own confined tool.
const INSTRUCTIONS: &str = "Before you start, read AGENTS.md or CLAUDE.md in this folder if \
    there is one. Read the ones in deeper folders when you work there.";

const QUIET: &[(&str, &str)] = &[
    // Claude Code reads these files itself, outside its sandbox, also through a link that a worker
    // makes while it runs. This keeps out the owner's own as well.
    ("CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1"),
    ("CLAUDE_CODE_DISABLE_AUTO_MEMORY", "1"),
    ("CLAUDE_CODE_DISABLE_BACKGROUND_TASKS", "1"),
    ("CLAUDE_CODE_DISABLE_CRON", "1"),
    gateway::QUIET,
    ("ENABLE_CLAUDEAI_MCP_SERVERS", "false"),
];

impl Claude {
    pub fn installed(path: &str) -> Self {
        let program = installed("claude", path);
        let by_use = None;
        Self { program, by_use }
    }

    /// What its commands cannot read, and what they can after all.
    #[cfg(not(target_os = "linux"))]
    fn reading(&self) -> Result<(Vec<String>, Vec<String>)> {
        Ok((
            CLOSED.iter().map(|path| (*path).to_owned()).collect(),
            Vec::new(),
        ))
    }

    /// The program that it starts again in its sandbox, to keep commands from the sockets of
    /// others. If they cannot read it, each of them ends with 127 and says nothing.
    #[cfg(target_os = "linux")]
    fn itself(&self) -> Result<PathBuf> {
        use super::{started_by, unusual};
        use std::{fs, io::Read};

        let Ok(program) = fs::canonicalize(&self.program) else {
            return refused("Claude Code is not installed");
        };
        let program = started_by(&program).unwrap_or(program);
        if program
            .to_str()
            .is_none_or(|path| path.chars().any(unusual))
        {
            return refused(format!(
                "Orchard cannot open {} to Claude Code's sandbox, because its name holds special \
                 characters",
                program.display()
            ));
        }
        let mut start = [0; 4];
        let read = fs::File::open(&program).and_then(|mut file| file.read_exact(&mut start));
        // A shim of mise is a link to mise itself, which then starts another program.
        if read.is_err() || start != *b"\x7fELF" || program.ends_with("mise") {
            return refused(format!(
                "{} only starts Claude Code, and Orchard cannot tell from where. No command would \
                 work in its sandbox. Install Claude Code itself, or put its own folder first in \
                 PATH",
                program.display()
            ));
        }
        Ok(program)
    }

    /// What its commands cannot read, and what they can after all. Everything is closed that is
    /// not opened by name, because the same disk can be mounted a second time in any place, as in
    /// WSL below `/mnt/wslg/distro`. `/` also closes what appears there later. Claude Code does not
    /// say what it makes of `/`, so each folder that is there now is named too. `/proc` and `/dev`
    /// are the sandbox's own.
    #[cfg(target_os = "linux")]
    fn reading(&self) -> Result<(Vec<String>, Vec<String>)> {
        use super::unusual;
        use crate::{
            error::refused,
            sandbox::{SERVERS, SETTINGS, SYSTEM},
        };
        use std::{fs, path::Path};

        let plain = |path: &Path| !text(path).chars().any(unusual);
        let mut closed: Vec<String> = SERVERS.map(Into::into).into();
        closed.push("/".into());
        for entry in fs::read_dir("/")? {
            let entry = entry?;
            let path = entry.path();
            let ours = |own: &[&str]| own.iter().any(|own| path == Path::new(own));
            // What a link leads to is closed or open by its own name.
            if entry.file_type()?.is_symlink() || ours(&SYSTEM) || ours(&["/proc", "/dev"]) {
                continue;
            }
            if path.to_str().is_none() || !plain(&path) {
                return refused(format!(
                    "Orchard cannot close {} to Claude Code, because its name holds special \
                     characters",
                    path.display()
                ));
            }
            closed.push(text(&path));
        }
        closed.sort();
        // The last is how tests find `localhost`.
        let open = SYSTEM.iter().chain(&SETTINGS).chain(&["/etc/hosts"]);
        let mut open: Vec<String> = open.map(|path| (*path).to_owned()).collect();
        open.push(text(&self.itself()?));
        Ok((closed, open))
    }

    /// Its sandbox puts an empty file in the place of each forbidden name while a command runs, and
    /// `git add .` fails at those. A save does not read this list, so it hides no edit.
    #[cfg(target_os = "linux")]
    fn let_git_pass(folder: &std::path::Path) -> Result<()> {
        use crate::{claude_names::FORBIDDEN, error::refused};
        use std::{fs, io::Write};
        let git = folder.join(".git");
        if !fs::symlink_metadata(&git).is_ok_and(|git| git.is_dir()) {
            return Ok(());
        }
        let names = STEERS.iter().chain(&FORBIDDEN);
        let lines: String = names.map(|name| format!("/{name}\n")).collect();
        let why = "# Claude Code's sandbox puts empty files here while a command runs.\n";
        // A worker had this folder before, so nothing here is written through a link.
        let info = git.join("info");
        match fs::symlink_metadata(&info) {
            Ok(info) if info.is_dir() => {}
            Ok(_) => return refused(format!("{} is not a folder", info.display())),
            Err(_) => fs::create_dir(&info)?,
        }
        let new = info.join("exclude.new");
        match fs::remove_file(&new) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error.into()),
            _ => {}
        }
        fs::File::create_new(&new)?.write_all(format!("{why}{lines}").as_bytes())?;
        Ok(fs::rename(new, info.join("exclude"))?)
    }

    fn settings(&self, assignment: &Assignment) -> Result<Value> {
        // Two slashes start an absolute path in a permission rule.
        let rule = |tool: &str, path| format!("{tool}(/{}/**)", text(path));
        let private = &assignment.private;
        let mut deny = vec![rule("Read", private), rule("Edit", private)];
        deny.extend(assignment.readable.iter().map(|p| rule("Edit", p)));
        let folder = text(&assignment.folder);
        let tools = assignment.mcp.tools.iter();
        let mut allow: Vec<String> = tools.map(|t| format!("mcp__orchard__{t}")).collect();
        allow.extend(["Read".into(), rule("Edit", &assignment.folder)]);
        let home = env::home_dir().unwrap_or_else(|| "/Users".into());
        let mut open = vec![text(&assignment.folder), text(&assignment.scratch)];
        open.extend(assignment.readable.iter().map(|p| text(p)));
        // Whoever can write into the private folder can sign in as the owner.
        let mut deny_write = vec![text(private)];
        deny_write.extend(assignment.readable.iter().map(|p| text(p)));
        // Its sandbox opens this again if it is there, whatever else is closed.
        #[cfg(target_os = "linux")]
        deny_write.push("/tmp/claude".into());
        // Each name that is not there gets an empty file on Linux while a command runs, so there are
        // no more names than the disk needs.
        let any_case = takes_any_case(&assignment.folder);
        for name in STEERS.iter().flat_map(|name| match any_case {
            true => spellings(name),
            false => vec![(*name).to_owned()],
        }) {
            deny.push(format!("Edit(/{folder}/{name})"));
            deny.push(format!("Edit(/{folder}/{name}/**)"));
            deny_write.push(format!("{folder}/{name}"));
        }
        let mut closed = vec![text(&home), text(private)];
        let (more_closed, more_open) = self.reading()?;
        closed.extend(more_closed);
        open.extend(more_open);
        Ok(json!({
            "disableAllHooks": true,
            "autoMemoryEnabled": false,
            "permissions": {
                "allow": allow,
                "deny": deny,
                "blockReadsOutsideWorkingDirectories": true,
                "blockWritesOutsideWorkingDirectories": true,
                "disableBypassPermissionsMode": "disable",
            },
            "sandbox": {
                "enabled": true,
                "failIfUnavailable": true,
                "autoAllowBashIfSandboxed": true,
                "allowUnsandboxedCommands": false,
                "filesystem": {
                    "allowWrite": [text(&assignment.scratch)],
                    "denyRead": closed,
                    "allowRead": open,
                    "denyWrite": deny_write,
                },
                "network": { "allowedDomains": [], "strictAllowlist": true },
            },
        }))
    }
}

impl Adapter for Claude {
    fn kind(&self) -> Kind {
        Kind::Claude
    }

    fn available(&self) -> Availability {
        let Some(version) = probe::version(&self.program) else {
            return Availability {
                version: None,
                why_not: Some(WhyNot::no_version(&self.program, "Claude Code")),
                who: None,
            };
        };
        if let Some(by_use) = &self.by_use {
            let goes = gateway::claude_to(&self.program, &by_use.address);
            return Availability {
                version: Some(version),
                why_not: goes.why_not_there("Claude Code", &by_use.address),
                who: Some(by_use.id.clone()),
            };
        }
        let limit = Duration::from_secs(10);
        let status = probe::ask_with(
            &self.program,
            &["auth", "status"],
            OWN,
            &[gateway::QUIET],
            limit,
        )
        .and_then(|a| serde_json::from_str::<Value>(&a.out).ok());
        // The same person can have a plan of their own and one of a team.
        let who = status.as_ref().and_then(|s| {
            let (email, team) = (s["email"].as_str()?, s["orgId"].as_str()?);
            Some(format!("{email} {team}"))
        });
        let why_not = match status {
            None => Some(WhyNot::passing(
                "Claude Code did not say whether it is signed in",
            )),
            Some(s) if s["loggedIn"] != true => Some(WhyNot::definite(
                "Claude Code is signed out. Run claude auth login",
            )),
            Some(s) if at(&s, "/authMethod") != "claude.ai" => Some(WhyNot::definite(
                "Claude Code is not signed in with a Claude plan",
            )),
            Some(_) => None,
        };
        let why_not = gateway::of_claude(&self.program).why_not("Claude Code", why_not);
        Availability {
            version: Some(version),
            why_not,
            who,
        }
    }

    fn models(&self) -> Option<Vec<Model>> {
        let settings = r#"{"disableAllHooks":true,"autoMemoryEnabled":false}"#;
        let more = ["--input-format", "stream-json", "--tools", ""];
        let args = [&ALONE[..], &more, &["--settings", settings]].concat();
        let command = probe::question(&self.program, &args, OWN, QUIET);
        let limit = Duration::from_secs(10);
        let answer = probe::answer_to(command, models::ASK_CLAUDE, 4 << 20, limit)?;
        models::of_claude(&answer.out)
    }

    fn prepare(&self, assignment: &Assignment) -> Result<Launch> {
        let assignment = &check(assignment)?;
        instructions_stay_inside(&assignment.folder, steers::CLAUDE)?;
        #[cfg(target_os = "linux")]
        Self::let_git_pass(&assignment.folder)?;
        // Such as the project for a Lead. Toolchains are large, and nobody works in them.
        let tools = tool_folders(&env::home_dir().unwrap_or_default());
        let others = assignment
            .readable
            .iter()
            .filter(|path| !tools.contains(path));
        for folder in others.filter(|path| path.is_dir()) {
            instructions_stay_inside(folder, steers::CLAUDE)?;
        }
        let run = &assignment.run;
        let mcp = json!({ "mcpServers": { "orchard": {
            "type": "stdio",
            "command": text(&assignment.mcp.program),
            "args": assignment.mcp.args,
        }}});
        let mcp = run.write("claude-mcp.json", mcp.to_string().as_bytes())?;
        let mut settings = self.settings(assignment)?;
        let mut env = match &self.by_use {
            None => environment(assignment, OWN),
            Some(by_use) => {
                settings["apiKeyHelper"] = helper(assignment)?.into();
                let mut env = environment(assignment, &[]);
                let model = assignment.model.as_ref().unwrap_or(&by_use.model);
                env.extend(through(by_use, model, &run.folder("claude")?));
                env
            }
        };
        let settings = settings.to_string();
        let settings = run.write("claude-settings.json", settings.as_bytes())?;
        let mut args: Vec<String> = ALONE.map(Into::into).into();
        args.extend(["--tools".into(), TOOLS.into()]);
        args.extend(["--append-system-prompt".into(), INSTRUCTIONS.into()]);
        args.extend(["--mcp-config".into(), text(&mcp)]);
        args.extend(["--settings".into(), text(&settings)]);
        // It says of this flag that each one has to be a folder. Its commands read the single files,
        // such as mise, through its sandbox, like its own program.
        for path in assignment.readable.iter().filter(|path| path.is_dir()) {
            args.extend(["--add-dir".into(), text(path)]);
        }
        let first = self.by_use.as_ref().map(|by_use| &by_use.model);
        if let Some(model) = assignment.model.as_ref().or(first) {
            args.extend(["--model".into(), model.clone()]);
        }
        if let Some(effort) = &assignment.effort {
            args.extend(["--effort".into(), effort.clone()]);
        }
        // Otherwise its own temporary files are in /tmp, which its commands cannot read then.
        env.push(("CLAUDE_CODE_TMPDIR".into(), text(&assignment.scratch)));
        env.extend(QUIET.iter().map(|(k, v)| ((*k).into(), (*v).into())));
        Ok(Launch {
            program: self.program.clone(),
            args,
            env,
            folder: assignment.folder.clone(),
            stdin: Some(run.write("task", assignment.task.as_bytes())?),
        })
    }

    fn reader(&self) -> Box<dyn Reader> {
        Box::new(ClaudeReader::default())
    }
}

/// The line for a shell that Claude Code runs whenever it needs a token: at first, after some
/// minutes, and when the old one is refused. It runs outside of the sandbox of the commands.
fn helper(assignment: &Assignment) -> Result<String> {
    let Some(token) = &assignment.token else {
        return refused("Such an account needs a command for its token");
    };
    let program = text(&token.program);
    let words = [&program].into_iter().chain(&token.args);
    let words = words.map(|word| format!("'{}'", word.replace('\'', r"'\''")));
    Ok(words.collect::<Vec<_>>().join(" "))
}

/// Names for every kind of work that Claude Code chooses a model for by itself.
const MODELS: [&str; 7] = [
    "ANTHROPIC_MODEL",
    "ANTHROPIC_DEFAULT_FABLE_MODEL",
    "ANTHROPIC_DEFAULT_OPUS_MODEL",
    "ANTHROPIC_DEFAULT_SONNET_MODEL",
    // Also for small work on the side.
    "ANTHROPIC_DEFAULT_HAIKU_MODEL",
    "CLAUDE_CODE_SUBAGENT_MODEL",
    "CLAUDE_CODE_AUTO_MODE_MODEL",
];

/// An empty settings folder keeps the owner's sign-in out, so their plan never pays instead.
fn through(by_use: &ByUse, model: &str, folder: &Path) -> Vec<(String, String)> {
    let headers = by_use.headers.iter();
    let headers: Vec<_> = headers
        .map(|(name, value)| format!("{name}: {value}"))
        .collect();
    let mut env = vec![
        ("CLAUDE_CONFIG_DIR".into(), text(folder)),
        ("ANTHROPIC_BASE_URL".into(), by_use.address.clone()),
    ];
    if !headers.is_empty() {
        env.push(("ANTHROPIC_CUSTOM_HEADERS".into(), headers.join("\n")));
    }
    env.extend(MODELS.map(|name| (name.into(), model.into())));
    env
}

#[derive(Default)]
struct ClaudeReader {
    ending: Option<Ending>,
    /// The category Claude Code gave the last failed request.
    category: String,
    resets: Option<Reset>,
    trouble: Trouble,
    /// The full name of the model that it asks for, until that one answered.
    asked: String,
    model: Option<Answered>,
    is_news: bool,
}

impl Reader for ClaudeReader {
    fn line(&mut self, stream: Stream, line: &[u8]) -> Vec<LogLine> {
        let event = match (stream, serde_json::from_slice::<Value>(line)) {
            (Stream::Out, Ok(event)) => event,
            _ => {
                self.trouble.note(line);
                return Vec::new();
            }
        };
        match (at(&event, "/type"), at(&event, "/subtype")) {
            ("system", "init") => {
                self.asked = at(&event, "/model").into();
                strangers(&event)
            }
            ("system", "api_retry") => vec![LogLine::new(
                LineKind::Problem,
                format!(
                    "Claude Code is trying again after an error: {}",
                    at(&event, "/error")
                ),
            )],
            ("assistant", _) => {
                self.category = at(&event, "/error").into();
                if self.category.is_empty() {
                    // It recovered, so an earlier limit does not explain what comes later.
                    self.resets = None;
                    self.trouble.went_on();
                }
                self.name(at(&event, "/message/model"));
                blocks(&event).filter_map(did).collect()
            }
            ("user", _) => {
                self.trouble.went_on();
                blocks(&event).filter_map(went_wrong).collect()
            }
            ("rate_limit_event", _) => {
                let info = &event["rate_limit_info"];
                if info["status"] == "rejected" {
                    self.category = "rate_limit".into();
                    self.resets = info["resetsAt"].as_i64().map(Reset::at);
                }
                Vec::new()
            }
            ("result", _) => {
                self.ending = Some(self.result(&event));
                Vec::new()
            }
            _ => Vec::new(),
        }
    }

    fn answered(&mut self) -> Option<Answered> {
        let news = std::mem::take(&mut self.is_news);
        self.model.clone().filter(|_| news)
    }

    fn end(&mut self, exit: Exit) -> Ending {
        self.trouble.end(self.ending.take(), exit)
    }
}

impl ClaudeReader {
    fn name(&mut self, model: &str) {
        // Claude Code wrote such a message itself, for example about a request that failed.
        if model == "<synthetic>" {
            return;
        }
        let named = Answered::new(&self.asked, model);
        if (named.as_ref()).is_some_and(|named| named.instead_of.is_none()) {
            // Another one later works beside it, and not in its place.
            self.asked.clear();
        }
        if named.is_some() && named != self.model {
            (self.model, self.is_news) = (named, true);
        }
    }

    fn result(&mut self, event: &Value) -> Ending {
        let said = at(event, "/result");
        if event["stop_reason"] == "refusal" {
            return Ending::failed(Failure::Refusal, said);
        }
        // `subtype` can say success for a request that failed. `is_error` cannot.
        if event["is_error"] == false && at(event, "/subtype") == "success" {
            return Ending::Finished;
        }
        // Some results have no text, only these.
        let errors = event["errors"].as_array().into_iter().flatten();
        let errors = errors.filter_map(Value::as_str);
        let errors: Vec<_> = errors.filter(|error| !error.trim().is_empty()).collect();
        let all = errors.join("; ");
        let detail = match (said, &*all) {
            ("", "") => at(event, "/subtype"),
            ("", all) => all,
            (said, _) => said,
        };
        // It goes on about a script and a command of its own, which the owner has neither of here.
        if detail.starts_with("Your apiKeyHelper script is failing") {
            return Ending::failed(Failure::SignedOut, "Claude Code got no token");
        }
        let failure = match self.category.as_str() {
            // A 429 can also be a short pause. Only a limit has a reset time or says so.
            "rate_limit" => match (self.resets.take(), failure(detail)) {
                (Some(at), _) => Failure::UsageLimit { resets: Some(at) },
                (None, Failure::UsageLimit { .. }) => return Ending::said(detail),
                (None, _) => return Ending::unsure(Failure::Connection, detail),
            },
            "billing_error" => Failure::UsageLimit { resets: None },
            // It gives this code also if the account may not do it. Then it goes on: "if your
            // sign-in is current, ask your admin about your access".
            "authentication_failed"
                if ["403", "sign-in is current"]
                    .iter()
                    .any(|words| has(&detail.to_lowercase(), words)) =>
            {
                return Ending::unsure(Failure::SignedOut, detail);
            }
            "authentication_failed" => Failure::SignedOut,
            // Signing in again changes neither. Its own words say more.
            "oauth_org_not_allowed" | "account_on_hold" => Failure::Unknown,
            "overloaded" | "server_error" => Failure::Connection,
            // Nobody knows which of them ended it.
            _ if said.is_empty() && errors.len() > 1 => {
                return Ending::unsure(Failure::Unknown, detail);
            }
            _ => return Ending::said(detail),
        };
        Ending::failed(failure, detail)
    }
}

/// Says so if anything but Orchard's server was loaded. The flags should make that impossible.
fn strangers(event: &Value) -> Vec<LogLine> {
    let servers = event["mcp_servers"].as_array().into_iter().flatten();
    let mut lines = Vec::new();
    let mut orchard = false;
    for server in servers {
        match (at(server, "/name"), at(server, "/status")) {
            ("orchard", "connected" | "pending") => orchard = true,
            ("orchard", _) => {}
            (name, _) => lines.push(LogLine::new(
                LineKind::Problem,
                format!("Claude Code also loaded the MCP server {name}"),
            )),
        }
    }
    if !orchard {
        let text = "Claude Code did not reach Orchard's tools";
        lines.push(LogLine::new(LineKind::Problem, text));
    }
    lines
}

fn blocks(event: &Value) -> impl Iterator<Item = &Value> {
    event["message"]["content"].as_array().into_iter().flatten()
}

fn did(block: &Value) -> Option<LogLine> {
    let name = at(block, "/name");
    match (at(block, "/type"), name) {
        ("text", _) => Some(LogLine::new(LineKind::Said, at(block, "/text"))),
        ("tool_use", "Bash") => Some(LogLine::new(LineKind::Ran, at(block, "/input/command"))),
        ("tool_use", "Edit" | "Write") => Some(LogLine::new(
            LineKind::Edited,
            at(block, "/input/file_path"),
        )),
        ("tool_use", "Read") => None,
        ("tool_use", _) => Some(match name.strip_prefix("mcp__orchard__") {
            Some(tool) => LogLine::new(LineKind::Orchard, format!("orchard {tool}")),
            None => LogLine::new(LineKind::Ran, name),
        }),
        _ => None,
    }
}

fn went_wrong(block: &Value) -> Option<LogLine> {
    if at(block, "/type") != "tool_result" || block["is_error"] != true {
        return None;
    }
    let text = match &block["content"] {
        Value::String(text) => text,
        content => at(content, "/0/text"),
    };
    Some(LogLine::new(LineKind::Problem, text))
}
