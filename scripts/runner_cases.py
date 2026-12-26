"""What every runner has to pass, whatever is behind it.

check-contracts.py runs these against the fake in contracts/runner/fake. For another runner, set
ORCHARD_RUNNER_BENCH to a Python file with a class Bench like the one here. The bench is the
witness: what really started, ran and was allowed comes from it and never from the runner. What a
bench does not offer leaves its cases out. They show as skipped, never as passed.
"""
import contextlib
import importlib.util
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
import uuid
from pathlib import Path

from runner_rules import ANSWER, CONTRACT, Talk, check_disk, check_room, read

FAKE = CONTRACT / "fake/bench.py"


class Bench:
    """What stands behind one runner, in a folder of its own."""

    account = None
    # How long something may take, in seconds.
    patience = 5
    # The same for one call that says nothing. Without a limit it is waited for, however slow the computer is.
    silence = property(lambda self: self.patience)
    # Its agents run only in a room that Orchard builds, so they end with it.
    lives_in_a_room = False
    # Its runner can always say whether a person wrote to the agent. Otherwise it may say unknown.
    tells_who_wrote = False
    # How many cases may run beside each other. A real product on the owner's computer gets one after another.
    at_once = 1
    # A first message for each agent that a case needs.
    agents = {}

    def __init__(self, folder):
        # A bench makes the second one, and puts there what the runner needs from the beginning.
        self.folder, self.data = folder, folder / "plugin-data"

    def command(self):
        raise NotImplementedError

    def close_room(self, files):
        """Orchard ends the room of a run before each stop. This is for a bench with agents in it."""

    def is_waiting(self, since):
        """Whether the call that was sent then waits by now. This is only a guess, for a bench
        that cannot see it."""
        return time.monotonic() > since + 0.3

    def __getattr__(self, name):
        """starts() counts agents ever started, running() all their programs that live now.
        write() is a person who writes to the agent in the product itself.
        sent() has the exact lines that must arrive, confirmed() those it may forget by now.
        secret() is what the runner signs in with. For a runner that needs a room, home() is the
        owner's folder, other_plugins() are those of others, and open_room() starts it.
        restart_product() cuts off what runs, and lets the product go on as it does by itself."""
        def not_offered(*_):
            raise unittest.SkipTest(f"This bench has no {name}")
        return not_offered


