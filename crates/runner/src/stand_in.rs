//! A stand-in for an agent. It follows a script, speaks MCP to Orchard like a real tool, and can
//! misbehave on purpose. No model. The `orchard` program can run [`main`] as a subcommand.
//!
//! One step per line. `#` starts a comment.
//!
//! ```text
//! say I will read the brief first.
//! call get_brief {}
//! write notes.txt One line of text
//! call save_progress {"note": "First notes", "handled": "$ids"}
//! run ls -la
//! wait 0.5
//! finish
//! ```
//!
//! | Step | Does |
//! |---|---|
//! | `say TEXT` | Prints what an agent would say |
//! | `call TOOL JSON` | Calls one of Orchard's tools. `"$ids"` becomes every `id` in the last answer, `"$id"` the first one, and so with any other name, such as `"$reading"`. `"$last:n"` becomes the last `n`, and `"$last:n@with_lead"` the last one that stands beside the text `with_lead`. |
//! | `if WORD STEP`, `unless WORD STEP` | Does the step only if the last answer has this word as the name of something or as a text, or only if not |
//! | `wish KIND STEP` | Does the step only if the oldest message of the owner that waits, as `take_messages` last had it, is of this kind: `handed` came with a thread, `question` ends with a question mark, `short` has fewer than four words, and `clear` is any other. |
//! | `about WORDS STEP`, `unless-about WORDS STEP` | Does the step if that message has one of these words, such as `late\|cancel`, or if it has none |
//! | `among LIST WORDS STEP` | Does the step for the first entry of this list in the last answer that has one of these words, as if that entry were the answer. `goal:word` looks only in its goal |
//! | `from-here`, `again WORD` | Goes back to that place if the last answer has this word, but not for ever. A call that Orchard refused has the word `refused`. |
//! | `write PATH TEXT`, `append PATH TEXT`, `remove PATH` | Changes a file in the folder |
//! | `bring NAME PATH` | Copies a file that lies beside the script into the folder, such as a picture |
//! | `apply PATCHES` | Changes the folder as these files beside the script say, such as `rule page` for `rule.patch` and `page.patch`. Each one builds on the one before, and those that are in already are left out. |
//! | `run PROGRAM ARGS` | Runs a program |
//! | `wait SECONDS` | Sleeps |
//! | `repeat TOOL FILE` | Prints the recorded lines of a real tool, `claude`, `codex` or `antigravity`, which are then read as that tool's own |
//! | `leave PROGRAM ARGS` | Starts a program that keeps the output open, and does not wait for it |
//! | `flood LINES LETTERS` | Prints that many lines, each at least that long. The length can be left out. |
//! | `garbage BYTES` | Prints bytes that are not text, without a line break |
//! | `ignore-signals` | From here on, only a forced stop works |
//! | `remember TEXT` | Keeps this in its conversation, if Orchard has one kept |
//! | `hear` | Waits until Orchard says something to it while it works, prints that, and says that it got it |
//! | `refuse WHY` | The same, and says that it never gets it |
//! | `shorten` | Says that its tool replaced a part of the conversation with a summary |
//! | `recall` | Says what its conversation holds, one line for each run and for each `remember` |
//! | `resumed STEP` | Does the step only if it goes on with an earlier conversation |
//! | `alone STEP` | Does the step only if Orchard says that it gets no tools beside those of Orchard. It keeps all of its own here, so a case can try them. |
//! | `crash CODE` | Ends at once with that code |
//! | `limit SECONDS` | Ends because its plan is used up, which starts again in that many seconds. Without a number it names no time. |
//! | `hang` | Never ends |
//! | `finish` | Ends its turn properly |
//!
//! With a message of the owner that waits, `"$wish:n"` and `"$wish:thread"` are its number and the
//! thread that came with it. Inside of any text of a call, `{wish}` is what it says and `{title}` its
//! first line, both cut if they are long. Once `reply_to_owner` answered it, no message waits until
//! the next `take_messages`.
//!
//! In a design, `{answer}` is the latest decision in the brief and `{outcome}` the task's goal.
//! A heading `== run 2` starts the steps for the second and later workers of a phase.
//!
//! **One call is not in the script.** Orchard's prompt tells every agent to get its brief first, and
//! no phase ends without it. So if the steps of a run call other tools and never `get_brief`, the
//! stand-in gets the first part of it before its first call, and says nothing about it. A test of
//! that rule needs an agent that hangs, and calls the tools itself.

