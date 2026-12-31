// Guards tap, data: nothing is lost or doubled wherever the Host dies
// Runs with: data
// In Orchard: no, A local port, and to start a sandbox for a project's checks, and `ps`
//! The Host dies with SIGKILL wherever its database, git and an agent's process can disagree.
//! After each restart the owner repeats the same tap and goes on until the phase is accepted.
//! Then every message, edit, action and process is accounted for.

mod program;

use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread::sleep,
    time::{Duration, Instant},
};

use program::*;
use serde_json::{Value, json};

const SOON: Duration = Duration::from_millis(40);
const LONG: Duration = Duration::from_secs(60);

/// Notes outside what it is about to do, writes a file that only this edit makes, then notes that it
/// did. A Host that dies takes its agent along between any two of these. One that is told to be cut
/// short there says that it got so far and waits for it.
const EDIT: &str = r#"set -e
cut() { [ "$3" != "$1" ] || { : > "$2.cut"; exec tail -f "$0"; }; }
echo "begins $1" >> "$2"
cut before "$2" "$3"
echo "$1" >> "$1.edit"
cut after "$2" "$3"
echo "$1" >> "$2"
"#;

const LEAD: &str = r#"
call get_brief {}
call take_messages {}
write notes.md New cases live beside the code.
call answer_question {"requestId": "$id", "version": 1, "note": "The clock of the phone.", "basis": "Approved design, publication 1, Scope"}
call finish {"note": "Settled the clock"}
finish
"#;

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    /// The owner decides.
    Decision,
    /// The Lead may settle it.
    Routine,
}

/// What a git held that ended with its Host.
enum Held {
    /// The name for what the first worker had not saved.
    Aside,
    /// The settings of the project's copy, which every start of the Host writes.
    Settings,
}

/// One owner with one task, over as many lives of the Host as it takes.
struct Story {
    place: Place,
    host: Option<Orchard>,
    kind: Kind,
    /// Stops the first run instead of letting it ask.
    stops: bool,
    /// Git refuses to set the first worker's edits aside.
    locked: bool,
    /// A git of the first Host was at work when that died.
    held: Option<Held>,
    /// The Host dies while its first worker is "before" or "after" the writing of its open edit.
    cut: Option<&'static str>,
    task: String,
    lives: usize,
    starts: usize,
    /// When each of the next Hosts dies: so many points after its start, and so many ms later.
    deaths: VecDeque<(u64, u64)>,
    born: Instant,
}

impl Story {
    fn new(kind: Kind, point: Option<&str>) -> Self {
        let place = Place::new();
        fs::write(place.path("edit.sh"), EDIT).unwrap();
        place.script("lead", LEAD);
        // Setting up is not part of the story, so nothing dies yet.
        let host = Orchard::start(&place);
        let project = host.add_project(&place);
        if kind == Kind::Routine {
            host.add_lead(&project);
        }
        let task = json!({
            "title": "Quiet hours", "outcome": "At night nothing rings.",
            "workflow": SMALL_CHANGE, "fingerprint": host.fingerprint(SMALL_CHANGE),
            "design": DESIGN,
        });
        let task = host.tap(&format!("/api/projects/{project}/tasks"), &task);
        host.stop();
        let host = match point {
            Some(_) => Orchard::start_and_die_at(&place, point),
            None => Self::start(&place),
        };
        Self {
            place,
            host: Some(host),
            kind,
            stops: false,
            locked: false,
            held: None,
            cut: None,
            task: text(&task["id"]).into(),
            lives: 1,
            starts: 0,
            deaths: VecDeque::new(),
            born: Instant::now(),
        }
    }

    /// It lives until [`Self::let_it_die`].
    fn start(place: &Place) -> Orchard {
        let file = place.path("die-soon");
        let _ = fs::remove_file(&file);
        Orchard::start_as(place, Some(("ORCHARD_DIE_SOON", file.to_str().unwrap())))
    }

    /// If there is one more death to come.
    fn let_it_die(&mut self) {
        if let Some((points, wait)) = self.deaths.pop_front() {
            let (new, file) = (self.place.path("die-new"), self.place.path("die-soon"));
            fs::write(&new, format!("{points} {wait}")).unwrap();
            fs::rename(new, file).unwrap();
        }
    }

    fn host(&self) -> &Orchard {
        self.host.as_ref().unwrap()
    }

    /// The Host is dead. Nothing of it may outlive the next start, which begins no worker
    /// itself. A question that waited may start its Lead.
    fn restart(&mut self) {
        self.host.take().unwrap().died();
        if let Some(at) = self.held.take() {
            self.leave_a_lock(at);
        }
        let before = self.place.processes(&[]);
        let host = Self::start(&self.place);
        self.lives += 1;
        self.born = Instant::now();
        let ids: Vec<_> = before.iter().map(|line| pid(line)).collect();
        // The last Host's checks may need a moment. Its agents are gone before anyone can ask.
        let now = self.place.processes(&[]);
        let agent = |line: &String| line.contains(" stand-in ") && ids.contains(&pid(line));
        let left: Vec<_> = now.into_iter().filter(agent).collect();
        assert_eq!(left, Vec::<String>::new(), "an agent outlived its Host");
        let deadline = Instant::now() + LONG;
        while let Some(line) = (self.place.processes(&[]).iter()).find(|l| ids.contains(&pid(l))) {
            assert!(Instant::now() < deadline, "still running: {line}");
            sleep(SOON);
        }
        let task = host.task(&self.task);
        let implement = phase(&task, "Implement");
        assert_ne!(implement["status"], "working", "{implement:#}");
        if let (Some(branch), Some(save)) = (
            implement["branch"].as_str(),
            implement["save"]["commit"].as_str(),
        ) {
            assert_eq!(git(&self.copy(), &["rev-parse", branch]), save);
        }
        if implement["status"] == "done" {
            // Nobody has to tap again for accepted work to arrive.
            self.until_given(text(&implement["branch"]));
        }
        self.host = Some(host);
        self.let_it_die();
    }

    fn until_given(&self, branch: &str) {
        let deadline = Instant::now() + LONG;
        while !self.is_given(branch) {
            assert!(Instant::now() < deadline, "{branch} never came");
            sleep(SOON);
        }
    }

    fn is_given(&self, branch: &str) -> bool {
        !self.place.git(&["branch", "--list", branch]).is_empty()
    }

    /// Repeats the same request until a Host answers, and only a yes is an answer.
    fn tap(&mut self, path: &str, body: Value) {
        let (status, answer) = self.insist(path, body.clone());
        assert_eq!(status, 200, "POST {path} {body}: {answer}");
    }

    /// The same for a question, which may go from a dead Lead to the owner at that moment.
    fn answer(&mut self, path: &str, body: Value) {
        let (status, answer) = self.insist(path, body.clone());
        assert!([200, 409].contains(&status), "POST {path} {body}: {answer}");
    }

    fn insist(&mut self, path: &str, mut body: Value) -> (u16, Value) {
        body["requestId"] = new_id().into();
        loop {
            match self.host().try_tap(path, &body) {
                Some(answer) => return answer,
                None => self.restart(),
            }
        }
    }

    fn get(&mut self, path: &str) -> Value {
        loop {
            match self.host().try_get(path) {
                Some((200, answer)) => return answer,
                Some((status, answer)) => panic!("GET {path}: {status} {answer}"),
                None => self.restart(),
            }
        }
    }

    fn task(&mut self) -> Value {
        self.get(&format!("/api/tasks/{}", self.task))
    }

    /// What the next worker does. It asks first, and finishes once it has an answer.
    fn write_script(&self, task: &Value, generation: i64) {
        let edit = |name: &str| {
            let (script, ledger) = (self.place.path("edit.sh"), self.place.path("ledger"));
            let cut = self.cut.filter(|_| generation == 1 && name == "open");
            format!(
                "run sh {} g{generation}-{name} {} {}\n",
                script.display(),
                ledger.display(),
                cut.unwrap_or("never")
            )
        };
        let mut steps = String::from("call get_brief {}\ncall take_messages {}\n");
        steps += &edit("saved");
        steps += "call save_progress {\"note\": \"Part one\", \"handled\": \"$ids\"}\n";
        steps += &format!("leave tail -f {}\n", self.place.path("edit.sh").display());
        steps += &edit("open");
        let asked = !task["requests"].as_array().unwrap().is_empty();
        if self.stops && generation == 1 {
            steps += "hang\n";
        } else if asked || self.stops {
            steps += "call finish_phase {\"summary\": \"Quiet\", \"gaps\": []}\n";
        } else {
            let ask = json!({
                "kind": if self.kind == Kind::Routine { "clarification" } else { "decision" },
                "goal": "Know when night is", "situation": "People travel.",
                "ask": "Which clock counts?", "blocking": true, "safeDefault": "Neither.",
                "recommendation": "The phone's",
                "subjectRevision": "publication-1",
                "designRef": { "artifactRef": "scope", "revision": "publication-1" },
                "options": [
                    { "label": "The phone's", "consequence": "It follows them." },
                    { "label": "The one at home", "consequence": "It stays." },
                ],
            });
            steps += &format!("call request_help {ask}\n");
        }
        steps += &edit("late");
        steps += "finish\n";
        self.place.script("implement", &steps);
    }

    fn go_on(&mut self) {
        self.born = Instant::now();
        let mut spent = Spent::since(self.born);
        loop {
            let task = self.task();
            let implement = phase(&task, "Implement");
            spent.saw(self.born, implement);
            // Each life of the Host can cost one run. More means that a script is refused.
            if self.born.elapsed() > LONG || self.starts > self.lives + 2 {
                let (lives, starts) = (self.lives, self.starts);
                let log = self.host().log_text(implement);
                panic!("{lives} lives, {starts} starts, {spent}\n{implement:#}\n{log}");
            }
            // Someone's login has nothing to do with the stand-in.
            let settling = implement["handoffBlocked"].is_string();
            let status = text(&implement["status"]).to_owned();
            let ended = |check: &Value| !["waiting", "running"].contains(&text(&check["state"]));
            // Only then the page lets the owner start it. A busy computer can need a moment for it.
            let is_known = implement["baseCommit"].is_string();
            let checked = implement["checks"].as_array().unwrap().iter().all(ended);
            match &*status {
                "blocked" => {
                    let path = format!("/api/tasks/{}/approve", self.task);
                    let body = approval(&task);
                    self.tap(&path, body);
                }
                "ready" | "continue" | "stopped" if !settling && is_known => {
                    if self.locked && status == "ready" {
                        self.lock_aside(implement);
                    }
                    let last = implement["run"]["generation"].as_i64().unwrap_or(0);
                    self.write_script(&task, last + 1);
                    let (path, body) = match &*status {
                        "ready" => start(&task, "Implement"),
                        _ => resume(&task, "Implement"),
                    };
                    self.starts += 1;
                    self.tap(&path, body);
                }
                "working" if self.lives == 1 && self.place.path("ledger.cut").exists() => {
                    self.host().signal("-9");
                    self.restart();
                }
                "working" if self.stops && self.noted("g1-open") && self.starts == 1 => {
                    let path = format!("/api/phases/{}/stop", text(&implement["id"]));
                    let generation = implement["run"]["generation"].clone();
                    self.tap(&path, json!({ "generation": generation }));
                }
                "asks" => {
                    // The Lead starts for it, or Orchard gives it to the owner. Nobody helps with
                    // that, also not after a Host that died in between.
                    let question = open_question(&task).clone();
                    if question["with"] == "owner" {
                        let (path, body) = answer(&task, &question);
                        self.answer(&path, body);
                    } else {
                        sleep(SOON);
                    }
                }
                "result" if checked && !settling => {
                    let (path, body) = decide(&task, "Implement", "accept");
                    self.tap(&path, body);
                }
                // A Host that dies before it gave the work away is noticed at the next look.
                "done" if self.is_given(text(&implement["branch"])) => return,
                _ => sleep(SOON),
            }
        }
    }

