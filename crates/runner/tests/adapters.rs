//! Command lines and output of each tool. No tool is started here.

use std::{
    fs,
    path::{Path, PathBuf},
};

use orchard_runner::{
    Adapter, Antigravity, Assignment, Claude, Codex, Effort, Ending, Error, Exit, Failure,
    LineKind, LogLine, McpCommand, Name, Reset, RunFolder, StandIn, Stream,
};
use serde_json::Value;
use tempfile::TempDir;

const TOKEN: &str = "a-secret-token";
const DONE: Exit = Exit {
    code: Some(0),
    signal: None,
};

fn assignment(dir: &TempDir) -> Assignment {
    let root = dir.path().canonicalize().unwrap();
    let make = |name: &str| {
        let path = root.join(name);
        fs::create_dir_all(&path).unwrap();
        path
    };
    let private = make("private");
    let run = RunFolder::open(&private, &Name::new("run-1").unwrap()).unwrap();
    let token = run.write_token(TOKEN).unwrap();
    fs::write(root.join("orchard"), "").unwrap();
    Assignment {
        folder: make("work"),
        scratch: make("scratch"),
        private,
        run,
        generation: 2,
        readable: vec![make("tools")],
        task: "Do the whole task".into(),
        mcp: McpCommand {
            program: root.join("orchard"),
            args: ["mcp", "--token-file", token.to_str().unwrap()]
                .map(Into::into)
                .into(),
            tools: ["get_brief", "finish_phase"].map(Into::into).into(),
        },
        model: Some("some-model".into()),
        effort: Some(Effort::Low),
        path: "/usr/bin:/bin".into(),
    }
}

fn tools() -> [Box<dyn Adapter>; 4] {
    let program = || PathBuf::from("/tool");
    [
        Box::new(Codex { program: program() }),
        Box::new(Claude { program: program() }),
        Box::new(Antigravity { program: program() }),
        Box::new(StandIn {
            program: program(),
            args: Vec::new(),
            script: "/script".into(),
        }),
    ]
}

/// The arguments with this test's folders replaced, one line each.
fn shown(dir: &TempDir, adapter: &dyn Adapter) -> String {
    let launch = adapter.prepare(&assignment(dir)).unwrap();
    let root = dir.path().canonicalize().unwrap();
    launch.args.join("\n").replace(root.to_str().unwrap(), "/R")
}

#[test]
fn the_codex_command_line() {
    let dir = tempfile::tempdir().unwrap();
    let codex = Codex {
        program: "/tool".into(),
    };
    assert_eq!(
        shown(&dir, &codex),
        include_str!("samples/codex-arguments.txt").trim_end()
    );
}

#[test]
fn the_claude_command_line_and_settings() {
    let dir = tempfile::tempdir().unwrap();
    let claude = Claude {
        program: "/tool".into(),
    };
    let expected = include_str!("samples/claude-arguments.txt").trim_end();
    assert_eq!(shown(&dir, &claude), expected);
    let run = dir.path().join("private/run-1");
    let read = |name: &str| -> Value {
        serde_json::from_slice(&fs::read(run.join(name)).unwrap()).unwrap()
    };
    assert_eq!(
        read("claude-mcp.json")["mcpServers"]
            .as_object()
            .unwrap()
            .len(),
        1
    );
    let settings = read("claude-settings.json");
    assert_eq!(settings["sandbox"]["allowUnsandboxedCommands"], false);
    assert_eq!(settings["sandbox"]["failIfUnavailable"], true);
    assert_eq!(settings["sandbox"]["network"]["strictAllowlist"], true);
    assert_eq!(settings["disableAllHooks"], true);
    let private = dir.path().canonicalize().unwrap().join("private");
    assert_eq!(
        settings["sandbox"]["filesystem"]["denyRead"][0],
        private.to_str().unwrap()
    );
    let rule = format!("Read(/{}/**)", private.display());
    assert_eq!(settings["permissions"]["deny"][0], rule);
}

#[test]
fn the_antigravity_command_line_and_settings() {
    let dir = tempfile::tempdir().unwrap();
    let antigravity = Antigravity {
        program: "/tool".into(),
    };
    let expected = include_str!("samples/antigravity-arguments.txt").trim_end();
    assert_eq!(shown(&dir, &antigravity), expected);
    let root = dir.path().canonicalize().unwrap();
    let own = root.join("private/run-1/antigravity/.agents/mcp_config.json");
    let servers: Value = serde_json::from_slice(&fs::read(own).unwrap()).unwrap();
    assert_eq!(servers["mcpServers"].as_object().unwrap().len(), 1);
    for tool in ["get_brief", "finish_phase"] {
        assert_eq!(
            servers["mcpServers"]["orchard"]["tools"][tool]["eager"],
            true
        );
    }
    let settings = fs::read(root.join("private/run-1/antigravity-settings.json")).unwrap();
    let settings: Value = serde_json::from_slice(&settings).unwrap();
    assert_eq!(settings["useG1Credits"], false);
    assert_eq!(settings["enableTerminalSandbox"], true);
    let deny = settings["permissions"]["deny"].to_string();
    for path in [
        "work/.agents",
        "work/.gemini",
        "private/run-1/antigravity",
        "private/run-1/secret",
    ] {
        assert!(
            deny.contains(&format!("{}/{path})", root.display())),
            "{path}"
        );
    }
}

