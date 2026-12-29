# Guards rights, data: a model or an account that nobody confirmed is refused, and no second agent starts
"""What the plugin makes of answers that the real T3 Code does not give today, and which programs it
ends. No T3 Code is needed. When in doubt it has to leave everything alone and say so.

mise exec -- uv run --python 3.13.12 --with jsonschema runners/t3-code/trial/answers.py
"""
import contextlib
import copy
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import unittest
import uuid

from fake import PLUGIN, Fake, Refused

sys.path.insert(0, str(PLUGIN.parents[1] / "scripts"))
from runner_tests import side_by_side  # noqa: E402

LONG, ODD = "\x01😀" * 30_000, "Co\ndex\x00 \u2028" + "x" * 400


def refuse(code, message="Not now."):
    def answer(*_):
        raise Refused(code, message)
    return answer


def item(position, **more):
    return {
        "position": position, "type": "command_execution", "itemId": f"item-{position}",
        "runId": None, "status": "completed", "title": None, "text": None, "commandInput": None,
        "textTruncated": False, **more,
    }


BY_A_TOOL = {"createdBy": "agent", "creationSource": "mcp"}
BY_SOMEBODY = {"createdBy": "user", "creationSource": "web"}
FIRST = item(0, type="user_message", text="Do it", **BY_A_TOOL)