    /// Every edit an agent began or made, in order. One that happened twice is here twice.
    fn ledger(&self) -> Vec<String> {
        let ledger = fs::read_to_string(self.place.path("ledger")).unwrap_or_default();
        ledger.lines().map(str::to_owned).collect()
    }

    fn noted(&self, name: &str) -> bool {
        self.ledger().iter().any(|edit| edit == name)
    }

    /// Accounts for everything once the phase is accepted.
    fn assert_whole(&mut self) {
        let task = self.task();
        let implement = phase(&task, "Implement").clone();
        // The last run may still be tidied up.
        self.until_tidy();
        self.assert_each_action_once(&implement);
        self.assert_each_message_once(text(&implement["id"]));
        self.assert_each_edit_once(text(&implement["id"]));
    }

    /// What the owner and the agents did is there as often as they did it.
    fn assert_each_action_once(&self, implement: &Value) {
        let (branch, id) = (text(&implement["branch"]), text(&implement["id"]));
        let commit = text(&implement["result"]["commit"]);
        assert_eq!(self.place.git(&["rev-parse", branch]), commit);

        let count = |what: &str| {
            let rows = self
                .place
                .rows(&format!("SELECT cast(count(*) AS TEXT) FROM {what}"));
            rows[0].parse::<usize>().unwrap()
        };
        let asked = usize::from(!self.stops);
        assert_eq!(count("publications"), 1);
        assert_eq!(count("revisions"), 1);
        assert_eq!(count("requests"), asked);
        assert_eq!(count("answers"), asked);
        assert_eq!(count("results"), 1);
        assert_eq!(count("results WHERE decision='accepted'"), 1);
        assert_eq!(count(&format!("runs WHERE phase='{id}'")), self.starts);
        assert_eq!(count("given WHERE at IS NOT NULL"), 1);
        assert_eq!(count("runs WHERE ended_at IS NULL"), 0);
        let twice = self.place.rows(
            "SELECT phase || generation || note FROM saves GROUP BY phase, generation, note
            HAVING count(*) > 1",
        );
        assert!(twice.is_empty(), "saved twice: {twice:?}");
    }

    /// Each message was made once, and one save says that it was dealt with. Only the results of
    /// the last checks still wait, because no worker came after them.
    fn assert_each_message_once(&mut self, id: &str) {
        let of_phase = format!("deliveries d JOIN events e USING(space,seq) WHERE d.phase='{id}'");
        let messages = |what: &str| {
            let question = format!("SELECT {what} FROM {of_phase} ORDER BY d.id");
            self.place.rows(&question)
        };
        let made = messages("e.kind || ' ' || e.revision || ' ' || e.key");
        assert_eq!(made.len(), distinct(&made), "made twice: {made:#?}");
        let from_people = made.iter().filter(|m| !m.starts_with("check_changed"));
        assert_eq!(from_people.count(), usize::from(!self.stops), "{made:#?}");

        // A check that ended after a newer save says nothing. The accepted commit's all spoke.
        let checks = |accepted: &str| {
            self.place.rows(&format!(
                "SELECT 'check_changed ' || files || ' ' || name FROM checks
                WHERE state IN ('pass','fail'){accepted}"
            ))
        };
        let ended = checks("");
        let of_checks = made.iter().filter(|m| m.starts_with("check_changed"));
        assert!(of_checks.clone().all(|m| ended.contains(m)), "{made:#?}");
        let last = checks(" AND files IN (SELECT files FROM results)");
        assert_eq!(last.len(), 2, "{last:#?}");
        assert!(
            last.iter().all(|m| made.contains(m)),
            "{made:#?}\n{last:#?}"
        );

        let handled = self.place.rows(&format!(
            "SELECT cast(h.value AS TEXT) FROM saves s, json_each('[' || s.handled || ']') h
            WHERE s.phase='{id}' ORDER BY h.value"
        ));
        assert_eq!(
            handled.len(),
            distinct(&handled),
            "handled twice: {handled:?}"
        );
        let states = messages("d.id || ' ' || d.state || ' ' || e.kind");
        let done = states.iter().filter(|m| m.contains(" done "));
        let done = done.map(|m| m.split(' ').next().unwrap().to_owned());
        assert_eq!(done.collect::<Vec<_>>(), handled, "{states:#?}");
        let left = states.iter().filter(|m| !m.contains(" done "));
        let left: Vec<_> = left.filter(|m| !m.ends_with(" check_changed")).collect();
        assert!(left.is_empty(), "{left:#?}");

        if !self.stops {
            let log = self.get(&format!("/api/phases/{id}/log")).to_string();
            let said = match self.kind {
                Kind::Decision => "The phone's",
                Kind::Routine => "The clock of the phone.",
            };
            // An answer of the owner comes after a Lead that died.
            let heard = log.contains(said) || log.contains("The phone's");
            assert!(heard, "{log}");
        }
    }

    /// Every edit happened once, and is in one place: in the result, or where the owner sees it.
    fn assert_each_edit_once(&mut self, id: &str) {
        let ledger = self.ledger();
        assert_eq!(ledger.len(), distinct(&ledger), "made twice: {ledger:?}");
        let (began, made): (Vec<_>, Vec<_>) =
            ledger.iter().partition(|line| line.starts_with("begins "));
        let began: Vec<_> = began.iter().map(|line| &line["begins ".len()..]).collect();
        let is_made = |name: &str| made.iter().any(|edit| *edit == name);
        // An agent makes one edit after the other, so its end can cut only its last one short.
        let run = |name: &str| name.split('-').next().unwrap().to_owned();
        for (nth, name) in began.iter().enumerate() {
            let is_last = began[nth + 1..].iter().all(|later| run(later) != run(name));
            assert!(is_made(name) || is_last, "{name} never ended: {ledger:?}");
        }
        let task = self.task();
        let implement = phase(&task, "Implement").clone();
        let branch = text(&implement["branch"]);
        let files = self.place.git(&["diff", "--name-only", "main", branch]);
        let mut found: Vec<_> = files.lines().filter_map(edit_name).collect();
        let late = found.iter().find(|name| name.ends_with("-late"));
        assert_eq!(late, None, "an edit from after the end was included");
        for name in &found {
            let content = self.place.git(&["show", &format!("{branch}:{name}.edit")]);
            assert_eq!(content, *name, "made twice in one file");
            assert!(is_made(name), "{name} was handed in half made: {ledger:?}");
        }
        let mut runs = implement["history"].as_array().unwrap().clone();
        runs.push(implement["run"].clone());
        let mut folders = 0;
        for run in &runs {
            assert!(run["endedAt"].is_string(), "{run:#}");
            if let Some(reference) = run["setAside"]["ref"].as_str() {
                let changes = self.get(&format!("/api/phases/{id}/changes?of={reference}"));
                let files = changes["files"].as_array().unwrap().iter();
                found.extend(files.map(|file| edit_name(text(&file["path"])).unwrap()));
            }
            if let Some(folder) = run["kept"].as_str() {
                folders += 1;
                found.extend(self.only_in(folder, id, &run["generation"]));
            }
        }
        assert_eq!(folders, usize::from(self.locked), "{runs:#?}");
        found.sort_unstable();
        // Nobody knows if one that was cut short was written, unless this test chose the moment.
        let is_there = |name: &str| match self.cut {
            Some(cut) if name == "g1-open" => cut == "after",
            _ => is_made(name) || found.iter().any(|one| one == name),
        };
        let mut expected = began;
        expected.retain(|name| is_there(name));
        expected.sort_unstable();
        assert_eq!(found, expected, "{ledger:?}\n{runs:#?}");
    }

    /// The edits in a folder that was moved aside which its worker had not saved.
    fn only_in(&self, folder: &str, id: &str, generation: &Value) -> Vec<String> {
        let saved = self.place.rows(&format!(
            "SELECT files FROM saves WHERE phase='{id}' AND generation<={generation}
            ORDER BY number DESC LIMIT 1"
        ));
        let saved = match saved.first() {
            Some(commit) => git(&self.copy(), &["ls-tree", "--name-only", commit]),
            None => String::new(),
        };
        let files = fs::read_dir(folder).unwrap();
        let names = files.map(|file| file.unwrap().file_name().into_string().unwrap());
        let new = names.filter(|name| !saved.lines().any(|old| old == name));
        new.filter_map(|name| edit_name(&name)).collect()
    }

    /// Orchard's own copy of the project.
    fn copy(&self) -> PathBuf {
        let mut copies = fs::read_dir(self.place.data().join("private/projects")).unwrap();
        copies.next().unwrap().unwrap().path()
    }

    /// Git cannot set the first worker's edits aside, so its folder has to be kept. A folder has the name
    /// that git needs for its lock. No git leaves that, so it is there after every death.
    fn lock_aside(&self, implement: &Value) {
        let aside = self.copy().join("refs/orchard/aside");
        let aside = aside.join(text(&implement["id"]));
        fs::create_dir_all(aside.join("1.lock")).unwrap();
    }

    /// As the guard ends a git by force once its Host is gone.
    fn leave_a_lock(&self, at: Held) {
        let copy = self.copy();
        let phase = self.place.rows("SELECT DISTINCT phase FROM runs").remove(0);
        let name = format!("refs/orchard/aside/{phase}/1");
        match at {
            Held::Aside => {
                let commit = git(&copy, &["rev-list", "--all", "--max-count=1"]);
                let mut cut = Command::new("git")
                    .args(["update-ref", "--stdin"])
                    .current_dir(&copy)
                    .stdin(Stdio::piped())
                    .stdout(Stdio::piped())
                    .spawn()
                    .unwrap();
                let steps = format!("start\ncreate {name} {commit}\nprepare\n");
                let mut asks = cut.stdin.take().unwrap();
                asks.write_all(steps.as_bytes()).unwrap();
                let mut says = BufReader::new(cut.stdout.take().unwrap()).lines();
                assert!(says.any(|line| line.unwrap() == "prepare: ok"));
                cut.kill().unwrap();
                cut.wait().unwrap();
                assert!(copy.join(name + ".lock").is_file());
            }
            // Git holds this one too shortly to be stopped there.
            Held::Settings => fs::write(copy.join("config.lock"), "[core]\n").unwrap(),
        }
    }

