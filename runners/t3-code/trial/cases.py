"""What the contract's cases cannot know about T3 Code. Each call is a process of its own, as in
Orchard, and T3 Code really ends and starts again.

mise exec -- uv run --python 3.13.12 --with jsonschema runners/t3-code/trial/cases.py [Cases.name]
"""
import json
import os
import shutil
import signal
import socket
import sys
import threading
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parents[2] / "scripts"), str(HERE)]
from bench import Bench  # noqa: E402
from runner_cases import Died, World  # noqa: E402
from second import PLUGIN, until  # noqa: E402


class Run(World):
    """Every call starts the plugin anew."""

    def send(self, call, run=True, **fields):
        self.restart()
        return super().send(call, run, **fields)

    def restart(self):
        self.end_runner()
        self.start_runner()

    def ended(self):
        """The plugin has to end well by itself, or Orchard takes its answer for none."""
        self.runner.stdin.close()
        return self.runner.wait(5)

    def notes(self):
        return json.loads((self.files / "notes.json").read_text())

    def product(self):
        return self.bench.second

    def thread(self):
        return self.product().call("t3_thread_read", threadId=self.notes()["thread"], runLimit=50)


class Cases(unittest.TestCase):
    def run_of(self, agent, **demands):
        return Run(self, Bench, agent, **demands)

    def stays_ended(self, run, starts=1):
        run.bench.restart_product()
        self.assertEqual((run.bench.starts(), run.bench.running()), (starts, 0))
        self.assertEqual(run.bench.threads(), [])

    # A restart.

    def test_a_run_goes_on_after_a_restart_with_the_same_tools_and_one_agent(self):
        for how in (signal.SIGKILL, signal.SIGTERM):
            with self.subTest(how=how.name):
                run = self.run_of("works").begin()
                before = run.until("working")
                run.bench.settle()
                run.product().end(how)
                self.assertEqual(run.look()["is"], "unseen")
                start = threading.Thread(target=run.product().start)
                start.start()
                while not run.bench.noted("goes on"):
                    now = run.look()  # Also in the moment before T3 Code goes on.
                    self.assertNotEqual(now.get("state", before["state"])["is"], "over")
                start.join()
                now = run.until("working", "over")
                self.assertEqual(now["state"], before["state"], "It has to stay the same turn")
                (told,) = [one["text"] for one in now["lines"] if "resumed" in one["text"]]
                self.assertTrue(told.startswith("T3 Code restarted and resumed this turn"))
                self.assertEqual((run.bench.starts(), run.bench.running()), (1, 1))
                codes = [one["code"] for one in run.bench.noted("tools")]
                self.assertEqual(codes, [0, 0])
                run.end()
                self.stays_ended(run)

    def test_a_run_that_t3_cut_off_is_over_only_when_t3_had_time_to_go_on(self):
        run = self.run_of("works").begin()
        run.bench.settle()
        run.product().end()
        file = run.product().home / "userdata/settings.json"
        settings = json.loads(file.read_text())
        never = {"continueThreadsAfterServerUpdate": False}
        settings["projectSettingsOverrides"][run.notes()["project"]].update(never)
        file.write_text(json.dumps(settings))
        run.product().start()
        until(lambda: "does not run" not in run.look().get("why", ""), 5, "its note")
        self.assertIn("may still go on", run.look().get("why", ""))
        self.assertFalse(run.thread()["thread"]["archived"])
        self.assertEqual(run.until("over")["state"]["end"], {"is": "interrupted"})
        self.assertEqual(run.bench.noted("goes on"), [])
        self.stays_ended(run)

    def test_a_restart_before_the_agent_began_starts_it_once(self):
        run = self.run_of("works").begin()
        run.product().end()
        run.product().start()
        run.until("working")
        self.assertEqual((run.bench.starts(), run.bench.running()), (1, 1))
        run.end()
        self.stays_ended(run)

    def test_a_stop_while_t3_is_away_is_no_success_until_the_thread_is_closed(self):
        run = self.run_of("works").begin()
        run.bench.settle()
        run.product().end()
        for _ in range(2):
            told = run.ask("stop")
            self.assertEqual((told["left"], told["because"]), ("unknown", "unreachable"))
        run.product().start()
        until(lambda: run.bench.noted("goes on"), 20, "the second turn")
        self.assertGreater(run.bench.running(), 0)
        run.end()
        self.stays_ended(run)
        self.assertEqual(run.look()["state"]["end"], {"is": "interrupted"})

    def test_a_look_closes_what_a_stop_could_not(self):
        run = self.run_of("works").begin()
        run.bench.settle()
        run.bench.cut()
        run.ask("stop")
        run.bench.mend()
        self.assertEqual(run.look()["state"]["end"], {"is": "interrupted"})
        self.assertEqual(run.bench.running(), 0)

    def test_a_restart_between_the_end_and_the_closing_changes_nothing(self):
        run = self.run_of("finishes").begin()
        until(lambda: run.thread()["thread"]["status"] == "completed", 20, "the end")
        run.bench.restart_product()
        self.assertFalse(run.thread()["thread"]["archived"])
        self.assertEqual(run.look()["state"]["end"], {"is": "completed"})
        self.stays_ended(run)

    def test_t3_can_end_in_the_middle_of_the_closing(self):
        run = self.run_of("finishes").begin()
        until(lambda: run.thread()["thread"]["status"] == "completed", 20, "the end")
        run.bench.freeze()
        request, sent = run.send("look", after=None, wait=0), run.talk.now()
        until(run.bench.is_frozen, 10, "the first note")
        run.product().end()
        run.bench.thaw()
        self.assertEqual(run.hear(request, sent)["is"], "unseen")
        run.product().start()
        self.assertEqual(run.look()["state"]["end"], {"is": "completed"})
        self.stays_ended(run)

    # The closing inside a look.

    def test_a_look_can_die_at_each_step_of_the_closing(self):
        for moment in range(1, 20):
            run = self.run_of("finishes").begin()
            until(lambda run=run: run.thread()["thread"]["status"] == "completed", 20, "the end")
            run.bench.die_after(moment)
            try:
                self.assertEqual(run.look()["state"]["is"], "over")
                return self.assertGreater(moment, 4)
            except Died:
                now = run.look()
            self.assertEqual((now["state"]["end"], now["last"]), ({"is": "completed"}, True))
            self.assertTrue(run.thread()["thread"]["archived"])

    def test_a_product_that_went_on_before_the_look_is_not_over(self):
        """As when a limit is over before anybody looked. The turn is not over before its end."""
        run = self.run_of("limited").begin()
        until(lambda: run.thread()["thread"]["status"] == "failed", 20, "the limit")
        thread = run.notes()["thread"]
        run.product().call("t3_thread_send", threadId=thread, message=run.bench.agents["works"])
        self.assertEqual(run.until("working", "over")["state"]["is"], "working")
        run.end()
        self.stays_ended(run, starts=2)
        self.assertEqual(run.look()["state"]["end"], {"is": "interrupted"})

    def test_what_goes_on_between_the_last_look_and_the_closing_is_ended_and_told(self):
        run = self.run_of("limited").begin()
        until(lambda: run.thread()["thread"]["status"] == "failed", 20, "the limit")
        run.bench.freeze()
        request, sent = run.send("look", after=None, wait=0), run.talk.now()
        until(run.bench.is_frozen, 10, "the first note")
        thread = run.notes()["thread"]
        run.product().call("t3_thread_send", threadId=thread, message=run.bench.agents["works"])
        until(lambda: len(run.bench.noted("start")) == 2, 20, "the second turn")
        run.bench.thaw()
        self.assertEqual(run.hear(request, sent)["state"]["end"], {"is": "interrupted"})
        self.assertEqual(run.bench.running(), 0)

    def test_a_stop_waits_for_a_look_that_closes(self):
        run = self.run_of("finishes").begin()
        until(lambda: run.thread()["thread"]["status"] == "completed", 20, "the end")
        run.bench.freeze()
        run.send("look", after=None, wait=0)
        until(run.bench.is_frozen, 10, "the first note")
        run.slow.append(run.runner)
        run.runner = None
        threading.Timer(1, run.bench.thaw).start()
        run.start_runner()
        request, sent = World.send(run, "stop"), run.talk.now()
        self.assertEqual(run.hear(request, sent)["because"], "detached")

    # The sign-in and the tools.

    def test_a_new_sign_in_between_prepare_and_go_starts_one_agent(self):
        run = self.run_of("works")
        run.prepare()
        file = run.product().sign_in(run.bench.lasting)
        self.assertNotEqual(json.loads(file.read_text())["token"], run.product().token)
        self.assertEqual(run.ask("go")["is"], "started")
        self.assertEqual((run.bench.starts(), run.bench.running()), (1, 1))
        run.end()

    def test_a_new_sign_in_in_the_middle_of_prepare_leaves_no_second_agent(self):
        """The key of a start belongs to the sign-in, so a second thread is made. It stays empty."""
        threads = []
        for moment in range(1, 30):
            run = self.run_of("works")
            run.bench.die_after(moment)
            try:
                run.prepare()
                break
            except Died:
                run.product().sign_in(run.bench.lasting)
            self.assertEqual(run.begin().bench.starts(), 1)
            threads.append(len(run.bench.threads()))
            run.end()
            self.assertEqual((run.bench.threads(), run.bench.running()), ([], 0))
        self.assertEqual(max(threads), 2, "Nowhere did it die between the thread and its note")

    def test_an_old_sign_in_or_another_t3_starts_nothing(self):
        for wrong in ({"token": "old"}, {"installation": "another"}):
            with self.subTest(wrong=wrong):
                run = self.run_of("works")
                run.prepare()
                file = run.bench.lasting / "sign-in.json"
                file.write_text(json.dumps({**json.loads(file.read_text()), **wrong}))
                self.assertEqual(run.ask("go")["is"], "unknown")
                (account,) = run.ask("describe", run=None)["accounts"]
                self.assertEqual(account["ready"]["is"], "unknown")
                self.assertEqual(run.bench.starts(), 0)

    def test_nobody_else_gets_the_sign_in_where_t3_listened_before(self):
        run = self.run_of("works")
        run.prepare()
        run.product().end()
        heard = []
        with socket.create_server(("127.0.0.1", run.product().port)) as other:
            other.settimeout(2)
            for call in ("go", "stop"):
                run.ask(call)
            try:
                heard.append(other.accept())
            except TimeoutError:
                pass
        # A later process with the same number is not T3 Code either.
        runtime = run.product().home / "userdata/server-runtime.json"
        note = json.loads(runtime.read_text())
        for pid, started, there in (
            (os.getpid(), "2026-01-01T00:00:00Z", False), (os.getpid(), note["startedAt"], True),
        ):
            runtime.write_text(json.dumps({**note, "pid": pid, "startedAt": started}))
            why = run.ask("stop")["why"]
            self.assertEqual("does not answer" in why, there, why)
        run.product().start()
        self.assertEqual(heard, [])

    def test_the_tools_work_in_this_thread_only_and_the_token_is_nowhere_in_t3(self):
        run = self.run_of("works")
        tools = {**run.demands["place"]["tools"], "program": sys.executable}
        tools["args"] = [str(HERE / "tools.py"), str(run.token_file)]
        run.demands["place"] = {**run.demands["place"], "tools": tools}
        run.begin()
        self.assertTrue(run.bench.agent_has_tools())
        self.assertIn("get_brief", run.bench.noted("tools")[-1]["said"])
        self.assertFalse(run.bench.another_session_has_tools())
        run.end()
        self.assertEqual(run.bench.threads(), [], "The other thread belongs to the run")
        found = [
            file for file in run.product().home.rglob("*")
            if file.is_file() and run.token.encode() in file.read_bytes()
        ]
        self.assertEqual(found, [])

    def test_threads_that_the_agent_started_end_with_the_run_and_get_no_tools(self):
        run = self.run_of("delegates").begin()
        until(lambda: len(run.bench.noted("asked T3")) == 2, 40, "two helpers")
        folders = [run.bench.folder / f"helper-{number}" for number in range(2)]
        for folder in folders:
            until(lambda folder=folder: run.bench.noted("tools", folder=folder), 20, folder)
            self.assertNotEqual(run.bench.noted("tools", folder=folder)[-1]["code"], 0)
        self.assertEqual(len(run.bench.threads()), 3)
        run.end()
        self.assertEqual(run.bench.threads(), [])
        for folder in folders:
            self.assertEqual(run.bench.alive(run.bench.noted("start", folder=folder)), 0)

    def test_a_run_is_not_over_while_a_helper_of_its_agent_works(self):
        run = self.run_of("hands_over").begin()
        until(lambda: run.thread()["recentRuns"][0]["status"] == "completed", 20, "the first turn")
        now = run.look()
        self.assertEqual((now["state"]["is"], now["facts"]["agents"]), ("working", 1))
        now = run.until("over")
        self.assertEqual(now["state"]["end"], {"is": "completed"})
        self.assertIn("Now it is done.", [one["text"] for one in now["lines"]])
        self.assertIn("problem", [one["kind"] for one in now["lines"]])
        self.assertEqual(run.bench.starts(), 1)
        run.end()
        self.stays_ended(run)

    # Tidying up.

    def test_a_project_goes_with_the_notes_of_its_run_and_no_other(self):
        run = self.run_of("finishes").begin()
        run.until("over")
        run.end()
        folders = lambda: [  # noqa: E731
            one["workspaceRoot"] for one in run.product().call("t3_project_list")["projects"]
        ]
        folder = run.demands["place"]["folder"]
        run.ask("describe", run=None)
        self.assertIn(folder, folders())
        others = [one for one in folders() if one != folder]
        shutil.rmtree(run.files)
        run.ask("describe", run=None)
        self.assertEqual(folders(), others)
        self.assertTrue(Path(folder).is_dir())
        self.assertEqual(list((run.bench.lasting / "projects").iterdir()), [])

    def test_a_folder_that_t3_knows_already_is_refused_and_kept(self):
        run = self.run_of("works")
        folder = run.demands["place"]["folder"]
        own = run.product().call("t3_project_create", title="The owner's", workspaceRoot=folder)
        self.assertEqual(run.prepare()["is"], "refused")
        run.ask("stop")
        self.assertIn(own["id"], [
            one["id"] for one in run.product().call("t3_project_list")["projects"]
        ])

    def test_each_call_ends_well_and_says_nothing_else(self):
        run = self.run_of("finishes")
        for call, more in (("prepare", run.demands), ("go", {}), ("look", {"after": None, "wait": 100}), ("stop", {})):
            started = time.monotonic()
            run.ask(call, **more)
            self.assertEqual(run.ended(), 0)
            print(f"{call}: {time.monotonic() - started:.2f} s", file=sys.stderr)


if __name__ == "__main__":
    assert PLUGIN.is_dir()
    unittest.main()