use std::{
    env, fs,
    io::{self, BufRead, BufReader, Read, Seek, Write},
    mem::take,
    path::Path,
    process::{ChildStdin, ChildStdout, Command, ExitCode, Stdio, id},
    sync::{Arc, atomic::AtomicBool},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde_json::{Value, json};
use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};

type Fallible<T> = Result<T, Box<dyn std::error::Error>>;

/// `--script FILE [--run N] [--session NAME] [--conversations FOLDER [--resume ID]] [--only-orchard] [--mcp PROGRAM ARGS...]`. With a name it says with each
/// call which session it is, as Codex does.
pub fn main() -> ExitCode {
    let args: Vec<String> = env::args().collect();
    match follow(&args) {
        Ok(code) => ExitCode::from(code),
        Err(error) => {
            eprintln!("stand-in: {error}");
            ExitCode::from(1)
        }
    }
}

fn follow(args: &[String]) -> Fallible<u8> {
    let after = |flag: &str| {
        let at = args.iter().position(|a| a == flag)?;
        args.get(at + 1)
    };
    let file = Path::new(after("--script").ok_or("--script is missing")?);
    let script = fs::read_to_string(file)?;
    let run = after("--run").map_or(Ok(1), |n| n.parse())?;
    let mcp = args.iter().position(|a| a == "--mcp");
    let mut actor = Actor {
        beside: file.parent().ok_or("the script is in no folder")?,
        mcp: mcp.map_or(&[], |at| &args[at + 1..]),
        session: after("--session"),
        connection: None,
        answer: Value::Null,
        wish: None,
        skips_brief: false,
        kept: None,
        goes_on: false,
        is_alone: args.iter().any(|arg| arg == "--only-orchard"),
    };
    let home = after("--conversations").map(Path::new);
    actor.keep(home, after("--resume"), run)?;
    let steps = steps(&script, run);
    actor.skips_brief = !steps.iter().any(|step| step.starts_with("call get_brief"));
    let (mut at, mut again) = (0, 0);
    while let Some(step) = steps.get(at) {
        at += 1;
        if let Some(word) = step.strip_prefix("again ") {
            if has(&actor.answer, word) && again < MOST_AGAIN {
                again += 1;
                let place = steps.iter().position(|step| *step == "from-here");
                at = place.ok_or("from-here is missing")?;
            }
        } else if let Some(code) = actor.act(step)? {
            return Ok(code);
        }
    }
    Err("the script ended without finish, crash or hang".into())
}

/// The steps under the last heading that is not for a later run.
fn steps(script: &str, run: u64) -> Vec<&str> {
    let mut chosen = Vec::new();
    let mut is_for_it = true;
    for line in script.lines().map(str::trim) {
        if let Some(from) = line.strip_prefix("== run ") {
            is_for_it = from.trim().parse().is_ok_and(|from: u64| from <= run);
            if is_for_it {
                chosen.clear();
            }
        } else if is_for_it && !line.is_empty() && !line.starts_with('#') {
            chosen.push(line);
        }
    }
    chosen
}

fn make_room(path: &str) -> io::Result<()> {
    Path::new(path).parent().map_or(Ok(()), fs::create_dir_all)
}

/// So that a script ends even if Orchard refuses the same call each time.
const MOST_AGAIN: u32 = 10;

struct Actor<'a> {
    /// The folder of the script.
    beside: &'a Path,
    mcp: &'a [String],
    session: Option<&'a String>,
    connection: Option<Connection>,
    answer: Value,
    wish: Option<Wish>,
    /// The script never gets the brief, and nobody did it for it yet.
    skips_brief: bool,
    /// Held open for as long as it runs, so that nobody else goes on with the same one.
    kept: Option<fs::File>,
    goes_on: bool,
    is_alone: bool,
}