    fn until_tidy(&mut self) {
        let deadline = Instant::now() + LONG;
        loop {
            self.task();
            let work = self.place.data().join("work");
            let left = fs::read_dir(work).into_iter().flatten();
            let left: Vec<_> = left.map(|entry| entry.unwrap().path()).collect();
            let agents = self.place.processes(&[self.host().id()]);
            if left.is_empty() && agents.is_empty() {
                return;
            }
            assert!(Instant::now() < deadline, "left: {left:?}, {agents:?}");
            sleep(SOON);
        }
    }

    fn play(mut self) -> usize {
        let owners = self.place.untouched_part();
        self.go_on();
        self.assert_whole();
        self.until_tidy();
        self.place.assert_untouched(&owners);
        self.lives
    }
}

/// Where the time of one life of the Host went. Only a failure says it, and nothing depends on it.
struct Spent {
    born: Instant,
    last: Instant,
    state: String,
    times: BTreeMap<String, Duration>,
}

impl Spent {
    fn since(born: Instant) -> Self {
        Self {
            born,
            last: born,
            state: "before the first look".into(),
            times: BTreeMap::new(),
        }
    }

    /// The time since the last look belongs to what that one saw.
    fn saw(&mut self, born: Instant, phase: &Value) {
        if self.born != born {
            *self = Self::since(born);
        }
        let now = Instant::now();
        let commit = match phase["baseCommit"].is_string() {
            true => "",
            false => " without its commit",
        };
        let state = format!("{}{commit}", text(&phase["status"]));
        let before = std::mem::replace(&mut self.state, state);
        *self.times.entry(before).or_default() += now.duration_since(self.last);
        self.last = now;
    }
}

impl std::fmt::Display for Spent {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "this life lasted {:.1?}:", self.last - self.born)?;
        let mut times = self.times.iter();
        times.try_for_each(|(state, time)| write!(f, " {state} {time:.1?},"))
    }
}

fn edit_name(path: &str) -> Option<String> {
    path.strip_suffix(".edit").map(str::to_owned)
}

fn distinct(all: &[String]) -> usize {
    all.iter().collect::<BTreeSet<_>>().len()
}

fn pid(line: &str) -> String {
    line.split_whitespace().next().unwrap().into()
}

fn dies_once(kind: Kind, stops: bool, point: &str) {
    let mut story = Story::new(kind, Some(point));
    story.stops = stops;
    assert_eq!(story.play(), 2, "it dies once, at {point}");
}

macro_rules! dies_once {
    ($($name:ident: $kind:ident $stops:literal $point:literal,)*) => {$(
        #[test]
        fn $name() {
            dies_once(Kind::$kind, $stops, $point);
        }
    )*};
}

dies_once! {
    approved: Decision false "approve recorded",
    start_recorded: Decision false "start recorded",
    copied: Decision false "copied",
    save_written: Decision false "save written",
    save_recorded: Decision false "save recorded",
    branch_moved: Decision false "branch moved",
    question_written: Decision false "save written:2",
    question_recorded: Decision false "asked",
    run_ended: Decision false "run ended",
    aside_kept: Decision false "aside kept",
    aside_recorded: Decision false "aside recorded",
    check_ended: Decision false "check ended",
    second_run_starts: Decision false "agent runs:2",
    message_handled: Decision false "save recorded:3",
    result_written: Decision false "save written:4",
    result_recorded: Decision false "finished",
    result_run_ended: Decision false "run ended:2",
    accept_recorded: Decision false "accept recorded",
    accept_given: Decision false "accept given",
    stopped_run_is_gone: Decision true "run stopped",
    stopped_edits_kept: Decision true "aside kept",
    lead_not_woken: Routine false "asked",
    lead_started: Routine false "lead started",
    lead_copied: Routine false "copied:2",
    lead_runs: Routine false "agent runs:2",
    lead_answered: Routine false "lead answered",
    lead_run_ended: Routine false "run ended:2",
    lead_notes_kept: Routine false "aside kept:2",
}

#[cfg_attr(on_a_mac_too, doc = "What a dead Host leaves is found in another way")]
#[test]
fn guard_waits() {
    dies_once(Kind::Decision, false, "guard waits");
}

#[cfg_attr(on_a_mac_too, doc = "What a dead Host leaves is found in another way")]
#[test]
fn process_recorded() {
    dies_once(Kind::Decision, false, "process recorded");
}

#[cfg_attr(on_a_mac_too, doc = "What a dead Host leaves is found in another way")]
#[test]
fn agent_runs() {
    dies_once(Kind::Decision, false, "agent runs");
}

#[cfg_attr(on_a_mac_too, doc = "What a dead Host leaves is found in another way")]
#[test]
fn run_stopped() {
    dies_once(Kind::Decision, false, "run stopped");
}

#[cfg_attr(on_a_mac_too, doc = "Its leash ends a check in another way")]
#[test]
fn check_started() {
    dies_once(Kind::Decision, false, "check started");
}

#[cfg_attr(on_a_mac_too, doc = "What a dead Host leaves is found in another way")]
#[test]
fn owner_stops() {
    dies_once(Kind::Decision, true, "stop recorded");
}

/// The first worker's edits stay in its folder, which is moved. Each of these is one step of that.
#[test]
fn a_folder_that_has_to_be_kept_is_found_after_every_death() {
    for point in [
        None,
        Some("run stopped"),
        Some("aside kept"),
        Some("aside recorded"),
    ] {
        let mut story = Story::new(Kind::Decision, point);
        story.locked = true;
        assert_eq!(story.play(), 1 + usize::from(point.is_some()), "{point:?}");
    }
}

/// Nobody else would ever take the lock away, and the edits would stay in a folder that the owner has to
/// look for.
#[test]
fn edits_that_a_git_was_setting_aside_when_the_host_died_are_set_aside() {
    goes_on_after(Held::Aside);
}

/// No phase of the project could go on.
#[test]
fn settings_that_a_git_was_writing_when_the_host_died_stop_no_project() {
    goes_on_after(Held::Settings);
}

fn goes_on_after(held: Held) {
    let mut story = Story::new(Kind::Decision, Some("run stopped"));
    story.held = Some(held);
    // The owner's own git can be at work in their repository, so these stay, as all that is there.
    for theirs in ["config.lock", "refs/heads/theirs.lock"] {
        fs::write(story.place.repo().join(".git").join(theirs), "").unwrap();
    }
    assert_eq!(story.play(), 2);
}

/// The agent dies with its Host in the middle of an edit. What it wrote is kept, though it could not
/// say so any more, and nothing is there that it only meant to write.
#[test]
fn an_edit_that_is_cut_short_is_neither_lost_nor_made_up() {
    for cut in ["before", "after"] {
        let mut story = Story::new(Kind::Decision, None);
        story.cut = Some(cut);
        assert_eq!(story.play(), 2, "it dies once, {cut} the writing");
    }
}

/// A check failed, and Orchard sends the work back by itself. Counting that try and starting it are one
/// step, and the Host dies right before and right after it.
#[test]
fn a_try_is_neither_lost_nor_doubled() {
    let place = Place::new();
    let hands_in = "write quiet.txt Loud.\ncall take_messages {}\n\
                    call finish_phase {\"summary\": \"Quiet\", \"gaps\": [], \"handled\": \"$ids\"}\nfinish\n";
    let script = format!("{hands_in}== run 2\ncall get_brief {{}}\nhang\n");
    place.script("implement", &script);
    let tries = || place.number("SELECT count(*) FROM went_on").unwrap();
    let runs = || place.number("SELECT count(*) FROM runs").unwrap();

    let host = Orchard::start_and_die_at(&place, Some("try is due"));
    host.allow_spending();
    let checks = json!([{ "name": "Quiet", "command": ["grep", "-q", "Hush", "quiet.txt"] }]);
    let project = host.add_project_with(&place, &checks);
    let task = host.tap(
        &format!("/api/projects/{project}/tasks"),
        &json!({
            "title": "Quiet hours", "outcome": "At night nothing rings.",
            "workflow": SMALL_CHANGE, "fingerprint": host.fingerprint(SMALL_CHANGE),
            "design": DESIGN,
        }),
    );
    let mut yes = approval(&task);
    yes["requestId"] = new_id().into();
    yes["startsItself"] = json!({
        "accountId": STAND_IN, "signedIn": host.signed_in(STAND_IN),
        "phases": seen_phases(&task, &["Implement"]), "startsFrom": host.starts_from(&task),
        "before": before(&task), "tries": 3,
    });
    let task = text(&task["id"]);
    host.tap(&format!("/api/tasks/{task}/approve"), &yes);
    host.died();
    assert_eq!((tries(), runs()), (0, 1));

    // The next one does it once, and dies when that is stored.
    Orchard::dies_at(&place, "tried again");
    assert_eq!((tries(), runs()), (1, 2));

    // Its run is lost. That is no second try, and nothing starts before the owner continues it.
    let host = Orchard::start(&place);
    let lost = host.until_status(task, "Implement", "stopped");
    let next = &phase(&lost, "Implement")["tries"]["next"];
    assert_eq!(next["is"], "interrupted", "{next}");
    // Orchard looks at every change for what may start.
    host.add_task(&project, "Another one");
    sleep(Duration::from_millis(300));
    assert_eq!((tries(), runs()), (1, 2));
    host.resume(task, "Implement");
    host.until_status(task, "Implement", "working");
    assert_eq!((tries(), runs()), (1, 3));
    host.stop();
}

/// Moments that nobody chose, counted in what the Host did. A time would let it get further on a
/// faster computer. The seed only makes a failure repeatable.
#[cfg_attr(on_a_mac_too, doc = "What a dead Host leaves is found in another way")]
#[test]
fn it_dies_again_and_again_at_any_moment() {
    let mut story = Story::new(Kind::Routine, None);
    let mut state = 7_u64;
    let mut random = |most: u64| {
        state = state
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1);
        (state >> 33) % most
    };
    // The last lives are long enough for the question, the Lead and the result.
    for least in [1, 1, 1, 1, 1, 10, 10, 10] {
        story.deaths.push_back((least + random(10), random(20)));
    }
    story.let_it_die();
    assert_eq!(story.play(), 9, "each death happens");
}

