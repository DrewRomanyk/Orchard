// Guards data, rights: words reach only the program at work, and nobody says that it got what it did not get
//! The owner's words on their way into a tool that works.

use orchard_runner::{Became, LogLine, OwnerWords, Reader, Steered};

use super::*;

/// Passes on everything as a line of its own. The tool repeats what it got.
#[derive(Default)]
struct Passes {
    says: Vec<u8>,
    /// After so many the tool may end.
    most: usize,
    steered: Vec<Steered>,
    got: usize,
}

impl Reader for Passes {
    fn line(&mut self, _: Stream, line: &[u8]) -> Vec<LogLine> {
        let line = String::from_utf8_lossy(line);
        if let Some(id) = line.strip_prefix("got ") {
            self.got += 1;
            self.steered.push(Steered {
                id: id.into(),
                became: Became::Got,
            });
        }
        vec![LogLine::new(LineKind::Said, &*line)]
    }

    fn steer(&mut self, words: OwnerWords) {
        self.says
            .extend(format!("{} {}\n", words.id, words.text).bytes());
    }

    fn says(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.says)
    }

    fn has_said_all(&self) -> bool {
        self.got >= self.most
    }

    fn steered(&mut self) -> Vec<Steered> {
        std::mem::take(&mut self.steered)
    }

    fn end(&mut self, exit: Exit) -> Ending {
        match exit.code {
            Some(0) => Ending::Finished,
            _ => Ending::Stopped,
        }
    }
}

fn pipe(stage: &Stage) -> PathBuf {
    let path = stage.path("words");
    let mut made = Command::new("mkfifo");
    made.args(["-m", "600"]).arg(&path);
    assert!(made.status().unwrap().success());
    path
}

fn shell(stage: &Stage, script: &str) -> Launch {
    Launch {
        program: "/bin/sh".into(),
        args: ["-c", script].map(Into::into).into(),
        env: vec![("PATH".into(), "/usr/bin:/bin".into())],
        folder: stage.path(""),
        stdin: Some(pipe(stage)),
        talks: true,
    }
}

fn starts(stage: &Stage, script: &str, most: usize) -> (Run, Receiver<Event>) {
    let launch = shell(stage, script);
    let waiting = Waiting::start(&guard(), &stage.path("guard")).unwrap();
    let reader = Passes {
        most,
        ..Passes::default()
    };
    waiting.go(&launch, Box::new(reader)).unwrap()
}

fn words(id: &str, text: &str) -> OwnerWords {
    OwnerWords {
        id: id.into(),
        text: text.into(),
    }
}

/// Everything up to the end: what became of the words, and how it ended.
fn all(events: &Receiver<Event>) -> (Vec<Steered>, Vec<String>, Ended) {
    let (mut steered, mut lines) = (Vec::new(), Vec::new());
    let mut warned = false;
    loop {
        match events.recv_timeout(20 * SECOND).expect("No ending arrived") {
            Event::Steered(one) => steered.push(one),
            Event::Line(line) if line.kind == LineKind::Said => lines.push(line.text),
            Event::Line(line) => {
                assert!(
                    cfg!(target_os = "macos") && !warned,
                    "Unexpected line: {line:?}"
                );
                assert_eq!(
                    line,
                    LogLine::new(
                        LineKind::Problem,
                        "Orchard could not look which programs work in this run's folder."
                    )
                );
                warned = true;
            }
            Event::Ended(ended) => return (steered, lines, ended),
            _ => {}
        }
    }
}

const REPEATS: &str =
    "echo ready; while read -r id text; do echo \"$text\"; echo \"got $id\"; done; echo over";

#[test]
fn words_reach_a_tool_at_work_and_it_ends_by_itself_once_nothing_more_can_come() {
    let stage = Stage::new();
    let (run, events) = starts(&stage, REPEATS, 2);
    until(&events, "ready");
    assert!(run.steer(words("1", "Look at the flag")));
    assert!(run.steer(words("2", "and at the bell")));
    let (steered, lines, ended) = all(&events);
    let got = |id: &str| Steered {
        id: id.into(),
        became: Became::Got,
    };
    assert_eq!(steered, [got("1"), got("2")]);
    assert_eq!(
        lines,
        [
            "Look at the flag",
            "got 1",
            "and at the bell",
            "got 2",
            "over"
        ]
    );
    assert_eq!(ended.ending, Ending::Finished);
    assert!(!run.steer(words("3", "Too late")), "Nobody passes it on");
}

#[test]
fn nobody_says_that_an_agent_got_words_if_its_tool_died_before_it_said_so() {
    let stage = Stage::new();
    let script = "echo ready; read -r id text; echo \"read $id\"; kill -9 $$";
    let (run, events) = starts(&stage, script, 1);
    until(&events, "ready");
    assert!(run.steer(words("1", "Look at the flag")));
    let (steered, lines, ended) = all(&events);
    assert_eq!(steered, []);
    assert_eq!(lines, ["read 1"]);
    assert!(ended.stopped.confirmed);
}

#[test]
fn a_tool_that_reads_nothing_holds_up_neither_its_output_nor_its_end() {
    let stage = Stage::new();
    let (run, events) = starts(
        &stage,
        "echo ready; while :; do echo on; sleep 0.1; done",
        1,
    );
    until(&events, "ready");
    // More than any pipe holds.
    assert!(run.steer(words("1", &"word ".repeat(400_000))));
    until(&events, "on");
    until(&events, "on");
    let began = Instant::now();
    assert!(run.stop(SECOND).confirmed);
    assert!(began.elapsed() < 10 * SECOND);
    assert!(!run.steer(words("2", "Too late")));
    assert_eq!(all(&events).0, []);
}

/// The Host can die between its go and the moment in which the guard opens the pipe.
#[test]
fn a_tool_finds_the_end_of_its_input_if_nobody_can_say_anything() {
    let stage = Stage::new();
    let launch = shell(&stage, "read -r line || echo nothing");
    let guard = guard();
    let mut child = Command::new(guard.program)
        .arg(stage.path("guard"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let mut line = serde_json::to_vec(&launch).unwrap();
    line.push(b'\n');
    stdin.write_all(&line).unwrap();
    let (said, says) = std::sync::mpsc::channel();
    let mut out = BufReader::new(child.stdout.take().unwrap());
    std::thread::spawn(move || {
        let mut line = String::new();
        out.read_line(&mut line).unwrap();
        let _ = said.send(line);
    });
    let heard = says.recv_timeout(10 * SECOND);
    drop(stdin);
    let _ = child.wait();
    assert_eq!(heard.as_deref(), Ok("nothing\n"));
}

#[test]
fn a_tool_that_talks_never_starts_without_a_pipe() {
    let stage = Stage::new();
    let mut launch = shell(&stage, "echo started");
    let file = stage.path("file");
    fs::write(&file, "words").unwrap();
    launch.stdin = Some(file);
    let waiting = Waiting::start(&guard(), &stage.path("guard")).unwrap();
    assert!(waiting.go(&launch, Box::new(Passes::default())).is_err());
}