impl Actor<'_> {
    /// Like Codex: it names its conversation first, and one that is missing or taken ends it before it
    /// did anything.
    fn keep(&mut self, home: Option<&Path>, earlier: Option<&String>, run: u64) -> Fallible<()> {
        let Some(home) = home else {
            return Ok(());
        };
        let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let new = || format!("{:08x}-0000-4000-8000-{:012x}", id(), now % (1 << 48));
        let name = earlier.cloned().unwrap_or_else(new);
        let file = fs::OpenOptions::new()
            .read(true)
            .append(true)
            .create_new(earlier.is_none())
            .open(home.join(&name))
            .map_err(|_| "no conversation found")?;
        file.try_lock()
            .map_err(|_| "the conversation already has an active writer")?;
        (self.kept, self.goes_on) = (Some(file), earlier.is_some());
        self.remember(&format!("run {run}"))?;
        Ok(tell("conversation", &name)?)
    }

    fn remember(&mut self, text: &str) -> io::Result<()> {
        match &mut self.kept {
            Some(kept) => writeln!(kept, "{text}"),
            None => Ok(()),
        }
    }

    fn recall(&mut self) -> io::Result<String> {
        let mut all = String::new();
        if let Some(kept) = &mut self.kept {
            kept.rewind()?;
            kept.read_to_string(&mut all)?;
        }
        Ok(all.lines().collect::<Vec<_>>().join(", "))
    }

    /// Returns an exit code when the script is over.
    fn act(&mut self, step: &str) -> Fallible<Option<u8>> {
        let (word, rest) = step.split_once(' ').unwrap_or((step, ""));
        let (first, text) = rest.split_once(' ').unwrap_or((rest, ""));
        match word {
            "if" | "unless" => {
                if has(&self.answer, first) == (word == "if") {
                    return self.act(text);
                }
            }
            "wish" => {
                if self.wish.as_ref().is_some_and(|wish| wish.kind() == first) {
                    return self.act(text);
                }
            }
            "about" | "unless-about" => {
                if (self.wish.as_ref())
                    .is_some_and(|wish| has_one(&wish.text, first) == (word == "about"))
                {
                    return self.act(text);
                }
            }
            "among" => {
                let (words, step) = text.split_once(' ').unwrap_or((text, ""));
                if let Some(one) = among(&self.answer, first, words) {
                    self.answer = one;
                    return self.act(step);
                }
            }
            "from-here" => {}
            "say" => tell("said", rest)?,
            "call" => self.call(first, text)?,
            "write" => {
                make_room(first)?;
                fs::write(first, format!("{text}\n"))?;
                tell("edited", first)?;
            }
            "append" => {
                let mut file = fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(first)?;
                writeln!(file, "{text}")?;
                tell("edited", first)?;
            }
            "remove" => {
                fs::remove_file(first)?;
                tell("edited", first)?;
            }
            "bring" => {
                make_room(text)?;
                fs::copy(self.beside.join(first), text)?;
                tell("edited", text)?;
            }
            "apply" => self.apply_in(Path::new("."), &rest.split(' ').collect::<Vec<_>>())?,
            "run" => {
                let done = program(rest).output()?;
                let code = done.status.code().unwrap_or(-1);
                tell("ran", &format!("{rest}\nEnded with code {code}"))?;
            }
            "repeat" => {
                for line in fs::read_to_string(text)?.lines() {
                    let mut event = event("repeats", line);
                    event["tool"] = first.into();
                    println!("{event}");
                }
            }
            "leave" => {
                program(rest).spawn()?;
                tell("ran", &format!("{rest} (left running)"))?;
            }
            "wait" => thread::sleep(Duration::from_secs_f64(first.parse()?)),
            "flood" => {
                let mut out = io::stdout().lock();
                let (lines, letters) = rest.split_once(' ').unwrap_or((rest, "0"));
                let letters = letters.parse()?;
                for n in 0..lines.parse::<u64>()? {
                    let line = format!("{:.<letters$}", format!("Line {n} of a flood"));
                    writeln!(out, "{}", event("said", &line))?;
                }
            }
            "garbage" => {
                let bytes: Vec<u8> = (0..first.parse::<usize>()?)
                    .map(|n| [0xff, 0x00, 0x1b, 0x80][n % 4])
                    .collect();
                io::stdout().write_all(&bytes)?;
                io::stdout().flush()?;
            }
            "ignore-signals" => {
                for signal in [SIGTERM, SIGINT, SIGHUP] {
                    signal_hook::flag::register(signal, Arc::new(AtomicBool::new(false)))?;
                }
                tell("said", "Signals are ignored now")?;
            }
            "remember" => self.remember(rest)?,
            "recall" => {
                let all = self.recall()?;
                tell("said", &format!("I remember: {all}"))?;
            }
            "hear" | "refuse" => {
                let mut line = String::new();
                if io::stdin().lock().read_line(&mut line)? == 0 {
                    return Err("nobody says anything any more".into());
                }
                let said: Value = serde_json::from_str(&line)?;
                let id = said["id"].as_str().ok_or("words without an ID")?;
                if word == "hear" {
                    tell(
                        "said",
                        &format!("I hear: {}", said["text"].as_str().unwrap_or("")),
                    )?;
                    tell("heard", id)?;
                } else {
                    let mut event = event("refused", id);
                    event["why"] = rest.into();
                    println!("{event}");
                }
            }
            "shorten" => tell("shortened", "")?,
            "resumed" => {
                if self.goes_on {
                    return self.act(rest);
                }
            }
            "alone" => {
                if self.is_alone {
                    return self.act(rest);
                }
            }
            "crash" => return Ok(Some(first.parse()?)),
            "limit" => {
                let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
                let resets = first.parse::<u64>().map(|after| (now + after).to_string());
                tell("limit", &resets.unwrap_or_default())?;
                return Ok(Some(1));
            }
            "hang" => loop {
                thread::sleep(Duration::from_secs(3600));
            },
            "finish" => {
                tell("finished", "")?;
                return Ok(Some(0));
            }
            other => return Err(format!("unknown step: {other}").into()),
        }
        Ok(None)
    }

    /// Whoever stops a worker and lets the next one go on does not know how far it came. So this looks
    /// which of the patches are in.
    fn apply_in(&self, folder: &Path, names: &[&str]) -> Fallible<()> {
        let patches: Vec<_> = (names.iter())
            .map(|name| self.beside.join(format!("{name}.patch")))
            .collect();
        let git = |args: &[&str], patch: &Path| {
            let mut git = Command::new("git");
            git.current_dir(folder).stdin(Stdio::null());
            git.arg("apply").args(args).arg(patch);
            git.output()
        };
        let mut left = patches.len();
        while left > 0 {
            let back = git(&["--check", "--reverse"], &patches[left - 1])?;
            if back.status.success() {
                break;
            }
            left -= 1;
        }
        for patch in &patches[left..] {
            let done = git(&[], patch)?;
            if !done.status.success() {
                return Err(String::from_utf8_lossy(&done.stderr).into());
            }
            for line in fs::read_to_string(patch)?.lines() {
                if let Some(file) = line.strip_prefix("+++ b/") {
                    tell("edited", file)?;
                }
            }
        }
        Ok(())
    }

    fn call(&mut self, tool: &str, input: &str) -> Fallible<()> {
        let mut input: Value = serde_json::from_str(if input.is_empty() { "{}" } else { input })?;
        if let Some(wish) = &self.wish {
            wish.fill_in(&mut input);
        }
        fill_in(&mut input, &self.answer);
        if tool == "write_design"
            && let Some(Value::String(text)) = input.get_mut("text")
        {
            fill_design(text, &self.answer);
        }
        if self.connection.is_none() {
            self.connection = Some(Connection::open(self.mcp)?);
        }
        if take(&mut self.skips_brief) {
            // Whatever goes wrong with it, the call of the script meets it too and says so.
            let _ = self.ask("get_brief", &json!({}));
        }
        let result = self.ask(tool, &input)?;
        let text = result["content"][0]["text"].as_str().unwrap_or("");
        self.answer = match &result["structuredContent"] {
            _ if result["isError"] == true => json!({ "refused": text }),
            // Orchard adds a sentence for the model after the answer.
            Value::Null => {
                let mut values = serde_json::Deserializer::from_str(text).into_iter();
                values.next().and_then(Result::ok).unwrap_or(Value::Null)
            }
            answer => answer.clone(),
        };
        if tool == "take_messages" {
            self.wish = Wish::first(&self.answer);
        }
        if tool == "reply_to_owner" && result["isError"] != true {
            self.wish = None;
        }
        let kind = match result["isError"] == true {
            true => "problem",
            false => "orchard",
        };
        Ok(tell(kind, &format!("orchard {tool}: {text}"))?)
    }

    fn ask(&mut self, tool: &str, input: &Value) -> Fallible<Value> {
        let connection = self.connection.as_mut().ok_or("no connection")?;
        let mut params = json!({ "name": tool, "arguments": input });
        if let Some(session) = self.session {
            params["_meta"] = json!({ "sessionId": session });
        }
        connection.ask("tools/call", &params)
    }
}