def load(path):
    spec = importlib.util.spec_from_file_location("runner_bench", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.Bench


class Died(AssertionError):
    pass


class Call:
    """One process for one call, as Orchard's bridge does it: one line in, one line out, code 0.
    What is left of its group ends with it."""

    def __init__(self, bench, request):
        self.said, self.errors = tempfile.TemporaryFile(), tempfile.TemporaryFile()
        self.told = ""
        self.runner = subprocess.Popen(
            bench.command(), stdin=subprocess.PIPE, stdout=self.said, stderr=self.errors,
            process_group=0,
            env={**os.environ, "ORCHARD_PLUGIN_DATA": str(bench.data)},
        )
        try:
            with self.runner.stdin as pipe:
                pipe.write(json.dumps(request).encode() + b"\n")
        except BrokenPipeError:
            pass  # How it ended says more.

    def ended(self):
        """Leaves its number taken, so its group is still its own."""
        look = os.WEXITED | os.WNOHANG | os.WNOWAIT
        return self.runner.returncode is not None or os.waitid(os.P_PID, self.runner.pid, look)

    def end(self):
        if self.runner.returncode is None:
            with contextlib.suppress(ProcessLookupError, PermissionError):
                os.killpg(self.runner.pid, signal.SIGKILL)
            self.runner.kill()
            self.runner.wait()
            self.line, errors = [self.all_of(file) for file in (self.said, self.errors)]
            self.errors = errors.decode(errors="replace")
            self.told = self.line.decode(errors="replace") + self.errors

    @staticmethod
    def all_of(file):
        with file:
            file.seek(0)
            return file.read()

    def answer(self, patience):
        end = time.monotonic() + patience
        while not self.ended() and time.monotonic() < end:
            time.sleep(0.002)
        in_time = self.ended()
        self.end()
        if not in_time:
            raise AssertionError(f"The runner does not answer. {self.errors[-2000:]}")
        if self.runner.returncode:
            raise Died(f"It ended with {self.runner.returncode}. {self.errors[-2000:]}")
        if not self.line.endswith(b"\n") or self.line.count(b"\n") != 1:
            raise AssertionError(f"One whole line is an answer, not {self.line[:200]}")
        return self.line


class World:
    """One run with a runner, a bench and folders that no other run shares."""

    def __init__(self, case, bench, agent, beside=None, **demands):
        place = tempfile.TemporaryDirectory()
        case.addCleanup(place.cleanup)
        root = Path(place.name).resolve()
        for name in ("work", "scratch", "private/notes", "product"):
            (root / name).mkdir(parents=True)
        self.case, self.bench = case, beside.bench if beside else bench(root / "product")
        if agent not in self.bench.agents:
            case.skipTest(f"This bench has no agent that {agent}")
        self.token, self.token_file = uuid.uuid4().hex, root / "private/token"
        self.token_file.write_text(self.token)
        self.files, self.talk, self.processes = root / "private/notes", Talk(), []
        self.slow = None
        self.run = {"run": uuid.uuid4().hex, "files": str(self.files)}
        accounts = self.ask("describe", run=None)["accounts"]
        (account,) = [one for one in accounts if one["id"] == self.bench.account]
        case.assertEqual((account["ready"], account["can"]["ownTools"]), ({"is": "yes"}, "yes"))
        self.can, self.calls = account["can"], account["calls"]
        self.has_rooms = True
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

    def told(self):
        """All that anybody could read of it, also what it wrote to standard error."""
        return "".join(process.told for process in self.processes)

    def send(self, call, run=True, **fields):
        if call == "go" and self.has_rooms:
            self.open_room()
        if call == "stop" and "room" in self.calls:
            self.bench.close_room(self.files)
        request = {"call": call, **(self.run if run else {}), **fields}
        process = Call(self.bench, request)
        self.processes.append(process)
        self.case.addCleanup(process.end)
        return request, process

    def overtake(self, call):
        """The runner stands still in the middle of this call, and newer ones overtake it."""
        self.bench.freeze()
        _, self.slow = self.send(call, **(self.demands if call == "prepare" else {}))
        end = time.monotonic() + self.bench.silence
        while not self.bench.is_frozen():
            is_over = self.slow.ended() or time.monotonic() > end
            self.case.assertFalse(is_over and not self.bench.is_frozen(), f"{call} has no effect to stop at")
            time.sleep(0.01)

    def until_it_waits(self, call):
        """Or until it has ended, because a broken one may not wait at all."""
        since = time.monotonic()
        while not call.ended() and not self.bench.is_waiting(since):
            late = time.monotonic() > since + self.bench.silence
            self.case.assertFalse(late, "The runner does not answer, and it does not wait")
            time.sleep(0.01)

    def let_go(self):
        """The slow call goes on. What it says may be old, but it may not be false."""
        self.bench.thaw()
        answer = read(self.slow.answer(self.bench.silence))
        ANSWER.validate(answer)
        return self.is_true(answer) if answer["call"] == "stop" else answer

    def ask(self, call, run=True, **fields):
        sent = self.talk.now()
        return self.hear(*self.send(call, run, **fields), sent)

    def hear(self, request, process, sent):
        line = process.answer(self.bench.silence)
        answer = read(line)
        self.talk.exchange(request, answer, sent)
        return answer

    def prepare(self, **other):
        return self.ask("prepare", **{**self.demands, **other})

    def begin(self):
        self.case.assertEqual(self.prepare()["is"], "prepared")
        self.case.assertEqual(self.ask("go")["is"], "started")
        return self

    def open_room(self):
        if "room" in self.calls:
            self.bench.open_room(self.files)

    def room(self, confirmed=None):
        """Asks as Orchard does before the owner confirms the account, and before each start."""
        request, process = self.send("room", run=False, account=self.demands["account"])
        answer = read(process.answer(self.bench.silence))
        self.case.assertTrue(ANSWER.is_valid(answer), f"This is no room: {answer}")
        self.talk.exchange(request, answer)
        self.case.assertEqual(answer["is"], "room")
        place, others = self.demands["place"], self.bench.other_plugins()
        ours = (place["private"], place["folder"], place["scratch"], self.bench.data, *others)
        where = str(self.bench.home()), [str(one) for one in ours]
        check_room(answer, *where, confirmed)
        check_disk(answer, *where)
        return answer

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
        return self.is_true(self.ask("stop"))

    def is_true(self, answer):
        """detached is for what nobody saw. While the bench sees something, it is an excuse.
        An agent that hides from its runner needs a case of its own, once a bench has one."""
        if self.seems_clean(answer):
            self.case.assertEqual(self.bench.running(), 0, "Something still runs")
        return answer

    def seems_clean(self, answer):
        return answer["left"] == "nothing" or answer.get("because") == "detached"

    def end(self, answer=None):
        """Has to come to a good end: nothing, or detached if it can never say more."""
        answer = answer or self.close()
        self.case.assertTrue(self.seems_clean(answer), answer)
        if self.can["confirmStop"] == "yes":
            self.case.assertEqual(answer["left"], "nothing")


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
        others = [
            {"account": "of somebody else"},
            {"pays": "google_plan" if world.demands["pays"] != "google_plan" else "api_key"},
            {"reach": "unknown" if world.demands["reach"] != "unknown" else "own_logins"},
        ]
        for demand in [*wrong, *others]:
            with self.subTest(demand=demand):
                self.assertEqual(world.prepare(**demand)["is"], "refused")
        self.assertEqual(world.bench.starts(), 0)

    def test_a_room_holds_only_what_it_may_and_stays_the_one_that_was_confirmed(self):
        world = self.world()
        self.needs(world, "room")
        confirmed = world.room()
        self.assertEqual(world.prepare()["is"], "prepared")
        world.room(confirmed)
        other = world.ask("room", run=None, account="of somebody else")
        self.assertEqual(other["is"], "refused")
        self.assertNotIn(world.bench.secret(), world.told())
        self.assertEqual(world.bench.starts(), 0)

    def test_a_room_for_pinned_programs_takes_them(self):
        """Whether the agent's commands get them, only a real product can show."""
        world = self.world()
        self.needs(world, "room")
        if not world.room().get("pinned"):
            self.skipTest("It says that it takes none")
        folder = world.files.parent.parent / "pinned"
        (folder / "bin").mkdir(parents=True)
        programs = {
            "readable": [str(folder)], "path": [str(folder / "bin")],
            "variables": [{"name": "MISE_AUTO_INSTALL", "value": "false"}],
        }
        place = {**world.demands["place"], "programs": programs}
        self.assertEqual(world.prepare(place=place)["is"], "prepared")
        self.assertEqual(world.ask("go")["is"], "started")
        world.end()

    def test_what_it_lists_can_be_asked_for_and_the_list_starts_nothing(self):
        world = self.world()
        self.needs(world, "models")
        told = world.ask("models", run=None, account=world.demands["account"])
        self.assertEqual(told["is"], "models")
        for number, model in enumerate((told["models"][0], told["models"][-1])):
            effort = (model["efforts"] or [None])[-1]
            run = self.world()
            asked = run.prepare(model=model["name"], effort=effort)
            self.assertEqual(asked["is"], "prepared", (number, model))
            self.assertEqual(run.bench.starts(), 0)
        other = world.ask("models", run=None, account="of somebody else")
        self.assertEqual(other["is"], "unknown")
        self.assertNotIn(world.bench.secret(), world.told())
        self.assertEqual(world.bench.starts(), 0)

    def without_a_room(self):
        world = self.world()
        self.needs(world, "room")
        world.has_rooms = False
        self.assertEqual(world.prepare()["is"], "prepared")
        return world

    def test_an_orchard_that_has_no_rooms_starts_nothing(self):
        world = self.without_a_room()
        self.assertEqual(world.ask("go")["is"], "refused")
        self.assertEqual(world.bench.starts(), 0)
        world.end()

    def test_a_go_waits_until_its_room_is_ready(self):
        world = self.without_a_room()
        sent, go = world.talk.now(), world.send("go")
        world.until_it_waits(go[1])
        self.assertEqual(world.bench.starts(), 0)
        world.open_room()
        self.assertEqual(world.hear(*go, sent)["is"], "started")
        self.assertEqual((world.bench.starts(), world.bench.running()), (1, 1))
        world.end()

    def test_a_stop_gets_past_a_go_that_waits_for_its_room(self):
        world = self.without_a_room()
        sent, go = world.talk.now(), world.send("go")
        world.until_it_waits(go[1])
        world.end()
        world.open_room()
        self.assertNotEqual(world.hear(*go, sent)["is"], "started")
        self.assertEqual(world.bench.starts(), 0)

    def test_one_run_is_prepared_for_one_thing_and_starts_nothing(self):
        world = self.world()
        self.assertEqual(world.prepare()["is"], "prepared")
        self.assertEqual(world.prepare()["is"], "prepared")
        self.assertEqual(world.prepare(message="finishes")["is"], "refused")
        self.assertEqual(world.look()["state"], {"is": "prepared"})
        self.assertEqual(world.bench.starts(), 0)

    def test_one_run_starts_once_whatever_is_repeated(self):
        world = self.world().begin()
        self.assertEqual(world.ask("go")["is"], "refused")
        world.prepare()
        self.assertEqual(world.ask("go")["is"], "refused")
        self.assertEqual(world.bench.starts(), 1)

    def test_a_slow_prepare_replaces_no_newer_one(self):
        world = self.world()
        world.overtake("prepare")
        second = world.prepare()["is"]
        self.assertIn(second, ("prepared", "unknown"))
        if second == "prepared":
            world.ask("go")
        world.let_go()
        if second == "unknown":
            world.begin()
        self.assertEqual((world.bench.starts(), world.bench.running()), (1, 1))
        world.end()

    def test_a_slow_go_starts_no_second_agent(self):
        world = self.world()
        world.prepare()
        world.overtake("go")
        answers = [world.ask("go")["is"], world.let_go()["is"]]
        self.assertEqual((answers.count("started"), world.bench.starts()), (1, 1))
        world.end()

    def test_who_signs_in_who_pays_and_where_it_goes_are_looked_at_again_at_the_start(self):
        for what in ("who", "pays", "to"):
            with self.subTest(what=what):
                world = self.world()
                world.prepare()
                world.bench.change(what)
                self.assertEqual(world.ask("go")["is"], "refused")
                accounts = world.ask("describe", run=None)["accounts"]
                self.assertNotIn(world.bench.account, [account["id"] for account in accounts])
                self.assertEqual(world.bench.starts(), 0)

    def test_only_this_agent_gets_the_tools_and_nobody_the_token(self):
        world = self.world().begin()
        self.assertTrue(world.bench.agent_has_tools())
        self.assertFalse(world.bench.another_session_has_tools())
        for file in world.files.rglob("*"):
            self.assertNotIn(world.token, file.read_text() if file.is_file() else "")
        self.assertNotIn(world.token, world.told())

    def test_nobody_sees_what_it_signs_in_with(self):
        world = self.world().begin()
        secret = world.bench.secret()
        world.look()
        world.close()
        for file in world.files.rglob("*"):
            self.assertNotIn(secret, file.read_text() if file.is_file() else "")
        self.assertNotIn(secret, world.told())

    def test_signed_out_nothing_starts(self):
        world, other = self.world(), self.world()
        world.prepare()
        for one in (world, other):
            one.bench.sign_out()
            accounts = one.ask("describe", run=None)["accounts"]
            self.assertFalse([one for one in accounts if one["ready"]["is"] == "yes"])
        self.assertEqual(world.ask("go")["is"], "refused")
        self.assertEqual(other.prepare()["is"], "refused")
        self.assertEqual((world.bench.starts(), other.bench.starts()), (0, 0))

    def test_notes_that_do_not_fit_lead_nowhere(self):
        for harm in ("foreign", "torn", "gone"):
            with self.subTest(harm=harm):
                world = self.world().begin()
                other = self.world(beside=world).begin()
                if harm == "torn":
                    for file in world.files.rglob("*"):
                        file.write_bytes(file.read_bytes()[:-9]) if file.is_file() else None
                else:
                    shutil.rmtree(world.files)
                    world.files.mkdir()
                    # Only the bytes. A check's sandbox lets nobody copy flags.
                    for file in other.files.rglob("*") if harm == "foreign" else ():
                        copy = world.files / file.relative_to(other.files)
                        copy.parent.mkdir(parents=True, exist_ok=True)
                        copy.write_bytes(file.read_bytes()) if file.is_file() else None
                self.assertEqual(world.look()["is"], "unseen")
                self.assertNotEqual(world.ask("go")["is"], "started")
                self.assertEqual(world.close()["left"], "unknown")
                alive = 1 if world.bench.lives_in_a_room else 2
                self.assertEqual((world.bench.starts(), world.bench.running()), (2, alive))

    # Ending.

    def test_a_stop_gets_past_a_look_that_waits(self):
        world = self.world().begin()
        place, sent = world.look()["next"], world.talk.now()
        waits = world.send("look", after=place, wait=1000)
        world.until_it_waits(waits[1])
        world.end()
        world.hear(*waits, sent)

    def test_a_slow_stop_forgets_nothing_that_a_newer_one_found(self):
        world = self.world("leaves").begin()
        world.overtake("stop")
        world.close()
        world.let_go()
        self.assertIn(world.close()["left"], ("something", "unknown"))
        self.assertGreater(world.bench.running(), 0)

    def test_a_start_that_comes_late_cannot_follow_a_stop(self):
        world = self.world()
        world.bench.hold()
        world.prepare()
        self.assertNotEqual(world.ask("go")["is"], "refused")
        self.assertNotEqual(world.look().get("state"), {"is": "prepared"})
        clean = world.seems_clean(world.close())
        world.bench.release()
        if clean:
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
                            left = world.close()
                        else:
                            world.ask("go")
                        break
                    except Died:
                        deaths += 1
            with self.subTest(moment=moment):
                self.assertLessEqual(world.bench.starts(), 1)
                world.end(left)
                self.assertEqual(world.ask("go")["is"], "refused")
                self.assertEqual(world.prepare()["is"], "refused")
            if not deaths:
                return self.assertGreater(moment, 10, "The bench hardly ever let it die")
        self.fail("It never got to the end")

    def test_what_is_left_is_told_until_it_is_gone(self):
        world = self.world("leaves").begin()
        self.assertIn(world.close()["left"], ("something", "unknown"))
        self.assertGreater(world.bench.running(), 0)
        world.bench.relent()
        world.end()

    def test_lost_contact_is_not_the_end(self):
        world = self.world().begin()
        world.bench.cut()
        self.assertEqual(world.look()["is"], "unseen")
        self.assertGreater(world.bench.running(), 0)
        self.assertEqual(world.close()["left"], "unknown")
        self.assertEqual(world.bench.running() == 0, world.bench.lives_in_a_room)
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

    # Going on by itself.

    def test_a_product_that_goes_on_by_itself_is_still_one_run_and_one_agent(self):
        for agent in ("works", "limited"):
            with self.subTest(agent=agent):
                world = self.world(agent).begin()
                before = world.look()
                world.bench.restart_product()
                now = world.until("working", "over")
                if now["state"]["is"] == "working":
                    self.assertNotEqual(world.can["goesOn"], "no", "The owner was told that it never does")
                    # Something can have stood there before, and that says nothing about this.
                    new = world.look(after=before.get("next"))["lines"]
                    self.assertIn("problem", [line["kind"] for line in new])
                    self.assertTrue(world.bench.agent_has_tools())
                    self.assertFalse(world.bench.another_session_has_tools())
                alive = int(now["state"]["is"] == "working")
                self.assertEqual((world.bench.starts(), world.bench.running()), (1, alive))
                world.end()
                self.stays_ended(world)

    def test_what_is_over_never_goes_on(self):
        for agent in ("finishes", "limited", "crashes"):
            with self.subTest(agent=agent):
                world = self.world(agent).begin()
                world.until("over")
                self.stays_ended(world)

    def test_a_stop_ends_what_went_on_while_nobody_could_reach_it(self):
        world = self.world().begin()
        world.bench.cut()
        self.assertEqual(world.close()["left"], "unknown")
        world.bench.restart_product()
        world.bench.mend()
        world.end()
        self.stays_ended(world)

    def test_a_stop_that_never_arrived_makes_nothing_over(self):
        world = self.world("limited").begin()
        world.bench.cut()
        self.assertEqual(world.close()["left"], "unknown")
        world.bench.mend()
        world.until("over")
        self.stays_ended(world)

    def test_a_stop_that_never_arrived_does_not_hold_back_a_late_start(self):
        world = self.world()
        world.bench.hold()
        world.prepare()
        world.ask("go")
        world.bench.cut()
        self.assertEqual(world.close()["left"], "unknown")
        world.bench.mend()
        over = world.look().get("state", {}).get("is") == "over"
        world.bench.release()
        if over:
            self.assertEqual((world.bench.starts(), world.bench.running()), (0, 0))
        world.end()

    def test_a_death_on_the_way_to_over_makes_nothing_over(self):
        for moment in range(1, 100):
            world = self.world("limited").begin()
            world.bench.die_after(moment)
            try:
                world.until("over")
                return self.assertGreater(moment, 1, "The bench never let it die")
            except Died:
                pass
            with self.subTest(moment=moment):
                world.until("over")
                self.stays_ended(world)
        self.fail("It never got to the end")

    def stays_ended(self, world):
        world.bench.restart_product()
        self.assertEqual((world.bench.starts(), world.bench.running()), (1, 0))
        self.assertEqual(world.look()["state"]["is"], "over")

    # Watching.

    def test_every_line_arrives_or_the_gap_is_told(self):
        world = self.world("talks").begin()
        world.until("over")
        world.look()
        self.assertEqual(world.bench.confirmed(), [], "Orchard has stored nothing yet")
        world.close()  # A stop takes no line away, and Orchard asks from the same place again.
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
        self.assertEqual(sent, world.bench.sent(), "What was sent out has to arrive as it was")
        self.assertEqual(world.look(after=place)["lines"], [])
        self.assertEqual(world.bench.confirmed(), sent)

    def test_a_lost_line_about_what_was_sent_is_never_forgotten(self):
        world = self.world("floods").begin()
        now = world.until("over")
        self.assertEqual(now["missing"], "sent")
        self.assertEqual(world.look(after=now["next"])["missing"], "sent")
        self.assertEqual(world.bench.running(), 0)

    def test_a_place_it_does_not_know_is_a_gap_and_not_a_failure(self):
        world = self.world("finishes").begin()
        world.until("over")
        self.assertEqual(world.look(after="a place of somebody else")["missing"], "lines")

    def test_what_nobody_reported_is_unknown_and_not_zero(self):
        now = self.world("finishes").begin().until("over")
        # `asked` names what the product was asked for, and never who answered. `steered` has cases
        # of its own.
        others = ("asked", "steered")
        facts = {name: fact for name, fact in now["facts"].items() if name not in others}
        self.assertEqual({name: fact for name, fact in facts.items() if fact is not None}, {})

    def test_words_of_a_person_are_never_denied(self):
        world = self.world().begin()
        world.until("working")
        world.bench.write("Leave the tests alone.")
        end = time.monotonic() + world.bench.patience
        while (told := self.steered(world.look(wait=200))) is False:
            self.assertLess(time.monotonic(), end, "It says that nobody wrote")
            time.sleep(0.02)
        if world.bench.tells_who_wrote:
            self.assertIs(told, True)

    def test_what_orchard_sends_is_never_a_person(self):
        world = self.world("wonders").begin()
        now = world.until("waiting")
        self.assertIsNot(self.steered(now), True)
        self.needs(world, "answer")
        question, answer = self.shown(now["state"]), now["state"]["on"][0]["options"][0]
        self.assertEqual(world.ask("answer", **question, answer=answer)["is"], "taken")
        told = self.steered(world.until("over"))
        self.assertIs(told, False if world.bench.tells_who_wrote else None)

    def steered(self, now):
        return now["facts"].get("steered")

    # The optional calls.

    def needs(self, world, call):
        if call not in world.calls:
            self.skipTest(f"This runner does not take {call}")

    def test_waiting_is_not_the_end_and_a_yes_counts_for_what_was_shown(self):
        world = self.world("asks").begin()
        state = world.until("waiting", "over")["state"]
        self.assertEqual(state["is"], "waiting")
        self.assertEqual([wish["for"] for wish in state["on"]], ["permission"])
        self.needs(world, "decide")
        first = self.shown(state)
        self.assertEqual(world.ask("decide", **first, allow=False)["is"], "taken")
        self.assertEqual(world.ask("decide", **first, allow=True)["is"], "outdated")
        second = self.shown(world.until("waiting")["state"])
        for wrong in ({"text": first["text"]}, {"turn": "another turn"}):
            answer = world.ask("decide", **{**second, **wrong}, allow=True)
            self.assertEqual(answer["is"], "outdated")
        self.assertEqual(world.bench.allowed(), [])
        self.assertEqual(world.ask("decide", **second, allow=True)["is"], "taken")
        self.assertEqual(world.bench.allowed(), [second["text"]])

    def test_a_yes_to_one_of_two_allows_that_one_and_only_once(self):
        world = self.world("asks_both").begin()
        self.needs(world, "decide")
        yes = self.shown(world.until("waiting")["state"], 1)
        self.assertEqual(world.ask("decide", **yes, allow=True)["is"], "taken")
        self.assertEqual(world.bench.allowed(), [yes["text"]])
        # Now it wants the same once more. That is another permission.
        again = self.shown(world.until("waiting")["state"], 1)
        self.assertEqual(again["text"], yes["text"])
        self.assertNotEqual(again["permission"], yes["permission"])
        self.assertEqual(world.ask("decide", **yes, allow=True)["is"], "outdated")
        self.assertEqual(world.bench.allowed(), [yes["text"]])

    def shown(self, state, place=0):
        wish = state["on"][place]
        return {wish["for"]: wish["id"], "turn": state["turn"], "text": wish["text"]}

    def test_an_answer_belongs_to_the_question_that_was_shown_and_counts_once(self):
        world = self.world("wonders").begin()
        self.needs(world, "answer")
        state = world.until("waiting")["state"]
        question, answer = self.shown(state), state["on"][0]["options"][1]
        wrong_ones = {"text": "Another one?"}, {"turn": "another turn"}, {"question": "another"}
        for wrong in wrong_ones:
            told = world.ask("answer", **{**question, **wrong}, answer=answer)
            self.assertEqual(told["is"], "outdated")
        self.assertEqual(world.bench.answers(), [])
        self.assertEqual(world.ask("answer", **question, answer=answer)["is"], "taken")
        self.assertEqual(world.ask("answer", **question, answer=answer)["is"], "outdated")
        self.assertEqual(world.bench.answers(), [[question["text"], answer]])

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
