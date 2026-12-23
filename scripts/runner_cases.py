"""What every runner has to pass, whatever is behind it.

check-contracts.py runs these against the fake in contracts/runner/fake. For another runner, name
its bench: ORCHARD_RUNNER_BENCH=path/bench.json. A bench says how to start the runner, and which
first message makes an agent behave as a case needs. An agent that the bench cannot offer leaves
its cases out, and they show as skipped, never as passed.
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

CONTRACT = Path(__file__).resolve().parents[1] / "contracts/runner"
FAKE = CONTRACT / "fake/bench.json"


def schema(name):
    return Draft202012Validator(json.loads((CONTRACT / name).read_text(encoding="utf-8")))


REQUEST, ANSWER = schema("request.schema.json"), schema("answer.schema.json")


class RunnerCases(unittest.TestCase):
    bench = Path(os.environ.get("ORCHARD_RUNNER_BENCH", FAKE))
    extra = ()

    def setUp(self):
        self.setting = json.loads(self.bench.read_text(encoding="utf-8"))
        place = tempfile.TemporaryDirectory()
        self.addCleanup(place.cleanup)
        self.root = Path(place.name).resolve()
        for name in ("work", "scratch", "private/run"):
            (self.root / name).mkdir(parents=True)
        self.token = os.urandom(16).hex()
        self.token_file = self.root / "private/run/token"
        self.token_file.write_text(self.token)
        self.handles, self.told = [], []
        self.start()
        self.addCleanup(self.finish)

    # The runner's process.

    def start(self):
        program, *args = self.setting["command"]
        program = sys.executable if program == "python3" else program
        args = [str(self.bench.parent / a) if a.startswith("./") else a for a in args]
        self.runner = subprocess.Popen(
            [program, *args, *self.extra],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8",
        )

    def end(self):
        self.runner.kill()
        self.runner.wait()
        self.runner.stdin.close()
        self.runner.stdout.close()

    def restart(self):
        self.end()
        self.start()

    def finish(self):
        """Nothing of a case stays behind, and no answer ever held the token."""
        try:
            for handle in self.handles:
                self.ask("stop", handle=handle)
        finally:
            self.end()
        self.assertNotIn(self.token, "".join(self.told))
        self.assertEqual(self.token_file.read_text(), self.token)

    def ask(self, call, **fields):
        request = {"call": call, **fields}
        REQUEST.validate(request)
        self.runner.stdin.write(json.dumps(request) + "\n")
        self.runner.stdin.flush()
        line = self.runner.stdout.readline()
        self.told.append(line)
        answer = json.loads(line)
        ANSWER.validate(answer)
        self.assertEqual(answer["call"], call)
        return answer

    # Steps that several cases share.

    def can(self):
        accounts = self.ask("describe")["accounts"]
        (account,) = [a for a in accounts if a["id"] == self.setting["account"]]
        self.assertEqual(account["ready"], {"is": "yes"})
        return account["can"]

    def prepare(self, agent, **demands):
        if agent not in self.setting["agents"]:
            self.skipTest(f"this bench has no agent that {agent}")
        sandbox = self.can()["sandbox"] == "yes"
        clean = self.can()["cleanSetup"] == "yes"
        request = {
            "run": "p1-1", "title": "A case", "account": self.setting["account"],
            "model": None, "effort": None, "setup": "clean" if clean else "owner",
            "sandbox": sandbox, "folder": str(self.root / "work"),
            "scratch": str(self.root / "scratch"), "readable": [],
            "private": str(self.root / "private"), "files": str(self.root / "private/run"),
            "tools": self.setting.get("tools", {
                "program": "/usr/bin/true", "args": [str(self.token_file)], "names": ["get_brief"],
            }),
            "programs": [], "message": self.setting["agents"][agent],
        }
        answer = self.ask("prepare", **{**request, **demands})
        if answer["is"] == "prepared":
            self.handles.append(answer["handle"])
        return answer

    def begin(self, agent):
        handle = self.prepare(agent)["handle"]
        self.assertEqual(self.ask("go", handle=handle)["is"], "started")
        return handle

    def look(self, handle, after=None, wait=0):
        return self.ask("look", handle=handle, after=after, wait=wait)

    def until(self, handle, *states):
        """Looks until the run is in one of these states. Returns that look and all before it."""
        looks, deadline = [], time.monotonic() + self.setting["patience"]
        while True:
            now = self.look(handle, wait=200)
            looks.append(now)
            if now["is"] == "seen" and now["state"]["is"] in states:
                return now, looks
            if now["is"] == "seen":
                self.assertNotEqual(now["state"]["is"], "over", now)
            self.assertLess(time.monotonic(), deadline, f"never {states}, last {now}")
            time.sleep(0.02)

    def stop(self, handle):
        answer = self.ask("stop", handle=handle)
        if answer["left"] != "nothing":
            self.handles.append(answer["handle"])
        return answer

    # The cases.

    def test_what_it_cannot_promise_is_refused_before_the_start(self):
        demands = {
            "cleanSetup": {"setup": "clean"}, "ownerSetup": {"setup": "owner"},
            "sandbox": {"sandbox": True}, "model": {"model": "some-model"},
            "effort": {"effort": "low"},
        }
        can = self.can()
        for ability, demand in demands.items():
            if can[ability] != "yes":
                with self.subTest(ability=ability):
                    self.assertEqual(self.prepare("finishes", **demand)["is"], "refused")

    def test_preparing_starts_nothing(self):
        now = self.look(self.prepare("finishes")["handle"])
        self.assertEqual((now["state"], now["lines"]), ({"is": "prepared"}, []))

    def test_a_lost_answer_to_prepare_is_asked_for_again(self):
        self.prepare("finishes")
        self.restart()
        lost, handle = self.handles[0], self.prepare("finishes")["handle"]
        self.assertEqual(self.ask("go", handle=handle)["is"], "started")
        self.until(handle, "over")
        first = self.look(lost)
        if first["is"] == "seen":
            self.assertEqual(first["lines"], [], "the first one started too")

    def test_a_lost_answer_to_go_starts_no_second_agent(self):
        handle = self.begin("works")
        self.restart()
        before, _ = self.until(handle, "working", "over")
        self.assertEqual(self.ask("go", handle=handle)["is"], "refused")
        after = self.look(handle)
        if after["is"] == "seen":
            self.assertEqual(after["lines"][:len(before["lines"])], before["lines"])
            self.assertEqual(len(after["lines"]), len(before["lines"]), "it started again")

    def test_a_line_is_there_once_or_said_to_be_missing(self):
        handle = self.begin("talks")
        self.until(handle, "over")
        self.restart()
        said, missed, place = [], False, None
        while True:
            now = self.look(handle, after=place)
            missed |= now["missed"]
            if not now["lines"]:
                break
            said += [line["text"] for line in now["lines"] if line["text"].startswith("Line ")]
            place = now["next"]
        numbers = [int(text.split()[1]) for text in said]
        self.assertEqual(numbers, sorted(set(numbers)))
        self.assertTrue(missed or numbers == list(range(1, 13)), numbers)

    def test_a_place_it_does_not_know_is_a_gap_and_not_a_failure(self):
        handle = self.begin("finishes")
        self.until(handle, "over")
        now = self.look(handle, after="a place of somebody else")
        self.assertTrue(now["missed"])
        self.assertEqual(now["state"]["is"], "over")

    def test_waiting_for_a_permission_is_not_the_end(self):
        handle = self.begin("asks")
        if self.can()["permissions"] != "yes":
            turn = self.until(handle, "over")[0]["state"]["turn"]
            self.assertEqual(turn.get("because"), "permission_denied")
            return
        now, _ = self.until(handle, "waiting")
        (permission,) = [one for one in now["state"]["on"] if one["for"] == "permission"]
        decision = {"handle": handle, "permission": permission["id"]}
        self.assertEqual(self.ask("decide", **decision, allow=False)["is"], "taken")
        self.assertEqual(self.ask("decide", **decision, allow=True)["is"], "outdated")
        self.until(handle, "over")

    def test_lost_contact_is_not_the_end(self):
        handle = self.begin("vanishes")
        self.assertEqual(self.look(handle)["is"], "unseen")
        self.assertEqual(self.stop(handle)["left"], "unknown")

    def test_each_end_says_how(self):
        ends = {
            "finishes": ("completed", None), "crashes": ("failed", "unknown"),
            "limited": ("failed", "usage_limit"),
        }
        for agent, end in ends.items():
            with self.subTest(agent=agent):
                turn = self.until(self.begin(agent), "over")[0]["state"]["turn"]
                self.assertEqual((turn["is"], turn.get("because")), end)

    def test_a_stopped_agent_did_not_complete(self):
        handle = self.begin("works")
        self.until(handle, "working")
        answer = self.stop(handle)
        if self.can()["confirmStop"] == "yes":
            self.assertEqual(answer["left"], "nothing")
        turn = self.until(answer.get("handle", handle), "over")[0]["state"]["turn"]
        self.assertEqual(turn, {"is": "interrupted"})
        self.assertEqual(self.stop(answer.get("handle", handle))["left"], answer["left"])

    def test_something_left_running_is_not_nothing(self):
        handle = self.begin("leaves")
        self.until(handle, "over")
        answer = self.stop(handle)
        self.assertIn(answer["left"], ("something", "unknown"))
        self.assertNotEqual(self.stop(answer["handle"])["left"], "nothing")

    def test_a_message_says_what_became_of_it(self):
        handle = self.begin("works")
        self.until(handle, "working")
        sent = self.ask("send", handle=handle, text="Call take_messages.")["is"]
        expected = ("steered",) if self.can()["steer"] == "yes" else ("queued", "not_supported")
        self.assertIn(sent, expected)
        self.stop(handle)
        self.assertNotEqual(self.ask("send", handle=handle, text="Hello?")["is"], "steered")

    def test_what_nobody_reported_is_unknown_and_not_zero(self):
        now, _ = self.until(self.begin("silent"), "over")
        self.assertEqual(set(now["facts"].values()), {None}, now["facts"])
