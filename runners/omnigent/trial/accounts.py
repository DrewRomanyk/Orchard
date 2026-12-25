"""Who can work through the plugin, what its closed room holds, and how the owner signs in. Omnigent,
Codex and the sign-in to it are made up, so nothing here is real and nothing starts.

mise exec -- uv run --python 3.13.12 --with jsonschema runners/omnigent/trial/accounts.py
"""
import base64
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

PLUGIN = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PLUGIN.parents[1] / "scripts"))
from runner_rules import ANSWER, check_disk, check_room  # noqa: E402

HOUR = 3600
NOT_YET = "It cannot start an agent yet."


class Server(ThreadingHTTPServer):
    """The part of Omnigent 0.27.0 that signs somebody in, after its own source."""
    daemon_threads = True

    def __init__(self, login_url="/login"):
        super().__init__(("127.0.0.1", 0), Handler)
        self.address = f"http://127.0.0.1:{self.server_port}"
        self.login_url, self.user, self.password = login_url, "ann", uuid.uuid4().hex
        self.refresh, self.accesses, self.gives = uuid.uuid4().hex, set(), {}
        self.asked, self.polls, self.late = [], 0, None
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def end(self):
        self.shutdown()
        self.server_close()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def tell(self, status, said):
        body = said if isinstance(said, bytes) else json.dumps(said).encode()
        self.send_response(status)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do(self):
        all_, url = self.server, urlsplit(self.path)
        body = self.rfile.read(int(self.headers.get("content-length", 0))).decode()
        all_.asked.append(url.path)
        if url.path in all_.gives:
            return self.tell(*all_.gives[url.path])
        # Something that breaks only after the lasting sign-in was given.
        if url.path == all_.late and "/auth/login" in all_.asked:
            return self.tell(502, {})
        if url.path == "/v1/me":
            token = (self.headers.get("authorization") or "").removeprefix("Bearer ")
            if token in all_.accesses:
                return self.tell(200, {"user_id": all_.user, "is_admin": False})
            return self.tell(401, {"user_id": None, "login_url": all_.login_url})
        signed_in = {"token": "a session of a day", "expires_in": 24 * HOUR, "refresh_token": all_.refresh}
        if url.path == "/auth/login":
            said = json.loads(body)
            if (said["username"], said["password"]) != (all_.user, all_.password):
                return self.tell(401, {"error": "invalid username or password"})
            assert said["issue_refresh"] is True
            return self.tell(200, signed_in)
        if url.path == "/auth/cli-login":
            all_.challenge = json.loads(body)["code_challenge"]
            return self.tell(200, {"ticket": "t-1", "login_url": "/auth/login?ticket=t-1", "user_code": "ABCD"})
        if url.path == "/auth/cli-poll":
            told = self.headers["x-omnigent-code-verifier"].encode()
            code = base64.urlsafe_b64encode(hashlib.sha256(told).digest()).rstrip(b"=").decode()
            assert (code, parse_qs(url.query)) == (all_.challenge, {"ticket": ["t-1"]})
            all_.polls += 1
            return self.tell(202, {}) if all_.polls == 1 else self.tell(200, signed_in)
        if url.path == "/oauth/token":
            said = parse_qs(body)
            if said != {"grant_type": ["refresh_token"], "refresh_token": [all_.refresh]}:
                return self.tell(400, {"error": "invalid_grant"})
            token = uuid.uuid4().hex
            all_.accesses.add(token)
            return self.tell(200, {"access_token": token, "refresh_token": all_.refresh, "expires_in": HOUR})
        if url.path == "/oauth/revoke":
            if parse_qs(body) == {"refresh_token": [all_.refresh]}:
                all_.refresh = "taken back"
            return self.tell(200, {"revoked": True})
        return self.tell(404, {})

    do_GET = do_POST = do


def token(**claims):
    parts = [json.dumps(part).encode() for part in ({"alg": "none"}, claims)]
    return ".".join([*(base64.urlsafe_b64encode(part).rstrip(b"=").decode() for part in parts), "none"])


