//! A project whose work goes to GitHub, and the taps that send it. A folder and a script stand in for
//! GitHub, so nothing leaves this computer.

use std::{
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    thread::sleep,
    time::{Duration, Instant},
};

use serde_json::{Value, json};

use crate::program::*;

/// `Implement` adds a line, and the later phases only look. The owner has nothing unfinished in the
/// repository, so they can merge.
pub fn scripts(place: &Place) {
    place.git(&["reset", "--quiet", "--hard"]);
    place.git(&["checkout", "--quiet", "main"]);
    let done = "call finish_phase {\"summary\": \"Done\", \"gaps\": [], \"handled\": \"$ids\"}";
    place.script(
        "default",
        &format!("call take_messages {{}}\n{done}\nfinish\n"),
    );
    let edit = format!("call take_messages {{}}\nappend notes.txt x\n{done}\nfinish\n");
    place.script("implement", &edit);
}

pub fn until(what: &str, is: impl Fn() -> bool) {
    let began = Instant::now();
    while !is() {
        assert!(began.elapsed() < Duration::from_secs(30), "{what}");
        sleep(Duration::from_millis(40));
    }
}

/// In place of GitHub's program. It opens number 7 for whatever the branch has there. The files
/// `public`, `internal`, `renamed`, `nobody`, `refuses`, `broken`, `lost` and `slow` change how it answers,
/// `commits` has those of its pull request, and `account` who is signed in instead of `kim`. Its token
/// is of whoever was signed in when it was printed, until `stopped` is there. `tells` makes it repeat one.
/// `with` has the token of each question, or `own`.
pub const GH: &str = r#"#!/bin/sh
cd 'HERE'
echo "$*" >> asked
echo "$GH_CONFIG_DIR" > login
echo "${GH_TOKEN:-own} $*" >> with
case "$*" in
'auth token --hostname github.com')
    [ -e account ] || echo '{"login":"kim","id":12}' > account
    of=$(sed 's/.*"id":\([0-9]*\).*/\1/' account)
    cp account "made-up-token-of-$of"
    echo "made-up-token-of-$of"
    exit;;
esac
if [ -n "$GH_TOKEN" ]; then
    [ ! -e stopped ] || { echo 'gh: Bad credentials (HTTP 401)' >&2; exit 1; }
    [ ! -e tells ] || { echo "gh: No answer for $GH_TOKEN (HTTP 502)" >&2; exit 1; }
fi
case "$*" in
*--include*)
    printf 'HTTP/2.0 200 OK\n\n'
    private=true; [ ! -e public ] || private=false
    who=private; [ ! -e internal ] || who=internal
    name=tide/timer; [ ! -e renamed ] || name=tide/clock
    echo "{\"full_name\":\"$name\",\"private\":$private,\"visibility\":\"$who\",\"permissions\":{\"push\":true}}";;
*POST*)
    cat > posted
    while [ -e slow ]; do sleep 0.05; done
    [ ! -e refuses ] || { echo 'gh: Validation Failed (HTTP 422)' >&2; exit 1; }
    [ ! -e broken ] || { echo 'gh: Bad gateway (HTTP 502)' >&2; exit 1; }
    head=$(sed 's/.*"head":"\([^"]*\)".*/\1/' posted)
    sha=$(git --git-dir='THERE' rev-parse "refs/heads/$head")
    number=$(cat number 2>/dev/null || echo 7)
    draft=false; ! grep -q '"draft":true' posted || draft=true
    says=$(sed 's/.*\("title":"[^"]*"\).*/\1/' posted)
    body=$(sed -E 's/.*("body":"([^"\\]|\\.)*").*/\1/' posted)
    one="{\"number\":$number,$says,$body,\"user\":{\"login\":\"kim\"},\"state\":\"open\",\"draft\":$draft,\"merged_at\":null,\"head\":{\"sha\":\"$sha\",\"repo\":{\"full_name\":\"tide/timer\"}},\"base\":{\"ref\":\"main\",\"repo\":{\"full_name\":\"tide/timer\"}}}"
    printf '%s\n' "[$one]" > all
    [ ! -e lost ] || { echo 'error connecting to api.github.com' >&2; exit 1; }
    printf '%s\n' "$one";;
*'GET user')
    [ ! -e nobody ] || { echo 'gh: Resource not accessible by integration (HTTP 403)' >&2; exit 1; }
    cat "${GH_TOKEN:-account}" 2>/dev/null || echo '{"login":"kim","id":12}';;
