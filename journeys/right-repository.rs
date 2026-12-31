// Guards rights, tap, leaves: work goes only to the repository that the owner saw
// Runs with: outside
// In Orchard: no, A local port, and to start a sandbox for a project's checks
//! A folder can say that it belongs to any repository on this computer. The owner sees which one
//! before they connect it, and Orchard never uses another one after that.

mod program;

use std::{
    fs,
    path::Path,
    process::{Command, Stdio},
    time::SystemTime,
};

use program::*;
use serde_json::{Value, json};

const BUILD: &str = "Implement";
const FINISH: &str = "write quiet.txt Hush.\n\
    call finish_phase {\"summary\": \"Quiet\", \"gaps\": []}\nfinish\n";

/// Every branch of a repository, with its commit.
fn branches(repo: &Path) -> String {
    let format = "--format=%(refname) %(objectname)";
    git(repo, &["for-each-ref", format, "refs/heads"])
}

/// The commit where the folder stands.
fn last(repo: &Path) -> String {
    git(repo, &["rev-parse", "HEAD"]).trim().to_owned()
}

fn look(host: &Orchard, folder: &Path) -> Value {
    host.get(&format!("/api/repository?folder={}", folder.display()))
}

fn project(folder: &Path, git: &Value) -> Value {
    json!({
        "name": "Bells", "repo": folder, "git": git, "base": "main",
        "checks": [{ "name": "Has a README", "command": ["test", "-s", "README.md"] }],
    })
}

/// Another repository of the owner, with a branch `main` and a file of its own.
fn private_one(place: &Place) -> std::path::PathBuf {
    let other = place.path("private");
    git(
        place.path("").as_path(),
        &["init", "--quiet", "--initial-branch=main", "private"],
    );
    fs::write(other.join("README.md"), "Secrets\n").unwrap();
    git(&other, &["add", "."]);
    git(&other, &["commit", "--quiet", "--message=Secrets"]);
    other
}

#[cfg_attr(on_a_mac_too, doc = "Links, and folders with two names")]
#[test]
fn a_folder_that_belongs_elsewhere_needs_exactly_the_path_the_owner_saw() {
    let place = Place::new();
    place.script("implement", FINISH);
    let other = private_one(&place);
    let host = Orchard::start(&place);
    assert_eq!(
        look(&host, &place.repo()),
        json!({
            "git": place.repo().join(".git"), "inside": true, "branch": "own-work",
            "commit": last(&place.repo()), "checks": [], "branches": ["main", "own-work"],
        })
    );

    // Something downloaded can look like a project and be another one.
    let folder = place.path("download");
    fs::create_dir(&folder).unwrap();
    let elsewhere = format!("gitdir: {}\n", other.join(".git").display());
    fs::write(folder.join(".git"), &elsewhere).unwrap();
    let seen = look(&host, &folder);
    assert_eq!(
        seen,
        json!({
            "git": other.join(".git"), "inside": false, "branch": "main", "commit": last(&other),
            "checks": [], "branches": ["main"],
        })
    );

    // A tap that shows another path, or none, connects nothing.
    let own = json!(folder.join(".git"));
    let (status, why) = host.refused("/api/projects", &project(&folder, &own));
    assert_eq!(status, 409);
    assert!(why.contains(other.join(".git").to_str().unwrap()), "{why}");
    let mut silent = project(&folder, &own);
    silent.as_object_mut().unwrap().remove("git");
    assert_eq!(host.refused("/api/projects", &silent).0, 400);

    // Neither does a tap for what was there a moment ago.
    let real = format!("gitdir: {}\n", place.repo().join(".git").display());
    fs::write(folder.join(".git"), real).unwrap();
    assert_eq!(
        host.refused("/api/projects", &project(&folder, &seen["git"]))
            .0,
        409
    );
    assert_eq!(host.get("/api/projects"), json!([]));

    // With the path that is there and that they saw, it works as any other.
    let seen = look(&host, &folder);
    assert_eq!(seen["inside"], false);
    let added = host.tap("/api/projects", &project(&folder, &seen["git"]));
    assert_eq!(added["git"], seen["git"]);
    let task = host.add_task(text(&added["id"]), "Quiet hours");
    host.start_phase(&task, BUILD);
    host.until_status(&task, BUILD, "result");
    host.until_checked(&task, BUILD);
    let done = host.accept(&task, BUILD, false);
    assert_eq!(phase(&done, BUILD)["delivery"]["state"], "delivered");
    let branch = text(&phase(&done, BUILD)["branch"]);
    assert!(branches(&place.repo()).contains(branch));

    // One branch belongs to one project, whichever folder leads to it.
    let again = project(&place.repo(), &seen["git"]);
    let (_, why) = host.refused("/api/projects", &again);
    assert!(why.contains("already uses this branch"), "{why}");
}

