"""What every runner has to pass, whatever is behind it.

check-contracts.py runs these against the fake in contracts/runner/fake. For another runner, set
ORCHARD_RUNNER_BENCH to a Python file with a class Bench like the one here. The bench is the
witness: what really started, ran and was allowed comes from it and never from the runner. What a
bench does not offer leaves its cases out. They show as skipped, never as passed.
"""
import importlib.util
import json
import os
import select
import subprocess
import sys
import tempfile
import time
import unittest
import uuid
from pathlib import Path

from runner_rules import CONTRACT, Talk

FAKE = CONTRACT / "fake/bench.py"


class Bench:
    """What stands behind one runner, in a folder of its own."""

    account = None
    patience = 5
    # A first message for each agent that a case needs.
    agents = {}

    def __init__(self, folder):
        self.folder = folder

    def command(self):
        raise NotImplementedError

    def __getattr__(self, name):
        """starts() counts agents ever started, running() all their programs that live now."""
        def not_offered(*_):
            raise unittest.SkipTest(f"This bench has no {name}")
        return not_offered


def load(path):
    spec = importlib.util.spec_from_file_location("runner_bench", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.Bench


class Died(Exception):
    pass


class World:
    """One run with a runner, a bench and folders that no other run shares."""

    def __init__(self, case, bench, agent, **demands):
        place = tempfile.TemporaryDirectory()
        case.addCleanup(place.cleanup)
        root = Path(place.name).resolve()
        for name in ("work", "scratch", "private/run", "product"):
            (root / name).mkdir(parents=True)
        self.case, self.bench = case, bench(root / "product")
        if agent not in self.bench.agents:
            case.skipTest(f"This bench has no agent that {agent}")
        self.token, self.token_file = uuid.uuid4().hex, root / "private/token"
        self.token_file.write_text(self.token)
        self.files, self.talk, self.told = root / "private/run", Talk(), ""
        self.run = {"run": uuid.uuid4().hex, "files": str(self.files)}
        self.start_runner()
        case.addCleanup(self.end_runner)
        accounts = self.ask("describe", run=None)["accounts"]
        (account,) = [one for one in accounts if one["id"] == self.bench.account]
        case.assertEqual((account["ready"], account["can"]["ownTools"]), ({"is": "yes"}, "yes"))
        self.can, self.calls = account["can"], account["calls"]
        self.demands = {
            "title": "A case", "account": account["id"],
            "pays": account["pays"], "reach": account["reach"],
            "setup": "clean" if self.can["cleanSetup"] == "yes" else "owner",
            "sandbox": self.can["sandbox"] == "yes", "model": None, "effort": None,
            "place": {
                "is": "local", "folder": str(root / "work"), "scratch": str(root / "scratch"),
                "readable": [], "private": str(root / "private"),
                "tools": {
                    "program": "/usr/bin/true", "args": ["mcp", "--run", str(self.token_file)],
                    "names": ["get_brief"],
                },
            },
            "message": self.bench.agents[agent], **demands,
        }

    def start_runner(self):
        self.runner = subprocess.Popen(
            self.bench.command(), stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0,
        )

    def end_runner(self):
        self.runner.kill()
        self.runner.wait()
        self.runner.stdin.close()
        self.runner.stdout.close()

    def restart(self):
        self.end_runner()
        self.start_runner()

    def line(self):
        """Never waits longer than the bench allows, also for half a line."""
        end, line = time.monotonic() + self.bench.patience, b""
        while not line.endswith(b"\n"):
            left = max(0, end - time.monotonic())
            ready, _, _ = select.select([self.runner.stdout], [], [], left)
            self.case.assertTrue(ready, "The runner does not answer")
            more = os.read(self.runner.stdout.fileno(), 65536)
            if not more:
                raise Died
            line += more
        return line

    def ask(self, call, run=True, **fields):
        request = {"call": call, **(self.run if run else {}), **fields}
        try:
            self.runner.stdin.write(json.dumps(request).encode() + b"\n")
        except BrokenPipeError:
            raise Died from None
        line = self.line()
        self.told += line.decode()
        answer = json.loads(line)
        self.talk.exchange(request, answer)
        return answer

    def prepare(self, **other):
        return self.ask("prepare", **{**self.demands, **other})

    def begin(self):
        self.case.assertEqual(self.prepare()["is"], "prepared")
        self.case.assertEqual(self.ask("go")["is"], "started")
        return self

    def look(self, after=None, wait=0):
        return self.ask("look", after=after, wait=wait)

    def until(self, *states):
        end = time.monotonic() + self.bench.patience
        while True:
            now = self.look(wait=200)
            if now["is"] == "seen" and now["state"]["is"] in states:
                return now
            self.case.assertLess(time.monotonic(), end, f"never {states}, last {now}")
            time.sleep(0.02)

    def close(self):
        """Stops, and compares the promise with what is really left."""
        answer = self.ask("stop")
        if answer["left"] == "nothing":
            self.case.assertEqual(self.bench.running(), 0, "Something still runs")
        return answer


class RunnerCases(unittest.TestCase):
    bench = os.environ.get("ORCHARD_RUNNER_BENCH", FAKE)

    def setUp(self):
        self.kind = load(self.bench) if not isinstance(self.bench, type) else self.bench

    def world(self, agent="works", **demands):
        return World(self, self.kind, agent, **demands)

    # Starting.

    def test_what_it_cannot_promise_is_refused_before_the_start(self):
        demands = {
            "cleanSetup": {"setup": "clean"}, "ownerSetup": {"setup": "owner"},
            "sandbox": {"sandbox": True}, "model": {"model": "some-model"},
            "effort": {"effort": "low"},
        }
        world = self.world()
        wrong = [demand for name, demand in demands.items() if world.can[name] != "yes"]
        for demand in [*wrong, {"account": "of somebody else"}]:
            with self.subTest(demand=demand):
                self.assertEqual(world.prepare(**demand)["is"], "refused")
        self.assertEqual(world.bench.starts(), 0)

    def test_one_run_is_prepared_for_one_thing_and_starts_nothing(self):
        world = self.world()
        self.assertEqual(world.prepare()["is"], "prepared")
        world.restart()
        self.assertEqual(world.prepare()["is"], "prepared")
        self.assertEqual(world.prepare(message="finishes")["is"], "refused")
        self.assertEqual(world.look()["state"], {"is": "prepared"})
        self.assertEqual(world.bench.starts(), 0)

    def test_one_run_starts_once_whatever_is_repeated(self):
        world = self.world().begin()
        world.restart()
        self.assertEqual(world.ask("go")["is"], "refused")
        world.prepare()
        self.assertEqual(world.ask("go")["is"], "refused")
        self.assertEqual(world.bench.starts(), 1)

    def test_who_pays_is_looked_at_again_at_the_start(self):
        world = self.world()
        world.prepare()
        world.bench.change_payer()
        self.assertEqual(world.ask("go")["is"], "refused")
        self.assertEqual(world.bench.starts(), 0)

    def test_only_this_agent_gets_the_tools_and_nobody_the_token(self):
        world = self.world().begin()
        self.assertTrue(world.bench.agent_has_tools())
        self.assertFalse(world.bench.another_session_has_tools())
        for file in world.files.rglob("*"):
            self.assertNotIn(world.token, file.read_text() if file.is_file() else "")
        self.assertNotIn(world.token, world.told)

    # Ending.

    def test_a_start_that_comes_late_cannot_follow_a_stop(self):
        for restarts in (False, True):
            with self.subTest(restarts=restarts):
                world = self.world()
                world.bench.hold()
                world.prepare()
                self.assertNotEqual(world.ask("go")["is"], "refused")
                self.assertNotEqual(world.look().get("state"), {"is": "prepared"})
                if restarts:
                    world.restart()
                left = world.close()["left"]
                world.bench.release()
                if left == "nothing":
                    self.assertEqual((world.bench.starts(), world.bench.running()), (0, 0))
                self.assertEqual(world.ask("go")["is"], "refused")

    def test_it_may_die_before_and_after_every_effect(self):
        """Every call is asked again. Orchard never repeats go, but even then only one may win."""
        for moment in range(1, 100):
            world = self.world("detaches")
            world.bench.die_after(moment)
            deaths = 0
            for call in ("prepare", "go", "look", "stop"):
                for _ in range(3):
                    try:
                        if call == "prepare":
                            world.prepare()
                        elif call == "look":
                            world.look()
                        elif call == "stop":
                            left = world.close()["left"]
                        else:
                            world.ask("go")
                        break
                    except Died:
                        deaths += 1
                        world.restart()
            with self.subTest(moment=moment):
                self.assertLessEqual(world.bench.starts(), 1)
                self.assertEqual((left, world.bench.running()), ("nothing", 0))
                self.assertEqual(world.ask("go")["is"], "refused")
            if not deaths:
                return self.assertGreater(moment, 10, "The bench hardly ever let it die")
        self.fail("It never got to the end")

    def test_what_is_left_is_told_until_it_is_gone(self):
        world = self.world("leaves").begin()
        self.assertIn(world.close()["left"], ("something", "unknown"))
        self.assertGreater(world.bench.running(), 0)
        world.bench.relent()
        world.restart()
        left = world.close()["left"]
        if world.can["confirmStop"] == "yes":
            self.assertEqual(left, "nothing")

    def test_lost_contact_is_not_the_end(self):
        world = self.world().begin()
        world.bench.cut()
        self.assertEqual(world.look()["is"], "unseen")
        self.assertEqual(world.close()["left"], "unknown")
        self.assertGreater(world.bench.running(), 0)
        world.bench.mend()
        self.assertEqual(world.until("working", "over")["is"], "seen")

    def test_each_end_says_how(self):
        ends = {
            "finishes": ("completed", None), "crashes": ("failed", "unknown"),
            "limited": ("failed", "usage_limit"),
        }
        for agent, expected in ends.items():
            with self.subTest(agent=agent):
                end = self.world(agent).begin().until("over")["state"]["end"]
                self.assertEqual((end["is"], end.get("because")), expected)
        world = self.world().begin()
        world.close()
        self.assertEqual(world.until("over")["state"]["end"], {"is": "interrupted"})

    # Watching.

    def test_every_line_arrives_or_the_gap_is_told(self):
        world = self.world("talks").begin()
        world.until("over")
        world.look()
        world.restart()  # The answer was lost, so Orchard asks from the same place again.
        place, texts, sent, gap = None, [], [], False
        while True:
            now = world.look(after=place)
            gap |= now["missing"] != "nothing"
            texts += [one["text"] for one in now["lines"] if one["text"].startswith("Line ")]
            sent += [one["text"] for one in now["lines"] if one["sent"]]
            place = now["next"]
            if now["last"]:
                break
        numbers = [int(text.split()[1]) for text in texts]
        self.assertEqual(numbers, sorted(set(numbers)))
        self.assertTrue(gap or numbers == list(range(1, 13)), numbers)
        self.assertEqual(len(sent), 1, "What was sent out has to arrive")

    def test_a_lost_line_about_what_was_sent_is_never_forgotten(self):
        world = self.world("floods").begin()
        now = world.until("over")
        self.assertEqual(now["missing"], "sent")
        world.restart()
        self.assertEqual(world.look(after=now["next"])["missing"], "sent")
        self.assertEqual(world.bench.running(), 0)

    def test_a_place_it_does_not_know_is_a_gap_and_not_a_failure(self):
        world = self.world("finishes").begin()
        world.until("over")
        self.assertEqual(world.look(after="a place of somebody else")["missing"], "lines")

    def test_what_nobody_reported_is_unknown_and_not_zero(self):
        now = self.world("finishes").begin().until("over")
        self.assertEqual(set(now["facts"].values()), {None}, now["facts"])

    # The optional calls.

    def needs(self, world, call):
        if call not in world.calls:
            self.skipTest(f"This runner does not take {call}")

    def test_waiting_is_not_the_end_and_a_yes_counts_for_what_was_shown(self):
        world = self.world("asks").begin()
        state = world.until("waiting", "over")["state"]
        self.assertEqual(state["is"], "waiting")
        self.needs(world, "decide")
        first = self.decision(state)
        self.assertEqual(world.ask("decide", **first, allow=False)["is"], "taken")
        self.assertEqual(world.ask("decide", **first, allow=True)["is"], "outdated")
        second = self.decision(world.until("waiting")["state"])
        for wrong in ({"text": first["text"]}, {"turn": "another turn"}):
            answer = world.ask("decide", **{**second, **wrong}, allow=True)
            self.assertEqual(answer["is"], "outdated")
        self.assertEqual(world.bench.allowed(), [])
        self.assertEqual(world.ask("decide", **second, allow=True)["is"], "taken")
        self.assertEqual(world.bench.allowed(), [second["text"]])

    def decision(self, state):
        (wish,) = state["on"]
        return {"permission": wish["id"], "turn": state["turn"], "text": wish["text"]}

    def test_a_hint_only_reaches_the_turn_that_runs(self):
        world = self.world().begin()
        self.needs(world, "hint")
        turn = world.until("working")["state"]["turn"]
        self.assertEqual(world.ask("hint", turn="another turn")["is"], "outdated")
        self.assertEqual(world.ask("hint", turn=turn)["is"], "taken")
        self.assertEqual(world.bench.hints(), 1)
        world.close()
        self.assertEqual(world.ask("hint", turn=turn)["is"], "outdated")
        self.assertEqual((world.bench.hints(), world.bench.running()), (1, 0))

    def test_a_hint_answers_no_question(self):
        world = self.world("wonders").begin()
        self.needs(world, "hint")
        state = world.until("waiting")["state"]
        self.assertEqual(world.ask("hint", turn=state["turn"])["is"], "outdated")
        self.assertEqual(world.look()["state"], state)
        self.assertEqual(world.bench.hints(), 0)