/// What the owner wrote to a Lead and nobody answered.
struct Wish {
    n: Value,
    text: String,
    /// The ID of the thread that came with it.
    thread: Value,
}

impl Wish {
    /// The oldest one, because the answer to a later one settles it too.
    fn first(answer: &Value) -> Option<Self> {
        let lines = answer["conversation"].as_array()?;
        let one = lines.iter().find(|line| line["state"] == "with_lead")?;
        Some(Self {
            n: one["n"].clone(),
            text: one["text"].as_str()?.trim().into(),
            thread: one["thread"]["threadId"].clone(),
        })
    }

    fn kind(&self) -> &'static str {
        if !self.thread.is_null() {
            "handed"
        } else if self.text.ends_with('?') {
            "question"
        } else if self.text.split_whitespace().count() < 4 {
            "short"
        } else {
            "clear"
        }
    }

    fn fill_in(&self, value: &mut Value) {
        match value {
            Value::String(text) => match &**text {
                "$wish:n" => *value = self.n.clone(),
                "$wish:thread" => *value = self.thread.clone(),
                _ => {
                    let title = self.text.lines().next().unwrap_or("");
                    let title = cut(title.trim_end_matches('.'), 80);
                    // First the title, or a wish could write one.
                    *text = (text
                        .split("{wish}")
                        .map(|part| part.replace("{title}", &title)))
                    .collect::<Vec<_>>()
                    .join(&cut(&self.text, 1000));
                }
            },
            Value::Object(map) => map.values_mut().for_each(|v| self.fill_in(v)),
            Value::Array(list) => list.iter_mut().for_each(|v| self.fill_in(v)),
            _ => {}
        }
    }
}

