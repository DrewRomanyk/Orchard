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
import unittest
import uuid
from pathlib import Path

from fake import PLUGIN, Computer, Server

sys.path.insert(0, str(PLUGIN.parents[1] / "scripts"))
from runner_rules import ANSWER, check_disk, check_room  # noqa: E402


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
            ("/v1/me", (401, {}), "no", "does not know Orchard's sign-in"),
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

    def in_the_room(self, codex):
        """The first program there, with a made-up Codex and a Python that shows what it gets."""
        home = self.root / "in-the-room"
        home.mkdir()
        (home / "host").write_text("0123456789")
        (self.codex / "bin/codex").write_text(f"#!/bin/sh\n{codex}\n")
        (self.omnigent / "bin/python").write_text('#!/bin/sh\necho "$@"; env\n')
        (self.omnigent / "bin/python").chmod(0o755)
        room = self.room()
        done = subprocess.run([room["program"], *room["args"]], env={"HOME": str(home)}, capture_output=True, text=True)
        is_open = (home / "open").exists()
        shutil.rmtree(home)
        return done, is_open

    def test_the_first_program_starts_only_omnigent_s_host(self):
        done, is_open = self.in_the_room('[ "$*" != "sandbox -P orchard -- /bin/cat $HOME/host" ]')
        self.assertEqual((done.returncode, is_open), (0, False), done.stderr)
        first, *env = done.stdout.splitlines()
        self.assertEqual(first, f"{self.omnigent}/bin/omnigent host --server {self.server.address} --no-open --non-interactive")
        self.assertIn(f"PATH={self.root}/in-the-room/bin:{self.codex}/bin:/usr/bin:/bin", env)
        for name in ("OMNIGENT_HARNESS_IDLE_TIMEOUT_S=0", "OMNIGENT_NATIVE_PANE_IDLE_TIMEOUT_S=0", "OMNIGENT_HOST_ID=0123456789"):
            self.assertIn(name, env)

    def test_without_a_sandbox_that_holds_nothing_starts(self):
        for codex in ("exit 1", "exit 0"):
            done, is_open = self.in_the_room(codex)
            self.assertEqual((done.returncode, done.stdout, is_open), (1, "", True), codex)
        run = self.prepare()
        (self.files / "home/open").touch()
        self.assertIn("sandbox does not work", self.ask("go", **run)["why"])
        self.assertEqual(self.server.sessions, {})

    # A run.

    def prepare(self, **more):
        self.files = self.root / uuid.uuid4().hex
        self.files.mkdir()
        run = {"run": uuid.uuid4().hex, "files": str(self.files)}
        account = self.account()
        tools = {"program": "/usr/bin/true", "args": ["mcp"], "names": ["get_brief"]}
        place = {"is": "local", "folder": "/some/it's here", "scratch": "/some/scratch", "readable": [],
                 "private": "/some/private", "tools": tools}
        demands = {"title": "A case", "account": account["id"], "pays": account["pays"],
                   "reach": account["reach"], "setup": "clean", "sandbox": True, "model": "gpt-6-luna",
                   "effort": "low", "place": place, "message": "works", **more}
        self.assertEqual(self.ask("prepare", **run, **demands)["is"], "prepared")
        self.host = (self.files / "home/host").read_text()
        return run

    def begin(self):
        run = self.prepare()
        self.server.hosts.add(self.host)
        self.assertEqual(self.ask("go", **run)["is"], "started")
        (self.session,) = self.server.sessions.values()
        return run

    def look(self, run):
        return self.ask("look", **run, after=None, wait=0)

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
        self.assertEqual(self.look(run)["is"], "seen")
        self.server.leave(self.host)
        self.assertEqual(self.ask("stop", **run)["left"], "nothing")
        # Whoever does not say it is not taken for a no.
        self.server.gives = {"/v1/me": (200, {"user_id": "ann"})}
        self.assertEqual(self.why()["is"], "unknown")

    def test_codex_starts_only_in_its_sandbox_whatever_else_is_asked(self):
        self.prepare()
        (self.codex / "bin/codex").write_text('#!/bin/sh\nprintf "%s\\n" "$@"\n')
        codex = lambda *words: subprocess.run(  # noqa: E731
            [self.files / "home/bin/codex", *words], capture_output=True, text=True)
        own = ['default_permissions="orchard"', 'approval_policy="never"', """projects={"/some/it's here"={trust_level="untrusted"}}"""]
        told = codex("-c", 'default_permissions=":danger-full-access"', "app-server").stdout.splitlines()
        self.assertEqual(told[3:], [word for one in own for word in ("-c", one)])
        # Codex refuses the first two there.
        self.assertEqual(codex("resume", "x").stdout.splitlines(), ["resume", "x", "-c", own[2]])
        for word in ("--yolo", "--dangerously-bypass-approvals-and-sandbox", "-s", "--sandbox=x", "--add-dir", "-pmine"):
            done = codex("app-server", word)
            self.assertEqual((done.returncode, done.stdout), (1, ""), word)

    def test_a_run_ends_if_somebody_changes_what_codex_may_do(self):
        run = self.begin()
        set_ = ["-c", 'default_permissions="orchard"', "-c", 'approval_policy="never"', "-c", 'approvals_reviewer="user"']
        self.session["args"] = set_
        self.assertEqual(self.look(run)["state"]["is"], "working")
        self.session["args"] = [*set_[:3], 'approval_policy="on-request"', *set_[4:]]
        self.assertIn("Somebody changed", self.look(run)["state"]["end"]["detail"])

    def test_only_an_access_for_an_hour_goes_into_the_room_and_a_new_one_follows_no_link(self):
        run = self.begin()
        file, notes = self.files / "home/.omnigent/auth_tokens.json", self.files / "notes.json"
        (entry,) = json.loads(file.read_text()).values()
        self.assertEqual(sorted(entry), ["expires_at", "token", "user_id"])
        self.assertNotIn(self.server.refresh, "".join(
            one.read_text() for one in (self.files / "home").rglob("*") if one.is_file() and not one.is_symlink()))

        def soon():
            for place in (notes, self.data / "access.json"):
                place.write_text(json.dumps({**json.loads(place.read_text()), "until": 0}))
        soon()
        self.look(run)
        (new,) = json.loads(file.read_text()).values()
        self.assertNotEqual(new["token"], entry["token"])
        soon()
        elsewhere = self.root / "elsewhere"
        file.parent.rename(elsewhere)
        file.parent.symlink_to(elsewhere)
        before = {one.name: one.read_text() for one in elsewhere.iterdir()}
        self.assertEqual(self.look(run)["is"], "unseen")
        self.assertEqual({one.name: one.read_text() for one in elsewhere.iterdir()}, before)

    def test_a_start_that_omnigent_refuses_did_nothing_and_any_other_answer_is_open(self):
        for gives, is_, then in (((409, {"error": {"message": "no\u202e"}}), "refused", "seen"), ((502, b"-"), "unknown", "unseen")):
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

    @unittest.skipUnless(shutil.which("script"), "NOT TRIED: there is no program that makes a terminal")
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
    unittest.main()
