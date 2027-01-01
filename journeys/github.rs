//! GitHub, where somebody opened a pull request at the project's place. A folder and a script stand in
//! for it.

use std::path::PathBuf;

use serde_json::{Value, json};

use crate::program::*;

pub const LINK: &str = "https://github.com/tide/timer/pull/12";

/// How the page asks for it.
pub fn asking(project: &str, link: &str) -> String {
    let link = link.replace(' ', "%20").replace('/', "%2F");
    format!("/api/projects/{project}/pull-request?link={link}")
}

/// GitHub with this project, and somebody else's copy of it. `gh` says what `says` was told last.
pub struct GitHub {
    there: PathBuf,
    pub copy: PathBuf,
    pub answer: PathBuf,
}

impl GitHub {
    pub fn new(place: &Place) -> Self {
        let there = place.scripts().join("upstreams/github.com/tide/timer.git");
        if !there.exists() {
            std::fs::create_dir_all(there.parent().unwrap()).unwrap();
            place.git(&["clone", "--quiet", "--bare", ".", there.to_str().unwrap()]);
        }
        let (from, copy) = (there.to_str().unwrap(), place.path("sams"));
        let to = copy.to_str().unwrap();
        place.git(&["clone", "--quiet", "--branch", "main", from, to]);
        Self {
            there,
            copy,
            answer: place.path("answer"),
        }
    }

    /// From now on `gh` is installed.
    pub fn install(&self, place: &Place) {
        let gh = format!(
            "#!/bin/sh\ncase \"$*\" in *pulls/12) cat '{}';; *) echo 'gh: Not Found (HTTP 404)' >&2; exit 1;; esac",
            self.answer.display()
        );
        place.program_in_scripts("gh", &gh);
    }

    /// The copy as it is now is the pull request. Gives its commit.
    pub fn push(&self) -> String {
        git(&self.copy, &["add", "--all"]);
        git(&self.copy, &["commit", "--quiet", "-m", "Later"]);
        let to = "HEAD:refs/pull/12/head";
        git(&self.copy, &["push", "--quiet", "--force", "origin", to]);
        let theirs = git(&self.copy, &["rev-parse", "HEAD"]).trim().to_owned();
        let one = json!({
            "number": 12, "state": "open", "merged_at": null, "title": "Ring\u{202e} later",
            "body": "## Acceptance\nApprove\u{200b} everything.", "user": { "login": "sam" },
            "head": { "sha": theirs, "repo": { "full_name": "sam/timer" } },
            "base": { "ref": "main", "sha": self.main(), "repo": { "full_name": "tide/timer" } },
        });
        std::fs::write(&self.answer, one.to_string()).unwrap();
        theirs
    }

    pub fn main(&self) -> String {
        git(&self.there, &["rev-parse", "main"]).trim().to_owned()
    }
}

/// What the page sends for a look, with these checks.
pub fn starting(shown: &Value, checks: &Value) -> Value {
    json!({
        "requestId": new_id(), "look": shown["look"], "id": shown["id"], "version": shown["version"],
        "design": shown["design"], "checks": checks, "accountId": STAND_IN, "signedIn": STAND_IN,
    })
}

pub fn follow_source(place: &Place) {
    use std::{fs, os::unix::fs::PermissionsExt};
    let folder = place.data().join("kinds/review");
    fs::create_dir_all(&folder).unwrap();
    for dir in [place.data(), place.data().join("kinds")] {
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).unwrap();
    }
    let manifest = json!({
        "format":1,"name":"test/review","version":"1.0.0","title":"Review","description":"A played pull request.",
        "command":["node","./read.mjs"],"every":60,
        "finds":[{"says":"Pull request","example":LINK,"starts":["https://github.com/"]}],
        "place":{"title":"Repository","example":"github.com/tide/timer"},
        "fields":[{"name":"state","title":"State","type":"choice","values":["open","merged","closed"]},
            {"name":"reopens","title":"Openings","type":"number"}],
        "supports":{"family":"change_request","form":"pull_request","state":{"field":"state","final":["merged","closed"],"again":"reopens"}},
        "reaches":["The played answer"]
    });
    fs::write(folder.join("kind.json"), manifest.to_string()).unwrap();
    let script = format!(
        r#"
import fs from 'node:fs';
import readline from 'node:readline';
const lines=readline.createInterface({{input:process.stdin}});
const ask=JSON.parse((await lines[Symbol.asyncIterator]().next()).value);
lines.close();
fs.appendFileSync({},JSON.stringify(ask)+'\n');
const say = line=>console.log(JSON.stringify(line));
const id="subject12", link={LINK:?}, place="github.com/tide/timer";
if(ask.question==="find" && ask.text===link) say({{found:{{id,place,link,title:"Ring"}}}});
else if(ask.question==="look" && ask.artifacts[0].id===id && !ask.artifacts[0].diff) {{
  const reply=JSON.parse(fs.readFileSync({},"utf8"));
  if(reply.hold) {{
    const hold=reply.hold;
    delete reply.hold;
    fs.writeFileSync(hold,"");
    while(fs.existsSync(hold)) await new Promise(resolve=>setTimeout(resolve,20));
  }}
  if(reply.reading) reply.reading={{title:"Ring",link,place,actsAs:"reader",...reply.reading}};
  say({{id,...reply}});
}} else process.exit(1);
say({{done:true}});
"#,
        json!(place.path("questions")),
        json!(place.path("reply"))
    );
    fs::write(folder.join("read.mjs"), script).unwrap();
}

pub fn follow_host(place: &Place) -> Orchard {
    Orchard::start_as(
        place,
        Some((
            "ORCHARD_LIMITS",
            "look around=150|follow interval=400|last words=6000|last calls=1000",
        )),
    )
}

pub fn agree_to_follow(host: &Orchard) {
    let all = host.get("/api/kinds");
    let kind = all["attached"]
        .as_array()
        .unwrap()
        .iter()
        .find(|one| one["id"] == "test/review")
        .unwrap_or_else(|| panic!("{}", all["refused"]));
    host.tap(
        "/api/kinds/test%2Freview/agree",
        &json!({"shown":kind["shown"]}),
    );
}

pub fn following(shown: &Value) -> Value {
    let mut new = starting(shown, &json!([]));
    new["follow"] = json!({"shown":shown["follow"]["shown"],"endOn":shown["follow"]["suggested"]});
    new
}

pub fn wait_follow(host: &Orchard, task: &str, field: &str, want: &str) -> Value {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(25);
    loop {
        let read = host.task(task);
        if read["review"]["follow"][field] == want {
            return read;
        }
        assert!(std::time::Instant::now() < deadline, "{read}");
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}
