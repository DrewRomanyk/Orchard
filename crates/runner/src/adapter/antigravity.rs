use std::{env, fs, path::Path, path::PathBuf, time::Duration};

use serde_json::{Map, Value, json};

use super::{
    Adapter, Assignment, Availability, Ending, Exit, Failure, Kind, LineKind, LogLine, Reader,
    Stream, at, check, environment, failure, installed, probe, ran, text,
};
use crate::{
    error::{Result, refused},
    run::Launch,
};

/// Google's Antigravity CLI. Checked with agy 1.6.1.
pub struct Antigravity {
    pub program: PathBuf,
}

/// Folders where it looks for customizations.
const CUSTOM: &[&str] = &[".agents", ".agent", "_agents", "_agent"];
/// What may be in one of them. Hooks, MCP servers, plugins and lists that point to other
/// folders can start programs outside the sandbox, and it runs them without asking.
const HARMLESS: &[&str] = &["skills", "rules", "AGENTS.md", "GEMINI.md", ".DS_Store"];

impl Antigravity {
    pub fn installed(path: &str) -> Self {
        let program = installed("agy", path);
        Self { program }
    }

    fn settings(assignment: &Assignment, own: &Path) -> Value {
        let mut allow = vec!["mcp(orchard/*)".to_owned()];
        let read = assignment.readable.iter();
        allow.extend(read.map(|p| format!("read_file({})", text(p))));
        let mut deny = vec![
            "read_url(*)".to_owned(),
            "execute_url(*)".to_owned(),
            format!("read_file({})", text(&assignment.run.secret())),
            format!("write_file({})", text(own)),
        ];
        // Otherwise a worker could plant a hook here, and the tool would run it unsandboxed.
        for name in CUSTOM.iter().chain(&[".gemini"]) {
            deny.push(format!("write_file({}/{name})", text(&assignment.folder)));
        }
        json!({
            "agentMode": "accept-edits",
            "toolPermission": "proceed-in-sandbox",
            "enableTerminalSandbox": true,
            "allowNonWorkspaceAccess": false,
            "artifactReviewPolicy": "always-proceed",
            "disableSlashCommands": true,
            "sharedServer": "off",
            // Never pay with credits once the plan's quota is used up.
            "useG1Credits": false,
            "permissions": { "allow": allow, "ask": [], "deny": deny },
        })
    }
}

impl Adapter for Antigravity {
    fn kind(&self) -> Kind {
        Kind::Antigravity
    }

    fn available(&self) -> Availability {
        let Some(version) = probe::version(&self.program) else {
            return Availability::no(None, "Antigravity is not installed");
        };
        Availability {
            version: Some(version),
            why_not: own_setup(&self.program)
                .or_else(|| signed_out(&self.program))
                .map(Into::into),
        }
    }

    fn prepare(&self, assignment: &Assignment) -> Result<Launch> {
        check(assignment)?;
        customized(&assignment.folder)?;
        let run = &assignment.run;
        // It has no flag for MCP servers, but reads this from every folder it is given.
        let own = run.folder("antigravity")?;
        run.folder("antigravity/.agents")?;
        // Otherwise it offers only the names, and keeps how to call them in a file outside the
        // worker's folder.
        let tools: Map<String, Value> = assignment
            .mcp
            .tools
            .iter()
            .map(|name| (name.clone(), json!({ "eager": true })))
            .collect();
        let mcp = json!({ "mcpServers": { "orchard": {
            "command": text(&assignment.mcp.program),
            "args": assignment.mcp.args,
            "enabledTools": assignment.mcp.tools,
            "tools": tools,
        }}});
        run.write(
            "antigravity/.agents/mcp_config.json",
            mcp.to_string().as_bytes(),
        )?;
        let settings = Self::settings(assignment, &own).to_string();
        let settings = run.write("antigravity-settings.json", settings.as_bytes())?;
        let message = json!({ "event": "user", "message": { "content": assignment.task } });

        let mut args: Vec<String> = [
            "--no-server",
            "--sandbox",
            "--mode",
            "accept-edits",
            "--disable-slash-commands",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
        ]
        .map(Into::into)
        .into();
        args.extend(["--settings".into(), text(&settings)]);
        args.extend(["--add-dir".into(), text(&own)]);
        args.extend([
            "--log-file".into(),
            text(&run.path().join("antigravity.log")),
        ]);
        if let Some(model) = &assignment.model {
            args.extend(["--model".into(), model.clone()]);
        }
        if let Some(effort) = assignment.effort {
            args.extend(["--effort".into(), effort.as_str().into()]);
        }
        Ok(Launch {
            program: self.program.clone(),
            args,
            env: environment(assignment, &[]),
            folder: assignment.folder.clone(),
            stdin: Some(run.write("task", format!("{message}\n").as_bytes())?),
        })
    }

    fn reader(&self) -> Box<dyn Reader> {
        Box::new(AntigravityReader::default())
    }
}

/// The owner's own servers, plugins and hooks load in every run and cannot be turned off for one.
fn own_setup(program: &Path) -> Option<&'static str> {
    let limit = Duration::from_secs(10);
    let servers = probe::ask(program, &["mcp", "list"], &[], limit);
    if !servers.is_some_and(|a| a.success && a.out.contains("No MCP servers configured")) {
        return Some(
            "Antigravity has MCP servers of its own, which it cannot turn off for one run",
        );
    }
    let plugins = probe::ask(program, &["plugin", "list", "--json"], &[], limit);
    if !plugins.is_some_and(|a| a.success && a.out.trim() == "[]") {
        return Some("Antigravity has plugins, which it cannot turn off for one run");
    }
    let hooks = env::home_dir().map(|home| home.join(".gemini/config/hooks.json"));
    if hooks.is_some_and(|h| fs::symlink_metadata(h).is_ok()) {
        return Some("Antigravity has hooks, which it cannot turn off for one run");
    }
    None
}