/// A question that waited too long while no Host ran is handed up, and starts no Lead.
#[cfg_attr(on_a_mac_too, doc = "What a dead Host leaves is found in another way")]
#[test]
fn a_question_that_waited_too_long_is_handed_up_at_the_start() {
    let mut story = Story::new(Kind::Routine, None);
    story.place.script("lead", "call get_brief {}\nhang\n");
    let host = story.host();
    let approval = approval(&host.task(&story.task));
    let task = host.tap(&format!("/api/tasks/{}/approve", story.task), &approval);
    story.write_script(&task, 1);
    host.start_phase(&story.task, "Implement");
    let task = host.until_status(&story.task, "Implement", "asks");
    assert_eq!(open_question(&task)["with"], "lead");
    let deadline = Instant::now() + LONG;
    while host.get("/api/projects")[0]["lead"]["run"].is_null() {
        assert!(Instant::now() < deadline, "no Lead started");
        sleep(SOON);
    }

    host.signal("-9");
    story.host.take().unwrap().died();
    story.place.sql("UPDATE requests SET lead_deadline=1");
    let host = Orchard::start(&story.place);
    let task = host.task(&story.task);
    assert_eq!(open_question(&task)["with"], "owner");
    let is_idle = || {
        assert_ne!(host.get("/api/projects")[0]["lead"]["status"], "working");
        let running = story.place.processes(&[host.id()]);
        let agents = running.iter().filter(|line| line.contains(" stand-in"));
        assert_eq!(agents.collect::<Vec<_>>(), Vec::<&String>::new());
        running
    };
    is_idle();
    // The new Host checks the save again. Once that has ended, nothing runs at all.
    host.until_checked(&story.task, "Implement");
    assert_eq!(is_idle(), Vec::<String>::new());
    story.starts = 1;
    story.host = Some(host);
    story.play();
}

/// A check can take longer than its Host or its commit lives.
#[cfg_attr(on_a_mac_too, doc = "Its leash ends a check in another way")]
#[test]
fn a_slow_check_never_outlives_what_it_is_for() {
    let place = Place::new();
    let nap = format!("307.{}", std::process::id());
    let naps = || {
        let ps = Command::new("/bin/ps")
            .args(["-A", "-o", "pid=,command="])
            .output();
        let text = String::from_utf8(ps.unwrap().stdout).unwrap();
        // The programs around it name it as well, and all of them have to go.
        let lines = text.lines().filter(|line| line.contains(&nap));
        lines.map(pid).collect::<Vec<_>>()
    };
    let gone = |before: &[String], why: &str| {
        let deadline = Instant::now() + Duration::from_secs(20);
        while naps().iter().any(|id| before.contains(id)) {
            assert!(Instant::now() < deadline, "a check outlived {why}");
            sleep(SOON);
        }
    };
    let build = "call take_messages {}\nappend quiet.txt x\n\
                 call finish_phase {\"summary\": \"Quiet\", \"gaps\": [], \"handled\": \"$ids\"}\n\
                 finish\n";
    place.script("implement", build);
    let host = Orchard::start(&place);
    // It takes no notice when it is asked to stop, so that takes a while each time.
    let sleeps = format!("trap '' TERM; sleep {nap}");
    let checks = json!([{ "name": "Slow", "command": ["sh", "-c", sleeps] }]);
    let project = host.add_project_with(&place, &checks);
    let task = &host.add_task(&project, "Quiet hours");
    host.start_phase(task, "Implement");
    let runs = |host: &Orchard, attempt: i64| {
        host.until(task, "Implement", |phase| {
            let check = &phase["checks"][0];
            check["state"] == "running" && check["attempt"] == attempt && !naps().is_empty()
        })
    };
    runs(&host, 1);
    let first = naps();
    host.signal("-9");
    host.died();
    gone(&first, "its Host");

    // It starts over by itself, on the same commit.
    let host = Orchard::start(&place);
    let before = runs(&host, 2);
    host.until_status(task, "Implement", "result");
    let second = naps();
    let (path, mut back) = decide(&before, "Implement", "send_back");
    back["note"] = "Quieter".into();
    host.tap(&path, &back);
    host.until_status(task, "Implement", "continue");
    host.resume(task, "Implement");
    gone(&second, "its commit");
    let after = runs(&host, 1);
    let commit = |task: &Value| phase(task, "Implement")["checks"][0]["commit"].clone();
    assert_ne!(commit(&before), commit(&after));

    // Archiving stops it.
    let path = |tap: &str| format!("/api/projects/{project}/{tap}");
    let archive = || {
        let card = host.get(&path("archive"));
        let seen = json!({ "newest": card["newest"], "openTasks": card["openTasks"], "stops": [],
            "pullRequests": [], "waitedForBy": [] });
        host.tap(&path("archive"), &seen)[0].clone()
    };
    let bring_back = |archived: &Value| {
        let pause = &archived["pause"];
        host.tap(&path("bring-back"), &json!({ "pause": pause }));
        host.tap(&path("go-on"), &json!({ "pause": pause, "starts": [] }));
    };
    let third = naps();
    let archived = archive();
    gone(&third, "the project's time");

    // It is no result, so it starts over once the project is back.
    bring_back(&archived);
    runs(&host, 2);

    // Nothing is deleted before it has ended. By now nothing else of the project goes on.
    let fourth = naps();
    let archived = archive();
    let delete = json!({ "pause": archived["pause"], "name": archived["name"],
        "onlyHere": archived["onlyHere"] });
    let (_, why) = host.refused(&path("delete"), &delete);
    assert!(why.contains("is still stopping"), "{why}");
    gone(&fourth, "the project's time");
    bring_back(&archived);
    runs(&host, 3);

    let last = naps();
    assert!(host.stop().success());
    gone(&last, "the end of Orchard");
    assert_eq!(place.processes(&[]), Vec::<String>::new());
}

/// Git has the accepted commit under the name that the owner chose, and the Host dies before it can
/// write that down. The next one goes on with that name, whatever became of the usual one.
#[test]
fn a_branch_name_that_the_owner_chose_outlives_its_host() {
    for freed in [false, true] {
        let place = Place::new();
        place.script(
            "implement",
            "write quiet.txt Hush.\ncall finish_phase {\"summary\": \"Quiet\", \"gaps\": []}\nfinish\n",
        );
        let host = Orchard::start_and_die_at(&place, Some("branch added"));
        let project = host.add_project_with(&place, &json!([]));
        let task = &host.add_task(&project, "Quiet hours");
        host.start_phase(task, "Implement");
        let view = host.until_status(task, "Implement", "result");
        let usual = text(&phase(&view, "Implement")["branch"]);
        place.git(&["branch", usual, "main"]);
        let failed = host.accept(task, "Implement", false);
        let (path, mut body) = retry(&failed, "otherName");
        body["requestId"] = new_id().into();
        assert!(host.try_tap(&path, &body).is_none(), "it died");
        host.died();
        let chosen = text(&body["branch"]);
        let commit = text(&phase(&failed, "Implement")["result"]["commit"]);
        assert_eq!(place.git(&["rev-parse", chosen]), commit);
        if freed {
            place.git(&["branch", "-m", usual, "theirs"]);
        }

        let host = Orchard::start(&place);
        // Until the Host has looked, it does not say that anything is missing.
        let first = phase(&host.task(task), "Implement")["delivery"].clone();
        assert_ne!(first["state"], "failed", "freed {freed}: {first}");
        let there = json!({ "state": "delivered", "branch": chosen });
        host.until(task, "Implement", |phase| phase["delivery"] == there);
        // The answer got lost, so the owner's client sends the same tap again.
        let view = host.tap(&path, &body);
        assert_eq!(phase(&view, "Implement")["delivery"], there);
        let ours = place.git(&["branch", "--list", "--format=%(refname:short)", "orchard*"]);
        let expected = if freed {
            vec![chosen]
        } else {
            vec![chosen, usual]
        };
        assert_eq!(ours.lines().collect::<Vec<_>>(), expected, "freed {freed}");
        if !freed {
            assert_eq!(
                place.git(&["rev-parse", usual]),
                place.git(&["rev-parse", "main"])
            );
        }
        // As if it had died again, this time with the owner still looking at the old page.
        place.sql("UPDATE given SET at=NULL");
        let (_, other) = retry(&failed, "branch");
        // While nobody can look into the repository, no other name is tried.
        std::fs::rename(place.repo(), place.path("away")).unwrap();
        host.refused(&path, &other);
        let away = phase(&host.task(task), "Implement")["delivery"].clone();
        assert_eq!(away["branch"], chosen);
        std::fs::rename(place.path("away"), place.repo()).unwrap();
        // Nor while what it found there cannot be written down.
        place.rows(
            "CREATE TRIGGER full BEFORE UPDATE ON given WHEN new.at IS NOT NULL
            BEGIN SELECT RAISE(ABORT, 'full'); END",
        );
        host.refused(&path, &other);
        assert_eq!(place.rows("SELECT branch FROM given"), [chosen]);
        place.rows("DROP TRIGGER full");
        let view = host.tap(&path, &other);
        assert_eq!(phase(&view, "Implement")["delivery"], there);
        let now = place.git(&["branch", "--list", "--format=%(refname:short)", "orchard*"]);
        assert_eq!(now, ours);
    }
}

/// The confirmation is stored before anything is stopped. So the next Host stops what is left, and
/// only then the initiative is complete.
#[cfg_attr(on_a_mac_too, doc = "What a dead Host leaves is found in another way")]
#[test]
fn what_the_owner_ended_is_ended_by_the_next_host() {
    for (point, whole) in [("complete recorded", true), ("drop recorded", false)] {
        let place = Place::new();
        place.script(
            "implement",
            "call save_progress {\"note\": \"Half\"}\nhang\n",
        );
        let host = Orchard::start_and_die_at(&place, Some(point));
        let project = host.add_project_with(&place, &json!([]));
        let new = json!({ "name": "Nights", "goal": "Quiet.", "reachedWhen": "Nothing rings." });
        let made = host.tap(&format!("/api/projects/{project}/initiatives"), &new);
        let it = format!("/api/initiatives/{}", text(&made["id"]));
        let task = host.add_task(&project, "Alarms");
        let to = json!({ "initiativeId": made["id"] });
        host.tap(&format!("/api/tasks/{task}/initiative"), &to);
        host.start_phase(&task, "Implement");
        let shown = host.until(&task, "Implement", |phase| phase["save"].is_object());
        let (path, mut body) = if whole {
            (format!("{it}/complete"), completing(&host.get(&it)))
        } else {
            (format!("/api/tasks/{task}/drop"), dropping(&shown))
        };
        body["requestId"] = new_id().into();
        assert!(host.try_tap(&path, &body).is_none(), "it died at {point}");
        host.died();

        let host = Orchard::start(&place);
        let ended = host.until(&task, "Implement", |phase| {
            phase["run"]["endedAt"].is_string()
        });
        assert_eq!(ended["stage"], "dropped", "{point}");
        assert_eq!(phase(&ended, "Implement")["run"]["ending"], "stopped");
        let deadline = Instant::now() + LONG;
        while !host.get(&it)["running"].as_array().unwrap().is_empty() {
            assert!(Instant::now() < deadline, "{point}");
            sleep(SOON);
        }
        // The owner taps again, because the answer never came. Nothing happens twice.
        let again = host.tap(&path, &body);
        let state = host.get(&it)["state"].clone();
        assert_eq!(state, if whole { "completed" } else { "empty" }, "{again}");
        let own = host.id().to_string();
        let agents = place.processes(&[]);
        let agents = agents
            .iter()
            .filter(|line| line.contains("stand-in") && pid(line) != own);
        assert_eq!(agents.count(), 0, "{point}");
        let drops = place.rows("SELECT task FROM drops");
        assert_eq!(drops, [&*task], "{point}");
    }
}

