use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

use serde_json::Value;

use super::{
    Adapter, Assignment, Availability, Ending, Exit, Kind, LineKind, LogLine, Reader, Stream,
    Trouble, at, check, environment, failure, for_commands, installed, instructions_stay_inside,
    probe, ran, text,
};
use crate::{
    error::{Result, refused},
    run::Launch,
};

/// OpenAI's Codex CLI. Checked with codex-cli 0.179.0.
pub struct Codex {
    pub program: PathBuf,
}

const OWN: &[&str] = &["CODEX_HOME"];

/// Everything that reaches past the folder or brings in the owner's own setup. A name this
/// version does not know is an error, so an update cannot quietly bring one back.
const OFF: &[&str] = &[
    "apps",
    "browser_use",
    "browser_use_external",
    "browser_use_full_cdp_access",
    "computer_use",
    "daemon_auto_start",
    "goals",
    "hooks",
    "image_generation",
    "in_app_browser",
    "in_app_local_automation",
    "memories",
    "multi_agent",
    "plugins",
    "remote_plugin",
    "shell_snapshot",
    "skill_mcp_dependency_install",
    "tool_suggest",
    "workspace_dependencies",
];

const SETTINGS: &[&str] = &[
    "approval_policy=\"never\"",
    "web_search=\"disabled\"",
    "allow_login_shell=false",
    "check_for_update_on_startup=false",
    "analytics.enabled=false",
    "history.persistence=\"none\"",
    "skills.bundled.enabled=false",
    "skills.include_instructions=false",
    "default_permissions=\"orchard\"",
];

impl Codex {
    pub fn installed(path: &str) -> Self {
        let program = installed("codex", path);
        Self { program }
    }

    /// The sandbox for every command and file edit. It starts from nothing readable.
    fn permissions(assignment: &Assignment, program: &Path) -> String {
        let mut rules = vec![
            (":root".to_owned(), "deny"),
            (":minimal".to_owned(), "read"),
            (":slash_tmp".to_owned(), "deny"),
            // Codex starts itself in the sandbox to read and change files.
            (text(itself(program)), "read"),
            (text(&assignment.private), "deny"),
        ];
        rules.extend(assignment.readable.iter().map(|p| (text(p), "read")));
        let rules: Vec<String> = rules
            .iter()
            .map(|(path, access)| format!("{}=\"{access}\"", quoted(path)))
            .collect();
        format!(
            "permissions.orchard={{extends=\":workspace\",filesystem={{{}}},network={{enabled=false}}}}",
            rules.join(",")
        )
    }

    /// Commands get little of Codex's own environment, so they are told the rest here.
    fn variables(assignment: &Assignment) -> String {
        let set = for_commands(assignment).map(|(key, value)| format!("{key}={}", quoted(&value)));
        let set: Vec<String> = set.collect();
        format!(
            "shell_environment_policy={{inherit=\"core\",set={{{}}}}}",
            set.join(",")
        )
    }

    fn mcp(assignment: &Assignment) -> String {
        let list = |items: &[String]| {
            let items: Vec<String> = items.iter().map(|a| quoted(a)).collect();
            items.join(",")
        };
        format!(
            "mcp_servers.orchard={{command={},args=[{}],enabled_tools=[{}],required=true,default_tools_approval_mode=\"approve\"}}",
            quoted(&text(&assignment.mcp.program)),
            list(&assignment.mcp.args),
            list(&assignment.mcp.tools),
        )
    }
}

/// What Codex needs to start itself again. From npm, `codex` is a script that starts a program from
/// another package. Both are in the folder of Codex's publisher, which holds nothing else.
fn itself(program: &Path) -> &Path {
    match program.ends_with("@openai/codex/bin/codex.js") {
        true => program.ancestors().nth(3).unwrap_or(program),
        false => program,
    }
}

/// A JSON string is also a TOML string, apart from one character that `check` refuses in paths.
fn quoted(text: &str) -> String {
    Value::from(text.replace('\u{7f}', "")).to_string()
}

impl Adapter for Codex {
    fn kind(&self) -> Kind {
        Kind::Codex
    }

    fn available(&self) -> Availability {
        let Some(version) = probe::version(&self.program) else {
            return Availability::no(None, "Codex is not installed");
        };
        let limit = Duration::from_secs(10);
        let status = probe::ask(&self.program, &["login", "status"], OWN, limit);
        let why_not = match status.map(|a| (a.success, a.out + &a.err)) {
            None => Some("Codex did not say whether it is signed in"),
            Some((false, _)) => Some("Codex is signed out. Run codex login."),
            Some((true, said)) if said.contains("using ChatGPT") => None,
            // An API key would bill someone other than the plan the owner was shown.
            Some(_) => Some("Codex is not signed in with ChatGPT"),
        };
        Availability {
            version: Some(version),
            why_not: why_not.map(Into::into),
        }
    }