fn cut(text: &str, most: usize) -> String {
    match text.char_indices().nth(most) {
        Some((end, _)) => format!("{}…", text[..end].trim_end()),
        None => text.into(),
    }
}

fn program(line: &str) -> Command {
    let mut words = line.split_whitespace();
    let mut command = Command::new(words.next().unwrap_or(""));
    command.args(words).stdin(Stdio::null());
    command
}

fn event(kind: &str, text: &str) -> Value {
    json!({ "kind": kind, "text": text })
}

fn tell(kind: &str, text: &str) -> io::Result<()> {
    writeln!(io::stdout(), "{}", event(kind, text))
}

fn collect(name: &str, value: &Value, found: &mut Vec<Value>) {
    match value {
        Value::Object(map) => {
            found.extend(map.get(name).cloned());
            map.values().for_each(|v| collect(name, v, found));
        }
        Value::Array(list) => list.iter().for_each(|v| collect(name, v, found)),
        _ => {}
    }
}

/// Only of what has this text itself, because the same name can mean something else elsewhere.
fn collect_beside(name: &str, text: &str, value: &Value, found: &mut Vec<Value>) {
    match value {
        Value::Object(map) => {
            if map.values().any(|value| value == text) {
                found.extend(map.get(name).cloned());
            }
            map.values()
                .for_each(|v| collect_beside(name, text, v, found));
        }
        Value::Array(list) => (list.iter()).for_each(|v| collect_beside(name, text, v, found)),
        _ => {}
    }
}