/// The same for a pause. The next Host ends the workers that the owner stopped with it, says why, and
/// starts none of them again.
#[test]
fn workers_that_a_pause_stopped_are_ended_by_the_next_host() {
    let place = Place::new();
    place.script(
        "implement",
        "call save_progress {\"note\": \"Half\"}\nhang\n",
    );
    let host = Orchard::start_and_die_at(&place, Some("pause recorded"));
    let project = host.add_project_with(&place, &json!([]));
    let task = host.add_task(&project, "Alarms");
    host.start_phase(&task, "Implement");
    host.until(&task, "Implement", |phase| phase["save"].is_object());
    let path = format!("/api/projects/{project}/pause");
    let running = host.get(&path)["running"].clone();
    assert_eq!(running[0]["title"], "Alarms");
    let (status, why) = host.refused(&path, &json!({ "newest": 0, "stops": [] }));
    assert_eq!(status, 409, "it names the workers: {why}");
    let stops = json!([{ "phaseId": running[0]["phaseId"], "generation": 1 }]);
    let body = json!({ "newest": 0, "stops": stops, "requestId": new_id() });
    assert!(host.try_tap(&path, &body).is_none(), "it died");
    host.died();

    let host = Orchard::start(&place);
    let ended = host.until_status(&task, "Implement", "stopped");
    let run = &phase(&ended, "Implement")["run"];
    assert_eq!(
        (&run["generation"], &run["ending"]),
        (&json!(1), &json!("stopped"))
    );
    // The answer never came, so the owner taps again.
    let shown = host.tap(&path, &body);
    assert_eq!(shown["paused"]["number"], 1);
    assert_eq!(host.get(&path)["running"], json!([]));
    let there = json!([{ "projectId": project, "questions": 0, "others": 1 }]);
    assert_eq!(host.get("/api/inbox")["paused"], there);
}

/// The project is gone from the store when the Host dies, and its folders are not. The next start
/// removes them, and the answer that got lost does no harm.
#[test]
fn a_deleted_project_leaves_no_folder_if_the_host_dies() {
    dies_while_deleting("project deleted");
}

#[test]
fn what_was_only_moved_away_of_a_deleted_project_goes_too() {
    dies_while_deleting("deleted folders moved away");
}

/// What there is of a project, also what was moved away with a dot before its name.
fn folders_of(place: &Place, project: &str) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut folders = vec![place.data()];
    while let Some(folder) = folders.pop() {
        // It can go while a worker writes there.
        for one in fs::read_dir(folder).into_iter().flatten().flatten() {
            let name = one.file_name().to_string_lossy().into_owned();
            if name.trim_start_matches('.').starts_with(project) || name.ends_with(".old") {
                found.push(one.path());
            } else if one.file_type().is_ok_and(|one| one.is_dir()) {
                folders.push(one.path());
            }
        }
    }
    found
}

/// The owner archives it, whatever still runs there. This is what the page has of it then.
fn archive(host: &Orchard, project: &str) -> Value {
    let path = format!("/api/projects/{project}/archive");
    let card = host.get(&path);
    let running = card["running"].as_array().unwrap().iter();
    let stops =
        running.map(|one| json!({ "phaseId": one["phaseId"], "generation": one["generation"] }));
    let seen = json!({ "newest": card["newest"], "openTasks": card["openTasks"],
        "stops": stops.collect::<Vec<_>>(), "pullRequests": [], "waitedForBy": [] });
    let archived = host.tap(&path, &seen);
    let mut all = archived.as_array().unwrap().iter();
    all.find(|one| one["id"] == project).unwrap().clone()
}

fn deleting(archived: &Value) -> Value {
    json!({ "pause": archived["pause"], "name": archived["name"],
        "onlyHere": archived["onlyHere"], "requestId": new_id() })
}

/// The owner deletes it as soon as that can be. This is why not, if it stays.
fn delete(host: &Orchard, archived: &Value) -> Option<(u16, String)> {
    let path = format!("/api/projects/{}/delete", text(&archived["id"]));
    let deadline = Instant::now() + LONG;
    loop {
        let (status, said) = host.try_tap(&path, &deleting(archived)).unwrap();
        if status == 200 {
            return None;
        }
        if !said.to_string().contains("is still stopping") {
            return Some((status, said.to_string()));
        }
        assert!(Instant::now() < deadline, "{said}");
        sleep(SOON);
    }
}

/// A full disk kept Orchard from keeping what the stopped worker left. That is tried again before the
/// owner's tap counts, and then they see what they lose.
#[test]
fn a_project_with_edits_that_could_not_be_kept_is_not_deleted() {
    let place = Place::new();
    place.script("implement", "write quiet.txt Hush.\nhang\n");
    let (host, fail) = Orchard::start_and_fail_at(&place, "edits kept");
    let project = host.add_project_with(&place, &json!([]));
    let task = host.add_task(&project, "Quiet hours");
    host.start_phase(&task, "Implement");
    host.until(&task, "Implement", |_| {
        let mut work = folders_of(&place, "quiet.txt");
        work.pop().is_some()
    });
    fs::write(&fail, "").unwrap();
    let archived = archive(&host, &project);
    assert_eq!(archived["onlyHere"], 0, "nobody knows yet");
    let deadline = Instant::now() + LONG;
    while fail.exists() {
        assert!(Instant::now() < deadline, "its edits were not kept");
        sleep(SOON);
    }
    // It fails once more, and the owner reads why.
    fs::write(&fail, "").unwrap();
    let (status, why) = delete(&host, &archived).unwrap();
    assert_eq!(status, 422, "{why}");
    assert!(why.contains("A test wants this to fail."), "{why}");
    assert!(!fail.exists());

    let (status, why) = delete(&host, &archived).unwrap();
    assert_eq!(status, 409, "{why}");
    assert!(why.contains("something changed since"), "{why}");
    let shown = host.get("/api/archived-projects")[0].clone();
    assert_eq!(shown["onlyHere"], 1);
    assert_eq!(delete(&host, &shown), None);
    assert_eq!(folders_of(&place, &project), Vec::<PathBuf>::new());
}

/// The worker fails to keep its edits and leaves the live list between the folder check and deletion.
#[test]
fn a_run_that_leaves_during_deletion_does_not_hide_a_failed_save() {
    let place = Place::new();
    place.script("implement", "write quiet.txt Hush.\nhang\n");
    let (at, hold) = Hold::at(&place, "run stopped|deletion checked edits|run released");
    let fail = place.path("fail");
    let failing = format!("edits kept={}", fail.display());
    let program = PathBuf::from(env!("CARGO_BIN_EXE_orchard"));
    let host = Orchard::start_with(
        &program,
        &place,
        &[("ORCHARD_HOLD_AT", &at), ("ORCHARD_FAIL_AT", &failing)],
    );
    let project = host.add_project_with(&place, &json!([]));
    let task = host.add_task(&project, "Quiet hours");
    host.start_phase(&task, "Implement");
    until("its edit", || !folders_of(&place, "quiet.txt").is_empty());
    fs::write(&fail, "").unwrap();
    hold.on();
    let archived = archive(&host, &project);
    hold.until_there();
    let waiting = || {
        fs::read_dir(place.path("hold.here"))
            .unwrap()
            .flatten()
            .collect::<Vec<_>>()
    };
    let worker = waiting()[0].path();
    let path = format!("/api/projects/{project}/delete");
    let (status, why) = std::thread::scope(|scope| {
        hold.on();
        let tap = scope.spawn(|| host.refused(&path, &deleting(&archived)));
        until("deletion left the edits to the worker", || {
            waiting().len() == 2
        });
        hold.on();
        fs::remove_file(worker).unwrap();
        until("the worker left", || waiting().len() == 2);
        assert!(!fail.exists());
        hold.go_on();
        tap.join().unwrap()
    });
    assert_eq!(status, 503, "{why}");
    assert!(why.contains("is still stopping"), "{why}");
    fs::write(&fail, "").unwrap();
    let (status, why) = delete(&host, &archived).unwrap();
    assert_eq!(status, 422, "{why}");
    assert!(why.contains("A test wants this to fail."), "{why}");
    assert_eq!(delete(&host, &archived).unwrap().0, 409);
    assert_eq!(host.get("/api/archived-projects")[0]["onlyHere"], 1);
}

/// Orchard tries it again by itself, and the owner reads why no new worker can start, but not each time.
#[test]
fn what_orchard_itself_cannot_finish_is_in_the_log_once() {
    let place = Place::new();
    let (full, tried) = (place.path("full"), place.path("tried"));
    place.before_git(&format!(
        "case \"$*\" in *commit-tree*)
            if [ -e {} ]; then echo x >> {}
            echo 'fatal: write error: No space left on device' >&2; exit 128; fi;; esac",
        full.display(),
        tried.display()
    ));
    place.script("implement", "write quiet.txt Hush.\nhang\n");
    let limits = format!("{LIMITS}|sweep=200");
    let host = Orchard::start_as(&place, Some(("ORCHARD_LIMITS", &limits)));
    let project = host.add_project_with(&place, &json!([]));
    let task = host.add_task(&project, "Quiet hours");
    host.start_phase(&task, "Implement");
    until("it works", || !folders_of(&place, "quiet.txt").is_empty());
    let part = || phase(&host.task(&task), "Implement").clone();
    let said = || {
        let words =
            "Orchard could not finish this run yet. The disk of this computer is nearly full.";
        host.log_text(&part()).matches(words).count()
    };

    fs::write(&full, "").unwrap();
    let stop = format!("/api/phases/{}/stop", text(&part()["id"]));
    host.tap(&stop, &json!({ "generation": 1 }));
    until("the owner reads it", || said() > 0);
    until("it is tried again and again", || {
        fs::read_to_string(&tried).is_ok_and(|all| all.lines().count() > 3)
    });
    assert!(part()["handoffBlocked"].is_string(), "{:#}", part());
    assert_eq!(said(), 1);

    fs::remove_file(&full).unwrap();
    host.until_status(&task, "Implement", "stopped");
    assert_eq!(said(), 1);
    assert_eq!(
        place.number("SELECT count(*) FROM workers WHERE stopped=0"),
        Some(0)
    );
    host.stop();
}