#[test]
fn a_token_or_the_task_never_shows_in_arguments_or_environment() {
    let dir = tempfile::tempdir().unwrap();
    for tool in tools() {
        let launch = tool.prepare(&assignment(&dir)).unwrap();
        let visible = format!("{:?} {:?}", launch.args, launch.env);
        assert!(!visible.contains(TOKEN), "{:?}", tool.kind());
        assert!(!visible.contains("whole task"), "{:?}", tool.kind());
        let input = fs::read_to_string(launch.stdin.unwrap()).unwrap();
        assert!(input.contains("whole task"));
        // Keys would change who pays. Nothing outside this list may pass by accident.
        let allowed = [
            "HOME",
            "USER",
            "LOGNAME",
            "LANG",
            "PATH",
            "TMPDIR",
            "CODEX_HOME",
            "CLAUDE_CONFIG_DIR",
            "ENABLE_CLAUDEAI_MCP_SERVERS",
        ];
        for (key, _) in launch.env {
            let quiet = key.starts_with("CLAUDE_CODE_DISABLE_");
            assert!(quiet || allowed.contains(&key.as_str()), "{key}");
        }
    }
}

#[test]
fn text_that_could_add_a_rule_or_a_flag_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let odd = root.join("odd\",\"x");
    fs::create_dir(&odd).unwrap();
    let link = root.join("link");
    std::os::unix::fs::symlink("/", &link).unwrap();
    for tool in tools() {
        let refuse = |change: &dyn Fn(&mut Assignment)| {
            let mut assignment = assignment(&dir);
            change(&mut assignment);
            let refused = matches!(tool.prepare(&assignment), Err(Error::Refused(_)));
            assert!(refused, "{:?}", tool.kind());
        };
        refuse(&|a| a.readable.push(odd.clone()));
        refuse(&|a| a.readable.push(link.clone()));
        refuse(&|a| a.folder = "relative".into());
        refuse(&|a| a.scratch = a.run.path().into());
        refuse(&|a| a.model = Some("--dangerously-skip-permissions".into()));
        refuse(&|a| a.model = Some("x\" y".into()));
        refuse(&|a| a.mcp.tools.push("*".into()));
    }
}

#[test]
fn antigravity_refuses_a_project_that_could_run_code_in_it() {
    let dir = tempfile::tempdir().unwrap();
    let tool = Antigravity {
        program: "/tool".into(),
    };
    let assignment = assignment(&dir);
    let make = |path: &str| {
        let path = assignment.folder.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "{}").unwrap();
    };
    make(".agents/skills/x/SKILL.md");
    make(".agents/rules/x.md");
    tool.prepare(&assignment).unwrap();
    for path in [
        ".agents/hooks.json",
        ".agents/mcp_config.json",
        "_agent/plugins/x/hooks.json",
        ".agents/plugins.json",
        ".gemini/config.json",
        ".agent",
    ] {
        make(path);
        let refused = tool.prepare(&assignment);
        assert!(matches!(refused, Err(Error::Refused(_))), "{path}");
        let top = path.split('/').next().unwrap();
        match path {
            ".agent" => fs::remove_file(assignment.folder.join(path)).unwrap(),
            _ if top == ".agents" => fs::remove_file(assignment.folder.join(path)).unwrap(),
            _ => fs::remove_dir_all(assignment.folder.join(top)).unwrap(),
        }
    }
    tool.prepare(&assignment).unwrap();
}

fn read(tool: &dyn Adapter, sample: &str) -> (Vec<(LineKind, String)>, Ending) {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/samples")
        .join(sample);
    let mut reader = tool.reader();
    let mut lines = Vec::new();
    for line in fs::read_to_string(path).unwrap().lines() {
        lines.extend(reader.line(Stream::Out, line.as_bytes()));
    }
    let lines = lines
        .into_iter()
        .map(|LogLine { kind, text }| (kind, text))
        .collect();
    (lines, reader.end(DONE))
}

fn failure(ending: Ending) -> Failure {
    match ending {
        Ending::Failed { failure, .. } => failure,
        other => panic!("{other:?}"),
    }
}

