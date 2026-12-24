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