*commits*) cat commits 2>/dev/null || echo '[]';;
*pulls/*)
    asked="$*"; one="${asked##*pulls/}"
    [ ! -e "silent-$one" ] || { echo 'error connecting to api.github.com' >&2; exit 1; }
    [ ! -e "gone-$one" ] || { echo 'gh: Not Found (HTTP 404)' >&2; exit 1; }
    [ ! -e "$one" ] || all="$one"
    sed 's/^\[//; s/\]$//' "${all-all}";;
*) cat all;;
esac
"#;

/// The place where the project's work goes, and the folder of [`GH`].
pub fn made_up_github(place: &Place) -> (PathBuf, PathBuf) {
    scripts(place);
    let there = place.scripts().join("upstreams/github.com/tide/timer.git");
    std::fs::create_dir_all(there.parent().unwrap()).unwrap();
    place.git(&["clone", "--quiet", "--bare", ".", there.to_str().unwrap()]);
    place.git(&["config", "user.name", "Kim"]);
    place.git(&["config", "user.email", "kim@example.com"]);
    let github = place.path("github");
    std::fs::create_dir_all(&github).unwrap();
    std::fs::write(github.join("all"), "[]").unwrap();
    // In this order, because the one name ends like the other.
    let gh = GH.replace("THERE", there.to_str().unwrap());
    let gh = gh.replace("HERE", github.to_str().unwrap());
    place.program_in_scripts("gh", &gh);
    (there, github)
}

/// A project with a finished task.
pub fn finished_task(orchard: &Orchard, place: &Place) -> (String, String) {
    let project = orchard.add_project_with(place, &json!([]));
    let at = json!({ "host": "github.com", "repository": "tide/timer", "branch": "main" });
    let path = format!("/api/projects/{project}/upstream");
    orchard.tap(&path, &json!({ "upstream": at }));
    let task = orchard.add_task(&project, "Alarms");
    orchard.accept_all(&task);
    (project, task)
}

/// How it stands once try number `tries` has ended.
pub fn ended(orchard: &Orchard, task: &str, tries: i64) -> Value {
    let sent = || orchard.task(task)["pullRequest"].clone();
    until("the try has ended", || {
        let sent = sent();
        sent["state"] != "sending" && sent["shown"]["tries"] == tries
    });
    sent()
}

/// The tap for what the page shows, with nothing changed by the owner.
pub fn send_all(would: &Value) -> Value {
    let mut body = json!({
        "sends": would["sends"], "title": would["title"], "text": would["text"],
    });
    if !would["instead"].is_null() {
        body["instead"] = would["instead"].clone();
    }
    body
}

/// The owner takes back what they accepted, with a note. Gives how the phases were.
pub fn reopen(orchard: &Orchard, task: &str, note: &str) -> Vec<Value> {
    let was = orchard.task(task);
    let phases = was["phaseDetails"].as_array().unwrap();
    let undoes = phases[1..]
        .iter()
        .filter(|phase| !phase["result"].is_null())
        .map(|phase| phase["result"]["id"].clone());
    let saves = phases[1..]
        .iter()
        .filter(|phase| !phase["save"].is_null())
        .map(|phase| json!({ "phaseId": phase["id"], "number": phase["save"]["number"] }));
    let body = json!({
        "resultId": phases[0]["result"]["id"], "publication": 1,
        "undoes": undoes.collect::<Vec<_>>(), "closes": [], "saves": saves.collect::<Vec<_>>(),
        "note": note,
    });
    orchard.tap(
        &format!("/api/phases/{}/reopen", text(&phases[0]["id"])),
        &body,
    );
    phases.clone()
}

/// The owner reopens the work with a note, and accepts what comes of it.
pub fn better(orchard: &Orchard, task: &str, note: &str) {
    for phase in reopen(orchard, task, note) {
        let name = text(&phase["name"]);
        orchard.resume(task, name);
        orchard.until_status(task, name, "result");
        orchard.accept(task, name, true);
    }
}

/// As at GitHub, an open pull request has whatever its branch has. While `lags` is there, the push
/// gets no answer and the pull request shows nothing of it.
pub fn follows_its_branch(there: &Path, github: &Path) {
    let follows = format!(
        "cd '{}'\nwhile read old new ref; do\n\
         touch arrived; [ ! -e lags ] || {{ while [ -e lags ]; do sleep 0.05; done; exit; }}\n\
         for one in all 7 8 9; do\n\
         grep -q '\"state\":\"open\"' $one 2>/dev/null || continue\n\
         sed \"s/$old/$new/\" $one > new && mv new $one\ndone\ndone\n\
         [ ! -e reopens ] || mv reopens 7",
        github.display()
    );
    hook(there, "post-receive", &follows);
}

pub fn hook(there: &Path, name: &str, script: &str) {
    let hook = there.join("hooks").join(name);
    std::fs::write(&hook, format!("#!/bin/sh\n{script}\n")).unwrap();
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
}