#[test]
fn codex_output() {
    let codex = Codex::installed("");
    let (lines, ending) = read(&codex, "codex.documentation.jsonl");
    assert_eq!(ending, Ending::Finished);
    let expected = [
        (LineKind::Ran, "bash -lc ls"),
        (
            LineKind::Ran,
            "cat /outside\nEnded with code 1\ncat: /outside: Operation not permitted",
        ),
        (LineKind::Orchard, "orchard get_brief"),
        (
            LineKind::Problem,
            "orchard save_progress: This run has ended",
        ),
        (LineKind::Edited, "docs/a.md"),
        (LineKind::Edited, "docs/b.md"),
        (
            LineKind::Said,
            "Repo contains docs, sdk, and examples directories.",
        ),
    ];
    assert_eq!(lines, expected.map(|(k, t)| (k, t.to_owned())));

    let (_, ending) = read(&codex, "codex-usage-limit.capture.jsonl");
    let resets = Some(Reset::Said("at 11:08 PM".into()));
    assert_eq!(failure(ending), Failure::UsageLimit { resets });
}

#[test]
fn claude_output() {
    let claude = Claude::installed("");
    let (lines, ending) = read(&claude, "claude.documentation.jsonl");
    assert_eq!(ending, Ending::Finished);
    let expected = [
        (LineKind::Said, "I will read the brief."),
        (LineKind::Orchard, "orchard get_brief"),
        (LineKind::Edited, "/work/a.txt"),
        (LineKind::Ran, "cat /outside"),
        (LineKind::Problem, "cat: /outside: Operation not permitted"),
        (
            LineKind::Problem,
            "Claude Code is trying again after an error: overloaded",
        ),
        (LineKind::Said, "Done."),
    ];
    assert_eq!(lines, expected.map(|(k, t)| (k, t.to_owned())));

    let (_, ending) = read(&claude, "claude-usage-limit.documentation.jsonl");
    let resets = Some(Reset::At(1_798_000_000));
    assert_eq!(failure(ending), Failure::UsageLimit { resets });

    let mut reader = claude.reader();
    let init = br#"{"type":"system","subtype":"init","mcp_servers":[{"name":"mail","status":"connected"}]}"#;
    let lines = reader.line(Stream::Out, init);
    assert!(lines[0].text.contains("mail"));
    assert_eq!(lines.len(), 2);
}

#[test]
fn antigravity_output() {
    let tool = Antigravity::installed("");
    let (lines, ending) = read(&tool, "antigravity.documentation.jsonl");
    assert_eq!(ending, Ending::Finished);
    assert_eq!(
        lines,
        [
            (LineKind::Said, "apple\n".into()),
            (LineKind::Ran, "echo hello_headless_demo".into())
        ]
    );

    let (lines, ending) = read(&tool, "antigravity-finished.capture.jsonl");
    assert_eq!(ending, Ending::Finished);
    assert_eq!(lines[0], (LineKind::Ran, "sh checks.sh".into()));
    assert_eq!(
        lines[1],
        (LineKind::Edited, "/orchard-probe/work/b.txt".into())
    );

    // The tool calls this a success, although it stopped at the first denied action.
    let (lines, ending) = read(&tool, "antigravity-denied.capture.jsonl");
    assert_eq!(failure(ending), Failure::PermissionDenied);
    assert_eq!(lines[0], (LineKind::Orchard, "orchard get_brief".into()));
    assert_eq!(lines.last().unwrap().0, LineKind::Problem);

    let (_, ending) = read(&tool, "antigravity-interrupted.capture.jsonl");
    assert_eq!(failure(ending), Failure::Unknown);
}

#[test]
fn failures_are_sorted_by_their_text() {
    let cases = [
        ("Not logged in · Please run /login", Failure::SignedOut),
        ("unexpected status 401 Unauthorized", Failure::SignedOut),
        ("stream disconnected before completion", Failure::Connection),
        (
            "Selected model is at capacity. Please try again.",
            Failure::Connection,
        ),
        ("Your request was flagged", Failure::Refusal),
        ("Something new", Failure::Unknown),
        (
            "You've hit your session limit · resets 3:45pm",
            Failure::UsageLimit {
                resets: Some(Reset::Said("3:45pm".into())),
            },
        ),
        ("Quota exceeded", Failure::UsageLimit { resets: None }),
    ];
    for (said, expected) in cases {
        let mut reader = Codex::installed("").reader();
        let event = serde_json::json!({ "type": "turn.failed", "error": { "message": said } });
        reader.line(Stream::Out, event.to_string().as_bytes());
        assert_eq!(failure(reader.end(DONE)), expected, "{said}");
    }
}

#[test]
fn an_ending_without_a_result_is_never_a_success() {
    for tool in tools() {
        let mut reader = tool.reader();
        reader.line(Stream::Out, b"\xff\x00 not json");
        reader.line(Stream::Out, b"[]");
        reader.line(Stream::Out, b"{\"type\":7,\"event\":null,\"kind\":[]}");
        assert!(
            matches!(reader.end(DONE), Ending::Failed { .. }),
            "{:?}",
            tool.kind()
        );
    }
}

#[test]
fn a_missing_tool_says_so() {
    for tool in tools() {
        assert!(tool.available().why_not.is_some(), "{:?}", tool.kind());
    }
}
