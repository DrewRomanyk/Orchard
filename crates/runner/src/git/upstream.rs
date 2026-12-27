//! Orchard only reads the branch here.

use std::{
    fmt,
    path::{Path, PathBuf},
    time::Duration,
};

use super::{
    Commit, FETCH, Project,
    command::{Git, said},
};
use crate::error::{Result, refused};

/// Orchard's copy has nearly everything already, so this is for a slow network.
const READING: Duration = Duration::from_secs(60);

/// GitHub can take a moment to show what was sent.
const AGAIN: Duration = Duration::from_secs(1);

#[derive(Debug, Clone)]
pub struct Upstream {
    pub(super) host: String,
    pub(super) repository: String,
    pub(super) address: String,
    pub(super) branch: String,
    /// All of it for people.
    pub(super) name: String,
    /// How long after the first look it is looked again whether what was sent is there.
    pub(super) again: Duration,
}

/// It gives git the owner's sign-in for one call. Orchard never sees it.
#[derive(Clone)]
pub struct SignIn {
    /// Such as `gh`, which has to understand `auth git-credential`.
    pub program: PathBuf,
    /// What it needs to find the sign-in.
    pub env: Vec<(String, String)>,
}

/// Without what the variables hold, because one of them can be the sign-in itself.
impl fmt::Debug for SignIn {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let names = self.env.iter().map(|(name, _)| name);
        f.debug_struct("SignIn")
            .field("program", &self.program)
            .field("env", &names.collect::<Vec<_>>())
            .finish()
    }
}

/// Which of two commits contains the other.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Newer {
    First,
    Second,
    /// Each has something that the other has not.
    Neither,
}

impl Upstream {
    /// `repository` is `owner/name`. No user, port or anything else of an address gets through, so
    /// what the owner reads on the page is all of it.
    pub fn at(host: &str, repository: &str, branch: &str) -> Result<Self> {
        let word = |text: &str| {
            let plain = |c: char| c.is_ascii_alphanumeric() || "-_.".contains(c);
            (1..=100).contains(&text.len())
                && text.chars().all(plain)
                && !text.starts_with(['-', '.'])
                && !text.contains("..")
        };
        let parts: Vec<_> = repository.split('/').collect();
        if !(word(host) && host.contains('.') && !host.contains('_')) {
            return refused("The host has to be a name such as github.com");
        }
        if parts.len() != 2 || !parts.iter().all(|part| word(part)) {
            return refused("The repository has to be its owner and its name, such as tide/timer");
        }
        Ok(Self {
            host: host.into(),
            repository: repository.into(),
            address: format!("https://{host}/{repository}.git"),
            branch: branch.into(),
            name: format!("{branch} at {host}/{repository}"),
            again: AGAIN,
        })
    }

    /// For tests.
    pub fn stand_in(self, repositories: &Path) -> Self {
        let place = self.address.trim_start_matches("https://");
        let address = repositories.join(place).to_string_lossy().into_owned();
        Self { address, ..self }
    }

    /// For tests that are not about this pause. `limit` gets the real one.
    pub fn looked_at_again_after(self, limit: impl Fn(Duration) -> Duration) -> Self {
        let again = limit(self.again);
        Self { again, ..self }
    }
}

impl Project {
    /// Reads its newest commit now. It asks nobody anything, runs no hook, follows no other
    /// address and brings nothing but this branch.
    pub fn read_upstream(&self, from: &Upstream, sign_in: Option<&SignIn>) -> Result<Commit> {
        let branch = format!("refs/heads/{}", from.branch);
        let valid = self.git().args(["check-ref-format", &branch]).output(b"")?;
        if !valid.status.success() {
            return refused("That is not a branch name");
        }
        let to = self.reference_of(from)?;
        let fetched = self
            .toward(from, sign_in)
            .args(FETCH)
            .arg("--")
            .arg(&from.address)
            .arg(format!("+{branch}:{to}"))
            .output_within(READING, b"")?;
        if !fetched.status.success() {
            let said = said(&fetched.stderr, 300);
            return refused(format!(
                "The branch {} could not be read: {said}",
                from.name
            ));
        }
        let read = self.at(&to)?;
        read.map_or_else(|| refused("The branch was not read"), Ok)
    }

    /// With the owner's sign-in for this one call. Git may reach this one address.
    pub(super) fn toward(&self, to: &Upstream, sign_in: Option<&SignIn>) -> Git {
        let git = self.git();
        if !to.address.starts_with("https://") {
            return git;
        }
        let git = git
            .set("protocol.https.allow", "always")
            .set("http.followRedirects", "false");
        match sign_in {
            Some(sign_in) => sign_in.give(git),
            None => git,
        }
    }

    /// Another host, repository or branch is another reference. A name can be longer than a file's
    /// may be, so git makes an ID of it.
    fn reference_of(&self, upstream: &Upstream) -> Result<String> {
        let id = self.git().args(["hash-object", "--stdin"]);
        let id = id.word(upstream.name.as_bytes())?;
        Ok(format!("refs/orchard/upstream/{id}"))
    }

