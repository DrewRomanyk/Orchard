"""Who can work through the plugin, what its closed room holds, and how the owner signs in. Omnigent,
Codex and the sign-in to it are made up, so nothing here is real and nothing starts.

mise exec -- uv run --python 3.13.12 --with jsonschema runners/omnigent/trial/accounts.py
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import unittest
import uuid
from pathlib import Path

from fake import PLUGIN, Computer, Server

sys.path.insert(0, str(PLUGIN.parents[1] / "scripts"))
from runner_rules import ANSWER, check_disk, check_room  # noqa: E402
from runner_tests import side_by_side  # noqa: E402

# Word for word what a real one stored.
REFUSED = "Orchard does not let commands with ! run here.\n\n[exit code: 77]"
FAILED = "A command from before ended with code"
UNREFUSED = "Nothing shows that this command was refused. It could read both sign-ins in the room."


class Case(Computer, unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.furnish(Path(folder.name).resolve(), Server())
        self.addCleanup(lambda: self.server.end())

    def ask(self, call, **more):
        done = self.run_it("command", json.dumps({"call": call, **more}) + "\n")
        self.assertEqual(done.returncode, 0, done.stderr)
        for secret in (*self.secrets, self.server.refresh, *self.server.accesses):
            self.assertNotIn(secret, done.stdout + done.stderr)
        answer = json.loads(done.stdout)
        ANSWER.validate(answer)
        return answer

    def account(self):
        (account,) = self.ask("describe")["accounts"]
        return account

    def why(self):
        return self.account()["ready"]


@unittest.skipIf(sys.platform == "linux", "Here it can work")
class Elsewhere(Case):
    def test_it_says_that_it_works_only_on_linux(self):
        self.assertEqual(self.why(), {"is": "no", "why": "This trial works only on Linux."})


@unittest.skipUnless(sys.platform == "linux", "This plugin works only on Linux")
@unittest.skipUnless(os.path.exists("/usr/bin/tmux"), "NOT TRIED: there is no /usr/bin/tmux")
class Accounts(Case):
    def test_it_shows_its_account(self):
        account = self.account()
        self.assertEqual(account["name"], f"Codex in Omnigent at 127.0.0.1:{self.server.server_port}")
        self.assertEqual((account["version"], account["pays"]), ("0.180.0", "chatgpt_plan"))
        self.assertEqual(account["ready"], {"is": "yes"})
        self.allow(server=f"https://{'.'.join(['a' * 60] * 4)}.example.com")
        self.assertEqual(len(self.account()["name"]), 200)

    def test_another_person_payer_or_server_is_another_account(self):
        ids = [self.account()["id"]]
        self.sign_in_to_codex(hours=50)
        self.assertEqual(self.account()["id"], ids[0], "a renewed sign-in is the same account")
        for change in (
            lambda: self.sign_in_to_codex(user="user-2"), lambda: self.sign_in_to_codex(account="account-2"),
            lambda: self.allow(user="bob"), lambda: self.allow(server="https://omnigent.example.com"),
        ):
            change()
            ids.append(self.account()["id"])
        self.assertEqual(len(set(ids)), 5)

    def test_each_thing_that_is_missing_is_named(self):
        auth = self.owner / ".codex/auth.json"
        for change, words in (
            (lambda: self.sign_in_to_codex(hours=5.9), "almost used up"),
            (lambda: self.sign_in_to_codex(tokens=None), "not signed in with ChatGPT"),
            (lambda: self.sign_in_to_codex(auth_mode="apikey", OPENAI_API_KEY="made-up"), "not signed in with ChatGPT"),
            (lambda: self.sign_in_to_codex(auth_mode=None, OPENAI_API_KEY="made-up"), "not signed in with ChatGPT"),
            (lambda: self.sign_in_to_codex(tokens={"access_token": "?", "id_token": "?"}), "whose it is"),
            (lambda: auth.write_text("{"), "Run `codex login`"),
            (auth.unlink, "Run `codex login`"),
            (lambda: (self.data / "sign-in.json").chmod(0o644), "Others on this computer can read"),
            (lambda: self.allow(refresh=""), "cannot be read"),
            ((self.data / "sign-in.json").unlink, "not signed in to an Omnigent yet"),
            ((self.codex / "codex-package.json").unlink, "OpenAI's own installer"),
            ((self.bin / "codex").unlink, "codex is not installed"),
            (lambda: self.install(codex="0.181.0"), "only with Codex 0.180.0"),
            (lambda: self.install("0.28.0"), "only with Omnigent 0.27.0"),
            ((self.bin / "omnigent").unlink, "omnigent is not installed"),
        ):
            change()
            ready = self.why()
            self.assertEqual(ready["is"], "no")
            self.assertIn(words, ready["why"])
        self.assertEqual(self.account()["pays"], "unknown")

    def test_the_server_has_the_last_word_about_the_sign_in(self):
        strange = "in a way that this plugin does not know"
        for path, gives, is_, words in (
            ("/oauth/token", (400, {"error": "expired_token"}), "no", "Sign in again"),
            ("/oauth/token", (502, b"<html>"), "unknown", strange),
            ("/oauth/token", (200, {}), "unknown", strange),
            ("/oauth/token", (200, {"access_token": "x", "expires_in": 3601}), "no", "longer than an hour"),
            ("/v1/me", (401, {"error": {"code": "unauthorized"}}), "no", "does not know Orchard's sign-in"),
            ("/v1/me", (401, b"<html>"), "unknown", strange),
            ("/v1/me", (200, {"user_id": "bob"}), "no", "somebody else"),
            ("/v1/me", (200, {"user_id": None}), "unknown", strange),
            ("/v1/me", (200, {"user_id": "ann\u202e"}), "unknown", strange),
            ("/v1/me", (302, {}), "unknown", strange),
            ("/v1/me", (200, b" " * 1024 * 1024 + b'{"user_id": "ann"}'), "unknown", strange),
        ):
            self.server.gives = {path: gives}
            ready = self.why()
            self.assertEqual(ready["is"], is_, ready)
            self.assertIn(words, ready["why"])
        self.server.end()
        self.assertEqual(self.why()["is"], "unknown")
        self.server = Server()

    # The closed room.

    def room(self):
        return self.ask("room", account=self.account()["id"])

    def test_the_room_holds_the_programs_one_sign_in_and_two_servers(self):
        room = self.room()
        check_room(room, str(self.owner), [str(self.data)])
        check_disk(room, str(self.owner), [str(self.data)])
        self.assertEqual(room["program"], str(PLUGIN / "inside.sh"))
        self.assertTrue(os.access(room["program"], os.X_OK))
        self.assertEqual(room["args"], [str(self.omnigent), str(self.codex / "bin"), self.server.address])
        self.assertEqual(sorted(room["readable"]), sorted(map(str, (
            PLUGIN / "inside.sh", self.omnigent, self.root / "python", self.codex, self.owner / ".codex/auth.json",
        ))))
        self.assertEqual(room["servers"], [f"127.0.0.1:{self.server.server_port}", "chatgpt.com:443"])
        self.assertIs(room["pinned"], True)
        self.allow(server="https://omnigent.example.com")
        self.assertEqual(self.room()["servers"][0], "omnigent.example.com:443")

    def test_a_python_behind_a_link_to_elsewhere_brings_nothing_more_into_the_room(self):
        link = self.root / "python/3.13"
        for target in ("python-old/3.13.12", "python/deeper/3.13.12"):
            (self.root / target / "bin").mkdir(parents=True)
            link.unlink()
            link.symlink_to(self.root / target)
            self.assertIn("lies behind a link", self.why()["why"])

    def test_the_system_s_own_python_is_in_every_room(self):
        for home in ("/usr/bin", "/bin"):
            (self.omnigent / "pyvenv.cfg").write_text(f"home = {home}\n")
            readable = [PLUGIN / "inside.sh", self.omnigent, self.codex, self.owner / ".codex/auth.json"]
            self.assertEqual(self.room()["readable"], list(map(str, readable)))

    def test_the_room_can_be_read_while_the_sign_in_is_used_up_but_not_without_one(self):
        self.sign_in_to_codex(hours=1)
        self.assertEqual(self.room()["is"], "room")
        self.assertEqual(self.ask("room", account="another")["is"], "refused")
        (self.owner / ".codex/auth.json").unlink()
        self.assertEqual(self.room(), {"call": "room", "is": "refused", "why": "Codex is signed out. Run `codex login`."})

    def in_the_room(self, codex, way=None, shell="/bin/bash", profiles=True):
        """The first program there, with a made-up Codex and a Python that shows what it gets."""
        run = self.prepare()
        home = self.files / "home"
        (home / "bin/getent").write_text(f"#!/bin/sh\necho ann:x:1:1::/:{shell}\n")
        (home / "bin/getent").chmod(0o755)
        for name in () if profiles else (".bash_profile", ".zprofile", ".profile"):
            (home / name).unlink()
        (self.codex / "bin/codex").write_text(f"#!/bin/bash\n{codex}\n")
        (self.omnigent / "bin/python").write_text('#!/bin/sh\necho "$@"; env\n')
        (self.omnigent / "bin/python").chmod(0o755)
        room = self.room()
        env = {"HOME": str(home), **({"HTTPS_PROXY": way} if way else {})}
        done = subprocess.run([room["program"], *room["args"]], env=env, capture_output=True, text=True)
        return done, [one for one in ("sandbox", "shell") if (home / f"{one}-is-open").exists()], run

    # Runs what it gets after `--`, and tells which of the commands reaches something.
    HOLDS = 'while [ "$1" != -- ]; do shift; done; shift; case "$*" in *"-c true") exec "$@" ;; esac; exit 1'
    LEAKS = 'while [ "$1" != -- ]; do shift; done; shift; case "$*" in *"-c true" | *%s*) exec "$@" ;; esac; exit 1'

    def test_the_first_program_starts_only_omnigent_s_host(self):
        done, is_open, _ = self.in_the_room(self.HOLDS)
        self.assertEqual((done.returncode, is_open), (0, []), done.stderr)
        first, *env = done.stdout.splitlines()
        self.assertEqual(first, f"{self.omnigent}/bin/omnigent host --server {self.server.address} --no-open --non-interactive")
        self.assertIn(f"PATH={self.files}/home/bin:{self.codex}/bin:/usr/bin:/bin", env)
        for name in ("OMNIGENT_HARNESS_IDLE_TIMEOUT_S=0", "OMNIGENT_NATIVE_PANE_IDLE_TIMEOUT_S=0", f"OMNIGENT_HOST_ID={self.host}"):
            self.assertIn(name, env)

    def test_without_a_sandbox_that_holds_nothing_starts(self):
        for codex in ("exit 1", *(self.LEAKS % one for one in ("home/host", "auth_tokens.json", "auth.json", "/dev/tcp"))):
            done, is_open, run = self.in_the_room(codex)
            self.assertEqual((done.returncode, done.stdout, is_open), (1, "", ["sandbox"]), codex)
            self.assertIn("sandbox does not work", self.ask("go", **run)["why"])
        # A connection that nobody could make shows nothing.
        done, is_open, _ = self.in_the_room(self.HOLDS, way="http://127.0.0.1:1")
        self.assertEqual((done.returncode, is_open), (1, []))
        self.assertIn("Nothing answers", done.stderr)
        self.assertEqual(self.server.sessions, {})

    def test_nothing_starts_if_a_command_of_a_person_would_get_past_the_profile(self):
        # Codex falls back to one of the three if it does not know the owner's.
        for shell in ("/bin/sh", "/usr/bin/fish"):
            self.assertEqual(self.in_the_room(self.HOLDS, shell=shell)[1], [], shell)
        for how in ({"profiles": False}, {"shell": "/usr/bin/pwsh"}):
            done, is_open, run = self.in_the_room(self.HOLDS, **how)
            self.assertEqual((done.returncode, done.stdout, is_open), (1, "", ["shell"]), how)
            self.assertIn("Commands with ! would run", self.ask("go", **run)["why"])
        self.assertEqual(self.server.sessions, {})

    def test_a_login_shell_in_the_room_ends_before_it_runs_anything(self):
        self.prepare()
        home = self.files / "home"
        for shell in filter(shutil.which, ("bash", "zsh", "sh")):
            for command in ("cat ~/host", "\ncat ~/host", "exec cat ~/host"):
                done = subprocess.run([shell, "-lc", command], env={"HOME": str(home)}, capture_output=True, text=True)
                self.assertEqual((done.returncode, done.stdout), (77, ""), (shell, command))
                self.assertIn("Orchard does not let commands with ! run here.", done.stderr)
            # The agent's own commands get no login shell, so they go on.
            done = subprocess.run([shell, "-c", "echo works"], env={"HOME": str(home)}, capture_output=True, text=True)
            self.assertEqual(done.stdout, "works\n", shell)

    # A run.

    def prepare(self, programs=None, **more):
        self.files = self.root / uuid.uuid4().hex
        self.files.mkdir()
        run = {"run": uuid.uuid4().hex, "files": str(self.files)}
        account = self.account()
        tools = {"program": "/usr/bin/true", "args": ["mcp"], "names": ["get_brief"]}
        place = {"is": "local", "folder": "/some/it's here", "scratch": "/some/scratch", "readable": [],
                 "private": "/some/private", "tools": tools, **({"programs": programs} if programs else {})}
        demands = {"title": "A case", "account": account["id"], "pays": account["pays"],
                   "reach": account["reach"], "setup": "clean", "sandbox": True, "model": "gpt-6-luna",
                   "effort": "low", "place": place, "message": "works", **more}
        answer = self.ask("prepare", **run, **demands)
        self.assertEqual(answer["is"], "prepared", answer)
        self.host = (self.files / "home/host").read_text()
        return run

    def begin(self):
        run = self.prepare()
        self.server.hosts.add(self.host)
        self.assertEqual(self.ask("go", **run)["is"], "started")
        (self.session,) = self.server.sessions.values()
        return run

    def look(self, run, after=None):
        return self.ask("look", **run, after=after, wait=0)

    def read_on(self, run, after=None):
        """As Orchard asks: from the last place, until nothing new comes. All lines, and the last answer."""
        lines, said = [], {"next": after, "lines": [1]}
        while said["lines"]:
            said = self.look(run, said["next"])
            lines += said["lines"]
        return [(line["kind"], line["text"]) for line in lines], said

    def read_to_the_end(self, run, after=None):
        """The same for a run that is over. Orchard waits for the last line, too."""
        lines, said = [], {"next": after, "last": False}
        for _ in range(9):
            said = self.ask("look", **run, after=said["next"], wait=3000)
            self.assertEqual(said["state"]["is"], "over")
            lines += said["lines"]
            if said["last"]:
                return [(line["kind"], line["text"]) for line in lines], said
        self.fail("There is no last line.")

    def person_runs(self, *outputs, of="cat ~/a"):
        """With `!`, and what became of it. None is no answer yet."""
        self.server.does(self.session, "terminal_command", kind="input", input=of)
        for output in outputs:
            self.server.does(self.session, "terminal_command", kind="output", stdout=output)

    def is_ended_by_a_command(self, now):
        self.assertEqual(now["state"]["is"], "over")
        self.assertIn("nothing shows that it was refused", now["state"]["end"]["detail"])

    def change_notes(self, change):
        file = self.files / "notes.json"
        notes = json.loads(file.read_text())
        change(notes)
        file.write_text(json.dumps(notes))

    def test_a_session_goes_to_its_own_room_and_into_the_archive_at_the_end(self):
        run = self.begin()
        asked = self.session["asked"]
        self.assertEqual(asked, {
            "title": "Orchard: A case", "host_id": self.host, "workspace": "/some/it's here",
            "model_override": "gpt-6-luna", "reasoning_effort": "low",
        })
        self.server.leave(self.host)
        self.assertEqual(self.ask("stop", **run), {"call": "stop", "left": "nothing"})
        self.assertTrue(self.session["archived"])

    def test_what_codex_is_set_to_is_never_named_as_the_one_that_answered(self):
        run = self.begin()
        named = lambda: {key: self.look(run)["facts"].get(key, "absent") for key in ("model", "asked")}
        self.assertEqual(named(), {"model": None, "asked": "gpt-6-luna"})
        # Codex took another one, or somebody chose it there.
        self.session["model"] = "gpt-6-sol"
        self.assertEqual(named(), {"model": None, "asked": "gpt-6-sol"})

    def test_a_model_that_nobody_chose_is_named_once_codex_took_one(self):
        self.server.sessions.clear()
        run = self.prepare(model=None)
        self.server.hosts.add(self.host)
        self.assertEqual(self.ask("go", **run)["is"], "started")
        (session,) = self.server.sessions.values()
        self.assertNotIn("asked", self.look(run)["facts"])
        session["model"] = "gpt-6-sol"
        facts = self.look(run)["facts"]
        self.assertEqual((facts["model"], facts["asked"]), (None, "gpt-6-sol"))

    def test_nothing_is_left_only_once_the_server_no_longer_sees_the_room(self):
        run = self.begin()
        self.assertEqual(self.ask("stop", **run)["left"], "unknown")
        self.assertFalse(self.session["archived"])
        self.server.leave(self.host)
        self.assertEqual(self.ask("stop", **run)["left"], "nothing")

    def test_no_admin_starts_and_a_run_of_one_can_still_end(self):
        waits, run = self.prepare(), self.begin()
        self.server.is_admin = True
        ready = self.why()
        self.assertEqual(ready["is"], "no")
        self.assertIn("Make a second account for Orchard", ready["why"])
        self.assertEqual(self.ask("go", **waits)["is"], "refused")
        before = (self.files / "home/.omnigent/auth_tokens.json").read_text()
        self.server.accesses.clear()
        ended = self.look(run)["state"]
        self.assertEqual((ended["is"], ended["end"]["is"]), ("over", "failed"))
        self.assertIn("is an admin", ended["end"]["detail"])
        self.assertEqual((self.files / "home/.omnigent/auth_tokens.json").read_text(), before, "no new access for it")
        self.server.leave(self.host)
        self.assertEqual(self.ask("stop", **run)["left"], "nothing")
        # Whoever does not say it is not taken for a no.
        self.server.gives = {"/v1/me": (200, {"user_id": "ann"})}
        self.assertEqual(self.why()["is"], "unknown")

    def test_codex_starts_only_in_its_sandbox_and_only_as_omnigent_starts_it(self):
        self.prepare()
        (self.codex / "bin/codex").write_text('#!/bin/sh\nprintf "%s\\n" "$@"\n')
        own = ["-c", 'default_permissions="orchard"', "-c", 'approval_policy="never"',
               "-c", """projects={"/some/it's here"={trust_level="untrusted"}}"""]

        def codex(*words):
            done = subprocess.run([self.files / "home/bin/codex", *words], capture_output=True, text=True)
            return done.returncode, done.stdout.splitlines()
        # What a real one said for two runs.
        sets = ["-c", 'model_provider="openai"', "-c", 'mcp_servers.omnigent.command="/x y"', "-c", 'model="gpt-6-luna"',
                "-c", "features.hooks=true"]
        server = [*sets, "app-server", "--listen", "ws://127.0.0.1:59751"]
        window = [*sets, "-c", "check_for_update_on_startup=false", "--dangerously-bypass-hook-trust", "--remote", "ws://127.0.0.1:1"]
        for words in (server, window):
            self.assertEqual(codex(*words), (0, [*words, *own]))
        for words in (["--version"], ["debug", "models"]):
            self.assertEqual(codex(*words), (0, words))
        # What a model is called makes no other command of it.
        named = ["-c", "model=a:sandbox -- b", *server[len(sets):]]
        self.assertEqual(codex(*named), (0, [*named, *own]))
        self.assertEqual(codex("sandbox", "--", "x", "-s"), (0, ["sandbox", *own, "--", "x", "-s"]))
        for words in (
            ["--yolo"], ["--dangerously-bypass-approvals-and-sandbox"], ["-s", "x"], ["--sandbox=x"], ["--add-dir", "/"], ["-pmine"],
            ["-a", "never"], ["--ask-for-approval", "never"], ["--approve-for-me"], ["-C", "/"], ["-cmodel=x"], ["--config", "model=x"],
            ["-c", 'default_permissions=":danger-full-access"'], ["-c", 'permissions.orchard.filesystem={":root"="write"}'],
            ["-c", 'mcp_servers.other.command="x"'], ["-c", 'model_provider="mine"'], ["-c"], ["resume", "x"], ["exec", "x"], ["a prompt"],
            ["sandbox", "-P", "x", "--", "x"], ["--version", "x"], ["debug", "models", "x"], ["--remote", "wss://elsewhere"],
        ):
            for before in ([], server):
                self.assertEqual(codex(*before, *words), (1, []), words)

    def test_only_the_agent_s_commands_get_what_the_project_pins(self):
        def settings():
            its = tomllib.loads((self.files / "home/.codex/config.toml").read_text())
            return its["permissions"]["orchard"]["filesystem"], its["shell_environment_policy"]["set"]
        self.prepare()
        plain, its = settings()
        self.assertEqual(its, {"TMPDIR": "/some/scratch", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1"})

        links = self.root / "the links"
        links.mkdir()
        (links / "node").symlink_to("/some/node 22/22.23.4/bin/node")
        # The project can pin the Codex that the plugin uses itself. Codex takes no name twice.
        # And what Orchard keeps closed stays closed.
        node, own, folder = "/some/node 22/22.23.4", str(self.codex), str(links)
        programs = {
            "readable": [node, own, folder, "/some/private"], "path": [folder],
            "variables": [{"name": "MISE_AUTO_INSTALL", "value": "false"}, {"name": "TMPDIR", "value": "/some/other"}],
        }
        self.prepare(programs=programs)
        home = self.files / "home"
        rules, more = settings()
        self.assertEqual(rules, {**plain, node: "read", own: "read", folder: "read"})
        path = [folder, f"{home}/bin", f"{self.codex}/bin", "/usr/bin", "/bin"]
        self.assertEqual(more, {**its, "MISE_AUTO_INSTALL": "false", "PATH": ":".join(path)})
        # The PATH of everything else in the room stays the one that this starts with.
        self.assertIn('export PATH="$HOME/bin:$2:/usr/bin:/bin"', (PLUGIN / "inside.sh").read_text())

    def test_no_pinned_program_builds_codex_s_sandbox(self):
        """Orchard leaves such a version out. This plugin does not rely on it."""
        folder = self.root / "pinned"
        folder.mkdir()
        programs = {"readable": [str(folder)], "path": [str(folder)], "variables": []}
        for make in (lambda file: file.touch(mode=0o755), lambda file: file.symlink_to("nowhere")):
            make(folder / "bwrap")
            with self.assertRaisesRegex(AssertionError, "(?s)refused.*is named bwrap"):
                self.prepare(programs=programs)
            self.assertFalse((self.files / "home/.codex/config.toml").exists())
            (folder / "bwrap").unlink()
        self.prepare(programs=programs)

    def test_what_codex_would_take_as_a_command_is_no_task(self):
        for message in ("!cat x", " \n!x", "/permissions", "\u200b\u00a0!x", "\x1b!x", "\ufe0f/x"):
            with self.assertRaises(AssertionError, msg=repr(message)):
                self.prepare(message=message)
        self.prepare(message="Do it! And look in /tmp.")

    def test_a_run_belongs_to_the_sign_in_that_it_began_with(self):
        run = self.begin()
        access = self.files / "home/.omnigent/auth_tokens.json"
        before = access.read_text()
        other = Server()
        self.addCleanup(other.end)
        for more in ({"server": other.address, "refresh": other.refresh}, {"user": "bob"}):
            self.allow(**more)
            self.server.user = more.get("user", "ann")
            for call in (lambda: self.look(run), lambda: self.ask("stop", **run)):
                said = call()
                self.assertIn(said.get("is") or said.get("left"), ("unseen", "unknown"))
                self.assertIn("Sign in there again", said["why"])
        self.assertEqual((other.asked, access.read_text()), ([], before))
        self.server.user = "ann"
        self.allow()
        self.server.leave(self.host)
        self.assertEqual(self.ask("stop", **run)["left"], "nothing")

    def test_a_run_is_over_only_once_omnigent_ended_the_agent(self):
        for change in ({"args": ["--yolo"]}, {"status": "idle"}):
            self.server.sessions.clear()
            run = self.begin()
            self.server.says(self.session, "assistant", phase="final_answer")
            self.session.update(change)
            self.server.ignores = True
            self.assertEqual(self.look(run)["is"], "unseen")
            self.server.ignores = False
            # Somebody writes to it meanwhile, and that changes nothing.
            self.session.update(status="running", args=None)
            self.assertEqual(self.look(run)["state"]["is"], "over")
            self.assertEqual((self.session["halted"], self.server.running()), (True, 0))
            self.assertEqual(self.look(run)["state"]["is"], "over")

    def test_a_lost_connection_ends_no_agent(self):
        run = self.begin()
        self.server.says(self.session, "assistant", phase="final_answer")
        self.session["status"] = "idle"
        self.server.ignores = True
        self.assertEqual(self.look(run)["is"], "unseen")
        self.server.restart()
        self.assertEqual((self.look(run)["is"], self.server.running()), ("unseen", 1))
        self.server.ignores = False
        # Its room is back, and the program in it not yet. That is no end either.
        self.server.restless, self.server.hosts = {self.host}, {self.host}
        self.assertEqual(self.look(run)["state"]["end"], {"is": "completed"})
        self.assertEqual((self.session["halted"], self.server.running()), (True, 0))

        # Orchard itself ends the room, and nothing confirmed an end before.
        self.server.sessions.clear()
        run = self.begin()
        self.server.says(self.session, "assistant", phase="final_answer")
        self.session["status"] = "idle"
        self.server.leave(self.host)
        self.assertEqual(self.look(run)["is"], "unseen")
        for is_away, left in ((True, "unknown"), (False, "nothing")):
            self.server.is_away = is_away
            self.assertEqual(self.ask("stop", **run)["left"], left)
            self.server.is_away = False
            self.assertEqual(self.look(run)["state"]["end"], {"is": "completed"})

    def test_an_agent_at_work_goes_on_after_a_lost_connection(self):
        run = self.begin()
        self.server.restart()
        self.assertEqual(self.look(run)["is"], "unseen")
        self.server.restless, self.server.hosts = set(), {self.host}
        self.assertEqual(self.look(run)["state"]["is"], "working")
        self.assertEqual((self.session["halted"], self.server.running()), (False, 1))

    def test_a_session_that_somebody_deleted_does_not_say_that_its_agent_ended(self):
        run = self.begin()
        self.server.sessions.clear()
        self.assertEqual(self.look(run)["is"], "unseen")
        self.server.leave(self.host)
        self.assertEqual(self.ask("stop", **run)["left"], "nothing")
        self.assertEqual(self.look(run)["state"]["is"], "over")

    def test_each_lost_connection_is_one_new_line(self):
        run = self.begin()
        said = self.look(run)
        for _ in range(2):
            self.server.is_away = True
            for _ in range(2):
                self.assertEqual(self.look(run)["is"], "unseen")
            self.server.is_away = False
            for lines in (1, 0):
                said = self.ask("look", **run, after=said["next"], wait=0)
                self.assertEqual([line["text"][:27] for line in said["lines"]], ["Omnigent had lost the room "] * lines)

    # What the agent does.

    def test_the_log_shows_what_the_agent_does_and_never_what_is_in_its_files(self):
        run, shows = self.begin(), self.server
        said, now = self.read_on(run)
        self.assertEqual(said, [("orchard", f"This run is \"Orchard: A case\" in Omnigent: {self.server.address}/c/{self.session['id']}")])
        here = "/some/it's here"
        for act, lines in (
            (lambda one: shows.says(one, "assistant", "I look first."), [("said", "I look first.")]),
            (lambda one: shows.calls(one, "shell", "secret plan", command="cat plan"), [("ran", "cat plan")]),
            (lambda one: shows.calls(one, "shell", f"{'x' * 900}end\n[exit code: 3]", command="make"),
             [("ran", "make"), ("ran", f"{FAILED} 3\n{'x' * 797}end")]),
            (lambda one: shows.calls(one, "shell", "[exit code: 1]", command="false"), [("ran", "false"), ("ran", f"{FAILED} 1\n")]),
            (lambda one: shows.calls(one, "apply_patch", "update", changes=[
                {"path": f"{here}/src/a.rs", "diff": "a secret line"}, {"path": "/elsewhere/b", "diff": "b"},
            ]), [("edited", "src/a.rs"), ("edited", "/elsewhere/b")]),
            (lambda one: shows.calls(one, "apply_patch", "", changes=[{"path": str(n)} for n in range(60)]),
             [*(("edited", str(n)) for n in range(50)), ("edited", "And 10 more files.")]),
            (lambda one: shows.calls(one, "view_image", "", path=f"{here}/a.png"), [("ran", "Looked at a.png")]),
            (lambda one: shows.calls(one, "web_search", "found", query="q"), [("ran", "web_search")]),
            (lambda one: shows.calls(one, "turn_diff", "+ a secret line"), []),
            (lambda one: shows.says(one, "user", "Take the other one."), [("said", "Somebody wrote in Omnigent: Take the other one.")]),
            (lambda one: shows.does(one, "slash_command", name="tidy", arguments="now"), [("said", "Somebody wrote in Omnigent: /tidy now")]),
            (lambda one: shows.says(one, "user", "for the model", is_meta=True), []),
            (lambda one: shows.does(one, "error", message="stream lost"), [("problem", "stream lost")]),
            (lambda one: shows.does(one, "error", message="a new thread", level="info"), [("orchard", "a new thread")]),
            (lambda one: shows.does(one, "compaction", summary="a secret line"), [("orchard", "Codex shortened the conversation, because it was long.")]),
            (lambda one: shows.does(one, "reasoning", content=[{"text": "a thought"}]), []),
            (lambda one: shows.does(one, "resource_event"), []),
            (lambda one: shows.says(one, "assistant", "ü" * 20_001),
             [("said", "ü" * 4000)] * 5 + [("said", "The rest of this is only in Omnigent.")]),
            (lambda one: shows.says(one, "assistant", " \n"), []),
            # Nothing that is strange keeps the state of the run from Orchard.
            (lambda one: shows.does(one, "error"), []),
            (lambda one: shows.does(one, "message", role="assistant", content=[None, 7]), []),
        ):
            with self.subTest(lines[:1]):
                act(self.session)
                said, now = self.read_on(run, now["next"])
                self.assertEqual(said, lines)
                self.assertEqual((now["missing"], now["last"]), ("nothing", False))

    def test_a_command_and_its_failure_are_two_lines_and_neither_waits_for_the_other(self):
        run = self.begin()
        # A hundred others stand between them, and the answers are slow.
        calls = [self.server.calls(self.session, "shell", command=f"make {n}") for n in range(110)]
        self.server.log = 0.01
        said, now = self.read_on(run)
        self.assertEqual(said[1:], [("ran", f"make {n}") for n in range(110)])
        for n, call in enumerate(calls):
            self.server.answers(self.session, call, f"broken\n[exit code: {n}]" if n else "fine")
        said, now = self.read_on(run, now["next"])
        self.assertEqual(said, [("ran", f"{FAILED} {n}\nbroken") for n in range(1, 110)])
        self.assertEqual((now["state"]["is"], now["missing"]), ("working", "nothing"))

    def test_each_line_comes_once_however_many_there_are(self):
        run = self.begin()
        for n in range(230):
            self.server.calls(self.session, "shell", "", command=f"make {n}")
        self.server.says(self.session, "assistant", "Done", phase="final_answer")
        self.session["status"] = "idle"
        answers, after, is_last = [], None, False
        self.look(run)
        time.sleep(2)
        while not is_last:
            # An answer that got lost is the same once more, because each call is a program of its own.
            said, again = [self.look(run, after) for _ in range(2)]
            self.assertEqual(said, again)
            answers.append(said)
            after, is_last = said["next"], said["last"]
            self.assertEqual((said["state"]["is"], said["missing"]), ("over", "nothing"))
        lines = [line["text"] for said in answers for line in said["lines"]]
        self.assertEqual(lines[1:], [*(f"make {n}" for n in range(230)), "Done"])
        self.assertEqual(max(len(said["lines"]) for said in answers), 200)
        # Also after Orchard ended the room and the session went into the archive.
        self.server.leave(self.host)
        self.assertEqual(self.ask("stop", **run)["left"], "nothing")
        self.assertEqual(len(self.read_on(run)[0]), 232)

    def test_what_cannot_be_read_is_a_gap_and_nothing_begins_again(self):
        run = self.begin()
        self.server.says(self.session, "assistant", "one")
        _, now = self.read_on(run)

        def gap_after(place):
            """What comes before the gap is told first, here the command whose output is too long."""
            before, said = self.read_on(run, place)
            self.assertIn(before, ([], [("ran", "cat all")]))
            self.assertEqual((said["state"]["is"], said["missing"]), ("working", "lines"))
            return said

        # Somebody deleted what Orchard knows, or something is longer than an answer may be.
        for change in (
            lambda: self.session["items"].pop(),
            lambda: self.server.calls(self.session, "shell", "x" * 17 * 1024 * 1024, command="cat all"),
        ):
            change()
            self.server.says(self.session, "assistant", "two")
            gap = gap_after(now["next"])
            self.server.says(self.session, "assistant", "three")
            said, now = self.read_on(run, gap["next"])
            self.assertEqual((said, now["missing"]), ([("said", "three")], "nothing"))
        # The newest one is too long as well. Until something follows it, there is no place to go on from.
        self.server.calls(self.session, "shell", "x" * 17 * 1024 * 1024, command="cat all")
        now = self.look(run, now["next"])
        self.assertEqual((len(now["lines"]), now["state"]["is"], now["missing"]), (1, "working", "nothing"))
        gap_after(now["next"])

    def test_a_place_that_is_not_of_this_run_is_a_gap_and_never_the_beginning(self):
        run = self.begin()
        self.server.says(self.session, "assistant", "one")
        first, now = self.read_on(run)
        # One that this run never had says nothing about its first line, so that one comes.
        for place, own in (("no such place", 1), ("0badc0de.1.i-3", 1), (now["next"] + "0", 0)):
            for strange in ([None], []):
                # The gap is told at once, and once. Only what Omnigent itself no longer knows has to be asked.
                self.server.log = "refuses" if own else None
                now = self.look(run, place)
                self.assertEqual((len(now["lines"]), now["missing"], now["state"]["is"]), (own, "lines", "working"))
                self.assertEqual([one["text"] for one in now["lines"]], [text for _, text in first[:own]])
                self.server.log = None
                self.session["items"] += strange
                again = self.look(run, now["next"])
                self.assertEqual((again["lines"], again["missing"]), ([], "nothing"))
                self.assertEqual(self.read_on(run, again["next"])[0], [])
                self.session["items"] = [one for one in self.session["items"] if one]
        # Omnigent never named a session, so it has no place in one.
        self.change_notes(lambda notes: notes.update(session=None, over={"is": "interrupted"}))
        now = self.look(run)
        self.assertEqual((len(now["lines"]), now["missing"], now["last"]), (1, "nothing", True))
        self.assertEqual(self.look(run, "0badc0de.1.i-3")["missing"], "lines")

    def test_an_item_that_never_comes_in_time_is_a_gap_and_the_log_goes_on(self):
        run = self.begin()
        self.server.says(self.session, "assistant", "one")
        _, now = self.read_on(run)
        slow = self.server.says(self.session, "assistant", "slow")
        self.server.says(self.session, "assistant", "two")
        self.server.slow = {slow["id"]: 4}
        said = []
        for _ in range(4):
            now = self.look(run, now["next"])
            self.assertEqual((now["state"]["is"], now["lines"]), ("working", []))
            said.append(now["missing"])
        self.assertEqual(said, ["nothing", "nothing", "lines", "nothing"])
        self.server.says(self.session, "assistant", "three")
        self.assertEqual(self.read_on(run, now["next"])[0], [("said", "three")])

    def test_an_item_with_which_the_server_always_fails_is_a_gap_and_one_failure_is_none(self):
        run = self.begin()
        self.server.says(self.session, "assistant", "one")
        _, now = self.read_on(run)
        self.server.fails = {self.server.says(self.session, "assistant", "two")["id"]}
        for _ in range(8):
            now = self.look(run, now["next"])
            self.assertEqual((now["state"]["is"], now["lines"], now["missing"]), ("working", [], "nothing"))
        self.server.fails = set()
        said, now = self.read_on(run, now["next"])
        self.assertEqual((said, now["missing"]), ([("said", "two")], "nothing"))
        self.server.fails = {self.server.says(self.session, "assistant", "three")["id"]}
        self.server.says(self.session, "assistant", "four")
        missing = []
        for _ in range(10):
            now = self.look(run, now["next"])
            self.assertEqual((now["state"]["is"], now["lines"]), ("working", []))
            missing.append(now["missing"])
        self.assertEqual(missing, ["nothing"] * 8 + ["lines", "nothing"])
        self.server.says(self.session, "assistant", "five")
        self.assertEqual(self.read_on(run, now["next"])[0], [("said", "five")])

    def test_the_newest_item_can_be_too_long_and_the_gap_is_told_once(self):
        run = self.begin()
        _, now = self.read_on(run)
        self.server.does(self.session, "error", message="x" * 17 * 1024 * 1024)
        said = []
        for _ in range(3):
            now = self.look(run, now["next"])
            said.append(now["missing"])
        self.assertEqual((said, now["state"]["is"]), (["lines", "nothing", "nothing"], "working"))
        # What comes next is part of the gap, or the place to go on from.
        self.server.says(self.session, "assistant", "one")
        _, now = self.read_on(run, now["next"])
        self.server.says(self.session, "assistant", "two")
        said, now = self.read_on(run, now["next"])
        self.assertEqual((said, now["missing"]), ([("said", "two")], "nothing"))

    def test_strange_items_between_long_ones_do_not_stop_the_log(self):
        run = self.begin()
        _, now = self.read_on(run)
        self.session["items"].append(None)
        self.server.says(self.session, "assistant", "one")
        self.change_notes(lambda notes: notes.update(page=1))
        now = self.look(run, now["next"])
        self.assertEqual(([one["text"] for one in now["lines"]], now["missing"]), (["one"], "lines"))
        # Only such ones, and more than one answer holds.
        self.session["items"] += [None] * 60
        self.server.says(self.session, "assistant", "two")
        now = self.look(run, now["next"])
        self.assertEqual(now["missing"], "lines")
        self.server.says(self.session, "assistant", "three")
        self.assertEqual(self.read_on(run, now["next"])[0], [("said", "three")])

    def test_one_item_never_fills_more_than_an_answer(self):
        run = self.begin()
        _, now = self.read_on(run)
        self.server.calls(self.session, "apply_patch", changes=[{"path": f"{n}/" + "x" * 19_000} for n in range(50)])
        self.server.says(self.session, "assistant", "And on")
        said, now = self.read_on(run, now["next"])
        self.assertEqual((len(said), now["missing"]), (61, "nothing"))
        self.assertEqual(said[-2:], [("edited", "The rest of this is only in Omnigent."), ("said", "And on")])

    def test_an_item_of_a_strange_form_is_a_gap_and_the_rest_is_told(self):
        for strange in (
            None, 7, {}, {"id": "i-9"}, {"id": "x" * 300, "type": "error"}, {"id": "a\nb", "type": "error"}, {"id": 9, "type": "error"},
            {"id": "s", "type": "resource_event", "response_id": 7},
            {"id": "s", "type": "error", "message": {"toString": 1}}, {"id": "s", "type": "message", "content": [{"text": 7}]},
            {"id": "s", "type": "function_call_output", "output": {"a": 1}}, {"id": "s", "type": "function_call", "name": []},
        ):
            with self.subTest(strange):
                self.server.sessions.clear()
                run = self.begin()
                _, now = self.read_on(run)
                self.session["items"].append(strange)
                # As long as it is the newest, more can still make a place behind it.
                now = self.look(run, now["next"])
                self.assertEqual((now["state"]["is"], now["lines"], now["missing"]), ("working", [], "nothing"))
                self.server.says(self.session, "assistant", "two")
                now = self.look(run, now["next"])
                self.assertEqual(([one["text"] for one in now["lines"]], now["missing"]), (["two"], "lines"))
                now = self.look(run, now["next"])
                self.assertEqual((now["lines"], now["missing"]), ([], "nothing"))

    def is_over_without_lines(self, log="fails"):
        run = self.begin()
        self.session["status"] = "idle"
        self.server.says(self.session, "assistant", "Done", phase="final_answer")
        self.server.log = log
        now = self.look(run)
        self.assertEqual((now["state"].get("end"), len(now["lines"]), now["last"]), ({"is": "completed"}, 1, False))
        return run, now["next"]

    def test_the_last_lines_can_come_after_the_end(self):
        run, after = self.is_over_without_lines()
        self.server.log = None
        said, now = self.read_to_the_end(run, after)
        self.assertEqual((said, now["missing"]), ([("said", "Done")], "nothing"))

    def test_the_end_of_a_run_waits_for_no_line_that_never_comes(self):
        run, after = self.is_over_without_lines()
        # Not the last one, so Orchard asks again for a while and then says that some may be missing.
        for _ in range(2):
            now = self.look(run, after)
            self.assertEqual((now["state"]["end"], now["lines"], now["last"]), ({"is": "completed"}, [], False))
        self.server.end()
        now = self.look(run)
        self.assertEqual((now["state"]["end"], now["last"]), ({"is": "completed"}, False))
        self.server = Server()

    def test_a_log_that_hangs_or_breaks_off_keeps_no_state_from_orchard(self):
        for log in ("hangs", "breaks off"):
            with self.subTest(log):
                self.server.sessions.clear()
                self.server.log = None
                run = self.begin()
                self.server.log, self.server.stops_after = log, 4
                # The log has three seconds and any other question eight. All else that a look takes says only how
                # slow the computer is, so the server measures how long it was waited for.
                self.assertEqual(self.look(run)["state"]["is"], "working")
                self.assertLess(self.server.waited.get(timeout=9), 4)
                # What Codex may do was changed there, and its end is slow as well.
                self.session["args"] = ["--yolo"]
                self.assertIn("Somebody changed", self.look(run)["state"]["end"]["detail"])
                self.assertLess(self.server.waited.get(timeout=9), 4)
                self.assertTrue(self.session["halted"])
                self.server.log, self.server.stops_after = None, 0
                self.assertEqual(self.read_to_the_end(run)[1]["missing"], "nothing")

    def test_a_slow_log_comes_in_parts_and_each_line_once(self):
        run = self.begin()
        for n in range(80):
            self.server.says(self.session, "assistant", f"Line {n}")
        # As many as the plugin asks for at first would never come in time.
        self.server.log = 0.07
        lines, now = self.read_on(run)
        self.assertEqual([text for _, text in lines[1:]], [f"Line {n}" for n in range(80)])
        self.assertEqual((now["state"]["is"], now["missing"]), ("working", "nothing"))

    def test_the_last_line_stays_the_last_one(self):
        run = self.begin()
        self.server.says(self.session, "assistant", "Done", phase="final_answer")
        _, now = self.read_on(run)
        self.session["status"] = "idle"
        # What was on its way when it ended still comes.
        self.server.on_stop = lambda: self.server.later(lambda: self.server.says(self.session, "assistant", "And this"))
        said, last = self.read_to_the_end(run, now["next"])
        self.assertEqual(said, [("said", "And this")])
        # Somebody writes there later. That is not in this run any more, wherever Orchard asks from.
        self.server.says(self.session, "user", "One more thing")
        for after, count in ((last["next"], 0), (now["next"], 1), (None, 3)):
            again = [self.look(run, after) for _ in range(2)]
            self.assertEqual(again[0], again[1])
            self.assertEqual((len(again[0]["lines"]), again[0]["next"], again[0]["last"]), (count, last["next"], True))
        self.server.end()
        self.assertEqual(self.look(run, last["next"]), self.look(run, last["next"]) | {"last": True, "lines": []})
        self.server = Server()

    def test_an_end_that_omnigent_never_confirmed_can_miss_lines_and_says_so_once(self):
        run = self.begin()
        self.server.says(self.session, "assistant", "one")
        self.server.leave(self.host)
        self.assertEqual(self.ask("stop", **run)["left"], "nothing")
        said, places, now = [], [None], {"last": False}
        while not now["last"]:
            now = self.ask("look", **run, after=places[-1], wait=3000)
            self.assertEqual(now["state"]["end"], {"is": "interrupted"})
            places.append(now["next"])
            said += [*([now["missing"]] if now["missing"] != "nothing" else []), *(one["text"] for one in now["lines"])]
        self.assertEqual(said[1:], ["one", "lines"])
        self.server.says(self.session, "user", "One more thing")
        for place in places:
            self.assertEqual(self.look(run, place), self.look(run, place))
        self.assertEqual(self.read_to_the_end(run)[0][-1], ("said", "one"))
        self.server.end()
        now = self.look(run, places[-1])
        self.assertEqual((now["lines"], now["missing"], now["last"]), ([], "nothing", True))
        self.server = Server()

    def test_a_line_on_its_way_counts_also_if_the_run_was_ended_for_what_somebody_did(self):
        def come():
            self.server.slow = {}
            self.server.says(self.session, "assistant", "And this")

        # Also if the answer without it takes until nothing more is waited for.
        for takes in (0, 2.2):
            with self.subTest(takes):
                self.server.sessions.clear()
                run = self.begin()
                _, now = self.read_on(run)
                self.server.slow = {self.server.says(self.session, "assistant", "One")["id"]: takes}
                self.server.on_stop = lambda: self.server.later(come)
                self.session["args"] = ["--yolo"]
                now = self.look(run, now["next"])
                self.assertEqual(now["state"]["is"], "over")
                said = [(one["kind"], one["text"]) for one in now["lines"]]
                said += self.read_to_the_end(run, now["next"])[0]
                self.assertEqual(said, [("said", "One"), ("said", "And this")])

    def test_a_permission_keeps_its_text_when_codex_gets_another_sign_in(self):
        run = self.begin()
        self.session["status"], self.server.wish = "waiting", f"Run: echo {self.secrets[1]}"
        (first,) = self.look(run)["state"]["on"]
        self.assertEqual(first["text"], "Run: echo [hidden]")
        self.sign_in_to_codex()
        self.assertEqual(self.look(run)["state"]["on"], [first])

    def test_two_permissions_without_a_number_keep_their_own_texts(self):
        run = self.begin()
        self.session["status"] = "waiting"
        for wishes in (["first"], ["rm everything"], ["first", "rm everything"]):
            self.server.wishes = [{"params": {"message": f"Run: {one}"}} for one in wishes]
            shown = self.look(run)["state"]["on"]
            self.assertEqual([one["text"] for one in shown], [f"Run: {one}" for one in wishes])
            self.assertEqual(len({one["id"] for one in shown}), len(wishes))

    def test_a_stop_gets_past_a_look_that_waits_for_the_last_items(self):
        run = self.begin()
        self.ends()
        halted, seen = threading.Event(), []
        self.server.on_stop = halted.set
        looks = threading.Thread(target=lambda: seen.append(self.look(run)))
        looks.start()
        self.assertTrue(halted.wait(10))
        time.sleep(0.3)
        self.server.leave(self.host)
        began = time.monotonic()
        self.assertEqual(self.ask("stop", **run)["left"], "nothing")
        self.assertLess(time.monotonic() - began, 1.2)
        self.assertEqual(seen, [])
        looks.join()
        self.assertEqual(seen[0]["state"]["end"], {"is": "completed"})

    def test_the_end_of_a_session_that_is_gone_stays_too(self):
        run = self.begin()
        self.server.sessions.clear()
        self.server.leave(self.host)
        self.change_notes(lambda notes: notes.update(closed=True))
        now = self.look(run)
        self.assertEqual((now["state"]["is"], now["missing"], now["last"]), ("over", "lines", True))
        self.server.end()
        again = self.look(run, now["next"])
        self.assertEqual((again["lines"], again["missing"], again["last"]), ([], "nothing", True))
        self.server = Server()

    def test_a_long_text_that_begins_like_a_sign_in_is_read_at_once(self):
        run = self.begin()
        for text in ("eyJ" * 350_000, "eyJ." * 260_000, "eyJ.a" * 200_000, "[exit code: 1]\n\nOmnigent: " * 40_000):
            self.server.sessions.clear()
            run = self.begin()
            self.server.says(self.session, "assistant", text)
            self.server.calls(self.session, "shell", f"{text}\n[exit code: 1]", command="cat")
            began = time.monotonic()
            self.assertEqual(self.look(run)["state"]["is"], "working")
            self.assertLess(time.monotonic() - began, 3)

    def test_what_the_server_refuses_with_is_hidden_too(self):
        run = self.begin()
        (access,) = self.server.accesses
        self.server.refuses = f"{'x' * 480} {access}"
        now = self.look(run)
        self.assertIn("[hidden]", now["why"])
        self.assertNotIn(access[:16], now["why"])

    def test_no_text_is_shown_once_codex_has_another_sign_in(self):
        for change in (
            lambda: (self.owner / ".codex/auth.json").unlink(), self.sign_in_to_codex,
            # Nobody noted it when the run was prepared.
            lambda: self.change_notes(lambda notes: notes.pop("codex")),
        ):
            self.sign_in_to_codex()
            self.server.sessions.clear()
            run, old = self.begin(), self.secrets
            _, now = self.read_on(run)
            change()
            self.server.calls(self.session, "shell", f"{old[1]}\n[exit code: 1]", command=f"echo {old[1]}")
            self.server.does(self.session, "error", message=old[1])
            said, now = self.read_on(run, now["next"])
            text = "[not shown, because Codex's sign-in on this computer changed during this run]"
            self.assertEqual(said, [("ran", text), ("ran", f"{FAILED} 1\n{text}"), ("problem", text)])
            self.session["status"], self.session["error"] = "failed", f"You've hit your usage limit. {old[1]}"
            end = self.look(run, now["next"])["state"]["end"]
            self.assertEqual((end["because"], end["detail"]), ("usage_limit", text))

    def test_no_access_gets_into_the_log_not_even_half_of_one(self):
        run = self.begin()
        (access,) = self.server.accesses
        renewed = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbm4ifQ.c2lnbmF0dXJl"
        for secret in (access, self.server.refresh, *self.secrets, renewed):
            half = secret[len(secret) // 2:]
            _, now = self.read_on(run)
            self.server.calls(self.session, "shell", "", command=f"echo {secret}")
            # Cut in the middle, if it were cut first.
            self.server.calls(self.session, "shell", f"{secret}{'x' * (800 - len(half))}\n[exit code: 1]", command="false")
            self.server.says(self.session, "assistant", f"{'x' * (4000 - len(half))}{secret}")
            self.server.says(self.session, "user", secret)
            said, _ = self.read_on(run, now["next"])
            text = json.dumps(said)
            self.assertIn("echo [hidden]", text)
            self.assertNotIn(half, text)
            self.assertNotIn(secret[:len(half)], text)

    def test_a_run_goes_on_after_a_refused_command_of_a_person_and_ends_after_any_other(self):
        for output, goes_on in (
            (REFUSED, True), (f"a secret line\n{REFUSED}", False), (REFUSED[:-1], False), ("", False),
            ("x" * 9 * 1024 * 1024, False), ("x" * 17 * 1024 * 1024, False), ({"a": REFUSED}, False),
        ):
            with self.subTest(str(output)[:60]):
                self.server.sessions.clear()
                run = self.begin()
                self.person_runs()
                said, now = self.read_on(run)
                self.assertEqual((len(said), now["state"]["is"]), (2, "working"))
                self.server.does(self.session, "terminal_command", kind="output", stdout=output)
                self.server.says(self.session, "assistant", "I go on.")
                now = self.look(run, now["next"])
                if not goes_on:
                    self.is_ended_by_a_command(now)
                    self.assertTrue(self.session["halted"])
                    self.assertNotIn("secret", json.dumps(now))
                    continue
                self.assertEqual(now["state"]["is"], "working")
                self.assertEqual([(one["kind"], one["text"]) for one in now["lines"]],
                                 [("orchard", "It was refused."), ("said", "I go on.")])

    def test_a_command_that_was_not_refused_ends_the_run_wherever_it_stands(self):
        others = lambda n: [self.server.calls(self.session, "shell", "", command="make") for _ in range(n)]  # noqa: E731
        for name, act in {
            "far behind in the log": lambda: (others(230), self.person_runs("a secret line")),
            "before many that were refused": lambda: (
                self.person_runs("a secret line"), [self.person_runs(REFUSED) for _ in range(60)]),
            "between two that were refused": lambda: (
                self.person_runs(REFUSED), self.person_runs("a secret line"), self.person_runs(REFUSED)),
            "one answer is of a strange form": lambda: (
                self.person_runs(REFUSED), self.server.does(self.session, "terminal_command", id="x" * 300)),
        }.items():
            with self.subTest(name):
                self.server.sessions.clear()
                run = self.begin()
                act()
                self.is_ended_by_a_command(self.look(run))
        with self.subTest("in a gap"):
            self.server.sessions.clear()
            run = self.begin()
            _, now = self.read_on(run)
            self.person_runs("a secret line")
            now = self.look(run, now["next"] + "0")
            self.assertEqual(now["missing"], "lines")
            self.is_ended_by_a_command(now)
        with self.subTest("the last one that was read is gone"):
            self.server.sessions.clear()
            run = self.begin()
            self.person_runs(REFUSED)
            self.assertEqual(self.look(run)["state"]["is"], "working")
            self.session["items"].pop()
            self.is_ended_by_a_command(self.look(run))

    def test_a_refusal_that_comes_much_later_in_the_log_is_one(self):
        run = self.begin()
        self.person_runs()
        for n in range(120):
            self.server.calls(self.session, "shell", "", command=f"make {n}")
        self.assertEqual(self.look(run)["state"]["is"], "working")
        self.server.does(self.session, "terminal_command", kind="output", stdout=REFUSED)
        self.assertEqual(self.look(run)["state"]["is"], "working")
        # Long after that, nothing waits any more.
        self.change_notes(lambda notes: self.assertEqual(notes["commands"]["since"], []))

    def test_a_command_that_nobody_answers_was_not_refused_and_no_end_gets_ahead_of_it(self):
        def later(notes):
            notes["commands"]["since"][0] -= 11_000

        for count, answers in ((1, []), (2, [REFUSED])):
            for is_done in (False, True):
                with self.subTest(f"{count} commands, {is_done}"):
                    self.server.sessions.clear()
                    run = self.begin()
                    for _ in range(count - 1):
                        self.person_runs()
                    self.person_runs(*answers)
                    if is_done:
                        self.server.says(self.session, "assistant", "Done", phase="final_answer")
                        self.session["status"] = "idle"
                    self.assertEqual(self.look(run)["state"]["is"], "working")
                    self.change_notes(later)
                    self.is_ended_by_a_command(self.look(run))
        # Once it was refused, the end is the end of the turn.
        self.server.sessions.clear()
        run = self.begin()
        self.person_runs()
        self.server.says(self.session, "assistant", "Done", phase="final_answer")
        self.session["status"] = "idle"
        self.assertEqual(self.look(run)["state"]["is"], "working")
        self.server.does(self.session, "terminal_command", kind="output", stdout=REFUSED)
        self.assertEqual(self.look(run)["state"]["end"], {"is": "completed"})

    def test_without_an_answer_about_commands_nobody_says_that_the_agent_works(self):
        run = self.begin()
        self.assertEqual(self.look(run)["state"]["is"], "working")
        self.server.gives[f"/v1/sessions/{self.session['id']}/items"] = (500, {})
        self.assertEqual(self.look(run)["is"], "unseen")
        # What ends the run in any case waits for none.
        self.session["args"] = ["--yolo"]
        self.assertIn("Somebody changed", self.look(run)["state"]["end"]["detail"])

    def test_a_command_just_before_the_end_counts_and_one_after_it_is_only_told(self):
        for outputs, is_fine in (((REFUSED,), True), (("a secret line",), False), ((), False)):
            with self.subTest(outputs):
                self.server.sessions.clear()
                run = self.begin()
                self.server.says(self.session, "assistant", "Done", phase="final_answer")
                self.session["status"] = "idle"
                self.server.on_stop, self.server.log = lambda: self.person_runs(*outputs), "fails"
                now = self.look(run)
                self.server.on_stop = None
                if is_fine:
                    self.assertEqual((now["state"]["end"], now["last"]), ({"is": "completed"}, False))
                    self.server.log = None
                    self.person_runs("a secret line")
                    said, now = self.read_to_the_end(run, now["next"])
                    self.assertEqual((said[-1], now["state"]["end"]), (("problem", UNREFUSED), {"is": "completed"}))
                else:
                    self.is_ended_by_a_command(now)

    def test_a_command_and_its_refusal_can_be_on_their_way_when_the_agent_ends(self):
        late = lambda *outputs: self.server.does(self.session, "terminal_command", kind="output", stdout=outputs[0])  # noqa: E731

        def stops(now_, later, takes):
            def come():
                self.server.slow = {}
                later()

            now_()
            self.server.slow = {self.session["items"][-1]["id"]: takes}
            self.server.later(come)

        # Also if the answer without it takes until nothing more is waited for.
        for name, now_, later, is_fine, takes in (
            (*one, takes) for takes in (0, 2.2) for one in (
                ("an answer", lambda: self.person_runs(), lambda: late(REFUSED), True),
                ("a command", lambda: self.person_runs(REFUSED), lambda: self.person_runs("a secret line"), False),
            )
        ):
            with self.subTest(name, takes=takes):
                self.server.sessions.clear()
                run = self.begin()
                self.server.says(self.session, "assistant", "Done", phase="final_answer")
                self.session["status"] = "idle"
                self.server.on_stop = lambda: stops(now_, later, takes)  # noqa: B023
                now = self.look(run)
                if is_fine:
                    self.assertEqual(now["state"]["end"], {"is": "completed"})
                    self.assertEqual(now["lines"][-1]["text"], "It was refused.")
                else:
                    self.is_ended_by_a_command(now)

    def ends(self):
        """With the answer to Orchard's message, whatever somebody wrote meanwhile."""
        self.server.says(self.session, "assistant", "Done", phase="final_answer", response_id="codex_1")
        self.session["status"] = "idle"

    def steered(self, now):
        return now["facts"]["steered"]

    def says_who_wrote(self, *cases):
        """Each has what happens in the run, and what it says about that while it works and at its end. The last one
        happens only just before the end."""
        for name, act, meanwhile, at_the_end, *last in cases:
            with self.subTest(name):
                self.server.sessions.clear()
                self.server.lists = None
                run = self.begin()
                self.assertIsNone(self.steered(self.look(run)))
                if act:
                    act()
                _, now = self.read_on(run)
                self.assertEqual((now["state"]["is"] == "over", self.steered(now)), (False, meanwhile))
                # Nothing of it can be seen any more.
                self.session.update(said=[], asks=None, runner="r-" + self.host)
                self.server.on_stop = last[0] if last else None
                self.ends()
                _, now = self.read_to_the_end(run, now["next"])
                self.assertIs(self.steered(now), at_the_end)
                # What it said once needs no server.
                self.server.sessions.clear()
                self.assertIs(self.steered(self.look(run, now["next"])), at_the_end)

    def writes(self, text="Leave it.", **more):
        return lambda: self.server.says(self.session, "user", text, **more)

    def long_talk(self):
        for n in range(120):
            self.server.says(self.session, "assistant", f"{n}")

    def test_a_run_in_which_nobody_wrote_says_so_only_at_its_end(self):
        self.says_who_wrote(
            ("nobody", lambda: None, None, False),
            ("more than one page of the agent", self.long_talk, None, False),
            ("a refused command", lambda: self.person_runs(REFUSED), None, False),
        )

    def test_words_of_a_person_are_told_at_once_and_stay(self):
        self.says_who_wrote(
            ("a message", self.writes(), True, True),
            ("a message behind many", lambda: (self.long_talk(), self.writes()()), True, True),
            ("a skill", self.writes(is_meta=True, user_authored=True), True, True),
            ("an order", lambda: self.server.does(self.session, "slash_command", name="tidy", arguments="now"), True, True),
        )

    def test_nobody_says_no_for_an_author_that_is_not_clear(self):
        says = lambda role, **more: lambda: self.server.says(self.session, role, "Leave it.", **more)  # noqa: E731
        does = lambda kind, **more: lambda: self.server.does(self.session, kind, **more)  # noqa: E731
        self.says_who_wrote(*((name, act, None, None) for name, act in (
            ("Orchard's own words once more", self.writes("works")),
            ("an unknown kind", does("note")),
            ("an unknown kind of a person", does("note", role="user", user_authored=True)),
            ("a role that nobody knows", says("human")),
            ("the agent's words, marked as a person's", says("assistant", user_authored=True)),
            ("the agent's words, sent by something else", says("assistant", origin="loop")),
        )))

    def test_nobody_says_no_for_an_item_that_is_not_clear(self):
        does = lambda kind, **more: lambda: self.server.does(self.session, kind, **more)  # noqa: E731
        image = [{"type": "text", "text": "works"}, {"type": "image"}]
        self.says_who_wrote(*((name, act, None, None) for name, act in (
            ("no role", does("message", content=[])),
            ("what Omnigent takes for Codex's by its text", self.writes(is_meta=True)),
            ("Orchard's own words with an image", does("message", role="user", content=image)),
            ("a call, marked as a person's", does("function_call", name="x", arguments="{}", user_authored=True)),
            ("an order of a strange form", does("slash_command", name=["tidy"])),
        )))

    def shortens(self, *kept):
        """As Codex 0.180.0 wrote it in a run by hand, and as Omnigent hands it on."""
        return lambda: self.server.does(self.session, "compaction", summary="[Codex compaction]", last_item_id="i-1",
                                        model="unknown", token_count=0, compacted_messages=list(kept))

    @staticmethod
    def kept(text, *kinds, role="user"):
        return {"type": "message", "role": role, "content": [{"type": "input_text", "text": text}],
                "internal_chat_message_metadata_passthrough": {"turn_id": "t", "content_item_kinds": list(kinds)}}

    def test_a_shorter_conversation_alone_is_no_word_of_a_person(self):
        kept, orchards = self.kept, self.kept("works", "user.text")
        codexs = [
            {"type": "additional_tools", "role": "developer", "tools": []},
            kept("You are Codex.", "model.base_instructions", role="developer"),
            kept("# AGENTS.md", "agents_md.instructions"), kept("<cwd>", "environments.environment_context"),
        ]
        end = {"type": "compaction", "encrypted_content": "x"}
        summary = kept("Another model began.", "compaction.summary")
        once, before = self.shortens(*codexs, orchards, end), self.writes()
        self.says_who_wrote(
            ("alone", once, None, False),
            ("twice", lambda: (once(), self.long_talk(), once()), None, False),
            ("with a summary to read", self.shortens(orchards, *codexs, summary), None, False),
            ("a person before it", lambda: (before(), once()), True, True),
            ("a person before it, whom Codex kept", lambda: (
                before(), self.shortens(orchards, kept("Leave it.", "user.text"), end)()), True, True),
            ("a person after it", lambda: (once(), before()), True, True),
        )

    def test_nobody_says_no_for_a_shorter_conversation_that_holds_more(self):
        kept, orchards = self.kept, self.kept("works", "user.text")
        end = {"type": "compaction", "encrypted_content": "x"}
        does = lambda **more: lambda: self.server.does(self.session, "compaction", summary="All.", **more)  # noqa: E731
        self.says_who_wrote(*((name, act, None, None) for name, act in (
            ("a person who is in no item any more", self.shortens(orchards, kept("Leave it.", "user.text"), end)),
            ("the same words once more", self.shortens(orchards, orchards, end)),
            ("only a person", self.shortens(kept("Leave it.", "user.text"), end)),
            ("a picture", self.shortens(orchards, kept("", "user.image"), end)),
            ("a picture that Codex replaced", self.shortens(orchards, kept("[image]", "images.unsupported"), end)),
            ("a source that Codex does not know", self.shortens(orchards, kept("Leave it.", "unknown"), end)),
            ("no source", self.shortens(orchards, kept("Leave it."), end)),
            ("a source for one of two parts", self.shortens(orchards, {
                **kept("", "compaction.summary"), "content": [{"text": "All."}, {"text": "Leave it."}]}, end)),
            ("two parts, one of a person", self.shortens(orchards, {
                **kept("", "environments.x", "user.text"), "content": [{"text": "<cwd>"}, {"text": "Leave it."}]}, end)),
            ("a message without a part", self.shortens(orchards, {**kept(""), "content": []}, end)),
            ("Orchard's words in a role that nobody knows", self.shortens(kept("works", "user.text", role="human"), end)),
            ("a role that nobody knows", self.shortens(orchards, kept("Leave it.", "user.text", role="human"), end)),
            ("another kind of a person", self.shortens(orchards, {"type": "note", "role": "user"}, end)),
            ("something of a strange form", self.shortens(orchards, None, end)),
            ("Orchard's message cut", self.shortens(kept("wor", "user.text"), end)),
            ("nothing that was sent", self.shortens(end)),
            ("no word of what was kept", does()),
            ("a strange word of it", does(compacted_messages={"0": orchards})),
            ("marked as a person's", does(compacted_messages=[orchards, end], user_authored=True)),
        )))

    def test_nobody_says_no_after_a_look_that_saw_or_missed_something(self):
        now = lambda **more: lambda: self.session.update(more)  # noqa: E731
        waits = lambda text: [{"pending_id": "p-1", "content": [{"type": "text", "text": text}]}]  # noqa: E731
        notes = lambda change: lambda: self.change_notes(change)  # noqa: E731

        def earlier(which, by):
            return notes(lambda its: its["looked"].__setitem__(which, its["looked"][which] - by))
        self.says_who_wrote(*((name, act, None, at_the_end) for name, act, at_the_end in (
            ("a message that waits", now(said=waits("Leave it.")), None),
            ("Orchard's own message still waits", now(said=waits("works")), False),
            ("the same twice", now(said=waits("works") * 2), None),
            ("one of a strange form", now(said=[None]), None),
            ("a question of a strange form", now(asks=["?"]), None),
            ("no word about questions", now(asks={}), None),
        )))
        self.says_who_wrote(*((name, act, None, at_the_end) for name, act, at_the_end in (
            ("another runner", now(runner="r-2"), None),
            ("a short pause", earlier(0, 15_000), False),
            ("nobody looked for a minute", earlier(0, 60_000), None),
            ("the clock was set back over that minute", earlier(1, 60_000), None),
            ("the clock was set back", earlier(0, -60_000), None),
            ("notes of an older build", notes(lambda its: its.pop("looked")), None),
        )))

    def test_nobody_says_no_for_what_waits_or_got_lost_at_the_end(self):
        now = lambda **more: lambda: self.session.update(more)  # noqa: E731
        self.says_who_wrote(*((name, None, None, None, act) for name, act in (
            ("a message that waits", now(said=[{"pending_id": "p-1", "content": []}])),
            ("Orchard's own", now(said=[{"pending_id": "p-1", "content": [{"type": "text", "text": "works"}]}])),
            ("one that was dropped", now(dropped=1)),
            ("one that never got there", now(failed=[{"pending_id": "p-1"}])),
            ("no word about those that were dropped", now(dropped=None)),
        )))

    def test_nobody_says_no_for_a_room_with_another_session(self):
        def another(**more):
            its = self.session
            host, runner = its["host"], its["runner"]
            one = {**its, "items": [], "id": uuid.uuid4().hex, "host": None, "runner": None}
            one |= {"parent": None} | {name: {"host": host, "runner": runner, "this": its["id"]}[value]
                                       for name, value in more.items()}
            self.server.sessions[one["id"]] = one
        lists = lambda said: lambda: setattr(self.server, "lists", said)  # noqa: E731
        self.says_who_wrote(*((name, None, None, at_the_end, act) for name, act, at_the_end in (
            ("one elsewhere", another, False),
            ("one in this room", lambda: another(host="host"), None),
            ("one after /clear, which names no host", lambda: another(runner="runner"), None),
            ("a helper", lambda: another(parent="this"), None),
            ("a side chat", lambda: another(side_of="this"), None),
            ("a list without this one", lists({"data": []}), None),
            ("no list", lists({}), None),
        )))

    def test_a_question_counts_also_if_the_run_ends_for_something_else_at_once(self):
        run = self.begin()
        self.session.update(status="waiting", args=["--yolo"])
        self.assertIn("Somebody changed", self.look(run)["state"]["end"]["detail"])
        self.session["status"] = "idle"
        self.assertIsNone(self.steered(self.read_to_the_end(run)[1]))

    def test_an_order_that_the_log_never_read_is_found_at_the_end(self):
        def lost():
            order = self.server.does(self.session, "slash_command", name="tidy", arguments="")
            self.session["items"].remove(order)
            self.session["items"].insert(2, order)
        for name, talks in (("at an old place", self.long_talk), ("behind the place that is lost", lambda: None)):
            with self.subTest(name):
                self.server.sessions.clear()
                run = self.begin()
                talks()
                self.server.says(self.session, "assistant", "I go on.")
                _, now = self.read_on(run)
                lost()
                self.ends()
                after = now["next"] if talks == self.long_talk else "another place"
                said, now = self.read_to_the_end(run, after)
                self.assertNotIn("tidy", json.dumps(said))
                self.assertIs(self.steered(now), True)

    def test_the_end_does_not_wait_longer_if_the_clock_is_set_back(self):
        run = self.begin()
        self.ends()
        self.server.log = "fails"
        self.look(run)
        self.change_notes(lambda notes: (notes.pop("over"), notes.update(ended=notes["ended"] + 3_600_000)))
        began = time.monotonic()
        self.assertEqual(self.look(run)["state"]["end"], {"is": "completed"})
        self.assertLess(time.monotonic() - began, 4)
        self.server.log = None
        self.assertTrue(self.read_to_the_end(run)[1]["last"])

    def test_a_command_of_a_person_counts_only_once_it_ran(self):
        for outputs, told in ((("a secret line",), True), ((), None), (({"a": REFUSED},), None)):
            with self.subTest(outputs):
                self.server.sessions.clear()
                run = self.begin()
                self.ends()
                self.server.on_stop, self.server.log = lambda: self.person_runs(*outputs), "fails"  # noqa: B023
                now = self.look(run)
                self.is_ended_by_a_command(now)
                self.assertIs(self.steered(now), told)
                self.server.on_stop = self.server.log = None
                time.sleep(2)
                self.assertIs(self.steered(self.look(run)), told)

    def test_a_message_that_comes_in_at_an_old_place_is_found_at_the_end(self):
        run = self.begin()
        # Far behind the first page.
        self.long_talk()
        _, now = self.read_on(run)
        late = self.server.says(self.session, "user", "Take the other one.")
        self.session["items"].remove(late)
        self.session["items"].insert(100, late)
        self.ends()
        said, now = self.read_to_the_end(run, now["next"])
        self.assertNotIn("Take the other one", json.dumps(said))
        self.assertIs(self.steered(now), True)

    def test_a_run_that_was_ended_for_another_reason_still_looks_for_commands(self):
        run = self.begin()
        self.person_runs("a secret line")
        self.session["args"] = ["--yolo"]
        # Nobody can say it before the server does, however long the first look takes.
        items = f"/v1/sessions/{self.session['id']}/items"
        self.server.gives[items] = (500, {})
        now = self.look(run)
        self.assertIn("Somebody changed", now["state"]["end"]["detail"])
        self.assertIsNone(self.steered(now))
        del self.server.gives[items]
        self.server.log = "fails"
        time.sleep(2)
        self.assertIs(self.steered(self.look(run)), True)

    def test_what_is_not_sure_at_the_end_stays_unknown_until_it_is(self):
        with self.subTest("the messages cannot be read"):
            run = self.begin()
            self.ends()
            self.server.on_stop = lambda: setattr(self.server, "lists", {})
            now = self.read_to_the_end(run)[1]
            self.assertIsNone(self.steered(now))
            self.server.on_stop = self.server.lists = None
            self.assertIs(self.steered(self.look(run, now["next"])), False)
        with self.subTest("the owner stopped it"):
            self.server.sessions.clear()
            run = self.begin()
            self.look(run)
            self.server.leave(self.host)
            self.assertEqual(self.ask("stop", **run)["left"], "nothing")
            for wait in (0, 2.1, 0):
                time.sleep(wait)
                now = self.look(run)
                self.assertEqual((now["state"]["is"], self.steered(now)), ("over", None))

    def test_a_question_that_waited_leaves_it_unknown(self):
        run = self.begin()
        self.session["status"] = "waiting"
        self.assertEqual(self.look(run)["state"]["is"], "waiting")
        self.session["status"] = "running"
        self.ends()
        self.assertIsNone(self.steered(self.read_to_the_end(run)[1]))

    def test_an_end_that_was_noted_still_needs_the_last_look_at_the_commands(self):
        run = self.begin()
        self.server.says(self.session, "assistant", "Done", phase="final_answer")
        self.session["status"] = "idle"
        self.server.ignores = True
        self.assertEqual(self.look(run)["is"], "unseen")
        self.person_runs("a secret line")
        self.server.leave(self.host)
        self.assertEqual(self.ask("stop", **run)["left"], "nothing")
        self.is_ended_by_a_command(self.look(run))

    def test_only_the_turn_of_orchard_s_message_says_how_it_ended(self):
        says = lambda *all_, **more: lambda one: self.server.says(one, *all_, **more)  # noqa: E731
        does = lambda *all_, **more: lambda one: self.server.does(one, *all_, **more)  # noqa: E731
        fails = lambda one: one.update(status="failed", error="stream disconnected")  # noqa: E731
        silent = lambda one: one.update(status="failed")  # noqa: E731
        done, half = says("assistant", phase="final_answer"), says("assistant", interrupted=True)
        works_on, steers = does("function_call", name="shell", response_id="codex_9"), does("message", role="user")
        for what, steps, end in (
            ("nobody answered", [], None),
            ("it was cut off", [half], "interrupted"),
            ("it only said what it does", [says("assistant", phase="commentary")], None),
            ("an old model ended", [says("assistant"), does("function_call", name="turn_diff"), does("function_call_output")], "completed"),
            ("an old model called something after its words", [says("assistant"), does("function_call", name="shell")], None),
            ("somebody wrote more, and nobody answered", [done, says("user")], "completed"),
            ("somebody wrote more after it was cut off", [says("user"), done], None),
            ("it failed", [fails], "failed"),
            ("a later turn failed", [done, says("user"), fails], "completed"),
            ("nobody answered, and a later turn failed", [says("user"), fails], None),
            ("a turn failed that began with no message", [works_on, fails], None),
            ("a turn failed, and an older error is of another", [does("error", message="usage limit", response_id="x"), silent], "failed"),
            ("somebody wrote into the turn, and nobody answered", [says("assistant"), steers], None),
            ("a message waits", [done, lambda one: one.update(said=[{}])], "works"),
            ("something works on", [done, lambda one: one.update(alive=["its child"])], "works"),
        ):
            with self.subTest(what):
                self.server.sessions.clear()
                run = self.begin()
                self.session.update(status="idle", alive=[])
                for step in steps:
                    step(self.session)
                now = self.look(run)
                state = now.get("state", {})
                self.assertEqual(state.get("end", {}).get("is"), None if end == "works" else end)
                self.assertNotEqual(state.get("end", {}).get("because"), "usage_limit")
                self.assertEqual(now["is"], "seen" if end else "unseen")
                self.assertEqual(self.session["halted"], end not in (None, "works"))

    def test_a_failure_before_any_turn_is_nobody_s(self):
        run = self.prepare()
        self.server.hosts.add(self.host)
        self.server.begin = lambda session, _: session.update(status="failed", error="You\u2019ve hit your usage limit.")
        self.assertEqual(self.ask("go", **run)["is"], "started")
        said = self.look(run)
        self.assertEqual(said["is"], "unseen")
        self.assertIn("does not say if it was this run", said["why"])

    def test_a_long_history_is_no_trouble(self):
        run = self.begin()
        self.server.says(self.session, "assistant", phase="final_answer")
        for _ in range(120):
            self.server.does(self.session, "function_call_output", output="x" * 100_000)
        self.session["status"] = "idle"
        self.assertEqual(self.look(run)["state"]["end"], {"is": "completed"})

    def test_a_history_that_is_too_long_says_nothing(self):
        run = self.begin()
        self.server.says(self.session, "assistant", phase="final_answer")
        for _ in range(2000):
            self.server.does(self.session, "function_call_output")
        self.session["status"] = "idle"
        said = self.look(run)
        self.assertEqual(said["is"], "unseen")
        self.assertIn("So much came after", said["why"])

    def test_a_session_whose_number_got_lost_is_closed_too(self):
        run = self.prepare()
        self.server.hosts.add(self.host)
        self.server.loses = True
        self.assertEqual(self.ask("go", **run)["is"], "unknown")
        self.assertEqual(self.look(run)["is"], "unseen")
        self.server.leave(self.host)
        self.server.gives = {"/v1/sessions": (200, {"data": [{"host_id": "another"}] * 1000})}
        self.assertEqual(self.ask("stop", **run)["left"], "unknown")
        self.server.gives = {}
        self.assertEqual(self.ask("stop", **run)["left"], "nothing")
        self.assertEqual([one["archived"] for one in self.server.sessions.values()], [True])

    def test_no_call_outlasts_the_time_that_orchard_gives_it(self):
        run = self.begin()
        self.server.takes = 5
        began = time.monotonic()
        self.assertEqual(self.look(run)["is"], "unseen")
        # Two answers would take ten seconds, and Orchard waits so long for all of it.
        self.assertLess(time.monotonic() - began, 10)

    def test_calls_for_two_runs_can_ask_for_an_access_at_once(self):
        node, env = self.start("command")
        for _ in range(3):
            (self.data / "access.json").unlink(missing_ok=True)
            all_ = [subprocess.Popen(node, env=env, stdin=-1, stdout=-1, stderr=-1, text=True) for _ in range(6)]
            for one in all_:
                one.stdin.write('{"call": "describe"}\n')
                one.stdin.flush()
            for one in all_:
                said, errors = one.communicate(timeout=30)
                self.assertEqual(json.loads(said)["accounts"][0]["ready"], {"is": "yes"}, errors)
        self.assertEqual([one.name for one in self.data.glob("access*")], ["access.json"])

    def test_a_run_ends_if_somebody_changes_what_codex_may_do(self):
        run = self.begin()
        set_ = ["-c", 'default_permissions="orchard"', "-c", 'approval_policy="never"', "-c", 'approvals_reviewer="user"']
        self.session["args"] = set_
        self.assertEqual(self.look(run)["state"]["is"], "working")
        self.session["args"] = [*set_[:3], 'approval_policy="on-request"', *set_[4:]]
        self.assertIn("Somebody changed", self.look(run)["state"]["end"]["detail"])

    def test_only_an_access_for_an_hour_goes_into_the_room_and_a_new_one_follows_no_link(self):
        run = self.begin()
        file = self.files / "home/.omnigent/auth_tokens.json"
        (entry,) = json.loads(file.read_text()).values()
        self.assertEqual(sorted(entry), ["expires_at", "token", "user_id"])
        self.assertNotIn(self.server.refresh, "".join(
            one.read_text() for one in (self.files / "home").rglob("*") if one.is_file() and not one.is_symlink()))

        # Also one that only the server takes for used up, because a clock is wrong.
        soon = lambda: (self.data / "access.json").write_text(  # noqa: E731
            json.dumps({**json.loads((self.data / "access.json").read_text()), "until": 0}))
        for ends in (soon, self.server.accesses.clear):
            ends()
            self.assertEqual(self.look(run)["is"], "seen")
            (new,) = json.loads(file.read_text()).values()
            self.assertNotEqual(new["token"], entry["token"])
            entry = new
        # Where the access belongs stands something that nothing can take the place of.
        soon()
        file.unlink()
        (file / "x").mkdir(parents=True)
        self.assertEqual(self.look(run)["is"], "unseen")
        self.assertEqual([one.name for one in file.parent.iterdir()], [file.name])
        (file / "x").rmdir()
        file.rmdir()
        file.write_text("{}")
        elsewhere = self.root / "elsewhere"
        file.parent.rename(elsewhere)
        file.parent.symlink_to(elsewhere)
        before = {one.name: one.read_text() for one in elsewhere.iterdir()}
        self.assertEqual(self.look(run)["is"], "unseen")
        self.assertEqual({one.name: one.read_text() for one in elsewhere.iterdir()}, before)

    def test_a_start_that_omnigent_refuses_did_nothing_and_any_other_answer_is_open(self):
        for gives, is_, then in (
            ((409, {"error": {"code": "conflict", "message": "no\u202e"}}), "refused", "seen"),
            ((409, b"<html>"), "unknown", "unseen"), ((502, b"-"), "unknown", "unseen"),
        ):
            run = self.prepare()
            self.server.hosts.add(self.host)
            self.server.gives = {"/v1/sessions": gives}
            self.assertEqual((self.ask("go", **run)["is"], self.look(run)["is"]), (is_, then))
            self.server.gives = {}
            self.server.leave(self.host)
            self.assertEqual(self.ask("stop", **run)["left"], "nothing")