/// It has no command that only says whether it is signed in. Listing models needs a sign-in and
/// asks no model anything.
fn signed_out(program: &Path) -> Option<&'static str> {
    match probe::ask(program, &["models"], &[], Duration::from_secs(20)) {
        None => Some("Antigravity did not answer in time"),
        Some(a) if (a.out.clone() + &a.err).contains("sign in") => {
            Some("Antigravity is signed out. Run agy login.")
        }
        Some(a) if !a.success => Some("Antigravity could not list its models"),
        Some(_) => None,
    }
}

fn customized(folder: &Path) -> Result<()> {
    if fs::symlink_metadata(folder.join(".gemini")).is_ok() {
        return refused("The project has a .gemini folder, which Antigravity could run code from");
    }
    for name in CUSTOM {
        let custom = folder.join(name);
        let Ok(facts) = fs::symlink_metadata(&custom) else {
            continue;
        };
        if !facts.is_dir() {
            return refused(format!("{name} in the project is not a plain folder"));
        }
        for entry in fs::read_dir(&custom)? {
            let entry = entry?.file_name();
            if !HARMLESS.iter().any(|ok| entry == *ok) {
                return refused(format!(
                    "The project has {name}/{}. Antigravity would run what it names outside its \
                     sandbox, without asking.",
                    entry.to_string_lossy()
                ));
            }
        }
    }
    Ok(())
}

#[derive(Default)]
struct AntigravityReader {
    ending: Option<Ending>,
    saying: String,
    last_error: String,
}

impl Reader for AntigravityReader {
    fn line(&mut self, stream: Stream, line: &[u8]) -> Vec<LogLine> {
        let event = match (stream, serde_json::from_slice::<Value>(line)) {
            (Stream::Out, Ok(event)) => event,
            _ => {
                self.last_error = String::from_utf8_lossy(line).into_owned();
                return Vec::new();
            }
        };
        match at(&event, "/event") {
            "step_update" => self.step(&event["step_update"]),
            "result" => {
                self.ending = Some(result(&event["result"]));
                Vec::new()
            }
            _ => Vec::new(),
        }
    }

    fn end(&mut self, exit: Exit) -> Ending {
        match self.ending.take() {
            Some(ending) => ending,
            None => match failure(&self.last_error) {
                Failure::Unknown => Ending::unexplained(exit, &self.last_error),
                known => Ending::failed(known, &self.last_error),
            },
        }
    }
}

impl AntigravityReader {
    fn step(&mut self, step: &Value) -> Vec<LogLine> {
        let active = step["state"] == "ACTIVE";
        match at(step, "/step_type") {
            "agent_response" => {
                self.saying.push_str(at(step, "/text_delta"));
                if active || self.saying.trim().is_empty() {
                    return Vec::new();
                }
                let said = std::mem::take(&mut self.saying);
                vec![LogLine::new(LineKind::Said, said)]
            }
            "tool" if !active => vec![tool(step)],
            _ => Vec::new(),
        }
    }
}

fn tool(step: &Value) -> LogLine {
    let name = at(step, "/tool_name");
    let input = &step["tool_info"]["parameters"];
    let error = at(step, "/tool_info/error/message");
    if !error.is_empty() {
        return LogLine::new(LineKind::Problem, format!("{name}: {error}"));
    }
    if let Some(tool) = name.strip_prefix("mcp_orchard_") {
        return LogLine::new(LineKind::Orchard, format!("orchard {tool}"));
    }
    match name {
        "run_command" => {
            let output = at(step, "/tool_info/output");
            ran(at(input, "/CommandLine"), code(output), output)
        }
        "write_file"
        | "write_to_file"
        | "replace_file_content"
        | "multi_replace_file_content"
        | "sed_file" => {
            let path = match at(input, "/Path") {
                "" => at(input, "/TargetFile"),
                path => path,
            };
            LogLine::new(LineKind::Edited, path)
        }
        "invoke_subagent" => LogLine::new(LineKind::Problem, "It used a subagent"),
        _ => LogLine::new(LineKind::Ran, name),
    }
}

/// The code is only given in words, on a line of its own.
fn code(output: &str) -> Option<i64> {
    let line = output
        .lines()
        .take(3)
        .find_map(|l| l.strip_prefix("Command exited with code "))?;
    line.trim_end_matches('.').parse().ok()
}

fn result(result: &Value) -> Ending {
    let error = at(result, "/error");
    if result["status"] != "SUCCESS" {
        let detail = match error {
            "" => at(result, "/status"),
            error => error,
        };
        return Ending::failed(failure(detail), detail);
    }
    // A denied action ends the turn at once, still called a success, with nothing said.
    let denied = at(result, "/denied_actions/0/action");
    if !denied.is_empty() && at(result, "/response").trim().is_empty() {
        let detail = format!("It stopped because {denied} is not allowed");
        return Ending::failed(Failure::PermissionDenied, &detail);
    }
    Ending::Finished
}