/// The owner finds a repository from the page, and gets it with what fits to it.
#[cfg_attr(on_a_mac_too, doc = "Links, and folders with two names")]
#[test]
fn a_repository_is_chosen_from_the_folders_and_brings_its_checks() {
    let place = Place::new();
    let host = Orchard::start(&place);
    let own = place.repo();
    let around = own.parent().unwrap().canonicalize().unwrap();
    fs::write(own.join("Cargo.toml"), "[package]\n").unwrap();
    fs::create_dir(around.join("notes")).unwrap();
    fs::write(around.join("a file"), "").unwrap();

    let seen = host.get(&format!("/api/folders?at={}", around.display()));
    assert_eq!(seen["at"], json!(around));
    assert_eq!(seen["up"], json!(around.parent().unwrap()));
    let all = seen["folders"].as_array().unwrap();
    let named = |name: &str| all.iter().find(|one| one["name"] == name);
    let repository = own.file_name().unwrap().to_str().unwrap();
    assert_eq!(named(repository).unwrap()["isRepository"], true);
    assert_eq!(named("notes").unwrap()["isRepository"], false);
    assert!(named("a file").is_none());
    for (at, status) in [("code", 400), ("/no/such/folder", 404)] {
        let (got, _) = host.try_get(&format!("/api/folders?at={at}")).unwrap();
        assert_eq!(got, status, "{at}");
    }

    let seen = look(&host, &own);
    assert_eq!(
        seen["checks"],
        json!([{ "name": "Tests", "command": ["cargo", "test"] }])
    );
    // What the owner takes counts from the first moment, and nothing of it has to be asked again.
    let how = json!({ "command": ["python3", "-m", "http.server"], "opens": "/" });
    let mut new = project(&own, &seen["git"]);
    new["checks"] = seen["checks"].clone();
    new["howToTry"] = how.clone();
    new["howToTry"]["command"] = json!([]);
    assert_eq!(host.refused("/api/projects", &new).0, 400);
    new["howToTry"] = how.clone();
    let added = host.tap("/api/projects", &new);
    assert_eq!(
        (&added["checks"], &added["howToTry"]),
        (&seen["checks"], &how)
    );
    assert_eq!(host.get("/api/projects")[0]["howToTry"], how);

    // Beside that one is where the next one most likely is.
    let beside = own.canonicalize().unwrap();
    assert_eq!(
        host.get("/api/folders")["at"],
        json!(beside.parent().unwrap())
    );
}

/// The folder is swapped while a result waits for the owner.
#[cfg_attr(on_a_mac_too, doc = "Links, and folders with two names")]
#[test]
fn a_folder_that_leads_elsewhere_now_gets_and_gives_nothing() {
    let place = Place::new();
    place.script("implement", FINISH);
    let other = private_one(&place);
    let host = Orchard::start(&place);
    let project = host.add_project(&place);
    let task = &host.add_task(&project, "Quiet hours");
    let late = &host.add_task(&project, "Louder days");
    host.start_phase(task, BUILD);
    host.until_status(task, BUILD, "result");
    host.until_checked(task, BUILD);

    let (own, aside) = (place.repo().join(".git"), place.path("aside.git"));
    let before = (branches(&place.repo()), branches(&other));
    for link in [true, false] {
        fs::rename(&own, &aside).unwrap();
        if link {
            std::os::unix::fs::symlink(other.join(".git"), &own).unwrap();
        } else {
            let elsewhere = format!("gitdir: {}\n", other.join(".git").display());
            fs::write(&own, elsewhere).unwrap();
        }
        if link {
            // The owner's tap counts. Only the branch does not go anywhere.
            host.accept(task, BUILD, false);
        } else {
            let view = host.task(task);
            let (path, body) = retry(&view, "branch");
            host.tap(&path, &body);
        }
        let view = host.task(task);
        let delivery = &phase(&view, BUILD)["delivery"];
        assert_eq!(delivery["state"], "failed", "{delivery}");
        let why = text(&delivery["why"]);
        let (now, was) = (other.join(".git"), own.display().to_string());
        assert!(why.contains(now.to_str().unwrap()), "{why}");
        assert!(
            why.contains(&format!("You connected the one at {was}")),
            "{why}"
        );

        // Nothing starts from there either.
        let shown = host.task(late);
        let (path, mut start) = start(&shown, BUILD);
        start["baseCommit"] = git(&other, &["rev-parse", "main"]).into();
        let (_, why) = host.refused(&path, &start);
        assert!(why.contains("You connected the one at"), "{why}");
        fs::remove_file(&own).unwrap();
        fs::rename(&aside, &own).unwrap();
        assert_eq!((branches(&place.repo()), branches(&other)), before);
    }

    // Put back, everything goes on. Orchard's own copy never saw the other repository.
    let view = host.task(task);
    let (path, body) = retry(&view, "branch");
    let given = host.tap(&path, &body);
    assert_eq!(phase(&given, BUILD)["delivery"]["state"], "delivered");
    let foreign = git(&other, &["rev-parse", "main"]);
    let copies = fs::read_dir(place.data().join("private/projects")).unwrap();
    for copy in copies {
        let objects = ["cat-file", "--batch-check", "--batch-all-objects"];
        assert!(!git(&copy.unwrap().path(), &objects).contains(&foreign));
    }
}