/// Whole words, whatever their capitals.
fn has_one(text: &str, words: &str) -> bool {
    let letter = |c: char| c.is_alphanumeric() || c == '-';
    (text.split(|c| !letter(c))).any(|word| words.split('|').any(|one| one == word.to_lowercase()))
}

/// The first entry with one of these words, in the named field or anywhere in the entry.
fn among(answer: &Value, list: &str, words: &str) -> Option<Value> {
    fn says(value: &Value, words: &str) -> bool {
        match value {
            Value::Object(map) => map.values().any(|value| says(value, words)),
            Value::Array(list) => list.iter().any(|value| says(value, words)),
            Value::String(text) => has_one(text, words),
            _ => false,
        }
    }
    let mut lists = Vec::new();
    collect(list, answer, &mut lists);
    let mut entries = lists.iter().filter_map(Value::as_array).flatten();
    match words.split_once(':') {
        Some((field, words)) => {
            entries.find(|one| one.get(field).is_some_and(|value| says(value, words)))
        }
        None => entries.find(|one| says(one, words)),
    }
    .cloned()
}

/// An empty list is nothing.
fn has(value: &Value, word: &str) -> bool {
    match value {
        Value::Object(map) => {
            let there = |value: &Value| value.as_array().is_none_or(|list| !list.is_empty());
            (map.iter()).any(|(name, value)| (name == word && there(value)) || has(value, word))
        }
        Value::Array(list) => list.iter().any(|value| has(value, word)),
        Value::String(text) => text == word,
        _ => false,
    }
}

fn fill_design(text: &mut String, brief: &Value) {
    let decision = brief["takenUp"]
        .as_array()
        .into_iter()
        .flatten()
        .rev()
        .find(|one| one["kind"] == "decision")
        .and_then(|one| one["text"].as_str())
        .and_then(|words| words.split_once("\n\n"))
        .map_or("", |(_, answer)| {
            answer.strip_prefix("None of these\n\n").unwrap_or(answer)
        });
    let goal = brief["task"]["outcome"].as_str().unwrap_or_default();
    *text = text
        .split("{answer}")
        .map(|part| part.replace("{outcome}", goal))
        .collect::<Vec<_>>()
        .join(decision);
}

fn fill_in(value: &mut Value, answer: &Value) {
    match value {
        Value::String(text) => {
            let Some(name) = text.strip_prefix('$') else {
                return;
            };
            let mut found = Vec::new();
            if name == "ids" {
                collect("id", answer, &mut found);
                *value = Value::Array(found);
            } else if let Some(name) = name.strip_prefix("last:") {
                match name.split_once('@') {
                    Some((name, beside)) => collect_beside(name, beside, answer, &mut found),
                    None => collect(name, answer, &mut found),
                }
                *value = found.pop().unwrap_or_default();
            } else {
                collect(name, answer, &mut found);
                *value = found.into_iter().next().unwrap_or_default();
            }
        }
        Value::Object(map) => map.values_mut().for_each(|v| fill_in(v, answer)),
        Value::Array(list) => list.iter_mut().for_each(|v| fill_in(v, answer)),
        _ => {}
    }
}

/// The client side of MCP over stdin and stdout.
struct Connection {
    to: ChildStdin,
    from: BufReader<ChildStdout>,
    next: u64,
}