class Answers(unittest.TestCase):
    def setUp(self):
        self.t3 = Fake(self)

    def test_the_stand_in_ends_only_after_what_it_still_writes(self):
        over = unittest.TestCase()
        end = threading.Thread(target=over.doCleanups)
        with Fake(over).alone:
            end.start()
            end.join(1)
            self.assertTrue(end.is_alive())
        end.join()

    # Models and effort.

    def test_each_tool_gets_the_model_and_the_effort_under_its_own_name(self):
        for driver, model, effort in (
            ("codex", "gpt-one", "reasoningEffort"), ("antigravity", "gemini-one", "thought_level"),
            ("claudeAgent", "claude-one", "effort"),
        ):
            with self.subTest(driver=driver):
                self.t3 = Fake(self)
                self.assertEqual(self.t3.prepare(driver, model, "high")["is"], "prepared")
                (wanted,) = [more for tool, more in self.t3.called if tool == "t3_thread_launch"]
                self.assertEqual(wanted["modelSelection"], {
                    "instanceId": driver, "model": model, "options": {effort: "high"},
                })
                self.assertNotIn("message", wanted)

    def test_what_a_model_does_not_have_is_refused_before_anything_is_made(self):
        for model, effort in (("gpt-one", "highest"), ("gpt-two", "low"), ("gpt-none", None)):
            self.assertEqual(self.t3.prepare("codex", model, effort)["is"], "refused")
        self.assertEqual(self.t3.acts(), [])

    def test_claude_is_offered_like_the_others_and_says_who_pays(self):
        for plan, pays in (
            ("Claude Max", "claude_plan"), ("apiKey", "api_key"), ("bedrock", "unknown"),
            (None, "unknown"), (["Claude Max"], "unknown"), ({}, "unknown"),
        ):
            self.t3.account("claudeAgent", plan)
            (claude,) = [
                one for one in self.t3.ask("describe")["accounts"] if one["name"].startswith("claude")
            ]
            self.assertEqual((claude["ready"], claude["pays"]), ({"is": "yes"}, pays))
            self.assertEqual(claude["calls"], ["models"], "Nobody tried its questions yet")
            self.assertIn("full access", claude["about"])

    def list(self, driver="codex"):
        return self.t3.ask("models", account=self.account(driver))

    def account(self, driver):
        accounts = self.t3.ask("describe")["accounts"]
        (account,) = [one["id"] for one in accounts if one["name"].startswith(driver)]
        return account

    def offer(self, **more):
        """Changes what T3 Code says about Codex."""
        self.t3.offers = [{**self.t3.offers[0], **more}, *self.t3.offers[1:]]

    def test_the_owner_sees_the_models_and_that_there_can_be_others(self):
        self.assertEqual(self.list(), {"call": "models", "is": "models", "all": False, "models": [
            {"name": "gpt-one", "title": None, "efforts": ["low", "high"]},
            {"name": "gpt-two", "title": None, "efforts": []},
        ]})
        more = [{"id": "reasoningEffort", "values": ["low", "high", "xhigh", "max", 7]}]
        self.offer(models=[{"id": "gpt-one", "label": "GPT One", "options": more}])
        self.assertEqual(self.list()["models"], [
            {"name": "gpt-one", "title": "GPT One", "efforts": ["low", "high"]},
        ])
        self.assertEqual(self.list("antigravity")["models"][0]["efforts"], ["low", "high"])
        self.assertEqual(self.t3.acts(), [], "to look changes nothing")

    def test_what_does_not_fit_is_left_out_of_the_list(self):
        odd = ["-x", "two words", "é", "x" * 201, "", "gpt-one", "gpt-one\n"]
        self.offer(models=[{"id": "gpt-one", "label": ODD}, *({"id": name} for name in odd)])
        told = self.list()
        self.assertEqual([one["name"] for one in told["models"]], ["gpt-one"])
        self.assertLessEqual(len(told["models"][0]["title"]), 80)
        self.offer(models=[{"id": f"gpt-{number}", "label": 7} for number in range(101)])
        told = self.list()
        self.assertEqual(len(told["models"]), 100)
        self.assertIsNone(told["models"][0]["title"])
        for models in ([], None, [{"id": "two words"}]):
            self.offer(models=models)
            self.assertEqual(self.list()["is"], "unknown")

    def test_who_cannot_say_the_models_says_why(self):
        self.assertEqual(self.t3.ask("models", account="of somebody else"), {
            "call": "models", "is": "unknown", "why": "There is no such account now.",
        })
        codex = self.account("codex")
        self.offer(constraints=["Provider instance is disabled."])
        told = self.t3.ask("models", account=codex)
        self.assertEqual((told["is"], told["why"]), ("unknown", "Provider instance is disabled."))
        (self.t3.data / "sign-in.json").unlink()
        self.assertEqual(self.t3.ask("models", account=codex)["is"], "unknown")

    def test_a_model_that_the_search_leaves_out_can_still_start(self):
        """T3 Code finds it by any part of its name, and shows only some of what it found."""
        def finds(wanted, usual):
            if "search" not in wanted:
                return usual()
            others = [{"id": f"{wanted['search']}-{number}"} for number in range(6)]
            return {"providers": [{**self.t3.offers[0], "models": others, "omittedModels": 3}]}

        self.t3.instead["orchestrator_capabilities"] = finds
        self.assertEqual(self.t3.prepare("codex", "gpt-two")["is"], "prepared")
        (wanted,) = [more for tool, more in self.t3.called if tool == "t3_thread_launch"]
        self.assertEqual(wanted["modelSelection"]["model"], "gpt-two")

    # Whose thread and project it is.

    def test_threads_of_another_project_stop_everything(self):
        thread = self.t3.begin()
        own = {"threadId": "the-owners", "projectId": "the-owners-project", "latestRunId": None}
        before = self.t3.acts()

        def careless(_, usual):
            told = usual()
            return {**told, "threads": [*told["threads"], own]}
        self.t3.instead["t3_thread_list"] = careless
        told = self.t3.ask("stop")
        self.assertEqual((told["left"], told["because"]), ("unknown", "other"))
        self.t3.ask("describe")
        self.assertEqual((self.t3.acts(), thread["archived"]), (before, False))

    def test_a_thread_that_was_not_asked_for_is_not_believed(self):
        self.t3.begin("completed")
        self.t3.instead["t3_thread_read"] = lambda _, usual: {
            **(told := usual()), "thread": {**told["thread"], "threadId": "another"},
        }
        before = self.t3.acts()
        self.assertEqual(self.t3.look()["is"], "unseen")
        self.assertEqual(self.t3.ask("stop")["left"], "unknown")
        self.assertEqual(self.t3.acts(), before)

    def test_a_thread_that_was_moved_to_another_project_is_left_alone(self):
        for went in (False, True):
            with self.subTest(went=went):
                self.t3 = Fake(self)
                thread = self.t3.begin() if went else (self.t3.prepare(), self.t3.threads[0])[1]
                thread["projectId"], before = "the-owners-project", self.t3.acts()
                told = self.t3.ask("stop")
                # detached would say that all of it has ended.
                self.assertEqual((told["left"], told["because"]), ("unknown", "other"))
                self.assertIn("another project", told["why"])
                self.assertEqual(self.t3.look()["is"], "unseen")
                self.assertEqual(self.t3.ask("go")["is"], "refused")
                shutil.rmtree(self.t3.files)
                self.t3.ask("describe")
                self.assertEqual((self.t3.acts(), thread["archived"]), (before, False))
                self.assertEqual(len(self.t3.projects), 1)

    def test_lost_notes_never_lead_to_a_second_agent(self):
        thread = self.t3.begin()
        (self.t3.files / "notes.json").unlink()
        (record,) = (self.t3.data / "projects").iterdir()
        before, kept = self.t3.acts(), record.read_text()
        self.assertEqual(self.t3.prepare()["is"], "refused")
        self.assertEqual(self.t3.ask("go")["is"], "refused")
        self.assertEqual((self.t3.acts(), record.read_text()), (before, kept))
        self.assertEqual(self.t3.threads, [thread])

    def test_a_thread_that_is_not_found_once_is_not_over(self):
        thread = self.t3.begin()
        self.t3.instead["t3_thread_read"] = refuse("thread_not_found")
        self.assertEqual(self.t3.look()["is"], "unseen")
        self.assertEqual(self.t3.ask("stop")["because"], "other")
        self.assertFalse(thread["archived"])
        # Its own note counts only in the form in which it writes one.
        for word in ("", "no", "2026", 1, "0000-00-00T00:00:00.000Z"):
            thread["deleted"] = word
            self.t3.save()
            self.assertEqual(self.t3.look()["is"], "unseen", word)
        # Deleted for sure, and there again later: then nobody knows any more.
        self.t3 = Fake(self)
        thread = self.t3.begin()
        thread["deleted"] = "2026-01-01T00:00:00.000Z"
        self.assertEqual(self.t3.look()["state"]["end"], {"is": "unknown"})
        thread["deleted"] = None
        self.assertEqual(self.t3.look()["is"], "unseen")

    def test_a_run_that_works_again_after_its_end_is_no_longer_over(self):
        thread = self.t3.begin("completed")
        self.assertEqual(self.t3.look()["state"]["is"], "over")
        thread["archived"], thread["runs"][-1]["status"] = False, "running"
        self.assertEqual(self.t3.look()["is"], "unseen")
        # Somebody who goes on in it later starts another run.
        thread["runs"][-1]["status"] = "completed"
        self.t3.run(thread, "running")
        self.assertEqual(self.t3.look()["state"]["is"], "over")

    def test_only_a_project_in_which_nothing_ever_ran_is_taken_back(self):
        def old():
            """A copy from before, which T3 Code no longer writes to."""
            self.t3.save = lambda: None

        def other(ran):
            made = self.t3.t3_thread_launch(self.t3.projects[0]["id"])
            thread = self.t3.thread(made["threadId"])
            if ran:
                self.t3.run(thread, "completed")
            thread["archived"] = True
        def late():
            """Somebody starts another one between two looks, and archives it."""
            def reading(wanted, usual):
                told = usual()
                if told["thread"]["archived"] and len(self.t3.threads) == 1:
                    self.t3.instead["t3_thread_list"] = lambda _, usual: (usual(), other(ran=True))[0]
                return told
            self.t3.instead["t3_thread_read"] = reading

        def very_late():
            def reading(wanted, usual):
                told = usual()
                looks.append(told["thread"]["archived"])
                if looks.count(True) == 4:
                    other(ran=True)
                return told
            looks = []
            self.t3.instead["t3_thread_read"] = reading
        for number, (change, left) in enumerate((
            (lambda: None, "nothing"), (lambda: other(ran=False), "nothing"),
            (lambda: other(ran=True), "unknown"), (lambda: file.unlink(), "unknown"), (old, "unknown"),
            (late, "unknown"), (very_late, "unknown"),
        )):
            with self.subTest(number=number):
                self.t3 = Fake(self)
                file = self.t3.notes
                self.t3.prepare()
                change()
                self.assertEqual(self.t3.ask("stop")["left"], left)
                self.assertNotIn("t3_project_delete", self.t3.acts())
                self.assertEqual(self.t3.ask("go")["is"], "refused")
                # It goes with the notes, unless something is in it that the plugin never saw.
                other_threads = self.t3.threads[1:]
                shutil.rmtree(self.t3.files)
                for _ in range(2):
                    self.t3.ask("describe")
                self.assertEqual(len(self.t3.projects), 1 if other_threads or number in (3, 4) else 0)
                self.assertFalse([one for one in other_threads if one["deleted"]])

    def test_a_backup_that_was_put_back_proves_nothing(self):
        self.t3.prepare()
        closing = lambda _, usual: usual() if not self.t3.threads[0]["archived"] else refuse("busy")()  # noqa: E731
        self.t3.instead["t3_thread_read"] = closing
        self.assertEqual(self.t3.ask("stop")["left"], "unknown")
        self.assertTrue(self.t3.threads[0]["archived"], "The copy knows of the closing")
        copy_of_it = self.t3.notes.with_name("backup")
        with contextlib.closing(sqlite3.connect(copy_of_it)) as backup:
            self.t3.kept.backup(backup)
        del self.t3.instead["t3_thread_read"]
        self.t3.t3_thread_launch(self.t3.projects[0]["id"])
        unseen = self.t3.threads[1]
        self.t3.run(unseen, "completed")
        unseen["archived"] = True
        self.t3.save()
        for end in ("-wal", "-shm"):
            self.t3.notes.with_name(self.t3.notes.name + end).unlink()
        copy_of_it.replace(self.t3.notes)
        self.assertEqual(self.t3.ask("stop")["left"], "unknown")
        shutil.rmtree(self.t3.files)
        for _ in range(3):
            self.t3.ask("describe")
        self.assertEqual((len(self.t3.projects), unseen["deleted"]), (1, None))

    def test_every_page_is_read(self):
        others = [
            {"id": f"other-{number}", "title": "Other", "workspaceRoot": f"/other/{number}"}
            for number in range(250)
        ]
        self.t3.projects = copy.deepcopy(others)
        thread = self.t3.begin()
        for _ in range(120):
            helper = self.t3.t3_thread_launch(thread["projectId"])
            self.t3.run(self.t3.thread(helper["threadId"]), "running")
        self.assertEqual(self.t3.ask("stop")["because"], "detached")
        self.assertTrue(all(one["archived"] for one in self.t3.threads))
        # A prepare that died between making the project and noting it finds it again.
        notes, (record,) = self.t3.files / "notes.json", (self.t3.data / "projects").iterdir()
        closed = json.loads(record.read_text())
        noted = json.loads(notes.read_text())
        kept = {name: noted[name] for name in ("run", "demands", "installation")}
        notes.write_text(json.dumps(kept))
        self.assertEqual(self.t3.ask("prepare", **{
            name: value for name, value in kept["demands"].items() if name not in ("call", "run", "files")
        })["is"], "prepared")
        self.assertEqual(json.loads(notes.read_text())["project"], thread["projectId"])
        # And one whose run is settled goes, wherever it is in the list.
        closed["closed"].append(self.t3.threads[-1]["threadId"])
        record.write_text(json.dumps(closed))
        self.t3.projects.reverse()
        for one in self.t3.threads:
            one["archived"] = True
        shutil.rmtree(self.t3.files)
        self.t3.ask("describe")
        self.assertEqual(sorted(one["id"] for one in self.t3.projects), sorted(one["id"] for one in others))

    def test_a_list_that_never_ends_or_moves_is_no_answer(self):
        self.t3.begin()
        before = self.t3.acts()
        endless = lambda wanted, _: wanted["cursor"] + 1  # noqa: E731
        slow = lambda wanted, _: (self.t3.passes(2), wanted["cursor"] + 1)[1]  # noqa: E731
        for page in (lambda *_: 0, lambda *_: -1, lambda *_: "none", endless, slow):
            with self.subTest(page=page):
                self.t3.instead["t3_thread_list"] = lambda *asked, page=page: {
                    "threads": [], "nextCursor": page(*asked),
                }
                already = len(self.t3.called)
                self.assertEqual(self.t3.ask("stop")["left"], "unknown")
                # Many quick pages end at their number, and slow ones at the time for all of them, which is twenty seconds.
                lists = [tool for tool, _ in self.t3.called[already:] if tool == "t3_thread_list"]
                self.assertLessEqual(len(lists), 11 if page == slow else 101)
        self.assertEqual(self.t3.acts(), before)

    # Closing.

    def test_a_helper_that_starts_while_its_agent_ends_is_not_overlooked(self):
        thread = self.t3.begin()

        def helper():
            made = self.t3.t3_thread_launch(thread["projectId"])
            self.t3.run(self.t3.thread(made["threadId"]), "running")

        def ending(wanted, usual):
            """The list was empty before, and the agent needs another moment to end."""
            told = usual()
            if thread["archived"] and wanted["threadId"] == thread["threadId"]:
                looks.append(1)
                if len(looks) == 2:
                    helper()
                if len(looks) < 4:
                    told["recentRuns"] = [{**told["recentRuns"][0], "status": "running"}]
            return told
        looks = []
        self.t3.instead["t3_thread_read"] = ending
        self.assertEqual(self.t3.ask("stop")["because"], "detached")
        self.assertEqual([one["archived"] for one in self.t3.threads], [True, True])

    def helpers(self, project, number):
        for _ in range(number):
            made = self.t3.t3_thread_launch(project)
            self.t3.run(self.t3.thread(made["threadId"]), "running")

    def test_closing_many_slowly_is_no_failure(self):
        self.helpers(self.t3.begin()["projectId"], 8)
        self.t3.instead["t3_thread_organize"] = lambda _, usual: (self.t3.passes(0.5), usual())[1]
        told = self.t3.ask("stop")
        self.assertEqual(told["because"], "detached", told["why"])
        self.assertTrue(all(one["archived"] for one in self.t3.threads))

    def test_threads_that_never_close_are_told(self):
        self.helpers(self.t3.begin()["projectId"], 2)
        self.t3.instead["t3_thread_organize"] = lambda *_: {}
        self.t3.clock.without_short_pauses()
        began, told = self.t3.clock.now(), self.t3.ask("stop")
        self.assertEqual((told["left"], told["because"]), ("unknown", "other"))
        self.assertIn("do not end", told["why"])
        self.assertLess(self.t3.clock.now() - began, 4)

    def test_an_agent_that_t3_code_never_ends_is_told(self):
        self.t3.begin()
        self.t3.instead["t3_thread_organize"] = lambda wanted, _: self.t3.thread(wanted["threadId"]).update(archived=True) or {}
        began, told = self.t3.clock.now(), self.t3.ask("stop")
        self.assertEqual((told["left"], told["because"]), ("unknown", "other"), told["why"])
        self.assertIn("still ending the agent", told["why"])
        self.assertLess(self.t3.clock.now() - began, 4)

    def test_an_agent_that_starts_helpers_for_ever_is_told(self):
        project = self.t3.begin()["projectId"]
        self.t3.instead["t3_thread_list"] = lambda _, usual: (self.helpers(project, 1), self.t3.passes(0.5), usual())[2]
        self.t3.clock.without_short_pauses()
        began, told = self.t3.clock.now(), self.t3.ask("stop")
        self.assertEqual((told["left"], told["because"]), ("unknown", "other"), told["why"])
        self.assertIn("takes too long", told["why"])
        self.assertLess(self.t3.clock.now() - began, 21)

    def test_one_question_that_hangs_is_no_answer(self):
        self.t3.begin()
        self.t3.instead["t3_thread_list"] = lambda _, usual: (self.t3.passes(7), usual())[1]
        self.t3.clock.without_short_pauses()
        began, told = self.t3.clock.now(), self.t3.ask("stop")
        self.assertEqual((told["left"], told["because"]), ("unknown", "unreachable"), told["why"])
        self.assertLess(self.t3.clock.now() - began, 6)

    def test_a_thread_that_comes_after_everything_ended_is_told(self):
        thread, lists = self.t3.begin(), []

        def late(_, usual):
            told = usual()
            lists.append(told["threads"])
            if len(lists) > 2 and not any(lists[-3:-1]) and not told["threads"]:
                self.t3.t3_thread_launch(thread["projectId"])
                return usual()
            return told
        self.t3.instead["t3_thread_list"] = late
        told = self.t3.ask("stop")
        self.assertEqual((told["left"], told["because"]), ("unknown", "other"))

    def test_a_refused_closing_is_no_work(self):
        thread = self.t3.begin("completed")
        self.t3.instead["t3_thread_organize"] = refuse("capability_denied", "Read-only access.")
        told = self.t3.look()
        self.assertEqual(told["is"], "unseen")
        self.assertIn("Read-only access.", told["why"])
        thread["more"] = {"pendingBackgroundTasks": [{"kind": "subagent"}]}
        self.assertEqual(self.t3.look()["state"]["is"], "working")
        thread["more"] = {}
        del self.t3.instead["t3_thread_organize"]
        self.assertEqual(self.t3.look()["state"]["is"], "over")

    def test_the_turn_stays_the_same_after_more_than_fifty_runs(self):
        thread = self.t3.begin()
        turn = self.t3.look()["state"]["turn"]
        for _ in range(60):
            thread["runs"][-1]["status"] = "completed"
            self.t3.run(thread, "running")
        self.assertEqual(self.t3.look()["state"], {"is": "working", "turn": turn})
        thread["runs"][-1]["status"] = "completed"
        self.assertEqual(self.t3.look()["state"]["turn"], turn)

    def test_a_turn_that_nobody_saw_in_time_is_unknown(self):
        thread = self.t3.begin()
        for _ in range(60):
            self.t3.run(thread, "running")
        self.assertIsNone(self.t3.look()["state"]["turn"])

    def test_a_start_that_was_refused_for_sure_can_be_tried_again(self):
        self.t3.prepare()
        self.t3.instead["t3_thread_send"] = refuse("busy")
        self.assertEqual(self.t3.ask("go")["is"], "refused")
        self.assertEqual(self.t3.look()["state"], {"is": "prepared"})
        del self.t3.instead["t3_thread_send"]
        self.assertEqual(self.t3.ask("go")["is"], "started")
        self.assertEqual(self.t3.ask("go")["is"], "refused")
        self.assertEqual(len(self.t3.threads[0]["runs"]), 1)

    # Text and shapes.

    def test_names_that_do_not_fit_are_made_to_fit(self):
        self.t3.account("codex", "chatgpt", displayName=ODD, version=ODD)
        self.t3.account("antigravity", "oauth-personal", displayName=" ", version=7, auth=None)
        names = [one["name"] for one in self.t3.ask("describe")["accounts"]]
        self.assertEqual(len(names), 3)
        self.t3.account("codex", "chatgpt")
        thread = self.t3.begin()
        for model in (ODD, "", " ", "gpt\n5", 5, None, {}):
            thread["runs"][-1]["executedModel"] = model
            self.assertEqual(self.t3.look()["state"]["is"], "working")

    def test_the_model_that_was_asked_for_is_not_said_to_have_answered(self):
        thread = self.t3.begin()
        thread["runs"][-1]["model"] = "gpt-one"
        facts = self.t3.look()["facts"]
        self.assertEqual((facts["model"], facts["asked"]), (None, "gpt-one"))
        thread["runs"][-1]["executedModel"] = "gpt-two"
        facts = self.t3.look()["facts"]
        self.assertEqual((facts["model"], facts["asked"]), ("gpt-two", "gpt-one"))

    def steered(self, *more, runs=1, **run):
        """What it says at the end of a thread with these items after Orchard's own message."""
        self.t3 = Fake(self)
        thread = self.t3.begin()
        for _ in range(runs - 1):
            self.t3.run(thread, "running")
        thread["items"] = [FIRST, *(item(at, **one) for at, one in enumerate(more, 1))]
        working = self.t3.look()["facts"]["steered"]
        self.assertIsNot(working, False, "Somebody can still write")
        for one in thread["runs"]:
            one.update({"status": "completed", **run})
        told = self.t3.look(place := None)
        while not told["last"]:
            self.assertIsNot(told["facts"]["steered"], False, "It has not read everything yet")
            told = self.t3.look(place := told["next"])
        self.assertIs(self.t3.look(place)["facts"]["steered"], told["facts"]["steered"])
        return working, told["facts"]["steered"]

    def test_it_says_who_wrote_only_if_it_knows(self):
        runs, writes = {"commandInput": "ls"}, {"type": "user_message", "text": "Hurry"}
        somebody = {**writes, **BY_SOMEBODY}
        long = [runs] * 250
        self.assertEqual(self.steered(*long), (None, False))
        self.assertEqual(self.steered(runs, somebody, runs), (True, True))
        self.assertEqual(self.steered(*long, somebody), (None, True), "on a later page")
        self.assertEqual(self.steered(somebody, runs, runs=2), (True, True))
        # The last one is made up, as one that a later T3 Code could bring.
        for kind in ("user_input_request", "approval_request", "subagent", "user_command"):
            self.assertEqual(self.steered({"type": kind}, runs), (None, None), kind)
        by_a_tool = {**writes, **BY_A_TOOL}
        self.assertEqual(self.steered(runs, by_a_tool), (None, None), "Orchard also uses those")
        self.assertEqual(self.steered(runs, runs=2), (None, None), "Who began the second turn?")
        self.assertEqual(self.steered(runs, status="rolled_back"), (None, None))

    def after(self, change, items=(FIRST, item(1), item(2)), place="2"):
        """What it says at the end if this happened while the agent worked."""
        self.t3 = Fake(self)
        thread = self.t3.begin()
        thread["items"] = list(items)
        change(thread)
        self.t3.look()
        thread["more"], thread["runs"][-1]["status"] = {}, "completed"
        return self.t3.look(place)["facts"]["steered"]

    def test_what_waited_or_helped_for_a_moment_leaves_a_doubt(self):
        more = lambda **now: lambda thread: thread["more"].update(now)  # noqa: E731
        task = lambda kind: more(pendingBackgroundTasks=[{"kind": kind}])  # noqa: E731
        self.assertIs(self.after(task("command")), False)
        self.assertIsNone(self.after(task("subagent")))
        self.assertIsNone(self.after(more(pendingRequestCount=1)), "Somebody can have answered it")

    def test_another_thread_in_the_project_leaves_a_doubt(self):
        def opens(**how):
            def act(thread):
                self.t3.t3_thread_launch(thread["projectId"])
                self.t3.threads[-1].update(how)
            return act
        self.assertIsNone(self.after(opens(archived=True)))
        self.assertIsNone(self.after(opens(deleted="2026-01-01T00:00:00.000Z")))
        self.assertIsNone(self.after(lambda _: self.t3.notes.rename(self.t3.folder / "gone")))

    def test_nobody_is_said_only_for_a_thread_without_a_hole(self):
        nothing = lambda _: None  # noqa: E731
        self.assertIs(self.after(nothing), False)
        for places in ((0, 1, 5), (3, 4, 5), (1, 2)):
            items = [{**item(at), **({} if at else FIRST)} for at in places]
            self.assertIsNone(self.after(nothing, items, str(places[-1])), places)
        # Another version of the plugin passed it on, and this one never saw it in the log.
        written = item(1, type="user_message", text="Hurry", **BY_A_TOOL)
        self.assertIsNone(self.after(nothing, [FIRST, written, item(2)]))

        def is_cut(_):
            self.t3.instead["t3_thread_read"] = lambda wanted, usual: {
                key: value for key, value in usual().items() if key != "hasMore"}
        self.assertIsNone(self.after(is_cut), "Nobody knows if that was all")

    def test_what_comes_after_the_noted_end_counts(self):
        self.assertIs(self.after(lambda _: None), False)
        items = self.t3.threads[-1]["items"]
        items.append(item(3, type="checkpoint"))
        self.assertIs(self.t3.look("2")["facts"]["steered"], False)
        for how in (BY_SOMEBODY, BY_A_TOOL):
            items[3:] = [item(3, type="user_message", text="Hurry", **how)]
            told = self.t3.look("2")
            self.assertEqual((told["last"], told["facts"]["steered"]), (True, None), how)

    def test_a_last_reading_that_is_slow_hangs_or_is_refused_does_not_hold_up_the_end(self):
        def last(answer):
            """Only the last reading asks for no text."""
            self.t3.instead["t3_thread_read"] = lambda wanted, usual: (
                answer(wanted, usual) if wanted.get("maxCharsPerItem") == 1 else usual())
        slow = lambda _, usual: (self.t3.passes(0.8), usual())[1]  # noqa: E731
        hangs = lambda _, usual: (self.t3.passes(7), usual())[1]  # noqa: E731
        late = lambda wanted, usual: (hangs if wanted["afterPosition"] > 0 else slow)(wanted, usual)  # noqa: E731
        items = [FIRST, *(item(at) for at in range(1, 450))]
        self.assertIs(self.after(lambda _: None, items, "449"), False)

        def look(answer):
            last(answer)
            began, told = self.t3.clock.now(), self.t3.look("449")
            return self.t3.clock.now() - began, told

        self.t3.clock.without_short_pauses()
        # Nothing goes wrong here, so no wait after a fault is a part of it.
        usual, _ = look(lambda _, usual: usual())
        for name, answer in {
            "slow": slow, "hangs": hangs, "hangs later": late, "refused": refuse("busy"),
        }.items():
            took, told = look(answer)
            self.assertEqual((told["state"]["end"], told["last"]), ({"is": "completed"}, True), name)
            self.assertIsNone(told["facts"]["steered"], name)
            # All of this reading may take three seconds, and one question alone five.
            self.assertLess(took, usual + 3.1, name)

    def test_a_connection_that_comes_late_does_not_hold_up_the_end_either(self):
        self.assertIs(self.after(lambda _: None, [FIRST, item(1)], "1"), False)

        def drops_it(wanted, usual):
            """After the lines, so only the last reading needs another connection."""
            if "afterPosition" in wanted:
                self.t3.hangs_up = True
                self.t3.connects_after(4.5)
            return usual()
        self.t3.instead["t3_thread_read"] = drops_it
        self.t3.clock.each_pause_takes(0.25)
        self.t3.called.clear()
        told = self.t3.look("1")
        self.assertEqual((told["state"]["end"], told["last"]), ({"is": "completed"}, True))
        self.assertIsNone(told["facts"]["steered"])
        read = [asked.get("maxCharsPerItem") for _, asked in self.t3.called]
        self.assertNotIn(1, read, "It waited for the connection")

    def test_a_look_that_already_took_long_reads_nothing_more(self):
        self.assertIs(self.after(lambda _: None), False)
        self.t3.instead["t3_thread_read"] = lambda _, usual: (self.t3.passes(2.6), usual())[1]
        self.t3.called.clear()
        told = self.t3.look("2")
        self.assertEqual((told["last"], told["facts"]["steered"]), (True, None))
        self.assertNotIn(1, [asked.get("maxCharsPerItem") for _, asked in self.t3.called])

    def test_nobody_is_said_only_for_a_thread_that_it_read(self):
        thread = self.t3.begin("completed")
        self.assertIsNone(self.t3.look()["facts"]["steered"], "There was nothing to read")
        thread["deleted"] = "2026-01-01T00:00:00.000Z"
        self.assertIsNone(self.t3.look()["facts"]["steered"])

    def test_a_run_that_an_older_plugin_began_was_not_read_from_its_start(self):
        for looks in (True, False):
            self.t3 = Fake(self)
            thread = self.t3.begin("completed")
            thread["items"] = [FIRST, item(1)]
            file = self.t3.files / "notes.json"
            notes = json.loads(file.read_text())
            if not looks:
                del notes["looks"]
            file.write_text(json.dumps(notes))
            self.assertIs(self.t3.look()["facts"]["steered"], False if looks else None)

    def test_long_text_is_cut_and_no_answer_has_too_many_lines(self):
        thread = self.t3.begin()
        thread["items"] = [item(at, commandInput=LONG if at % 2 else "ls") for at in range(300)]
        place, places = None, set()
        while place not in places:
            places.add(place)
            told = self.t3.look(place)
            self.assertLessEqual(len(told["lines"]), 200)
            place = told["next"]
        self.assertEqual(place, "299")

    def test_what_it_asks_always_fits_into_one_line(self):
        thread = self.t3.begin()
        thread["more"] = {
            "pendingRequestCount": 60,
            "pendingQuestionRequestIds": [f"request-{number}" for number in range(60)],
        }
        for size in (800, 4000):
            self.t3.instead["t3_pending_request"] = lambda *_, size=size: {"questions": [{
                "id": "q", "question": "\x01" * 100 + "?",
                "options": [{"label": f"{number}" + "\x01😀" * size} for number in range(20)],
            }]}
            state = self.t3.look()["state"]
            self.assertEqual((state["is"], len(state["on"])), ("waiting", 50))

    def test_an_unknown_shape_is_never_taken_for_an_answer(self):
        thread = self.t3.begin("completed")
        good = self.t3.t3_thread_read(thread["threadId"], 100, 50)
        bad = [
            None, [], "text", 5, {}, {**good, "recentRuns": None}, {**good, "items": {}},
            {**good, "thread": None}, {**good, "thread": {**good["thread"], "archived": None}},
            {**good, "items": [item("1")]}, {**good, "items": [item(1, text=5)]},
            {**good, "recentRuns": [{**good["recentRuns"][0], "runId": ODD}]},
            {**good, "recentRuns": [{**good["recentRuns"][0], "status": None}]},
            {**good, "recentRuns": [{**good["recentRuns"][0], "status": "executing"}]},
        ]
        before = self.t3.acts()
        for told in bad:
            with self.subTest(told=str(told)[:200]):
                self.t3.instead["t3_thread_read"] = lambda *_, told=told: told
                self.assertEqual(self.t3.look()["is"], "unseen")
                self.assertEqual(self.t3.ask("stop")["left"], "unknown")
        self.assertEqual(self.t3.acts(), before)
        for tool in ("orchestrator_capabilities", "t3_project_list"):
            with self.subTest(tool=tool):
                self.t3 = Fake(self)
                accounts = self.t3.ask("describe")["accounts"]
                self.t3.instead[tool] = lambda *_: {"else": 1}
                self.assertEqual(self.t3.prepare()["is"], "unknown")
                self.assertEqual(len(accounts), 3)

    def test_more_than_it_takes_is_no_answer(self):
        self.t3.begin("completed")
        self.t3.instead["t3_thread_read"] = lambda *_: {"text": "x" * (65 * 1024 * 1024)}
        self.assertEqual(self.t3.look()["is"], "unseen")

    # The files.

    def test_without_the_name_of_the_installation_no_sign_in_counts(self):
        (self.t3.home / "userdata/environment-id").unlink()
        for name in (None, "", "here"):
            self.t3.write("data/sign-in.json", {"token": "secret", "installation": name})
            for account in self.t3.ask("describe")["accounts"]:
                self.assertEqual(account["ready"]["is"], "no")
        self.assertEqual(self.t3.called, [])

    def test_what_the_plugin_itself_looks_up_is_not_taken_for_silence_of_t3(self):
        """On a busy computer `ps` can take longer than T3 Code may for an answer."""
        own = self.t3.folder / "bin"
        own.mkdir()
        (own / "ps").write_text(f'#!/bin/sh\nhead -c 6000 /dev/zero >> "{self.t3.clock.file}"\nexec {shutil.which("ps")} "$@"\n')
        (own / "ps").chmod(0o755)
        self.t3.path = f"{own}:{os.environ['PATH']}"
        self.assertEqual(self.t3.ask("describe")["accounts"][0]["ready"], {"is": "yes"})

    def test_a_busy_t3_may_take_a_moment_before_it_takes_the_connection(self):
        self.t3.clock.each_pause_takes(0.25)
        self.t3.connects_after(2)
        self.assertEqual(self.t3.ask("describe")["accounts"][0]["ready"], {"is": "yes"})

    def test_a_program_that_took_the_address_of_t3_gets_no_sign_in(self):
        note = "t3/userdata/server-runtime.json"
        said = json.loads((self.t3.folder / note).read_text())
        self.t3.write(note, {**said, "pid": self.sleeper().pid})
        self.t3.clock.each_pause_takes(1)
        why = self.t3.ask("describe")["accounts"][0]["ready"]["why"]
        self.assertIn("cannot be reached for sure", why)
        self.assertEqual(self.t3.called, [])

    def test_a_program_that_takes_the_address_in_between_gets_no_sign_in(self):
        self.t3.begin()
        heard = self.t3.folder / "heard"
        address = str(self.t3.server.server_port)

        def taken(_, usual):
            """T3 Code answers this once more, ends the connection, and another one listens."""
            self.t3.server.shutdown()
            self.t3.server.server_close()
            self.t3.hangs_up = True
            self.other(address, str(heard))
            return usual()
        self.t3.instead["t3_thread_read"] = taken
        self.t3.clock.each_pause_takes(1)
        self.assertEqual(self.t3.look()["is"], "unseen")
        self.assertTrue(heard.exists(), "The plugin has to come by")
        self.assertNotIn("secret", heard.read_text())

    def test_a_connection_with_the_same_ports_at_another_address_is_another_one(self):
        told = self.node(f"""
            import {{ once }} from "node:events";
            import {{ connect, createServer }} from "node:net";
            import {{ holds }} from "{(PLUGIN / "t3.mjs").as_uri()}";
            const other = {{ "127.0.0.1": "::1", "::1": "127.0.0.1" }};
            for (const host of ["127.0.0.1", "::1"]) {{
              const server = createServer().listen(0, host);
              await once(server, "listening");
              const socket = connect(server.address().port, host);
              await Promise.all([once(socket, "connect"), once(server, "connection")]);
              const {{ localPort, remotePort }} = socket;
              for (const remoteAddress of [host, other[host]]) {{
                console.log(holds(process.pid, {{ remoteAddress, localPort, remotePort }}));
              }}
            }}
            process.exit();
        """)
        self.assertEqual(told.split(), ["true", "false"] * 2)

    def other(self, *args):
        """Writes down whatever it hears."""
        words = """if True:
            import socket, sys
            port, heard = int(sys.argv[1]), open(sys.argv[2], "a", buffering=1)
            with socket.create_server(("127.0.0.1", port)) as server:
                print(flush=True)
                while True:
                    one, _ = server.accept()
                    one.settimeout(3)
                    heard.write("somebody came. ")
                    try:
                        heard.write(one.recv(65536).decode())
                    except OSError:
                        pass
                    one.close()
        """
        return self.program(sys.executable, "-c", words, *args)

    def test_a_broken_file_stops_only_what_it_is_about(self):
        for broken in ("{", "null", "[]", "5", '{"files": 5}'):
            self.t3.write("data/projects/broken.json", broken)
            self.assertEqual(self.t3.ask("describe")["accounts"][0]["ready"], {"is": "yes"})
        for broken in ("{", "null", "[]", '{"token": ""}', '{"installation": "here"}'):
            self.t3.write("data/sign-in.json", broken)
            self.assertEqual(self.t3.ask("describe")["accounts"][0]["ready"]["is"], "no")

    def test_a_note_never_keeps_the_rights_of_an_older_file(self):
        note = self.t3.files / "note"
        left = note.with_name("note.new")
        left.write_text("")
        left.chmod(0o644)
        self.node(f'import {{ save }} from "{(PLUGIN / "notes.mjs").as_uri()}"; save("{note}", 1)')
        self.assertEqual((note.read_text(), note.stat().st_mode & 0o777), ("1", 0o600))

    # Which programs end.

    def thread(self):
        """Another run of these tests on this computer looks for its own programs, and ends them all."""
        return f"thread-{uuid.uuid4()}"

    def sleeper(self, *args, **env):
        words = "import time; print(flush=True); time.sleep(60)"
        return self.program(sys.executable, "-c", words, *args, **env)

    def program(self, *words, **env):
        path = {"PATH": os.environ["PATH"]}
        program = subprocess.Popen(words, env={**path, **env}, stdout=subprocess.PIPE)
        self.addCleanup(program.stdout.close)
        self.addCleanup(program.wait)
        self.addCleanup(program.kill)
        program.stdout.readline()
        return program

    def node(self, words, **env):
        return subprocess.run(
            ["node", "--input-type=module", "-e", words], capture_output=True, text=True,
            env={"PATH": os.environ["PATH"], **env}, check=True,
        ).stdout

    def end(self, thread, server=0, **env):
        return json.loads(self.node(
            f'import {{ end }} from "{(PLUGIN / "leftovers.mjs").as_uri()}";'
            f'console.log(JSON.stringify(await end(["{thread}"], {server})))', **env,
        ))

    def test_only_a_real_entry_of_the_environment_makes_a_program_ours(self):
        name = self.thread()
        mark = f"T3CODE_THREAD_ID={name}"
        others = [
            self.sleeper(mark), self.sleeper("", mark, ""), self.sleeper(OTHER=f"a {mark} b"),
            self.sleeper(OTHER=f"a\n{mark}"), self.sleeper(MY_T3CODE_THREAD_ID=name),
            self.sleeper(T3CODE_THREAD_ID=f"{name}-too"), self.sleeper(T3CODE_THREAD_ID=""),
        ]
        ours = [self.sleeper(T3CODE_THREAD_ID=name), self.sleeper("", "x", T3CODE_THREAD_ID=name, A="1")]
        self.assertEqual(self.end(name), [])
        self.assertEqual([one.wait(5) for one in ours], [-9, -9])
        self.assertEqual([one.poll() for one in others], [None] * len(others))

    def test_it_never_ends_itself_what_it_runs_in_or_t3(self):
        name = self.thread()
        server, other = (self.sleeper(T3CODE_THREAD_ID=name) for _ in range(2))
        left = self.end(name, server.pid, T3CODE_THREAD_ID=name)
        self.assertIn(server.pid, [one["pid"] for one in left])
        self.assertTrue(all(one["spared"] for one in left))
        self.assertEqual((len(left), server.poll(), other.wait(5)), (2, None, -9))


if __name__ == "__main__":
    # With names of tests, or -v, it runs them one after another.
    if len(sys.argv) > 1:
        unittest.main()
    sys.exit(side_by_side(unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__]), 4))