    fn prepare(&self, assignment: &Assignment) -> Result<Launch> {
        check(assignment)?;
        let names = ["agents.md", "agents.override.md", ".codex", ".agents"];
        instructions_stay_inside(&assignment.folder, &names)?;
        // The sandbox compares real paths, and the usual one is a link.
        let Ok(program) = fs::canonicalize(&self.program) else {
            return refused("Codex is not installed");
        };
        let mut args: Vec<String> = [
            "exec",
            "--json",
            "--ephemeral",
            "--ignore-user-config",
            "--ignore-rules",
            "--strict-config",
            "--no-subagents",
            "--skip-git-repo-check",
            "--color",
            "never",
            "--cd",
        ]
        .map(Into::into)
        .into();
        args.push(text(&assignment.folder));
        if let Some(model) = &assignment.model {
            args.extend(["--model".into(), model.clone()]);
        }
        let effort = assignment
            .effort
            .map(|e| format!("model_reasoning_effort=\"{}\"", e.as_str()));
        let settings = SETTINGS.iter().map(|s| (*s).to_owned());
        let own = [
            Self::variables(assignment),
            Self::permissions(assignment, &program),
            Self::mcp(assignment),
        ];
        for setting in settings.chain(own).chain(effort) {
            args.extend(["--config".into(), setting]);
        }
        for feature in OFF {
            args.extend(["--disable".into(), (*feature).into()]);
        }
        // Read the task from stdin, where other programs cannot see it.
        args.push("-".into());
        Ok(Launch {
            program,
            args,
            env: environment(assignment, OWN),
            folder: assignment.folder.clone(),
            stdin: Some(assignment.run.write("task", assignment.task.as_bytes())?),
        })
    }

    fn reader(&self) -> Box<dyn Reader> {
        Box::new(CodexReader::default())
    }

    fn inside(
        &self,
        assignment: &Assignment,
        program: &Path,
        args: &[String],
    ) -> Result<Option<Launch>> {
        check(assignment)?;
        let Ok(codex) = fs::canonicalize(&self.program) else {
            return refused("Codex is not installed");
        };
        let mut all: Vec<String> = ["sandbox", "--permission-profile", "orchard", "--config"]
            .map(Into::into)
            .into();
        all.extend([Self::permissions(assignment, &codex), "--".into()]);
        all.push(text(program));
        all.extend_from_slice(args);
        let mut env = environment(assignment, &[]);
        // This command cannot leave out the owner's settings, so it gets a home without any.
        let home = assignment.run.folder("codex-without-settings")?;
        env.push(("CODEX_HOME".into(), text(&home)));
        Ok(Some(Launch {
            program: codex,
            args: all,
            env,
            folder: assignment.folder.clone(),
            stdin: None,
        }))
    }
}

#[derive(Default)]
struct CodexReader {
    ending: Option<Ending>,
    trouble: Trouble,
}

impl Reader for CodexReader {
    fn line(&mut self, stream: Stream, line: &[u8]) -> Vec<LogLine> {
        let event = match (stream, serde_json::from_slice::<Value>(line)) {
            (Stream::Out, Ok(event)) => event,
            _ => {
                self.trouble.note(line);
                return Vec::new();
            }
        };
        match at(&event, "/type") {
            "item.completed" => item(&event["item"]),
            "turn.completed" => {
                self.ending = Some(Ending::Finished);
                Vec::new()
            }
            "turn.failed" => {
                let said = at(&event, "/error/message");
                self.ending = Some(Ending::failed(failure(said), said));
                vec![LogLine::new(LineKind::Problem, said)]
            }
            // Codex repeats the last one in `turn.failed`. Earlier ones are its own retries.
            "error" => {
                self.trouble.note(at(&event, "/message").as_bytes());
                Vec::new()
            }
            _ => Vec::new(),
        }
    }

    fn end(&mut self, exit: Exit) -> Ending {
        self.trouble.end(self.ending.take(), exit)
    }
}

fn item(item: &Value) -> Vec<LogLine> {
    let said = |kind, text: &str| vec![LogLine::new(kind, text)];
    match at(item, "/type") {
        "agent_message" => said(LineKind::Said, at(item, "/text")),
        "command_execution" => vec![ran(
            at(item, "/command"),
            item["exit_code"].as_i64(),
            at(item, "/aggregated_output"),
        )],
        "file_change" => {
            let failed = at(item, "/status") == "failed";
            let changes = item["changes"].as_array().into_iter().flatten();
            changes
                .map(|c| match failed {
                    true => (LineKind::Problem, "Could not change ", c),
                    false => (LineKind::Edited, "", c),
                })
                .map(|(kind, how, c)| LogLine::new(kind, format!("{how}{}", at(c, "/path"))))
                .collect()
        }
        "mcp_tool_call" => {
            let call = format!("{} {}", at(item, "/server"), at(item, "/tool"));
            match at(item, "/error/message") {
                "" => said(LineKind::Orchard, &call),
                error => said(LineKind::Problem, &format!("{call}: {error}")),
            }
        }
        "error" => said(LineKind::Problem, at(item, "/message")),
        "web_search" => said(
            LineKind::Ran,
            &format!("Web search: {}", at(item, "/query")),
        ),
        "collab_tool_call" => said(LineKind::Problem, "It used a subagent"),
        _ => Vec::new(),
    }
}