class SignIn(Case):
    def sign_in(self, *lines):
        (self.data / "sign-in.json").unlink(missing_ok=True)
        done = self.run_it("signIn", "".join(f"{line}\n" for line in lines))
        for secret in (self.server.password, self.server.refresh, *self.server.accesses):
            self.assertNotIn(secret, done.stdout + done.stderr)
        self.assertEqual((self.data / "sign-in.json").exists(), done.returncode == 0)
        return done

    def kept(self):
        self.assertEqual((self.data / "sign-in.json").stat().st_mode & 0o777, 0o600)
        return json.loads((self.data / "sign-in.json").read_text())

    def test_a_name_and_a_password_give_a_sign_in_that_lasts(self):
        done = self.sign_in(f"{self.server.address}/", "ann", self.server.password)
        self.assertIn("as ann", done.stdout, done.stderr)
        self.assertEqual(self.kept(), {"server": self.server.address, "user": "ann", "refresh": self.server.refresh})

    def test_a_page_in_the_browser_does_the_same(self):
        self.server.login_url = "/auth/login"
        done = self.sign_in(self.server.address)
        self.assertIn(f"{self.server.address}/auth/login?ticket=t-1", done.stdout, done.stderr)
        self.assertIn("ABCD", done.stdout)
        self.assertEqual(self.kept()["user"], "ann")

    def test_an_admin_is_not_signed_in_and_the_server_forgets_it(self):
        self.server.is_admin = True
        done = self.sign_in(self.server.address, "ann", self.server.password)
        self.assertIn("Make a second account for Orchard", done.stderr)
        self.assertEqual((done.returncode, self.server.refresh), (1, "taken back"))

    def test_signing_out_ends_it_at_the_server_before_the_file_goes(self):
        file = self.data / "sign-in.json"
        self.server.gives = {"/oauth/revoke": (502, b"<html>")}
        done = self.run_it("signIn", "", "out")
        self.assertEqual((done.returncode, file.exists()), (1, True), done.stdout)
        self.assertIn("not signed out", done.stderr)
        self.server.gives = {}
        done = self.run_it("signIn", "", "out")
        self.assertEqual((done.returncode, file.exists()), (0, False), done.stderr)
        self.assertEqual(self.server.refresh, "taken back")
        self.assertEqual(self.run_it("signIn", "", "out").returncode, 1, "there is nothing left to end")

    def test_whatever_is_not_right_keeps_nothing(self):
        good = (self.server.address, "ann", self.server.password)
        elsewhere = {"ticket": "t-1", "login_url": "https://elsewhere.example/login", "user_code": "ABCD"}
        for lines, login_url, gives, words in (
            (("http://omnigent.example.com",), "/login", {}, "begin with https://"),
            (("nothing",), "/login", {}, "no address"),
            (("https://a:b@omnigent.example.com",), "/login", {}, "only the name"),
            ((*good[:2], "wrong"), "/login", {}, "do not fit"),
            (good, "/login", {"/v1/me": (200, {"user_id": None})}, "asks nobody to sign in"),
            (good, "/login", {"/auth/login": (200, {"token": "x"})}, "no sign-in that lasts"),
            (good, "/login", {"/oauth/token": (400, {"error": "invalid_grant"})}, "no longer accepts"),
            (good[:1], "/auth/login", {"/auth/cli-login": (200, elsewhere)}, "to another server"),
            (good[:1], "/auth/login", {"/auth/cli-login": (404, {})}, "no sign-in that this plugin knows"),
            (good[:1], "/auth/login", {"/auth/cli-poll": (410, {})}, "refused, or it took too long"),
        ):
            self.server.login_url, self.server.gives = login_url, gives
            done = self.sign_in(*lines)
            self.assertEqual(done.returncode, 1, done.stdout)
            self.assertIn(words, done.stderr)

    def test_a_sign_in_that_fails_late_ends_at_the_server_too(self):
        good = (self.server.address, "ann", self.server.password)
        for path, gives, is_ended in (
            ("/oauth/token", {}, True), ("/v1/me", {}, True), ("/v1/me", {"/oauth/revoke": (502, {})}, False),
        ):
            self.server.refresh, self.server.gives, self.server.late = uuid.uuid4().hex, gives, path
            self.server.asked.clear()
            done = self.sign_in(*good)
            self.assertEqual(done.returncode, 1, done.stdout)
            self.assertEqual(self.server.refresh == "taken back", is_ended, path)
            self.assertEqual("up to 30 days" in done.stderr, not is_ended, done.stderr)

    def test_nothing_from_the_server_steers_the_terminal(self):
        self.server.login_url = "/auth/login"
        code = "AB\x1b\x9b\u202eCD"
        page = {"ticket": "t-1", "login_url": "/x", "user_code": code}
        self.server.gives = {"/auth/cli-login": (200, page), "/auth/cli-poll": (410, {})}
        done = self.sign_in(self.server.address)
        self.assertIn("AB   CD", done.stdout, done.stderr)

    # The one of a Mac takes other words.
    @unittest.skipUnless(sys.platform == "linux" and shutil.which("script"), "NOT TRIED: no terminal can be made")
    def test_a_terminal_that_cannot_hide_a_password_is_not_asked_for_one(self):
        self.program(self.root / "broken/stty")
        node = str(Path(shutil.which("node")).resolve())
        command = f"{node} --disable-warning=ExperimentalWarning {PLUGIN}/sign-in.mjs"
        env = {"PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.owner), "ORCHARD_PLUGIN_DATA": str(self.data)}
        done = subprocess.run(["script", "-qec", command, "/dev/null"], env=env, capture_output=True, text=True,
                              input=f"{self.server.address}\nann\n", timeout=30)
        self.assertIn("would show your password", done.stdout)
        self.assertNotIn("Your password there", done.stdout)


if __name__ == "__main__":
    # With names of tests, or -v, it runs them one after another.
    if len(sys.argv) > 1:
        unittest.main()
    sys.exit(side_by_side(unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__]), 8))