#[test]
fn one_answer_has_the_tasks_of_every_project() {
    let place = Place::new();
    let other = private_one(&place);
    let host = Orchard::start(&place);
    assert_eq!(host.get("/api/tasks"), json!([]));
    let bells = host.add_project(&place);
    let more = host.tap(
        "/api/projects",
        &project(&other, &json!(other.join(".git"))),
    );
    let more = text(&more["id"]);
    let ids = [
        host.add_task(&bells, "Quiet hours"),
        host.add_task(more, "Louder days"),
        host.add_task(&bells, "Louder days"),
    ];

    let all = host.get("/api/tasks");
    let all = all.as_array().unwrap();
    assert_eq!(all.len(), 3);
    for id in &ids {
        assert!(all.iter().any(|task| task["id"] == **id), "{all:#?}");
    }
    // Each one is the same as in the answer about its own project.
    for project in [bells.as_str(), more] {
        let own: Vec<_> = all
            .iter()
            .filter(|task| task["projectId"] == project)
            .collect();
        assert_eq!(
            json!(own),
            host.get(&format!("/api/projects/{project}/tasks"))
        );
    }
}

/// What the owner sees of their own repository.
fn state(repo: &Path) -> [String; 4] {
    [
        git(repo, &["for-each-ref"]),
        git(repo, &["status", "--porcelain", "--branch"]),
        fs::read_to_string(repo.join(".git/config")).unwrap(),
        git(repo, &["rev-parse", "HEAD"]),
    ]
}

/// As the owner would paste it. What it printed, with what went wrong.
fn paste(command: &str) -> String {
    let mut shell = Command::new("sh");
    let ran = shell.args(["-c", command]).env("PATH", path());
    let ran = ran.stdin(Stdio::null()).output().unwrap();
    let said = [ran.stdout, ran.stderr].concat();
    String::from_utf8(said).unwrap()
}