/// The disk was full when a stopped worker's folder was put away, or it is during the deletion. Its edits are
/// settled by then, and only the folder that was moved says that there is something else.
#[test]
fn what_no_save_can_hold_is_counted_before_a_project_is_deleted() {
    for in_the_deletion in [false, true] {
        let place = Place::new();
        let full = place.path("full");
        // Orchard makes a fresh folder right after it moved the other one away.
        place.before_git(&format!(
            "case \"$*\" in *\"init --quiet\"*)
                if [ -e {} ]; then echo No space left on device >&2; exit 1; fi;; esac",
            full.display()
        ));
        place.script("implement", "say Here.\nhang\n");
        let (host, fail) = Orchard::start_and_fail_at(&place, "edits kept");
        let project = host.add_project_with(&place, &json!([]));
        let task = host.add_task(&project, "Quiet hours");
        host.start_phase(&task, "Implement");
        let shown = host.until_status(&task, "Implement", "working");
        let run = format!("{}-1", text(&phase(&shown, "Implement")["id"]));
        let folder = |of: &str| {
            let mut all = folders_of(&place, &run).into_iter();
            // With a dot it is still being made, and gets its name at the end.
            let is_whole =
                |one: &Path| !one.file_name().unwrap().to_string_lossy().starts_with('.');
            all.find(|one| one.parent().unwrap().ends_with(of) && is_whole(one))
        };
        until("its folder", || folder("work").is_some());
        // It leaves nothing else, or that would be counted already.
        let work = folder("work").unwrap();
        git(&work, &["init", "-q", "nested"]);
        fs::write(work.join("nested/notes.txt"), "Only here").unwrap();

        fs::write(&full, "").unwrap();
        if in_the_deletion {
            fs::write(&fail, "").unwrap();
        }
        let archived = archive(&host, &project);
        if in_the_deletion {
            until("its edits failed", || !fail.exists());
            let (status, why) = delete(&host, &archived).unwrap();
            assert_eq!(status, 422, "{why}");
            let named = folder("kept").unwrap().display().to_string();
            assert!(
                why.contains(&named) && why.contains("move the folder away"),
                "{why}"
            );
        } else {
            until("it was moved", || folder("kept").is_some());
        }
        assert_eq!(host.get("/api/archived-projects")[0]["onlyHere"], 0);

        let (status, why) = delete(&host, &archived).unwrap();
        assert_eq!(status, 409, "{in_the_deletion}: {why}");
        let shown = host.get("/api/archived-projects")[0].clone();
        assert_eq!(shown["onlyHere"], 1);
        assert_eq!(delete(&host, &shown), None);
        assert_eq!(folders_of(&place, &run), Vec::<PathBuf>::new());
    }
}

/// The next worker does not get what was set aside from the one before, so a result of it that arrived
/// says nothing about that.
#[test]
fn edits_from_before_a_result_that_arrived_are_counted_too() {
    let place = Place::new();
    let writes = |name: &str| {
        format!(
            "write {name} Hush.\ncall finish_phase {{\"summary\": \"Quiet\", \"gaps\": []}}\nfinish\n"
        )
    };
    place.script("implement", "write first.txt Hush.\nhang\n");
    let host = Orchard::start(&place);
    let project = host.add_project_with(&place, &json!([]));
    let stopped = host.add_task(&project, "Stopped once");
    host.start_phase(&stopped, "Implement");
    until("its first edit", || {
        !folders_of(&place, "first.txt").is_empty()
    });
    let shown = host.task(&stopped);
    let run = phase(&shown, "Implement");
    let path = format!("/api/phases/{}/stop", text(&run["id"]));
    host.tap(&path, &json!({ "generation": run["run"]["generation"] }));
    host.until(&stopped, "Implement", |phase| {
        let ended = ["continue", "stopped"].contains(&text(&phase["status"]));
        ended && !phase["handoffBlocked"].is_string()
    });
    assert_eq!(
        place.number("SELECT count(*) FROM runs WHERE aside_ref IS NOT NULL"),
        Some(1)
    );

    place.script("implement", &writes("second.txt"));
    host.resume(&stopped, "Implement");
    // All of this one is in the repository, so it does not count.
    let given = host.add_task(&project, "Given");
    host.start_phase(&given, "Implement");
    for task in [&stopped, &given] {
        host.until_status(task, "Implement", "result");
        host.accept(task, "Implement", false);
    }
    until("both are in the repository", || {
        place.number("SELECT count(*) FROM given WHERE at IS NOT NULL") == Some(2)
    });
    let archived = archive(&host, &project);
    assert_eq!(archived["onlyHere"], 1);
    assert_eq!(delete(&host, &archived), None);
}

fn until(what: &str, mut is: impl FnMut() -> bool) {
    let deadline = Instant::now() + LONG;
    while !is() {
        assert!(Instant::now() < deadline, "{what}");
        sleep(SOON);
    }
}

/// The agent hands in a save, and the owner ends it by force before that is through.
#[cfg_attr(on_a_mac_too, doc = "What a dead Host leaves is found in another way")]
#[test]
fn work_is_kept_if_its_agent_is_ended_by_force_during_a_save() {
    let place = Place::new();
    let script = "call get_brief {}\nignore-signals\nwrite quiet.txt Half.\n\
                  call save_progress {\"note\": \"Half\"}\nhang\n";
    place.script("implement", script);
    let (host, save) = Orchard::start_and_hold_at(&place, "save written");
    let task = host.add_task(&host.add_project(&place), "Quiet hours");
    save.on();
    host.start_phase(&task, "Implement");
    save.until_there();
    // What it writes meanwhile is in no save.
    fs::write(place.data().join("work/p3-1/later.txt"), "x").unwrap();
    let run = phase(&host.task(&task), "Implement").clone();
    let path = format!("/api/phases/{}/stop", text(&run["id"]));
    host.tap(&path, &json!({ "generation": 1 }));
    let deadline = Instant::now() + LONG;
    while !place.processes(&[host.id()]).is_empty() {
        assert!(Instant::now() < deadline, "the agent goes on");
        sleep(SOON);
    }
    save.go_on();
    let is_kept = |one: &Value| one["run"]["setAside"]["files"].is_number();
    let view = host.until(&task, "Implement", is_kept);
    let view = phase(&view, "Implement");
    assert_eq!(view["status"], "stopped");
    // Whether the save still counts or not, both files are in what is kept.
    let saved = usize::from(!view["save"]["commit"].is_null());
    assert_eq!(view["run"]["setAside"]["files"], 2 - saved, "{view:#}");
    host.stop();
}

/// Whoever looked before the project was deleted would bring its folders back, and nobody would remove
/// them again.
#[test]
fn a_deletion_waits_for_the_looks_under_way() {
    let place = Place::new();
    let there = place.scripts().join("upstreams/github.com/tide/timer.git");
    fs::create_dir_all(there.parent().unwrap()).unwrap();
    place.git(&["clone", "--quiet", "--bare", ".", there.to_str().unwrap()]);
    let (at, held) = Hold::at(&place, "upstream asked");
    let start = || {
        let program = PathBuf::from(env!("CARGO_BIN_EXE_orchard"));
        let limits = ("ORCHARD_LIMITS", "looks end=300");
        Orchard::start_with(&program, &place, &[("ORCHARD_HOLD_AT", &at), limits])
    };

    let host = start();
    let project = host.add_project_with(&place, &json!([]));
    let upstream = json!({ "host": "github.com", "repository": "tide/timer", "branch": "main" });
    let path = |tap: &str| format!("/api/projects/{project}/{tap}");
    host.tap(&path("upstream"), &json!({ "upstream": upstream }));
    assert!(!folders_of(&place, &project).is_empty());
    assert!(host.stop().success());

    // The look after a start is in the middle of it.
    held.on();
    let host = start();
    held.until_there();
    let archived = archive(&host, &project);
    let (status, why) = host.refused(&path("delete"), &deleting(&archived));
    assert_eq!(status, 503, "{why}");
    assert!(why.contains("is still stopping"), "{why}");
    assert!(!folders_of(&place, &project).is_empty());
    held.go_on();
    assert_eq!(delete(&host, &archived), None);
    assert_eq!(folders_of(&place, &project), Vec::<PathBuf>::new());
    assert!(host.stop().success());
}

/// It was in the list when the look began. By its turn it is archived or gone.
#[test]
fn a_look_leaves_a_project_alone_that_went_meanwhile() {
    let place = Place::new();
    let there = place.scripts().join("upstreams/github.com/tide/timer.git");
    fs::create_dir_all(there.parent().unwrap()).unwrap();
    place.git(&["clone", "--quiet", "--bare", ".", there.to_str().unwrap()]);
    let host = Orchard::start(&place);
    let project = host.add_project_with(&place, &json!([]));
    let path = |tap: &str| format!("/api/projects/{project}/{tap}");
    let upstream = json!({ "host": "github.com", "repository": "tide/timer", "branch": "main" });
    host.tap(&path("upstream"), &json!({ "upstream": upstream }));
    assert!(host.stop().success());

    let (at, held) = Hold::at(&place, "project looked at|project look finished");
    held.on();
    let mut host = Orchard::start_with(
        &own(env!("CARGO_BIN_EXE_orchard")),
        &place,
        &[
            ("ORCHARD_HOLD_AT", &at),
            ("ORCHARD_DIE_AT", "upstream asked"),
        ],
    );
    held.until_there();
    let archived = archive(&host, &project);
    held.on();
    held.go_on();
    until("the look at the archived project finishes", || {
        assert!(
            !host.has_ended(),
            "GitHub was asked about the archived project"
        );
        held.is_there()
    });
    held.go_on();
    assert_eq!(delete(&host, &archived), None);
    assert!(host.stop().success());
}

/// The page asked while the project was still there, and its answer comes after all is over.
#[test]
fn a_page_does_not_bring_the_folders_of_a_deleted_project_back() {
    let place = Place::new();
    let (host, held) = Orchard::start_and_hold_at(&place, "copy wanted");
    let project = host.add_project_with(&place, &json!([]));
    let path = format!("/api/projects/{project}/downloads");
    host.get(&path);
    held.on();
    std::thread::scope(|scope| {
        let page = scope.spawn(|| host.try_get(&path));
        held.until_there();
        let archived = archive(&host, &project);
        let stays = delete(&host, &archived);
        held.go_on();
        let (status, said) = page.join().unwrap().unwrap();
        assert_eq!(stays, None);
        assert_ne!(status, 200, "{said}");
    });
    assert_eq!(folders_of(&place, &project), Vec::<PathBuf>::new());
}

/// A folder that does not go stays for the next start, and holds up no other project.
#[test]
fn a_folder_that_cannot_be_removed_holds_up_no_other_project() {
    let place = Place::new();
    let (host, fail) = Orchard::start_and_fail_at(&place, "deleted folders removed");
    let mut all = vec![host.add_project_with(&place, &json!([]))];
    place.git(&["branch", "next"]);
    let other = json!({ "name": "Next", "repo": place.repo(), "git": place.repo().join(".git"),
        "base": "next", "checks": [] });
    all.push(text(&host.tap("/api/projects", &other)["id"]).to_owned());
    for project in &all {
        // Orchard makes its copy once somebody reads there.
        host.get(&format!("/api/projects/{project}/downloads"));
        assert!(!folders_of(&place, project).is_empty());
    }
    // Whichever is deleted first is the one that stays, so the next deletion meets it.
    let archived = archive(&host, &all[0]);
    fs::write(&fail, "").unwrap();
    assert_eq!(delete(&host, &archived), None);
    assert!(!fail.exists(), "nobody tried to remove them");
    assert!(!folders_of(&place, &all[0]).is_empty(), "it did not fail");
    let archived = archive(&host, &all[1]);
    fs::write(&fail, "").unwrap();
    assert_eq!(delete(&host, &archived), None);
    assert!(!folders_of(&place, &all[0]).is_empty(), "it failed again");
    assert_eq!(folders_of(&place, &all[1]), Vec::<PathBuf>::new());
    assert!(host.stop().success());

    let host = Orchard::start(&place);
    until_gone(&place, &all[0]);
    assert!(host.stop().success());
}

