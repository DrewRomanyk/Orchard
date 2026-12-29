# Guards rights, leaves, data: a run that was cut off starts once and ends for sure, and no other gets its sign-in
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
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parents[2] / "scripts"), str(HERE)]
from bench import Bench  # noqa: E402
from runner_cases import Died, World  # noqa: E402
from second import PLUGIN, until  # noqa: E402


class Run(World):
    """One run in the second copy of T3 Code."""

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
                # T3 Code began the second turn, and that looks like one of somebody.
                self.assertIsNone(run.until("over")["facts"]["steered"])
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
        sent, look = run.talk.now(), run.send("look", after=None, wait=0)
        until(run.bench.is_frozen, 10, "the first note")
        run.product().end()
        run.bench.thaw()
        self.assertEqual(run.hear(*look, sent)["is"], "unseen")
        run.product().start()
        self.assertEqual(run.look()["state"]["end"], {"is": "completed"})
        self.stays_ended(run)

    # The closing inside a look.

    def test_a_look_after_a_failed_stop_ends_what_went_on_meanwhile(self):
        run = self.run_of("works").begin()
        run.bench.settle()
        run.product().end()
        self.assertEqual(run.ask("stop")["because"], "unreachable")
        run.product().start()
        until(lambda: run.bench.noted("goes on"), 20, "the second turn")
        self.assertGreater(run.bench.running(), 0)
        self.is_really_over(run)

    def test_a_look_after_a_stop_that_died_at_any_step_is_over_only_when_t3_closed_it(self):
        for moment in range(1, 20):
            run = self.run_of("works").begin()
            run.bench.settle()
            run.bench.die_after(moment)
            try:
                run.ask("stop")
                return self.assertGreater(moment, 4)
            except Died:
                if run.notes().get("closed"):
                    self.is_really_over(run)
                else:  # It died before it did anything.
                    self.assertEqual(run.look()["state"]["is"], "working")
                    self.assertEqual(run.bench.running(), 1)
                    run.end()

    def test_a_message_that_waits_while_the_stop_fails_starts_nothing_later(self):
        for waits in ("on its way", "in T3 Code"):
            with self.subTest(waits=waits):
                run = self.run_of("works")
                run.prepare()
                if waits == "on its way":
                    run.bench.hold()
                run.ask("go")
                run.bench.cut()
                self.assertEqual(run.ask("stop")["because"], "unreachable")
                run.bench.mend()
                self.is_really_over(run)
                if waits == "on its way":
                    run.bench.release()
                    self.assertEqual(run.bench.starts(), 0)
                self.assertEqual(run.bench.running(), 0)

    def test_an_agent_whose_thread_somebody_deleted_does_not_run_on(self):
        run = self.run_of("works").begin()
        run.bench.settle()
        run.product().call("t3_project_delete", projectId=run.notes()["project"], force=True)
        self.assertEqual(run.until("over")["state"]["end"], {"is": "unknown"})
        self.assertEqual(run.bench.running(), 0)

    def is_really_over(self, run):
        run.until("over")
        self.assertEqual(run.bench.running(), 0)
        self.assertTrue(run.thread()["thread"]["archived"])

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
        sent, look = run.talk.now(), run.send("look", after=None, wait=0)
        until(run.bench.is_frozen, 10, "the first note")
        thread = run.notes()["thread"]
        run.product().call("t3_thread_send", threadId=thread, message=run.bench.agents["works"])
        until(lambda: len(run.bench.noted("start")) == 2, 20, "the second turn")
        run.bench.thaw()
        self.assertEqual(run.hear(*look, sent)["state"]["end"], {"is": "interrupted"})
        self.assertEqual(run.bench.running(), 0)

    def test_a_stop_waits_for_a_look_that_closes(self):
        run = self.run_of("finishes").begin()
        until(lambda: run.thread()["thread"]["status"] == "completed", 20, "the end")
        run.bench.freeze()
        run.send("look", after=None, wait=0)
        until(run.bench.is_frozen, 10, "the first note")
        threading.Timer(1, run.bench.thaw).start()
        self.assertEqual(run.ask("stop")["because"], "detached")

    # Somebody else.

    def test_nobody_is_said_only_if_nothing_else_was_written(self):
        """The bench writes over the tools, as Orchard does, so it is never a certain yes."""
        run = self.run_of("finishes").begin()
        now = run.until("over")
        self.assertEqual((now["last"], now["facts"]["steered"]), (True, False))
        run = self.run_of("talks").begin()
        self.assertIs(run.until("over")["facts"]["steered"], False, "Its tools are nobody's words")
        run = self.run_of("delegates").begin()
        until(lambda: len(run.bench.noted("asked T3")) == 2, 20, "the helpers")
        run.end()
        self.assertIsNone(run.until("over")["facts"]["steered"], "Somebody can write to a helper")
        run = self.run_of("works").begin()
        self.assertIsNone(run.until("working")["facts"]["steered"])
        run.bench.settle()
        run.bench.write("Leave the tests alone.")
        run.end()
        self.assertIsNone(run.until("over")["facts"]["steered"])

    # The sign-in and the tools.

    def test_a_new_sign_in_between_prepare_and_go_starts_one_agent(self):
        run = self.run_of("works")
        run.prepare()
        file = run.product().sign_in(run.bench.data)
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
                run.product().sign_in(run.bench.data)
            self.assertEqual(run.begin().bench.starts(), 1)
            threads.append(len(run.bench.threads()))
            run.end()
            self.assertEqual((run.bench.threads(), run.bench.running()), ([], 0))
        self.assertEqual(max(threads), 2, "Nowhere did it die between the thread and its note")

    def test_a_sign_in_that_may_only_read_is_not_taken(self):
        run = self.run_of("works")
        file = run.bench.data / "sign-in.json"
        before = file.read_text()
        for told in run.product().sign_in(run.bench.data, access="read-only"):
            self.assertIn('is not signed in. This sign-in may only read.', told)
            self.assertIn("Full access", told)
        self.assertEqual(file.read_text(), before)

    def test_an_old_sign_in_or_another_t3_starts_nothing(self):
        for wrong in ({"token": "old"}, {"installation": "another"}):
            with self.subTest(wrong=wrong):
                run = self.run_of("works")
                run.prepare()
                file = run.bench.data / "sign-in.json"
                file.write_text(json.dumps({**json.loads(file.read_text()), **wrong}))
                self.assertEqual(run.ask("go")["is"], "refused")
                (account,) = run.ask("describe", run=None)["accounts"]
                self.assertEqual(account["ready"]["is"], "no")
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
        self.assertTrue(any(
            one["text"].startswith("Started a helper: rests") for one in now["lines"]
        ), "The log names what it waits for")
        self.assertEqual(run.bench.starts(), 1)
        run.end()
        self.stays_ended(run)

    def test_a_stop_while_the_agent_waits_for_its_helper_ends_both(self):
        for closes in ("stop", "look"):
            with self.subTest(closes=closes):
                run = self.run_of("hands_over").begin()
                until(lambda run=run: run.thread()["recentRuns"][0]["status"] == "completed", 20, "it")
                helper = run.bench.folder / "helper-0"
                until(lambda helper=helper: run.bench.noted("start", folder=helper), 20, "the helper")
                if closes == "look":
                    run.bench.cut()
                    self.assertEqual(run.ask("stop")["because"], "unreachable")
                    run.bench.mend()
                    run.until("over")
                else:
                    run.end()
                # T3 Code wakes the agent once more, and it can be done before the thread closes.
                newest = run.thread()["recentRuns"][0]
                woken = (newest["ordinal"], newest["status"]) == (2, "completed")
                end = {"is": "completed" if woken else "interrupted"}
                self.assertEqual(run.look()["state"]["end"], end)
                self.assertEqual(run.bench.threads(), [])
                self.assertEqual(run.bench.alive(run.bench.noted("start", folder=helper)), 0)
                self.stays_ended(run)

    def test_an_agent_that_starts_helpers_without_an_end_cannot_outrun_a_stop(self):
        run = self.run_of("swarms").begin()
        until(lambda: len(run.bench.noted("asked T3")) > 3, 40, "some helpers")
        for tries in range(1, 4):
            told = run.close()
            if run.seems_clean(told):
                break
            print(f"stop {tries}: {told['why']}", file=sys.stderr)
        self.assertTrue(run.seems_clean(told), told)
        self.assertEqual(run.bench.threads(), [])
        started = [
            one for folder in run.bench.folder.glob("helper-*")
            for one in run.bench.noted("start", folder=folder)
        ]
        self.assertGreater(len(started), 1)
        self.assertEqual(run.bench.alive(started), 0)

    # A run that never started.

    def projects(self, run):
        folder = run.demands["place"]["folder"]
        return [one for one in run.product().projects() if one["workspaceRoot"] == folder]

    def goes_with_its_notes(self, run):
        """Until then the project stays, closed. T3 Code would delete it only by force."""
        self.assertEqual(run.bench.threads(), [])
        shutil.rmtree(run.files)
        run.ask("describe", run=None)
        self.assertEqual(self.projects(run), [])

    def test_nothing_is_left_of_a_run_that_never_started(self):
        run = self.run_of("works")
        run.prepare()
        run.bench.cut()
        self.assertEqual(run.ask("stop")["because"], "unreachable")
        run.bench.mend()
        self.assertEqual(run.ask("stop")["left"], "nothing")
        self.assertEqual(run.look()["state"]["end"], {"is": "interrupted"})
        run.bench.cut()  # What is final needs nobody to say it again.
        self.assertEqual(run.ask("stop")["left"], "nothing")
        run.bench.mend()
        self.assertEqual(run.ask("go")["is"], "refused")
        self.assertEqual(run.prepare()["is"], "refused")
        self.stays_ended(run, starts=0)
        self.goes_with_its_notes(run)

    def test_nothing_is_left_wherever_prepare_died(self):
        for moment in range(1, 40):
            run = self.run_of("works")
            run.bench.die_after(moment)
            try:
                run.prepare()
                return self.assertGreater(moment, 12)
            except Died:
                there = (run.files / "notes.json").exists()
                told = run.ask("stop")
            with self.subTest(moment=moment):
                self.assertEqual(told["left"], "nothing" if there else "unknown")
                self.goes_with_its_notes(run)

    def test_taking_back_can_die_at_each_step(self):
        for moment in range(1, 20):
            run = self.run_of("works")
            run.prepare()
            run.bench.die_after(moment)
            try:
                run.ask("stop")
                return self.assertGreater(moment, 8)
            except Died:
                self.assertEqual(run.ask("stop")["left"], "nothing", moment)
            self.goes_with_its_notes(run)

    def test_what_somebody_used_and_deleted_before_the_stop_is_not_nothing(self):
        run = self.run_of("works")
        run.prepare()
        notes, words = run.notes(), run.bench.agents["detaches"]
        run.product().call("t3_thread_send", threadId=notes["thread"], message=words)
        until(lambda: run.bench.noted("helps"), 20, "a helper")
        run.product().call("t3_project_delete", projectId=notes["project"], force=True)
        self.assertGreater(run.bench.running(), 0)
        run.end()
        self.assertNotIn("nothing", run.notes())

    def test_a_go_that_began_is_never_nothing(self):
        seen = set()
        for moment in range(1, 10):
            run = self.run_of("works")
            run.prepare()
            run.bench.die_after(moment)
            try:
                run.ask("go")
                break
            except Died:
                went = run.notes().get("went", False)
                told = run.ask("stop")
            self.assertEqual(told.get("because", told["left"]), "detached" if went else "nothing")
            self.assertEqual(run.bench.running(), 0)
            seen.add(went)
        self.assertEqual(seen, {True, False})

    def test_a_refused_start_that_nobody_could_check_is_not_refused(self):
        for look in ("signed out", "refused", "gone"):
            with self.subTest(look=look):
                run = self.run_of("works")
                run.prepare()
                (run.bench.folder / "lie").write_text(look)
                self.assertEqual(run.ask("go")["is"], "unknown")
                self.assertEqual((run.bench.starts(), run.bench.running()), (1, 1))
                (run.bench.folder / "lie").unlink()
                run.end()

    def test_notes_that_are_missing_or_torn_prove_nothing(self):
        for harm in ("missing", "torn"):
            with self.subTest(harm=harm):
                run = self.run_of("works")
                run.prepare()
                notes = run.files / "notes.json"
                notes.write_bytes(notes.read_bytes()[:-9]) if harm == "torn" else notes.unlink()
                self.assertEqual(run.ask("stop")["left"], "unknown")
                self.assertEqual(len(self.projects(run)), 1)

    def test_a_thread_that_somebody_used_before_the_start_is_no_longer_ours_to_start(self):
        run = self.run_of("works")
        run.prepare()
        thread, words = run.notes()["thread"], run.bench.agents["works"]
        run.product().call("t3_thread_send", threadId=thread, message=words)
        self.assertEqual((run.bench.starts(), run.ask("go")["is"]), (1, "refused"))
        told = run.close()
        self.assertEqual((told["left"], told["because"]), ("unknown", "detached"))
        self.stays_ended(run)

    # Tidying up.

    def test_a_folder_that_is_only_out_of_sight_costs_no_run_its_project(self):
        run = self.run_of("works").begin()
        run.bench.settle()
        private, away = run.files.parent, run.files.parent.with_name("elsewhere")

        def nothing_happens(what):
            for _ in range(2):
                run.ask("describe", run=None)
            self.assertEqual((len(self.projects(run)), run.bench.running()), (1, 1), what)
            self.assertFalse(run.thread()["thread"]["archived"], what)

        thread = run.notes()["thread"]
        run.notes = lambda: {"thread": thread}
        private.rename(away)
        nothing_happens("The disk is not there, or the data was moved")
        private.mkdir()
        nothing_happens("An empty place for a disk, or other data")
        private.rmdir()
        away.rename(private)
        private.chmod(0)
        try:
            nothing_happens("Nobody may read it")
        finally:
            private.chmod(0o700)
        self.assertEqual(run.until("working", "over")["state"]["is"], "working")
        run.end()

    def test_a_run_that_lost_its_notes_is_closed_before_its_project_goes(self):
        run = self.run_of("delegates").begin()
        until(lambda: len(run.bench.noted("asked T3")) == 2, 40, "two helpers")
        shutil.rmtree(run.files)
        run.ask("describe", run=None)
        self.assertEqual(len(self.projects(run)), 1, "It was still at work")
        for _ in range(4):
            run.ask("describe", run=None)
        self.assertEqual((self.projects(run), run.bench.running()), ([], 0))

    def test_a_project_goes_with_the_notes_of_its_run_and_no_other(self):
        run = self.run_of("finishes").begin()
        run.until("over")
        run.end()
        for number in range(25):  # T3 Code shows only twenty at once.
            other = run.bench.folder / f"project-{number}"
            other.mkdir()
            run.product().call("t3_project_create", title="Another", workspaceRoot=str(other))
        folders = lambda: sorted(  # noqa: E731
            one["workspaceRoot"] for one in run.product().projects()
        )
        folder = run.demands["place"]["folder"]
        run.ask("describe", run=None)
        self.assertIn(folder, folders())
        others = [one for one in folders() if one != folder]
        shutil.rmtree(run.files)
        run.ask("describe", run=None)
        self.assertEqual(folders(), others)
        self.assertTrue(Path(folder).is_dir())
        self.assertEqual(list((run.bench.data / "projects").iterdir()), [])

    def test_a_folder_that_t3_knows_already_is_refused_and_kept(self):
        run = self.run_of("works")
        folder = run.demands["place"]["folder"]
        own = run.product().call("t3_project_create", title="The owner's", workspaceRoot=folder)
        self.assertEqual(run.prepare()["is"], "refused")
        run.ask("stop")
        self.assertIn(own["id"], [one["id"] for one in run.product().projects()])


if __name__ == "__main__":
    assert PLUGIN.is_dir()
    unittest.main()