#[cfg_attr(on_a_mac_too, doc = "It has its own git and its own sh")]
#[test]
fn the_owner_tests_exactly_the_result_they_see_and_that_decides_nothing() {
    let place = Place::new();
    // The folder has signs of a shell in its name, and the project keeps its hooks in its files.
    let folder = place.path("it's $HOME; bells");
    let at = folder.to_str().unwrap();
    git(
        &place.path(""),
        &["init", "--quiet", "--initial-branch=main", at],
    );
    fs::create_dir(folder.join(".hooks")).unwrap();
    let hook = folder.join(".hooks/post-checkout");
    write_program(&hook, "#!/bin/sh\ntouch the-owners-ran\n");
    // Git runs both when it looks for changes.
    for name in ["post-index-change", "monitor"] {
        write_program(&folder.join(".hooks").join(name), "#!/bin/sh\n");
    }
    fs::write(folder.join("README.md"), "Bells\n").unwrap();
    git(&folder, &["add", "."]);
    git(&folder, &["commit", "--quiet", "--message=Bells"]);
    git(&folder, &["config", "core.hooksPath", ".hooks"]);
    git(&folder, &["config", "core.fsmonitor", ".hooks/monitor"]);
    fs::write(folder.join("README.md"), "Bells, unfinished\n").unwrap();

    let marks = ["index", "monitor"].map(|name| place.path(&format!("the-agents-{name}-ran")));
    let steps = format!(
        "call take_messages {{}}\nappend .hooks/post-checkout touch the-agent-ran\n\
         append .hooks/post-index-change touch {}\nappend .hooks/monitor touch {}\n\
         append quiet.txt Hush.\n\
         call finish_phase {{\"summary\": \"Quiet\", \"gaps\": [], \"handled\": \"$ids\"}}\nfinish\n",
        marks[0].display(),
        marks[1].display()
    );
    place.script("implement", &steps);
    let host = Orchard::start(&place);
    let own = json!(folder.join(".git"));
    let bells = host.tap("/api/projects", &project(&folder, &own));
    let bells = text(&bells["id"]).to_owned();
    let waits = |task: &str| {
        host.until_status(task, BUILD, "result");
        phase(&host.until_checked(task, BUILD), BUILD)["result"].clone()
    };
    let task = &host.add_task(&bells, "Quiet hours");
    host.start_phase(task, BUILD);
    let result = waits(task);
    let first = result["testIt"].clone();
    let (taking, new) = (text(&first["take"]), Path::new(text(&first["folder"])));
    let before = state(&folder);

    // Without the switch, git runs the owner's own hook on the agent's files.
    let open = taking.replace(" -c core.hooksPath=/dev/null", "");
    assert_ne!(open, taking);
    paste(&open);
    let ran = |name: &str| new.join(name).exists();
    assert!(ran("the-owners-ran") && !ran("the-agent-ran"));
    git(
        &folder,
        &["worktree", "remove", "--force", new.to_str().unwrap()],
    );

    let said = paste(taking);
    assert!(!said.contains("No folder was made"), "{said}");
    assert!(!ran("the-owners-ran") && !ran("the-agent-ran"));
    assert_eq!(
        fs::read_to_string(new.join("quiet.txt")).unwrap(),
        "Hush.\n"
    );
    assert_eq!(git(new, &["rev-parse", "HEAD"]).trim(), result["commit"]);
    assert_eq!(state(&folder), before);
    let still = phase(&host.task(task), BUILD).clone();
    assert_eq!(
        (&still["status"], &still["result"]),
        (&json!("result"), &result)
    );

    // Why the page warns of git too: inside the folder, the hook is the agent's.
    git(new, &["checkout", "--quiet", "--detach"]);
    assert!(ran("the-agent-ran"));
    fs::remove_file(new.join("the-agent-ran")).unwrap();
    fs::remove_file(new.join("the-owners-ran")).unwrap();

    // Twice changes nothing and says so.
    let said = paste(taking);
    assert!(
        said.contains("already exists") && said.contains("No folder was made"),
        "{said}"
    );

    // Without the switches, removing it runs what the agent wrote.
    let remove = text(&first["remove"]);
    let both = " -c core.hooksPath=/dev/null -c core.fsmonitor=false";
    let forget = || marks.each_ref().map(|mark| fs::remove_file(mark).is_ok());
    let stir = || {
        let readme = fs::File::options().append(true).open(new.join("README.md"));
        readme
            .unwrap()
            .set_modified(SystemTime::UNIX_EPOCH)
            .unwrap();
        forget();
    };
    stir();
    paste(&remove.replace(both, ""));
    assert_eq!((forget(), new.exists()), ([true, true], false));
    paste(taking);
    stir();
    assert_eq!(paste(remove), "");
    assert_eq!((forget(), new.exists()), ([false, false], false));

    // A newer result comes while the owner still has the old command. It gives what they saw.
    let (at, mut back) = decide(&host.task(task), BUILD, "send_back");
    back["note"] = "Quieter".into();
    host.tap(&at, &back);
    let sent = host.until_status(task, BUILD, "continue");
    assert_eq!(phase(&sent, BUILD)["result"]["testIt"], Value::Null);
    host.resume(task, BUILD);
    let newer = waits(task);
    assert_ne!(newer["testIt"]["take"], first["take"]);
    paste(taking);
    assert_eq!(git(new, &["rev-parse", "HEAD"]).trim(), result["commit"]);

    // Accepting goes on as always beside that folder, which stays.
    let done = host.accept(task, BUILD, false);
    let done = phase(&done, BUILD);
    assert_eq!(done["delivery"]["state"], "delivered");
    assert_eq!(done["result"]["testIt"], Value::Null);
    assert!(new.exists());

    // Orchard's copy does not have a commit any more, and then the whole copy is gone.
    let task = &host.add_task(&bells, "Louder days");
    host.start_phase(task, BUILD);
    let old = waits(task)["testIt"].clone();
    host.stop();
    let copy = place
        .data()
        .join("private/projects")
        .join(format!("{bells}.git"));
    let heads = git(
        &copy,
        &["for-each-ref", "--format=%(refname)", "refs/heads"],
    );
    for head in heads.lines() {
        git(&copy, &["update-ref", "-d", head]);
    }
    git(
        &copy,
        &["-c", "gc.reflogExpire=now", "gc", "--quiet", "--prune=now"],
    );
    let before = state(&folder);
    for gone in ["not our ref", "does not appear to be a git repository"] {
        let said = paste(text(&old["take"]));
        assert!(said.contains(gone), "{said}");
        assert!(
            said.contains("Orchard does not have it any more. Look at the task"),
            "{said}"
        );
        assert!(!Path::new(text(&old["folder"])).exists());
        assert_eq!(state(&folder), before);
        let _ = fs::remove_dir_all(&copy);
    }
}