/// On a Mac Claude Code gets a short way to a run's temporary files, which lies beside Orchard's data.
#[cfg_attr(on_a_mac_too, doc = "Linux needs no short way")]
#[test]
fn a_short_way_to_a_runs_files_goes_with_them() {
    let place = Place::lasting();
    let given = claude_that_waits(&place);
    let (host, fail) = Orchard::start_and_fail_at(&place, "folders gone");
    host.tap("/api/accounts/claude/ask", &json!({}));
    let project = host.add_project_with(&place, &json!([]));
    let until = |what: &str, is: &dyn Fn() -> bool| {
        let deadline = Instant::now() + LONG;
        while !is() {
            assert!(Instant::now() < deadline, "never: {what}");
            sleep(SOON);
        }
    };
    // A run that works, and the way that it was given.
    let begun = || {
        let task = host.add_task(&project, "Quiet hours");
        let (path, mut body) = start(&host.task(&task), "Implement");
        host.choose(&mut body, "claude");
        host.tap(&path, &body);
        until("it began", &|| given.exists());
        let way = PathBuf::from(fs::read_to_string(&given).unwrap().trim());
        fs::remove_file(&given).unwrap();
        let folder = way.canonicalize().unwrap();
        assert!(folder.starts_with(place.data().canonicalize().unwrap().join("scratch")));
        (task, way)
    };
    let is_gone = |way: &Path| fs::symlink_metadata(way).is_err();

    let (task, way) = begun();
    let working = host.task(&task);
    let run = phase(&working, "Implement");
    let stop = json!({ "generation": run["run"]["generation"] });
    host.tap(&format!("/api/phases/{}/stop", text(&run["id"])), &stop);
    until("it goes with the run", &|| is_gone(&way));

    // The end of the run leaves it, so the deletion is what removes it.
    let (_, way) = begun();
    fs::write(&fail, "").unwrap();
    let archived = archive(&host, &project);
    until("it failed once", &|| !fail.exists());
    assert!(!is_gone(&way));
    assert_eq!(delete(&host, &archived), None);
    until("it goes with the project", &|| is_gone(&way));
    assert!(host.stop().success());
}

fn until_gone(place: &Place, project: &str) {
    let deadline = Instant::now() + LONG;
    while !folders_of(place, project).is_empty() {
        assert!(
            Instant::now() < deadline,
            "{:?}",
            folders_of(place, project)
        );
        sleep(SOON);
    }
}

fn dies_while_deleting(at: &str) {
    let place = Place::new();
    place.script(
        "implement",
        "write quiet.txt Hush.\ncall finish_phase {\"summary\": \"Quiet\", \"gaps\": []}\nfinish\n",
    );
    let host = Orchard::start_and_die_at(&place, Some(at));
    let project = host.add_project_with(&place, &json!([]));
    place.git(&["branch", "next"]);
    let other = json!({ "name": "Next", "repo": place.repo(), "git": place.repo().join(".git"),
        "base": "next", "checks": [] });
    let other = text(&host.tap("/api/projects", &other)["id"]).to_owned();
    for project in [&project, &other] {
        let task = host.add_task(project, "Quiet hours");
        host.start_phase(&task, "Implement");
        host.until_status(&task, "Implement", "result");
    }
    let kept = |project: &str| folders_of(&place, project);
    assert!(!kept(&project).is_empty() && !kept(&other).is_empty());
    let path = |tap: &str| format!("/api/projects/{project}/{tap}");
    let archived = archive(&host, &project);
    assert_eq!(archived["onlyHere"], 1, "its result was not accepted");
    let body = deleting(&archived);
    // What was cut off with the archive takes a moment to end.
    let deadline = Instant::now() + LONG;
    while let Some((status, said)) = host.try_tap(&path("delete"), &body) {
        assert_eq!(status, 503, "{said}");
        assert!(Instant::now() < deadline, "{said}");
        sleep(SOON);
    }
    host.died();
    let left = kept(&project);
    assert!(!left.is_empty(), "nothing was removed yet");
    let moved = left
        .iter()
        .any(|one| one.to_string_lossy().ends_with(".old"));
    assert_eq!(moved, at != "project deleted", "{left:?}");

    let host = Orchard::start(&place);
    until_gone(&place, &project);
    assert_eq!(host.tap(&path("delete"), &body), json!([]));
    let there = host.get("/api/projects");
    let there: Vec<_> = there
        .as_array()
        .unwrap()
        .iter()
        .map(|one| &one["id"])
        .collect();
    assert_eq!(there, [&json!(other)]);
    assert!(!kept(&other).is_empty(), "the other one keeps its copy");
    place.git(&["rev-parse", "main"]);
}

/// The Host lives on, but something goes wrong right after the store's change. The runs are cut off
/// already, so no new tap can end them. The same one again does, and says the same reason.
#[cfg_attr(on_a_mac_too, doc = "It ends programs by their group")]
#[test]
fn a_tap_that_breaks_off_ends_its_runs_when_it_comes_again() {
    let place = Place::new();
    place.script(
        "implement",
        "call save_progress {\"note\": \"Half\"}\nhang\n",
    );
    place.script("lead", "say Here.\nhang\n");
    let points = "stop recorded|approve recorded|drop recorded|complete recorded|Lead changed|\
        refresh recorded|pause recorded";
    let (host, fail) = Orchard::start_and_fail_at(&place, points);
    let project = host.add_project_with(&place, &json!([]));
    let agents = || {
        let running = place.processes(&[host.id()]);
        running
            .iter()
            .filter(|line| line.contains(" stand-in"))
            .count()
    };
    let begin = |title: &str| {
        let task = host.add_task(&project, title);
        host.start_phase(&task, "Implement");
        let shown = host.until(&task, "Implement", |phase| phase["save"].is_object());
        (task, shown)
    };
    let until = |what: &str, is: &dyn Fn() -> bool| {
        let deadline = Instant::now() + LONG;
        while !is() {
            assert!(Instant::now() < deadline, "{what}");
            sleep(SOON);
        }
    };
    let breaks_off = |path: &str, body: &Value, other: Option<&(String, Value)>| {
        let mut body = body.clone();
        body["requestId"] = new_id().into();
        fs::write(&fail, "").unwrap();
        let (status, why) = host.refused(path, &body);
        assert_eq!(
            (status, &*why),
            (500, "A test wants this to fail."),
            "{path}"
        );
        assert!(!fail.exists());
        if let Some((stop, again)) = other {
            assert_eq!(host.refused(stop, again).0, 409, "{path}");
        }
        assert_eq!(agents(), 1, "{path}: it works on");
        host.tap(path, &body);
        until(path, &|| agents() == 0);
    };
    let stop = |shown: &Value| {
        let phase = phase(shown, "Implement");
        let path = format!("/api/phases/{}/stop", text(&phase["id"]));
        (path, json!({ "generation": phase["run"]["generation"] }))
    };
    let ended = |task: &str, why: &str| {
        let ended = host.until(task, "Implement", |phase| {
            phase["run"]["endedAt"].is_string()
        });
        assert_eq!(phase(&ended, "Implement")["run"]["detail"], *why);
    };

    let (task, shown) = begin("Stopped");
    breaks_off(&stop(&shown).0, &stop(&shown).1, None);
    ended(&task, "You stopped it.");

    let (task, shown) = begin("Approved");
    let text_now = text(&shown["design"]["latest"]["text"]);
    let new = json!({ "text": format!("{text_now}\nMore.\n"),
        "after": shown["design"]["latest"]["number"] });
    let other = stop(&shown);
    let shown = host.tap(&format!("/api/tasks/{task}/design"), &new);
    let path = format!("/api/tasks/{task}/approve");
    breaks_off(&path, &approval(&shown), Some(&other));
    ended(&task, "Stopped because you approved another version.");

    let (task, shown) = begin("Dropped");
    let path = format!("/api/tasks/{task}/drop");
    breaks_off(&path, &dropping(&shown), Some(&stop(&shown)));
    ended(&task, "Stopped because you dropped its task.");

    let new = json!({ "name": "Nights", "goal": "Quiet.", "reachedWhen": "Nothing rings." });
    let made = host.tap(&format!("/api/projects/{project}/initiatives"), &new);
    let it = format!("/api/initiatives/{}", text(&made["id"]));
    let (task, shown) = begin("Completed");
    let to = json!({ "initiativeId": made["id"] });
    host.tap(&format!("/api/tasks/{task}/initiative"), &to);
    let body = completing(&host.get(&it));
    breaks_off(&format!("{it}/complete"), &body, Some(&stop(&shown)));
    ended(&task, "Stopped because you dropped its task.");

    let lead = json!({ "accountId": "stand-in", "startsItself": false });
    let set = format!("/api/projects/{project}/lead");
    host.tap(&set, &lead);
    let hello = json!({ "text": "Hello.", "accountId": "stand-in", "signedIn": "stand-in",
        "generation": 0, "working": false, "newest": 0 });
    host.tap(&format!("{set}/messages"), &hello);
    until("the Lead works", &|| agents() == 1);
    let fresh = json!({ "generation": 1, "working": true, "newest": 1 });
    breaks_off(&format!("{set}/refresh"), &fresh, None);
    until("it is over", &|| {
        host.get("/api/projects")[0]["lead"]["isEnding"] != true
    });
    let talk = host.get(&format!("{set}/messages"));
    assert_eq!(talk[0]["marks"].as_array().unwrap().len(), 1);
    let again = json!({ "text": "Hello again.", "accountId": "stand-in", "signedIn": "stand-in",
        "generation": 1, "working": false, "newest": 1, "mark": talk[0]["marks"][0]["n"] });
    host.tap(&format!("{set}/messages"), &again);
    until("the Lead works again", &|| agents() == 1);
    let was = host.get("/api/projects")[0]["lead"].clone();
    let off = json!({ "startsItself": false, "was": { "accountId": was["accountId"], "startsItself": false },
        "working": 2 });
    breaks_off(&set, &off, None);

    let (task, shown) = begin("Paused");
    let path = format!("/api/projects/{project}/pause");
    let running = host.get(&path)["running"].clone();
    let stops = json!([{ "phaseId": running[0]["phaseId"], "generation": 1 }]);
    let body = json!({ "newest": 0, "stops": stops });
    breaks_off(&path, &body, Some(&stop(&shown)));
    ended(&task, "Stopped because you paused its project.");
}