    /// Its newest commit when it was last read, also by an earlier Host.
    pub fn known_upstream(&self, from: &Upstream) -> Result<Option<Commit>> {
        self.at(&self.reference_of(from)?)
    }

    /// Both are in this copy. Of the same commit it is the first.
    pub fn newer(&self, first: &Commit, second: &Commit) -> Result<Newer> {
        Ok(match self.is_ancestor(second, first)? {
            true => Newer::First,
            false if self.is_ancestor(first, second)? => Newer::Second,
            false => Newer::Neither,
        })
    }
}

impl SignIn {
    fn give(&self, git: Git) -> Git {
        // Git hands this to a shell.
        let quoted = |text: &str| format!("'{}'", text.replace('\'', r"'\''"));
        let program = quoted(&self.program.to_string_lossy());
        let home = self.env.iter().find(|(name, _)| name == "HOME");
        // Only the program gets the owner's home. Git would send what `.netrc` there has for every
        // host to any host.
        let home = home.map(|(_, home)| format!("HOME={} ", quoted(home)));
        let helper = format!("!{}{program} auth git-credential", home.unwrap_or_default());
        let env = self.env.iter().filter(|(name, _)| name != "HOME");
        env.fold(
            git.set("credential.helper", &helper)
                .env("HOME", "/dev/null"),
            |git, (name, value)| git.env(name, value),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, process::Command};

    #[test]
    fn an_address_is_only_what_the_owner_reads() {
        let good = Upstream::at("github.com", "tide/timer.js", "next").unwrap();
        assert_eq!(good.address, "https://github.com/tide/timer.js.git");
        for (host, repository) in [
            ("github.com:8080", "tide/timer"),
            ("me@github.com", "tide/timer"),
            ("-github.com", "tide/timer"),
            ("localhost", "tide/timer"),
            ("github.com", "timer"),
            ("github.com", "tide/timer/more"),
            ("github.com", "../timer"),
            ("github.com", "tide/ti mer"),
            ("github.com", "tide/timer?x"),
            ("github.com", ""),
        ] {
            assert!(
                Upstream::at(host, repository, "next").is_err(),
                "{host} {repository}"
            );
        }
    }

    #[test]
    fn the_sign_in_is_asked_once_and_not_kept() {
        let dir = tempfile::tempdir().unwrap();
        let copy = Project::open(&dir.path().join("copy")).unwrap();
        let program = dir.path().join("it's gh");
        let sign_in = SignIn {
            program,
            env: vec![("HOME".into(), "/home/kim".into())],
        };
        let command = sign_in.give(copy.git()).command();
        let env: Vec<_> = command.get_envs().filter_map(|(_, value)| value).collect();
        let helper = format!(
            r"!HOME='/home/kim' '{}/it'\''s gh' auth git-credential",
            dir.path().display()
        );
        assert!(env.iter().any(|value| *value == helper.as_str()), "{env:?}");
        assert!(!env.iter().any(|value| *value == "/home/kim"), "{env:?}");
        let settings = std::fs::read_to_string(dir.path().join("copy/config")).unwrap();
        assert!(!settings.contains("credential"), "{settings}");
    }

    /// A server that asks for a sign-in and then sends whoever has one to another address.
    const SENDS_ON: &str = r#"
        const fs = require("fs");
        const own = "/tide/timer.git";
        const certificate = { key: fs.readFileSync("key"), cert: fs.readFileSync("cert") };
        require("https").createServer(certificate, (asked, answer) => {
            const given = (asked.headers.authorization ?? "").replace("Basic ", "");
            const at = asked.url.split("?")[0];
            fs.appendFileSync("log", `${at} ${Buffer.from(given, "base64")}\n`);
            if (!at.startsWith(own)) answer.writeHead(200);
            else if (!given) answer.writeHead(401, { "www-authenticate": "Basic realm=x" });
            else answer.writeHead(301, { location: "/elsewhere.git" + asked.url.slice(own.length) });
            answer.end();
        }).listen(0, "127.0.0.1", function () { console.log(this.address().port); });
    "#;

    /// Reads from that server with this program in place of `gh`, and gives what the server heard. `held`
    /// takes the token before somebody else signs in.
    fn heard(gh: &str, held: bool) -> String {
        use std::{io::BufRead, os::unix::fs::PermissionsExt, process::Stdio};
        let dir = tempfile::tempdir().unwrap();
        let at = |name: &str| dir.path().join(name);
        for program in ["openssl", "node"] {
            let found = Command::new(program).arg("version").output();
            assert!(found.is_ok(), "This test needs {program} in the PATH.");
        }
        let made = Command::new("openssl")
            .args([
                "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2",
            ])
            .args(["-subj", "/CN=localhost", "-keyout", "key", "-out", "cert"])
            .current_dir(dir.path())
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
        let mut server = Command::new("node")
            .args(["-e", SENDS_ON])
            .current_dir(dir.path())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut port = String::new();
        let said = server.stdout.take().unwrap();
        std::io::BufReader::new(said).read_line(&mut port).unwrap();

        fs::write(at("gh"), gh).unwrap();
        fs::write(at("account"), "kim").unwrap();
        fs::set_permissions(at("gh"), fs::Permissions::from_mode(0o755)).unwrap();
        fs::write(at(".netrc"), "default login everyone password y\n").unwrap();
        let env = [
            ("HOME", dir.path().to_str().unwrap()),
            ("GIT_SSL_NO_VERIFY", "1"),
        ];
        let mut sign_in = SignIn {
            program: at("gh"),
            env: env.map(|(name, value)| (name.into(), value.into())).into(),
        };
        let from = Upstream {
            address: format!("https://127.0.0.1:{}/tide/timer.git", port.trim()),
            ..Upstream::at("github.com", "tide/timer", "next").unwrap()
        };
        let copy = Project::open(&at("copy")).unwrap();
        if held {
            sign_in = sign_in.hold(&from).unwrap().sign_in;
            fs::write(at("account"), "lee").unwrap();
        }
        let read = copy.read_upstream(&from, Some(&sign_in));
        server.kill().unwrap();
        server.wait().unwrap();
        assert!(read.is_err());
        fs::read_to_string(at("log")).unwrap()
    }

    #[test]
    fn a_host_sends_nobody_on_and_gets_only_its_own_sign_in() {
        let gh =
            "#!/bin/sh\n[ \"$HOME\" = \"${0%/gh}\" ] && printf 'username=kim\\npassword=x\\n'\n";
        let own = "/tide/timer.git/info/refs";
        assert_eq!(heard(gh, false), format!("{own} \n{own} kim:x\n"));
    }

    /// Git itself asks `gh` each time, and by then somebody else can be signed in.
    #[test]
    fn git_goes_on_with_the_token_that_is_held() {
        let gh = "#!/bin/sh\ntoken=${GH_TOKEN:-$(cat \"${0%/gh}/account\")}\n\
            case \"$*\" in\n'auth token --hostname github.com') echo \"$token\";;\n\
            *) printf 'username=it\\npassword=%s\\n' \"$token\";;\nesac\n";
        let own = "/tide/timer.git/info/refs";
        assert_eq!(heard(gh, true), format!("{own} \n{own} it:kim\n"));
    }

    #[test]
    fn a_held_token_is_the_only_one_and_nobody_prints_it() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let program = dir.path().join("gh");
        let says = |script: &str| {
            fs::write(&program, format!("#!/bin/sh\n{script}\n")).unwrap();
            fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
        };
        says("echo one");
        let own = ["HOME", "GH_TOKEN", "GITHUB_TOKEN"].map(|name| (name.into(), "another".into()));
        let sign_in = SignIn {
            program: program.clone(),
            env: own.into(),
        };
        let at = |host| Upstream::at(host, "tide/timer", "next").unwrap();
        for (host, name) in [
            ("github.com", "GH_TOKEN"),
            ("tide.ghe.com", "GH_TOKEN"),
            ("git.example.com", "GH_ENTERPRISE_TOKEN"),
        ] {
            let held = sign_in.hold(&at(host)).unwrap();
            let env = [
                ("HOME".into(), "another".into()),
                (name.into(), "one".into()),
            ];
            assert_eq!(held.sign_in.env, env);
            assert_eq!((held.name, &*held.token), (name, "one"));
            assert!(!format!("{held:?}").contains("one"));
        }
        for no in ["exit 1", "true", "echo one; echo two", "echo one; exit 1"] {
            says(no);
            assert!(sign_in.hold(&at("github.com")).is_err(), "{no}");
        }
    }

    #[test]
    fn a_long_name_is_read_too() {
        let dir = tempfile::tempdir().unwrap();
        let copy = Project::open(&dir.path().join("copy")).unwrap();
        let there = dir.path().join("github.com/tide/timer.git");
        fs::create_dir_all(&there).unwrap();
        Git::at(&there)
            .args(["init", "--quiet", "--bare"])
            .run(b"")
            .unwrap();
        let other = Project { dir: there };
        let commit = other.empty_base().unwrap();
        let branch = "long/".repeat(20) + &"x".repeat(200);
        let update = other
            .git()
            .args(["update-ref", &format!("refs/heads/{branch}")]);
        update.arg(commit.as_str()).run(b"").unwrap();
        let from = Upstream::at("github.com", "tide/timer", &branch).unwrap();
        let from = from.stand_in(dir.path());
        assert_eq!(copy.read_upstream(&from, None).unwrap(), commit);
        assert_eq!(copy.known_upstream(&from).unwrap(), Some(commit));
    }
}