class Computer(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.home, self.data, self.bin = (self.root / name for name in ("home", "data", "bin"))
        for one in (self.home / ".codex", self.data, self.bin):
            one.mkdir(mode=0o700, parents=True)
        self.server = Server()
        self.addCleanup(lambda: self.server.end())
        self.install()
        self.sign_in_to_codex()
        self.allow()

    def install(self, version="0.27.0"):
        """As `uv` puts it there: a link in the path, an environment, and a Python named by a link."""
        self.omnigent, pythons = self.root / f"tools/omnigent-{version}", self.root / "python"
        (self.omnigent / f"lib/python3.13/site-packages/omnigent-{version}.dist-info").mkdir(parents=True)
        (pythons / "3.13.12/bin").mkdir(parents=True, exist_ok=True)
        if not (pythons / "3.13").exists():
            (pythons / "3.13").symlink_to(pythons / "3.13.12")
        (self.omnigent / "pyvenv.cfg").write_text(f"home = {pythons}/3.13/bin\nversion_info = 3.13.12\n")
        self.codex = self.root / "codex/0.180.0"
        self.program(self.omnigent / "bin/omnigent")
        self.program(self.codex / "bin/codex")
        package = {"version": "0.180.0", "entrypoint": "bin/codex"}
        (self.codex / "codex-package.json").write_text(json.dumps(package))

    def program(self, file):
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("#!/bin/sh\nexit 1\n")
        file.chmod(0o755)
        link = self.bin / file.name
        link.unlink(missing_ok=True)
        link.symlink_to(file)

    def sign_in_to_codex(self, user="user-1", account="account-1", hours=100, **more):
        auth = {"https://api.openai.com/auth": {"chatgpt_user_id": user, "chatgpt_account_id": account}}
        self.secrets = [token(exp=int(time.time()) + int(hours * HOUR)), uuid.uuid4().hex]
        said = {"auth_mode": "chatgpt", "OPENAI_API_KEY": None, "tokens": {
            "id_token": token(**auth), "access_token": self.secrets[0], "refresh_token": self.secrets[1],
            "account_id": account,
        }, **more}
        (self.home / ".codex/auth.json").write_text(json.dumps(said))

    def allow(self, **more):
        said = {"server": self.server.address, "user": "ann", "refresh": self.server.refresh, **more}
        file = self.data / "sign-in.json"
        file.write_text(json.dumps(said))
        file.chmod(0o600)

    def run_it(self, program, said, *words):
        """With as little environment as Orchard gives."""
        manifest = json.loads((PLUGIN / "runner.json").read_text())
        node, *flags, file = manifest[program]
        # Not the owner's PATH, because their real tools are there.
        node = str(Path(shutil.which(node)).resolve())
        env = {"PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.home),
               "ORCHARD_PLUGIN_DATA": str(self.data)}
        return subprocess.run(
            [node, *flags, str(PLUGIN / file), *words], input=said, env=env, capture_output=True, text=True, timeout=30,
        )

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
class Elsewhere(Computer):
    def test_it_says_that_it_works_only_on_linux(self):
        self.assertEqual(self.why(), {"is": "no", "why": "This trial works only on Linux."})


@unittest.skipUnless(sys.platform == "linux", "This plugin works only on Linux")
@unittest.skipUnless(os.path.exists("/usr/bin/tmux"), "NOT TRIED: there is no /usr/bin/tmux")
class Accounts(Computer):
    def test_it_shows_its_account_and_says_that_it_starts_nothing_yet(self):
        account = self.account()
        self.assertEqual(account["name"], f"Codex in Omnigent at 127.0.0.1:{self.server.server_port}")
        self.assertEqual((account["version"], account["pays"]), ("0.180.0", "chatgpt_plan"))
        self.assertEqual(account["ready"]["is"], "no")
        self.assertIn(NOT_YET, account["ready"]["why"])
        for call in ("prepare", "go"):
            self.assertEqual(self.ask(call)["is"], "refused")
        self.assertEqual(self.ask("look")["is"], "unseen")
        self.assertEqual(self.ask("stop")["left"], "unknown", "a newer version can have started it")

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
        auth = self.home / ".codex/auth.json"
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
        check_room(room, str(self.home), [str(self.data)])
        check_disk(room, str(self.home), [str(self.data)])
        self.assertEqual(room["program"], str(PLUGIN / "inside.sh"))
        self.assertTrue(os.access(room["program"], os.X_OK))
        self.assertEqual(room["args"], [str(self.omnigent), str(self.codex / "bin"), self.server.address])
        self.assertEqual(sorted(room["readable"]), sorted(map(str, (
            PLUGIN / "inside.sh", self.omnigent, self.root / "python", self.codex, self.home / ".codex/auth.json",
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
            readable = [PLUGIN / "inside.sh", self.omnigent, self.codex, self.home / ".codex/auth.json"]
            self.assertEqual(self.room()["readable"], list(map(str, readable)))

    def test_the_room_can_be_read_while_the_sign_in_is_used_up_but_not_without_one(self):
        self.sign_in_to_codex(hours=1)
        self.assertEqual(self.room()["is"], "room")
        self.assertEqual(self.ask("room", account="another")["is"], "refused")
        (self.home / ".codex/auth.json").unlink()
        self.assertEqual(self.room(), {"call": "room", "is": "refused", "why": "Codex is signed out. Run `codex login`."})

    def test_the_first_program_starts_only_omnigent_s_host(self):
        (self.omnigent / "bin/python").write_text('#!/bin/sh\necho "$@"; env\n')
        (self.omnigent / "bin/python").chmod(0o755)
        room = self.room()
        done = subprocess.run([room["program"], *room["args"]], env={}, capture_output=True, text=True, check=True)
        first, *env = done.stdout.splitlines()
        self.assertEqual(first, f"{self.omnigent}/bin/omnigent host --server {self.server.address} --no-open --non-interactive")
        self.assertIn(f"PATH={self.codex}/bin:/usr/bin:/bin", env)
        self.assertIn("OMNIGENT_HARNESS_IDLE_TIMEOUT_S=0", env)
        self.assertIn("OMNIGENT_NATIVE_PANE_IDLE_TIMEOUT_S=0", env)


class SignIn(Computer):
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
        env = {"PATH": f"{self.bin}:/usr/bin:/bin", "HOME": str(self.home), "ORCHARD_PLUGIN_DATA": str(self.data)}
        done = subprocess.run(["script", "-qec", command, "/dev/null"], env=env, capture_output=True, text=True,
                              input=f"{self.server.address}\nann\n", timeout=30)
        self.assertIn("would show your password", done.stdout)
        self.assertNotIn("Your password there", done.stdout)


if __name__ == "__main__":
    unittest.main()