/// Linux has a guard that nothing gets away from, so only a Mac needs this. Each program writes down
/// its own number and ends by itself.
#[cfg(target_os = "macos")]
#[cfg_attr(on_a_mac_too, doc = "What a dead Host leaves is found in another way")]
#[test]
fn what_hides_from_a_dead_host_is_found_by_the_next_one() {
    let place = Place::new();
    let is_open = protection::is_off();
    let hide = |name: &str, folder: &str, program: &str| {
        let file = place.path(name).display().to_string();
        let bare = if is_open && program.starts_with("\"/bin/") {
            "%ENV = ();"
        } else {
            ""
        };
        format!(
            "perl -MPOSIX -e 'exit if fork; setsid; exit if fork; open F, \">\", \"{file}.new\"; \
             print F $$; close F; rename \"{file}.new\", \"{file}\"; chdir \"{folder}\"; {bare} \
             exec {program}' >/dev/null 2>&1 </dev/null\n"
        )
    };
    let marked = r#"$ENV{NODE}, "-e", "setTimeout(() => {}, 60000)""#;
    let script = hide("marked", "/", marked) + &hide("near", ".", r#""/bin/sleep", "60""#);
    let places = path();
    let mut places = places.split(':').map(|one| PathBuf::from(one).join("node"));
    let node = places.find(|one| one.is_file()).unwrap();
    let script = format!("export NODE='{}'\n{script}", node.display());
    fs::write(place.path("hide.sh"), script).unwrap();
    let hide = place.path("hide.sh");
    place.script(
        "implement",
        &format!("call get_brief {{}}\nrun sh {}\nhang\n", hide.display()),
    );

    let host = Orchard::start(&place);
    let task = host.add_task(&host.add_project(&place), "Quiet hours");
    host.start_phase(&task, "Implement");
    let deadline = Instant::now() + LONG;
    let [marked, near] = ["marked", "near"].map(|name| {
        while !place.path(name).exists() {
            assert!(Instant::now() < deadline, "it never hid");
            sleep(SOON);
        }
        fs::read_to_string(place.path(name)).unwrap()
    });
    host.signal("-KILL");
    host.died();
    let lives = |id: &str| {
        let output = Command::new("/bin/ps")
            .args(["-p", id, "-o", "pid="])
            .output();
        !output.unwrap().stdout.is_empty()
    };
    assert!(lives(&marked) && lives(&near));
    let host = Orchard::start(&place);
    let named = format!("left from this run: sleep ({near}). They began when it did or later");
    loop {
        let log = host.log_text(phase(&host.task(&task), "Implement"));
        if log.contains(&named) {
            break;
        }
        assert!(Instant::now() < deadline, "{log}");
        sleep(SOON);
    }
    let alive = (lives(&marked), lives(&near));
    Command::new("/bin/kill").arg(&near).status().unwrap();
    assert_eq!(alive, (false, true));
    host.stop();
}

/// A Host sees a program that may be the run's while others of the run still come. Then that one hides, and
/// the Host closes before all has ended. No later Host can see it, so this one names it.
#[cfg(target_os = "macos")]
#[cfg_attr(on_a_mac_too, doc = "What a dead Host leaves is found in another way")]
#[test]
fn what_only_one_host_saw_is_named_before_it_closes() {
    let place = Place::new();
    let at = |name: &str| place.path(name).display().to_string();
    let hide = |name: &str, env: &str| {
        let (file, program) = (at(name), at(&format!("{name}.js")));
        format!(
            "perl -MPOSIX -e 'exit if fork; setsid; exit if fork; open F, \">\", \"{file}.new\"; \
             print F $$; close F; rename \"{file}.new\", \"{file}\"; chdir \"/\"; {env}; \
             exec \"node\", \"{program}\"' >/dev/null 2>&1 </dev/null\n"
        )
    };
    let changes = format!(
        r#"const {{ existsSync }} = require("node:fs");
        setInterval(() => existsSync("{}") && process.execve("/bin/sleep", ["sleep", "60"], {{}}), 5);
        setTimeout(() => process.exit(), 60000);"#,
        at("flip")
    );
    let starts = format!(
        r#"const {{ existsSync }} = require("node:fs");
        const {{ ITS, ...env }} = process.env;
        setInterval(() => {{
            if (existsSync("{}")) process.exit();
            require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {{}}, 30000)"],
                {{ detached: true, stdio: "ignore", env: {{ ...env, TMPDIR: ITS }} }});
        }}, 60);
        setTimeout(() => process.exit(), 60000);"#,
        at("enough")
    );
    fs::write(place.path("changes.js"), changes).unwrap();
    fs::write(place.path("starts.js"), starts).unwrap();
    // The system has a name like this for its own, and what comes behind is not read.
    let unsure = "$its = delete $ENV{TMPDIR}; $ENV{main_stack} = 1; $ENV{TMPDIR} = $its";
    let script = hide("changes", unsure) + &hide("starts", "$ENV{ITS} = delete $ENV{TMPDIR}");
    fs::write(place.path("hide.sh"), script).unwrap();
    place.script(
        "implement",
        &format!("call get_brief {{}}\nrun sh {}\nhang\n", at("hide.sh")),
    );

    let host = Orchard::start(&place);
    let task = host.add_task(&host.add_project(&place), "Quiet hours");
    host.start_phase(&task, "Implement");
    let deadline = Instant::now() + LONG;
    let until = |what: &str, done: &dyn Fn() -> bool| {
        while !done() {
            assert!(Instant::now() < deadline, "{what}");
            sleep(SOON);
        }
    };
    let is = |id: &str, name: &str| {
        let output = Command::new("/bin/ps")
            .args(["-p", id, "-o", "comm="])
            .output();
        let said = String::from_utf8(output.unwrap().stdout).unwrap();
        Path::new(said.trim()).ends_with(name)
    };
    let [changes, starts] = ["changes", "starts"].map(|name| {
        until("it never hid", &|| place.path(name).exists());
        let id = fs::read_to_string(place.path(name)).unwrap();
        until("it is no program yet", &|| is(&id, "node"));
        id
    });
    host.signal("-KILL");
    host.died();
    let log = |host: &Orchard| host.log_text(phase(&host.task(&task), "Implement"));
    let host = Orchard::start(&place);
    until("it ended all", &|| {
        log(&host).contains("Something of this agent is still running")
    });
    fs::write(place.path("flip"), "").unwrap();
    until("it does not change", &|| is(&changes, "sleep"));
    // Time for one more try, which no longer sees it.
    sleep(Duration::from_secs(5));
    host.stop();
    fs::write(place.path("enough"), "").unwrap();
    until("new ones still come", &|| !is(&starts, "node"));
    let host = Orchard::start(&place);
    let said = log(&host);
    let is_there = is(&changes, "sleep");
    Command::new("/bin/kill").arg(&changes).status().unwrap();
    assert!(is_there);
    let named = format!("left from this run: sleep ({changes}). They began");
    assert!(said.contains(&named), "{said}");
    host.until(&task, "Implement", |phase| {
        phase["run"]["endedAt"].is_string()
    });
    host.stop();
}

#[test]
fn deleting_checks_that_delivered_work_is_still_on_a_local_branch() {
    let place = Place::new();
    git(
        place.repo().parent().unwrap(),
        &["clone", "--no-local", "repo", "fresh"],
    );
    place.script(
        "implement",
        "write quiet.txt Hush.\ncall finish_phase {\"summary\": \"Quiet\", \"gaps\": []}\nfinish\n",
    );
    let host = Orchard::start(&place);
    let project = host.add_project_with(&place, &json!([]));
    let task = host.add_task(&project, "Quiet hours");
    host.start_phase(&task, "Implement");
    host.until_status(&task, "Implement", "result");
    host.accept(&task, "Implement", false);
    let view = host.until(&task, "Implement", |p| {
        p["delivery"]["state"] == "delivered"
    });
    let branch = text(&phase(&view, "Implement")["branch"]);
    assert_eq!(
        place.git(&["show", &format!("{branch}:quiet.txt")]),
        "Hush."
    );
    let shown = archive(&host, &project);
    assert_eq!(shown["onlyHere"], 0);
    place.git(&["branch", "-m", branch, "renamed"]);
    let read = || host.get("/api/archived-projects")[0].clone();
    assert_eq!(read()["onlyHere"], 0);

    fs::rename(place.repo(), place.path("away")).unwrap();
    let missing = read();
    assert_eq!(missing["onlyHere"], 1);
    fs::rename(place.path("away"), place.repo()).unwrap();
    assert_eq!(delete(&host, &missing).unwrap().0, 409);
    assert_eq!(read()["onlyHere"], 0);

    fs::remove_dir_all(place.repo()).unwrap();
    fs::rename(place.path("fresh"), place.repo()).unwrap();
    let now = read();
    let stale = delete(&host, &shown).map(|(status, _)| status);
    assert_eq!((&now["onlyHere"], stale), (&json!(1), Some(409)));
    assert_eq!(delete(&host, &now), None);
}

#[test]
fn looking_at_a_slow_archive_leaves_other_owner_taps_free() {
    let place = Place::new();
    let other = Place::new();
    let active = Place::new();
    let asked = place.path("asked");
    let slow = place.path("slow");
    place.before_git(&format!(
        r#"case "$*" in "init --quiet --bare"*)
            if [ -f '{}' ]; then
                touch '{}'
                sleep 15
            fi;;
        esac"#,
        slow.display(),
        asked.display()
    ));
    place.script(
        "implement",
        "write quiet.txt Hush.\ncall finish_phase {\"summary\": \"Quiet\", \"gaps\": []}\nfinish\n",
    );
    let host = Orchard::start(&place);
    let first = host.add_project_with(&place, &json!([]));
    let second = host.add_project_with(&other, &json!([]));
    let third = host.add_project_with(&active, &json!([]));
    let task = host.add_task(&first, "Quiet hours");
    host.start_phase(&task, "Implement");
    host.until_status(&task, "Implement", "result");
    host.accept(&task, "Implement", false);
    host.until(&task, "Implement", |p| {
        p["delivery"]["state"] == "delivered"
    });
    assert_eq!(archive(&host, &first)["onlyHere"], 0);

    let path = format!("/api/projects/{second}/archive");
    let card = host.get(&path);
    let seen = json!({ "newest": card["newest"], "openTasks": card["openTasks"],
        "stops": [], "pullRequests": [], "waitedForBy": [] });
    let pause = format!("/api/projects/{third}/pause");
    let newest = host.get(&pause)["newest"].clone();
    fs::write(&slow, "").unwrap();
    std::thread::scope(|scope| {
        let listing = scope.spawn(|| host.tap(&path, &seen));
        until("the first project's repository is being read", || {
            asked.exists()
        });
        host.tap(&pause, &json!({ "newest": newest }));
        assert!(
            !listing.is_finished(),
            "the pause waited for an unrelated repository"
        );
        let listed = listing.join().unwrap();
        assert_eq!(listed[1]["id"], first);
        assert_eq!(
            listed[1]["onlyHere"], 1,
            "a timeout leaves the warning in place"
        );
    });
    fs::remove_file(slow).unwrap();
    assert_eq!(host.get("/api/archived-projects")[1]["onlyHere"], 0);
}