impl Connection {
    fn open(command: &[String]) -> Fallible<Self> {
        let (program, args) = command.split_first().ok_or("--mcp is missing")?;
        let mut child = Command::new(program)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let mut connection = Self {
            to: child.stdin.take().ok_or("no input")?,
            from: BufReader::new(child.stdout.take().ok_or("no output")?),
            next: 1,
        };
        let hello = json!({
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": { "name": "orchard-stand-in", "version": env!("CARGO_PKG_VERSION") },
        });
        connection.ask("initialize", &hello)?;
        connection.send(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))?;
        let tools = connection.ask("tools/list", &json!({}))?;
        let names: Vec<&str> = tools["tools"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|t| t["name"].as_str())
            .collect();
        tell(
            "orchard",
            &format!("Connected. Tools: {}", names.join(", ")),
        )?;
        Ok(connection)
    }

    fn send(&mut self, message: &Value) -> io::Result<()> {
        writeln!(self.to, "{message}")?;
        self.to.flush()
    }

    fn ask(&mut self, method: &str, params: &Value) -> Fallible<Value> {
        let id = self.next;
        self.next += 1;
        self.send(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))?;
        loop {
            let mut line = String::new();
            if self.from.read_line(&mut line)? == 0 {
                return Err(format!("the connection to Orchard ended during {method}").into());
            }
            let answer: Value = serde_json::from_str(&line)?;
            // Anything else is a notification, which this client has no use for.
            if answer["id"] == id {
                return match answer.get("error") {
                    Some(error) => Err(format!("{method}: {error}").into()),
                    None => Ok(answer["result"].clone()),
                };
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_word_is_a_name_with_something_in_it_or_a_text() {
        let answer =
            json!({ "questions": [], "news": [{ "n": 3, "kind": "decision" }, { "n": 5 }] });
        for (word, there) in [
            ("news", true),
            ("decision", true),
            ("questions", false),
            ("lead", false),
        ] {
            assert_eq!(has(&answer, word), there, "{word}");
        }
        let mut given = json!({ "answers": "$last:n", "first": "$n", "none": "$last:lead" });
        fill_in(&mut given, &answer);
        assert_eq!(given, json!({ "answers": 5, "first": 3, "none": null }));
    }

    #[test]
    fn a_design_uses_the_last_decision_without_expanding_the_owners_words() {
        let brief = json!({"task":{"outcome":"Show {answer}"}, "takenUp":[
            {"kind":"decision", "text":"Who?\n\nA first visit"},
            {"kind":"decision", "text":"When?\n\nNone of these\n\nAt {outcome}."},
            {"kind":"note", "text":"Another thing"}
        ]});
        let mut text = "{outcome}: {answer}".to_owned();
        fill_design(&mut text, &brief);
        assert_eq!(text, "Show {answer}: At {outcome}.");
    }

    #[test]
    fn the_oldest_wish_that_waits_goes_into_a_call() {
        let waits = |text: &str| json!({ "n": 2, "state": "with_lead", "text": text });
        let answer = |text: &str| {
            json!({ "conversation": [
                { "n": 1, "state": "answered", "text": "Old" }, waits(text),
                { "n": 3, "state": "with_lead", "text": "Later" },
            ] })
        };
        for (text, kind) in [
            ("What is missing?", "question"),
            ("Louder bells", "short"),
            ("Make the bells louder.", "clear"),
        ] {
            assert_eq!(Wish::first(&answer(text)).unwrap().kind(), kind, "{text}");
        }
        let mut handed = waits("Make the bells louder.");
        handed["thread"] = json!({ "threadId": "h1" });
        let handed = Wish::first(&json!({ "conversation": [handed] })).unwrap();
        assert_eq!(handed.kind(), "handed");
        assert!(Wish::first(&json!({ "conversation": [] })).is_none());

        let says = "Make the bells {title}.\nPlease.";
        let wish = Wish::first(&answer(says)).unwrap();
        let mut given = json!({ "message": "$wish:n", "title": "{title}", "why": ["So: {wish}"] });
        wish.fill_in(&mut given);
        let expected = json!({
            "message": 2, "title": "Make the bells {title}", "why": [format!("So: {says}")],
        });
        assert_eq!(given, expected);
        assert_eq!(cut("äöü", 2), "äö…");
    }

    #[test]
    fn the_lead_picks_the_question_by_its_own_words() {
        let answer = json!({"questions": [
            {"id": "fee", "kind": "decision", "goal": "Choose a fee", "design": {"text": "Acceptance cases"}},
            {"id": "case", "kind": "decision", "goal": "Choose the first acceptance case", "brief": {"text": "Address and ledger"}}
        ]});
        let pick = |words| among(&answer, "questions", words).map(|one| one["id"].clone());
        assert_eq!(pick("goal:acceptance"), Some(json!("case")));
        assert_eq!(pick("kind:decision"), Some(json!("fee")));
        assert_eq!(pick("ask:address|ledger"), None);
    }

    #[test]
    fn a_step_is_only_for_what_has_its_words() {
        let answer = json!({
            "conversation": [{ "n": 7, "text": "Which card?" }],
            "questions": [{ "id": "a", "ask": "Which hour?" }, { "id": "b", "ask": "Which Card?" }],
        });
        assert_eq!(
            among(&answer, "questions", "refund|card").unwrap()["id"],
            "b"
        );
        assert_eq!(among(&answer, "questions", "car"), None);
        assert!(has_one("What about no-shows?", "late|no-shows"));
        assert!(!has_one("What comes later?", "late"));
    }

    /// As a worker that was stopped anywhere leaves it to the next one.
    #[test]
    fn a_chain_of_patches_goes_on_where_it_stopped() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("file");
        let patch = |name: &str, from: &str, to: &str| {
            let text = format!("--- a/file\n+++ b/file\n@@ -1 +1 @@\n-{from}\n+{to}\n");
            fs::write(folder.path().join(name), text).unwrap();
        };
        patch("one.patch", "old", "new");
        patch("two.patch", "new", "newer");
        let actor = Actor {
            beside: folder.path(),
            mcp: &[],
            session: None,
            connection: None,
            answer: Value::Null,
            wish: None,
            skips_brief: false,
            kept: None,
            goes_on: false,
            is_alone: false,
        };
        for before in ["old", "new", "newer"] {
            fs::write(&file, format!("{before}\n")).unwrap();
            actor.apply_in(folder.path(), &["one", "two"]).unwrap();
            assert_eq!(fs::read_to_string(&file).unwrap(), "newer\n", "{before}");
        }
        fs::write(&file, "theirs\n").unwrap();
        assert!(actor.apply_in(folder.path(), &["one", "two"]).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "theirs\n");
    }

    /// The owner can write between the last look for messages and the end, and then Orchard says no.
    #[test]
    fn a_lead_or_a_thread_of_the_demo_goes_on_when_it_may_not_finish_yet() {
        let refuses_once = r#"
            while read -r line; do
              case $line in
                *'"id":'*) n=$((n + 1)) ;;
                *) continue ;;
              esac
              is_error=false
              case $line in
                *'"name":"finish"'*)
                  test -e "$0" || is_error=true
                  echo finish >> "$0" ;;
              esac
              echo '{"id":'$n',"result":{"isError":'$is_error',"content":[{"text":"{}"}]}}'
            done"#;
        for script in ["lead", "thread"] {
            let folder = tempfile::tempdir().unwrap();
            let log = folder.path().join("log");
            let script = format!(
                "{}/../host/demo/agents/{script}.txt",
                env!("CARGO_MANIFEST_DIR")
            );
            let log_path = log.to_str().unwrap();
            let args = [
                "--script",
                &script,
                "--mcp",
                "sh",
                "-c",
                refuses_once,
                log_path,
            ];
            assert_eq!(follow(&args.map(String::from)).unwrap(), 0, "{script}");
            let calls = fs::read_to_string(&log).unwrap();
            assert_eq!(calls, "finish\nfinish\n", "{script}");
        }
    }

    #[test]
    fn the_last_number_beside_a_text_is_no_number_of_something_else() {
        // The owner wrote the second one while the first was being answered. Then there was news.
        let answer = json!({
            "conversation": [
                { "n": 1, "state": "answered" }, { "n": 2, "state": "with_lead" }, { "n": 3 },
            ],
            "news": [{ "n": 40 }],
        });
        let mut given = json!({ "answers": "$last:n@with_lead", "none": "$last:n@waits" });
        fill_in(&mut given, &answer);
        assert_eq!(given, json!({ "answers": 2, "none": null }));
    }
}
