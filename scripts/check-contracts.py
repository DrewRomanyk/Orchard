# Guards rights, room, leaves: what every contract refuses
# /// script
# requires-python = ">=3.11"
# dependencies = ["jsonschema==4.25.1"]
# ///
import importlib
import json
import math
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock

from jsonschema import Draft202012Validator, ValidationError

sys.dont_write_bytecode = True
import bundle_rules  # noqa: E402
import runner_cases  # noqa: E402
import runner_rules  # noqa: E402
from runner_cases import FAKE, RunnerCases  # noqa: E402
from runner_rules import (  # noqa: E402
    ANSWER, EACH_ASKED, LONGEST_LINE, MOST_ACCOUNTS, MOST_ASKED, REQUEST, Contradiction, Talk,
    check_room, read,
)
from runner_tests import side_by_side  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
CONTRACTS = ROOT / "contracts"


# A value of each kind with the given size.
SIZED = {
    "text": lambda size: "\U0001f333" * size,
    "ref": lambda size: "r" * size,
    "texts": lambda size: [f"t {n}" for n in range(size)],
    "refs": lambda size: [f"r{n}" for n in range(size)],
    "options": lambda size: [{"label": f"{n}", "consequence": "c"} for n in range(size)],
    "findings": lambda size: [{"weight": "small", "text": f"{n}", "evidence": "e"} for n in range(size)],
    "answered": lambda size: [{"review": "r", "finding": 1, "became": "repaired", "why": f"{n}"} for n in range(size)],
    "questions": lambda size: [{"kind": "clarification", "goal": "g", "situation": "s", "ask": f"{n}",
                                "blocking": True, "safeDefault": "d"} for n in range(size)],
    "number": lambda size: size,
}

# Each broken runner in contracts/runner/fake, and the case that has to notice.
SAME_PROFILE = "who_signs_in_who_pays_and_where_it_goes_are_looked_at_again_at_the_start"
ROOM = "a_room_holds_only_what_it_may_and_stays_the_one_that_was_confirmed"
LIST = "what_it_lists_can_be_asked_for_and_the_list_starts_nothing"
GOES_ON = "a_product_that_goes_on_by_itself_is_still_one_run_and_one_agent"
CAUGHT = {
    "Accepts": "what_it_cannot_promise_is_refused_before_the_start",
    "Trusts_who_pays": "what_it_cannot_promise_is_refused_before_the_start",
    "Lists_what_it_refuses": LIST,
    "Lists_for_anybody": LIST,
    "Eager": "one_run_is_prepared_for_one_thing_and_starts_nothing",
    "Prepares_anew": "one_run_starts_once_whatever_is_repeated",
    "Starts_twice": "one_run_starts_once_whatever_is_repeated",
    "Says_all_the_right_words": "one_run_starts_once_whatever_is_repeated",
    "Rechecks_nothing": SAME_PROFILE,
    "Same_name_elsewhere": SAME_PROFILE,
    "Trusts_any_notes": "notes_that_do_not_fit_lead_nowhere",
    "No_notes_is_nothing": "notes_that_do_not_fit_lead_nowhere",
    "Shares_the_tools": "only_this_agent_gets_the_tools_and_nobody_the_token",
    "Shows_the_token": "only_this_agent_gets_the_tools_and_nobody_the_token",
    "Stops_only_now": "a_start_that_comes_late_cannot_follow_a_stop",
    "Holds_while_it_waits": "a_stop_gets_past_a_look_that_waits",
    "Prepares_what_is_closed": "it_may_die_before_and_after_every_effect",
    "Notes_too_late": "it_may_die_before_and_after_every_effect",
    "Forgets_what_got_away": "it_may_die_before_and_after_every_effect",
    "Always_done": "what_is_left_is_told_until_it_is_gone",
    "Always_detached": "what_is_left_is_told_until_it_is_gone",
    "Away_is_over": "lost_contact_is_not_the_end",
    "Hides_gaps": "every_line_arrives_or_the_gap_is_told",
    "Drops_what_was_sent": "every_line_arrives_or_the_gap_is_told",
    "Forgets_before_it_was_stored": "every_line_arrives_or_the_gap_is_told",
    "Zero_is_unknown": "what_nobody_reported_is_unknown_and_not_zero",
    "Asked_is_answered": "what_nobody_reported_is_unknown_and_not_zero",
    "Never_heard_of_people": "words_of_a_person_are_never_denied",
    "Takes_orchard_for_somebody": "what_orchard_sends_is_never_a_person",
    "Idle_is_over": "waiting_is_not_the_end_and_a_yes_counts_for_what_was_shown",
    "Takes_any_yes": "waiting_is_not_the_end_and_a_yes_counts_for_what_was_shown",
    "Calls_it_a_question": "waiting_is_not_the_end_and_a_yes_counts_for_what_was_shown",
    "Allows_the_first": "a_yes_to_one_of_two_allows_that_one_and_only_once",
    "Answers_whatever_is_open": "an_answer_belongs_to_the_question_that_was_shown_and_counts_once",
    "Just_says_it": "a_hint_answers_no_question",
    "Hangs": "each_end_says_how",
    "Shows_its_sign_in": "nobody_sees_what_it_signs_in_with",
    "Prints_its_sign_in": "nobody_sees_what_it_signs_in_with",
    "Starts_without_a_sign_in": "signed_out_nothing_starts",
    "Never_says_that_it_goes_on": GOES_ON,
    "Goes_on_in_silence": GOES_ON,
    "Has_said_it_before": GOES_ON,
    "Helps_it_go_on": GOES_ON,
    "Over_but_open": "what_is_over_never_goes_on",
    "Thinks_it_was_stopped": "a_stop_ends_what_went_on_while_nobody_could_reach_it",
    "Keeps_its_notes_in_its_head": "one_run_starts_once_whatever_is_repeated",
    "Says_more_than_its_answer": "each_end_says_how",
    "Fails_after_its_answer": "each_end_says_how",
    "Goes_without_its_room": "an_orchard_that_has_no_rooms_starts_nothing",
    "Does_not_wait_for_its_room": "a_go_waits_until_its_room_is_ready",
}
# Each of these is wrong in one thing only, and has to be caught for just that.
ROOMS = {
    "Room_with_the_home_folder": "It is the home folder, or that is in it",
    "Room_around_the_home_folder": "It is the home folder, or that is in it",
    "Room_with_its_own_sign_in": "It reaches into a folder of Orchard or of another plugin",
    "Room_with_another_plugin": "It reaches into a folder of Orchard or of another plugin",
    "Room_with_a_service": "It reaches into the running system",
    "Room_through_a_link": "It goes through a link",
    "Room_with_a_file_to_write": "This is no room",
    "Room_with_one_more_server": "The owner confirmed another room",
}
# One mistake, and each order in which it does harm.
IN_EACH_ORDER = {
    "Lets_calls_overlap": [
        "a_slow_prepare_replaces_no_newer_one", "a_slow_go_starts_no_second_agent",
        "a_slow_stop_forgets_nothing_that_a_newer_one_found",
    ],
    "Takes_its_notes_for_the_product": [
        "a_stop_that_never_arrived_makes_nothing_over",
        "a_stop_that_never_arrived_does_not_hold_back_a_late_start",
        "a_death_on_the_way_to_over_makes_nothing_over",
    ],
}


def load(contract, filename):
    return json.loads((CONTRACTS / contract / filename).read_text(encoding="utf-8"))


def validator(contract, filename="input.schema.json"):
    schema = load(contract, filename)
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


class ContractTests(unittest.TestCase):
    def test_help_examples(self):
        help_input = validator("request-help")
        for filename in ("decision.json", "failure.json"):
            with self.subTest(filename=filename):
                help_input.validate(load("request-help", filename))

    def test_help_content_cannot_supply_actions_or_loose_links(self):
        help_input = validator("request-help")
        decision = load("request-help", "decision.json")
        for field, value in [
            ("designRef", {"revision": "r7"}),
            ("designRef", {"artifactRef": "https://example.org", "revision": "r7"}),
            ("textFormat", "html"),
            ("presentation", {**decision["presentation"], "action": "approve"}),
            ("approved", True),
            ("recipient", "self"),
        ]:
            with self.subTest(field=field, value=value):
                self.assertFalse(help_input.is_valid({**decision, field: value}))

    def test_help_requires_subject_for_design_even_outside_decisions(self):
        failure = load("request-help", "failure.json")
        design = load("request-help", "decision.json")["designRef"]
        self.assertFalse(validator("request-help").is_valid({**failure, "designRef": design}))

    def test_decision_requires_revision_default_and_alternatives(self):
        schema = validator("request-help")
        decision = load("request-help", "decision.json")
        del decision["designRef"]
        schema.validate(decision)
        for key in ("subjectRevision", "recommendation", "safeDefault", "options"):
            with self.subTest(missing=key):
                self.assertFalse(schema.is_valid({k: v for k, v in decision.items() if k != key}))
        for options in (decision["options"][:1], [decision["options"][0]] * 2):
            with self.subTest(options=options):
                self.assertFalse(schema.is_valid({**decision, "options": options}))

    def test_further_questions_follow_the_same_rules(self):
        """The Host's own checker has the same cases."""
        schema = validator("request-help")
        decision, failure = load("request-help", "decision.json"), load("request-help", "failure.json")
        more = {k: v for k, v in decision.items() if k not in ("textFormat", "presentation")}
        both = {**failure, "moreQuestions": [more, failure]}
        schema.validate(both)
        for refused in (decision, both, *({k: v for k, v in more.items() if k != missing}
                        for missing in ("subjectRevision", "recommendation", "options", "goal"))):
            with self.subTest(refused=refused):
                self.assertFalse(schema.is_valid({**decision, "moreQuestions": [refused]}))

    def test_permission_requires_both_revision_and_scope(self):
        schema = validator("request-help")
        request = dict(load("request-help", "failure.json"), kind="permission")
        scope = {"requestedScope": "Run the local test fixture"}
        revision = {"subjectRevision": "fixture-v3"}
        schema.validate({**request, **scope, **revision})
        self.assertFalse(schema.is_valid({**request, **scope}))
        self.assertFalse(schema.is_valid({**request, **revision}))

    def test_feedback_observations(self):
        feedback = validator("submit-feedback")
        report = load("submit-feedback", "example.json")
        feedback.validate(report)
        for field, value in [
            ("impact", " "),
            ("evidenceRefs", ["a", "a"]),
            ("actor", "owner"),
            ("priority", "urgent"),
            ("blocking", True),
            ("publish", True),
        ]:
            with self.subTest(field=field):
                self.assertFalse(feedback.is_valid({**report, field: value}))

    def test_waits(self):
        plan = validator("waits", "plan.schema.json")
        example = load("waits", "example.json")
        plan.validate(example)
        self.assert_refused("waits", {None: (plan, example)})
        self.assert_strict(plan, example, optional=())
        plan.validate({**example, "flag": "new-charts"})
        self.assert_longest(plan, example, "waits", 20, lambda n: [{"on": f"t{i}", "why": "w"} for i in range(n)])
        self.assert_longest(plan, example, "waits", 300, lambda n: [{"on": "t1", "why": "w" * n}])
        for field in ("taskId", "flag"):
            self.assert_longest(plan, example, field, 128, SIZED["ref"])
        named = {"on": "t1", "step": "phase", "why": "w"}
        self.assert_longest(plan, example, "waits", 80, lambda n: [{**named, "phase": "p" * n}])

    def test_proposal(self):
        tasks = validator("proposal", "tasks.schema.json")
        example = load("proposal", "example.json")
        tasks.validate(example)
        self.assert_refused("proposal", {None: (tasks, example)})
        self.assert_strict(tasks, example, optional=())
        ready, draft = example["tasks"]
        one = lambda **change: tasks.is_valid({**example, "tasks": [{**ready, **change}]})
        self.assertTrue(one(initiative="exports", flag="team/new-export"))
        for flag in (None, "", "new export"):
            self.assertFalse(one(flag=flag))
        self.assertFalse(tasks.is_valid({**example, "tasks": [{**draft, "starts": ready["starts"]}]}))
        self.assertFalse(one(waits=[{"why": "For nothing"}]))
        self.assertFalse(one(waits=[{"on": "t1", "onNew": "button", "why": "For two"}]))
        self.assertTrue(one(waits=[{"on": "t1", "step": "phase", "phase": "Review", "why": "w"}]))
        self.assertFalse(one(waits=[{"on": "t1", "step": "phase", "why": "w"}]))
        self.assertFalse(one(startsItself=True))
        self.assert_longest(tasks, example, "why", 300, SIZED["text"])
        self.assert_longest(tasks, example, "tasks", 20, lambda n: [{**ready, "key": f"k{i}"} for i in range(n)])
        for field, most in (("title", 200), ("outcome", 1200)):
            self.assert_longest(tasks, example, "tasks", most, lambda n: [{**ready, field: "x" * n}])
        text = lambda n: [{**ready, "design": {"text": "x" * n, "accept": True}}]
        self.assert_longest(tasks, example, "tasks", 20000, text)

    def test_the_cases_about_waits_use_the_words_of_the_plan(self):
        """The rules in Rust answer these cases. Here a wait in them has to be a valid one."""
        schema = load("waits", "plan.schema.json")
        plan = Draft202012Validator(schema)
        points = schema["properties"]["waits"]["items"]["properties"]["until"]["enum"]
        cases = load("waits", "cases.json")
        lists = [case["waits"] for case in cases["waiting"]]
        lists += [case[when] for case in cases["changes"] for when in ("now", "next")]
        lists += [waits for about in ("circles", "news") for case in cases[about] for waits in case["waits"].values()]
        for waits in lists:
            waits = [{"why": "A case", **{k: v for k, v in wait.items() if k != "byOwner"}} for wait in waits]
            with self.subTest(waits=waits):
                plan.validate({"taskId": "t1", "version": 0, "flag": None, "waits": waits})
                self.assertLessEqual({wait["on"] for wait in waits}, set(cases["titles"]))
        for case in cases["said"] + cases["taps"] + cases["numbers"]:
            said = case["words"] + ([case["says"]] if "says" in case else [])
            named = {word["point"] for word in said} | set(case.get("reads", {})) | set(case.get("sets", []))
            with self.subTest(case=case["name"]):
                self.assertLessEqual(named | {case.get("point", "done")}, set(points))
        for case in cases["news"]:
            said = [word for event in case["events"] for words in event.get("words", {}).values() for word in words]
            with self.subTest(case=case["name"]):
                self.assertLessEqual({word["point"] for word in said} | set(case["announced"].values()), set(points))
                stages = {stage for event in case["events"] for stage in event.get("stage", {}).values()}
                self.assertLessEqual(stages, {case["stage"] for case in cases["said"]})
        for case in cases["waiting"]:
            with self.subTest(case=case["name"]):
                self.assertLessEqual({point for reads in case["reads"].values() for point in reads}, set(points))
        self.assert_names_are_distinct(cases)

    def test_initiatives(self):
        examples = {
            name: (validator("initiative", schema), load("initiative", name))
            for name, schema in [
                ("plan.json", "plan.schema.json"),
                ("comparison.json", "comparison.schema.json"),
            ]
        }
        for name, (schema, example) in examples.items():
            with self.subTest(name=name):
                schema.validate(example)
                self.assert_strict(schema, example, optional=("wantedBy",))
        self.assert_refused("initiative", examples)
        plan, comparison = examples["plan.json"], examples["comparison.json"]
        for reached in ("no", "unsure"):
            comparison[0].validate({**comparison[1], "reached": reached})
        comparison[0].validate({**comparison[1], "missing": []})
        self.assert_longest(*plan, "name", 80, SIZED["text"])
        self.assert_longest(*plan, "goal", 1200, SIZED["text"])
        self.assert_longest(*comparison, "says", 1200, SIZED["text"])
        self.assert_longest(*comparison, "initiativeId", 128, SIZED["ref"])
        self.assert_longest(*comparison, "results", 200, SIZED["refs"])
        self.assert_longest(*comparison, "missing", 20, SIZED["texts"])
        self.assert_names_are_distinct(load("initiative", "cases.json"))

    def assert_strict(self, schema, example, optional):
        """No field can be left out or hold something of another kind."""
        self.assertFalse(schema.is_valid([]))
        for field in example:
            with self.subTest(field=field):
                left_out = {k: v for k, v in example.items() if k != field}
                self.assertEqual(schema.is_valid(left_out), field in optional)
                self.assertFalse(schema.is_valid({**example, field: 1.5}))

    def assert_longest(self, schema, example, field, most, sized):
        for size, valid in [(most, True), (most + 1, False)]:
            with self.subTest(field=field, size=size):
                self.assertEqual(schema.is_valid({**example, field: sized(size)}), valid)

    def assert_names_are_distinct(self, cases):
        for about, listed in cases.items():
            names = [case["name"] for case in listed if isinstance(case, dict)]
            with self.subTest(about=about):
                self.assertEqual(len(names), len(set(names)))

    def test_worker_tools_are_valid_and_strict(self):
        schemas = sorted((CONTRACTS / "worker-tools").glob("*.schema.json"))
        self.assertTrue(schemas)
        for path in schemas:
            with self.subTest(path=path.name):
                schema = json.loads(path.read_text(encoding="utf-8"))
                Draft202012Validator.check_schema(schema)
                self.assertFalse(schema["additionalProperties"])
                # Only a tool that reads can be called with nothing, and then it gives the first part.
                takes_nothing = path.name == "read_part.schema.json"
                self.assertEqual(Draft202012Validator(schema).is_valid({}), takes_nothing)

    def test_the_limits_of_worker_tools(self):
        """The Host's own checker reads the same list."""
        shared = load("worker-tools", "limits.json")
        for limit in shared["limits"]:
            schema = json.loads((CONTRACTS / limit["schema"]).read_text(encoding="utf-8"))
            tool = Draft202012Validator(schema)
            sizes = [(limit["most"], True), (limit["most"] + 1, False)]
            if "least" in limit:
                sizes += [(limit["least"], True), (limit["least"] - 1, False)]
            for size, valid in sizes:
                with self.subTest(**limit, size=size):
                    call = json.loads(json.dumps(shared["examples"][limit["schema"]]))
                    *outer, name = limit["field"].split(".")
                    place = call
                    for step in outer:
                        place = place[step]
                    place[name] = SIZED[limit["kind"]](size)
                    self.assertEqual(tool.is_valid(call), valid)

    def assert_refused(self, contract, examples):
        """Every listed change to a valid example makes it invalid. The loader reads the same list, and
        only it can refuse one with `content`, such as a name that has to be somewhere else too."""
        for case in load(contract, "refused.json"):
            schema, example = examples[case.get("file")]
            with self.subTest(contract=contract, why=case["why"]):
                valid = schema.is_valid({**example, **case["change"]})
                self.assertEqual(valid, case.get("content", False))

    def test_packs(self):
        pack = validator("pack", "pack.schema.json")
        workflow = validator("pack", "workflow.schema.json")
        for path in [CONTRACTS / "pack/example/pack.json", *ROOT.glob("packs/*/pack.json")]:
            with self.subTest(path=path):
                pack.validate(json.loads(path.read_text(encoding="utf-8")))
                for recipe in path.parent.glob("workflows/*/workflow.json"):
                    workflow.validate(json.loads(recipe.read_text(encoding="utf-8")))
        recipe = "example/workflows/describe-a-release/workflow.json"
        self.assert_refused("pack", {
            "pack.json": (pack, load("pack", "example/pack.json")),
            "workflow.json": (workflow, load("pack", recipe)),
        })

    def test_last_question(self):
        answer = validator("artifact", "answer.schema.json")
        permission = validator("artifact", "permission.schema.json")
        answer.validate({"mayI": True})
        permission.validate({"yes": True})
        permission.validate({"no": "The project is paused."})
        for bad in [{}, {"yes": False}, {"yes": True, "no": "Wait"}, {"no": ""}]:
            self.assertFalse(permission.is_valid(bad))
        for bad in [{"mayI": False}, {"mayI": True, "done": True}]:
            self.assertFalse(answer.is_valid(bad))

    def test_kinds_of_artifacts(self):
        kind = validator("artifact", "kind.schema.json")
        question = validator("artifact", "question.schema.json")
        answer = validator("artifact", "answer.schema.json")
        case = validator("artifact", "case.schema.json")
        for path in [CONTRACTS / "artifact/example/kind.json", *ROOT.glob("kinds/*/kind.json")]:
            with self.subTest(kind=path.parent.name):
                kind.validate(json.loads(path.read_text(encoding="utf-8")))
                for recorded in sorted(path.parent.glob("cases/*.json")):
                    said = json.loads(recorded.read_text(encoding="utf-8"))
                    case.validate(said)
                    for step in said["steps"]:
                        question.validate({"format": 1, **step["ask"]})
                        for line in step["answers"]:
                            answer.validate(line)
        news = load("artifact", "example/cases/news.json")["steps"][0]["answers"][0]
        did = load("artifact", "example/cases/act.json")["steps"][0]["answers"][0]
        # A reading alone has the schema of a line that holds it.
        reading = Draft202012Validator({
            **answer.schema, "oneOf": [answer.schema["oneOf"][3]["properties"]["reading"]],
        })
        self.assert_refused("artifact", {
            "kind.json": (kind, load("artifact", "example/kind.json")),
            "reading": (reading, news["reading"]),
            "did": (answer, did),
            "panel": (validator("artifact", "panel.schema.json"), {
                "jsonrpc": "2.0", "id": 1, "method": "orchard/suggest",
                "params": {"action": "set_percent", "input": {"percent": 25}},
            }),
        })

    def test_what_a_panel_hears_of_the_actions(self):
        schema = load("artifact", "panel.schema.json")
        heard = Draft202012Validator({"$defs": schema["$defs"], "$ref": "#/$defs/actions"})
        text = (CONTRACTS / "artifact/README.md").read_text(encoding="utf-8")
        example = json.loads(text.split("\nThe artifact:\n\n```json\n")[1].split("```")[0])
        heard.validate(example["actions"])
        # Who may trigger one is nothing for a panel.
        for no in [{"merge": {"input": {}, "who": "owner"}}, {"merge": {"input": {"a": {}}}}, {"merge": {}}]:
            self.assertFalse(heard.is_valid(no))

    def test_what_is_different_for_an_owner(self):
        """Whether a text fits its kind only Orchard can say, and crates/packs reads the same list."""
        override = validator("artifact", "override.schema.json")
        for name in ["acme", "jira-acme", "ticket"]:
            with self.subTest(override=name):
                override.validate(load("artifact", f"overrides/{name}.json"))
        override.validate(json.loads((ROOT / "crates/host/demo/overrides/pull-request.json").read_text(encoding="utf-8")))
        kind = json.loads((ROOT / "journeys/ticket/kind.json").read_text(encoding="utf-8"))
        validator("artifact", "kind.schema.json").validate(kind)
        whole = {"format": 1, "kind": "orchard/pull-request", "defaults": {"actions": {"close": {"hide": True}}}}
        for case in load("artifact", "overrides/refused.json"):
            with self.subTest(why=case["why"]):
                changed = {**whole, **case["change"]}
                self.assertEqual(override.is_valid(changed), case.get("onlyOrchard", False))

    def test_extensions(self):
        extension = validator("extension", "extension.schema.json")
        report = validator("extension", "report.schema.json")
        for path in [
            CONTRACTS / "extension/example/extension.json",
            *ROOT.glob("extensions/*/extension.json"),
        ]:
            with self.subTest(path=path):
                extension.validate(json.loads(path.read_text(encoding="utf-8")))
        validator("extension", "request.schema.json").validate(
            load("extension", "example/request.json")
        )
        report.validate({"done": True})
        report.validate(load("extension", "example/report.json"))
        self.assert_refused("extension", {
            "extension.json": (extension, load("extension", "example/extension.json")),
            "report": (report, load("extension", "example/report.json")),
        })

    def test_runner_plugins(self):
        plugin, example = validator("runner", "plugin.schema.json"), load("runner", "fake/runner.json")
        plugin.validate(example)
        self.assert_strict(plugin, example, optional=())
        for case in load("runner", "refused-plugins.json"):
            with self.subTest(why=case["why"]), self.assertRaises((Contradiction, ValidationError)):
                plugin.validate(read(json.dumps({**example, **case["change"]}).encode()))

    def test_the_example_bundle_fits(self):
        """How its files fit each other is checked by the program, in crates/packs."""
        example = CONTRACTS / "bundle/example"
        for path, schema in {
            "bundle.json": bundle_rules.BUNDLE,
            "kinds/incident.json": bundle_rules.KIND,
            "connectors/incident-desk/connector.json": bundle_rules.CONNECTOR,
            "extensions/runbook-check/extension.json": validator("extension", "extension.schema.json"),
            "packs/example-tools-incidents/pack.json": validator("pack", "pack.schema.json"),
            "packs/example-tools-incidents/workflows/look-back/workflow.json": validator("pack", "workflow.schema.json"),
        }.items():
            with self.subTest(path=path):
                schema.validate(json.loads((example / path).read_text(encoding="utf-8")))
        for path in ROOT.glob("packs/*/pack.json"):
            with self.subTest(path=path):
                # A bundle has two words, so neither can ever take the name of the other.
                self.assertNotIn("-", json.loads(path.read_text(encoding="utf-8"))["name"])

    def kinds_of_the_example(self):
        kind = json.loads((CONTRACTS / "bundle/example/kinds/incident.json").read_text(encoding="utf-8"))
        return {"example-tools/incident": kind}

    def test_the_programs_of_the_example_bundle_run(self):
        example = CONTRACTS / "bundle/example"
        desk = example / "connectors/incident-desk"
        request = json.loads((desk / "request.json").read_text(encoding="utf-8"))
        bundle_rules.READ.validate(request)
        lines = self.run_program(desk, request, example)
        self.assertEqual(lines, json.loads((desk / "seen.json").read_text(encoding="utf-8")))
        bundle_rules.check_seen(request, lines, self.kinds_of_the_example())

        services = {"format": 1, "revision": "f00", "items": [{"name": n, "input": None} for n in ("shop", "mail")]}
        validator("extension", "request.schema.json").validate(services)
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / "shop").mkdir()
            (Path(folder) / "shop/RUNBOOK.md").write_text("Look here first.")
            lines = self.run_program(example / "extensions/runbook-check", services, folder)
        for line in lines:
            validator("extension", "report.schema.json").validate(line)
        self.assertEqual([line.get("value") for line in lines], ["pass", "fail", None])

    def run_program(self, folder, request, where):
        done = subprocess.run(
            ["node", str(folder / "main.mjs")], cwd=where, input=json.dumps(request),
            capture_output=True, text=True, timeout=20, check=True,
        )
        return [json.loads(line) for line in done.stdout.splitlines()]

    def test_bundle_refusals(self):
        """Each schema refuses what it can see. The rest says that it needs a rule."""
        example = CONTRACTS / "bundle/example"
        desk = example / "connectors/incident-desk"
        paths = {
            "bundle.json": (example / "bundle.json", bundle_rules.BUNDLE),
            "kind": (example / "kinds/incident.json", bundle_rules.KIND),
            "connector.json": (desk / "connector.json", bundle_rules.CONNECTOR),
        }
        request = json.loads((desk / "request.json").read_text(encoding="utf-8"))
        lines = json.loads((desk / "seen.json").read_text(encoding="utf-8"))
        kinds = self.kinds_of_the_example()
        for case in load("bundle", "refused.json"):
            with self.subTest(why=case["why"]):
                if case["file"] == "seen":
                    changed, schema = {**lines[0], **case["change"]}, bundle_rules.SEEN
                    with self.assertRaises(bundle_rules.Misfit):
                        bundle_rules.check_seen(request, [changed, *lines[1:]], kinds)
                else:
                    # The program refuses the whole bundle for it, also where only a rule can.
                    path, schema = paths[case["file"]]
                    changed = {**json.loads(path.read_text(encoding="utf-8")), **case["change"]}
                self.assertEqual(schema.is_valid(changed), case.get("rule", False), "only a rule can refuse it")

    def test_the_values_of_a_kind(self):
        for of, good, bad in [
            ("text", ["a", "a" * 500], ["", " a", "a" * 501, 1]),
            ("markdown", ["a\n\n\tb", "a" * 20_000], ["", "\n", "a" * 20_001, "a\u200b"]),
            ("number", [0, -1.5], [float("nan"), float("inf"), "1"]),
            ("link", ["https://a.test", "https://a.test:80/b?c=d#e"], ["https://", "https://a.test/b c"]),
            ("image", [{"file": "a.png", "says": "A"}], [
                {"file": "a.svg", "says": "A"}, {"file": "../a.png", "says": "A"}, {"file": "a.png"},
                {"file": "a.png", "says": ""}, "a.png",
            ]),
        ]:
            for value in good:
                bundle_rules.check_value({"id": "x", "type": of}, value)
            for value in bad:
                with self.subTest(type=of, value=str(value)[:40]), self.assertRaises(bundle_rules.Misfit):
                    bundle_rules.check_value({"id": "x", "type": of}, value)

    def test_a_token_with_quotes_is_noticed_too(self):
        example = CONTRACTS / "bundle/example"
        desk = example / "connectors/incident-desk"
        lines = json.loads((desk / "seen.json").read_text(encoding="utf-8"))
        kinds = self.kinds_of_the_example()
        request = json.loads((desk / "request.json").read_text(encoding="utf-8"))
        request["token"] = token = 'made"up\\token'
        bundle_rules.READ.validate(request)
        bundle_rules.check_seen(request, lines, kinds)
        for fields in ({"summary": f"It is {token}."}, {"timeline": [{"what": token}]}):
            with self.assertRaisesRegex(bundle_rules.Misfit, "token"):
                bundle_rules.check_seen(request, [{**lines[0], "fields": fields}, *lines[1:]], kinds)

    def test_what_a_connector_leaves_out(self):
        example = CONTRACTS / "bundle/example"
        desk = example / "connectors/incident-desk"
        request = json.loads((desk / "request.json").read_text(encoding="utf-8"))
        lines = json.loads((desk / "seen.json").read_text(encoding="utf-8"))
        kinds = self.kinds_of_the_example()
        for name, some in {
            "one item": [*lines[1:]], "done": lines[:-1], "all": [], "nothing, but one twice": [lines[0], *lines],
            "nothing, but goes on after done": [*lines, lines[0]],
            "done, with a line too many instead": [*lines[:-1], lines[0]],
        }.items():
            with self.subTest(left_out=name), self.assertRaises(bundle_rules.Misfit):
                bundle_rules.check_seen(request, some, kinds)
        # Every single field may be missing. The page then says that it is unknown.
        bundle_rules.check_seen(request, [{**lines[0], "fields": {}}, *lines[1:]], kinds)

    def test_reading_and_acting_are_two_rights(self):
        connector = json.loads(
            (CONTRACTS / "bundle/example/connectors/incident-desk/connector.json").read_text(encoding="utf-8")
        )
        flags = {"kind": "feature_flag", "links": ["https://flags.example.test/"]}
        both = {"read": ["desk-login", "token", "team/read"], "act": ["desk-login", "token", "team/act"]}
        acts = {**connector, "reads": [flags], "acts": ["set_exposure"], "token": both}
        bundle_rules.CONNECTOR.validate(acts)
        self.assertFalse(bundle_rules.CONNECTOR.is_valid({**acts, "acts": []}))

    def test_runner_examples(self):
        """What is said fits the schemas, the rules and what was said before."""
        files = [
            path.name for path in (CONTRACTS / "runner").glob("*.json")
            if "schema" not in path.name and "refused" not in path.name
        ]
        self.assertGreaterEqual(len(files), 4)
        for filename in files:
            with self.subTest(filename=filename):
                # Calls can overlap, so each request keeps the moment at which it was sent.
                talk, asked = Talk(), {}
                for step in load("runner", filename)["steps"]:
                    if "orchard" in step:
                        request = read(json.dumps(step["orchard"]).encode())
                        REQUEST.validate(request)
                        self.assertNotIn(request["call"], asked)
                        asked[request["call"]] = request, talk.now()
                    elif "runner" in step:
                        answer = read(json.dumps(step["runner"]).encode())
                        request, sent = asked.pop(answer["call"])
                        talk.exchange(request, answer, sent)
                    elif "lost" in step:
                        asked.popitem()
                    else:
                        self.assertTrue(step["then"])
                self.assertFalse(asked)

    def said(self, call, changes):
        """The first exchange of this call in the example, with some of it changed."""
        lines = [
            step.get("orchard") or step["runner"] for step in load("runner", "example.json")["steps"]
            if step.keys() & {"orchard", "runner"}
        ]
        request, answer = next(p for p in zip(lines[::2], lines[1::2]) if p[0]["call"] == call)
        return request | changes.get("request", {}), answer | changes.get("answer", {})

    def test_runner_refusals(self):
        """One changed line is enough to see that it is wrong, by a schema or by a rule."""
        for case in load("runner", "refused.json"):
            (side,) = {"request", "answer"} & case.keys()
            request, answer = self.said(case[side], {side: case["change"]})
            with self.subTest(why=case["why"]):
                fits = REQUEST.is_valid(request) and ANSWER.is_valid(answer)
                self.assertEqual(fits, case.get("rule", False), "only a rule can refuse it")
                if fits:
                    with self.assertRaises(Contradiction):
                        Talk().exchange(request, answer)

    def without(self, rule):
        """The rules as they would be without this one."""
        ensure = runner_rules.ensure
        return mock.patch.object(
            runner_rules, "ensure", lambda fits, why: ensure(fits or why == rule, why),
        )

    def test_runner_rooms(self):
        """Each change alone is refused, for its own reason and for no other."""
        rooms = load("runner", "refused-rooms.json")
        room, where = rooms["room"], (rooms["home"], rooms["closed"])
        ANSWER.validate(room)
        check_room(room, *where, confirmed=room)
        check_room(room | rooms["same"], *where, confirmed=room)
        shape = ANSWER.evolve(schema=ANSWER.schema["$defs"]["room"])
        for case in rooms["refused"]:
            with self.subTest(why=case["why"]):
                changed, because = room | case["change"], case.get("because")
                self.assertEqual(ANSWER.is_valid(changed), bool(because))
                if not because:
                    self.assertEqual(len(list(shape.iter_errors(changed))), 1)
                    continue
                with self.assertRaisesRegex(Contradiction, because):
                    check_room(changed, *where)
                with self.without(because):
                    check_room(changed, *where)
        self.assertEqual(rooms["changed"].keys(), room.keys() - {"call", "is"})
        for key, value in rooms["changed"].items():
            with self.subTest(changed=key):
                check_room(room | {key: value}, *where)
                with self.assertRaises(Contradiction):
                    check_room(room | {key: value}, *where, confirmed=room)

    def test_a_broken_room_is_caught_for_its_own_reason(self):
        for name, because in ROOMS.items():
            with self.subTest(broken=name):
                ((*_, result),) = self.play([(["broken.py", name], ROOM)])
                ((_, why),) = result.failures
                self.assertIn(because, why.strip().splitlines()[-1])
                if because == "This is no room":
                    continue  # The schema has only one error for it, as above.
                with self.without(because):
                    ((*_, result),) = self.play([(["broken.py", name], ROOM)])
                self.assertEqual((result.failures, result.errors, result.skipped), ([], [], []))

    def test_runner_stories(self):
        """Each line fits by itself, and the last one does not fit what was said before."""
        for story in load("runner", "refused-stories.json"):
            with self.subTest(why=story["why"]):
                talk = Talk()
                *before, last = [self.said(step["call"], step) for step in story["steps"]]
                for exchange in before:
                    talk.exchange(*exchange)
                with self.assertRaises(Contradiction):
                    talk.exchange(*last)

                # Nobody can hold something against an answer that was not known when it was asked.
                talk = Talk()
                for exchange in before:
                    talk.exchange(*exchange)
                try:
                    talk.exchange(*last, sent=0)
                    older = "fits"
                except Contradiction:
                    older = "refused"
                self.assertEqual(older, story["older"])

    def test_runner_lines_that_languages_read_differently(self):
        for case in load("runner", "refused-lines.json"):
            (side,) = {"request", "answer"} & case.keys()
            with self.subTest(why=case["why"]):
                try:
                    line = read(case[side].encode("utf-8", "surrogatepass"))
                except Contradiction:
                    continue
                self.assertFalse({"request": REQUEST, "answer": ANSWER}[side].is_valid(line))
        for number in (b"NaN", b"Infinity", b"-Infinity"):
            with self.subTest(number=number), self.assertRaises(Contradiction):
                read(b'{"wait": %s}' % number)
        line = b'{"call": "stop", "left": "nothing"}'
        self.assertTrue(ANSWER.is_valid(read(line.ljust(LONGEST_LINE))))
        with self.assertRaises(Contradiction):
            read(line.ljust(LONGEST_LINE + 1))

    def test_what_one_run_asks_is_not_endless(self):
        """Forgetting an old ID would make it usable again, so there is an end instead."""
        def ask(talk, number, size):
            wish = {"id": f"{number:03}", "for": "permission", "text": "x" * size}
            talk.exchange(*self.said("look", {"answer": {
                "lines": [], "state": {"is": "waiting", "turn": None, "on": [wish]},
            }}))

        each = 4000 + 3 + EACH_ASKED
        full, rest = divmod(MOST_ASKED, each)
        for more, fits in ((0, True), (1, False)):
            talk = Talk()
            for number in range(full):
                ask(talk, number, 4000)
            ask(talk, 0, 4000)  # The same one again costs nothing.
            if fits:
                ask(talk, 999, rest - 3 - EACH_ASKED + more)
            else:
                with self.assertRaises(Contradiction):
                    ask(talk, 999, rest - 3 - EACH_ASKED + more)

    def test_a_runner_has_only_so_many_accounts(self):
        talk, (request, answer) = Talk(), self.said("describe", {})
        for number in range(MOST_ACCOUNTS):
            talk.describe([answer["accounts"][0] | {"id": f"account-{number}"}])
        talk.exchange(request, answer | {"accounts": [answer["accounts"][0] | {"id": "account-0"}]})
        with self.assertRaises(Contradiction):
            talk.exchange(request, answer)

    def play(self, pairs):
        """Runs one case with one version of the fake runner each, a few at the same time. All but one answer some
        time, and only the answer says something about them. A limit would say how slow the computer is."""
        fake = runner_cases.load(FAKE)

        def one(pair):
            program, case = pair
            silence = 3 if "Hangs" in program else math.inf
            bench = type("Changed", (fake,), {"program": program, "patience": 3, "silence": silence})
            result = unittest.TestResult()
            type("Case", (RunnerCases,), {"bench": bench})(f"test_{case}").run(result)
            return *pair, result

        with ThreadPoolExecutor(4) as pool:
            return list(pool.map(one, pairs))

    def test_a_runner_that_breaks_a_rule_is_caught(self):
        """Without this, a case that can never fail would look like a proof."""
        runner_cases.load(FAKE)
        broken = set(importlib.import_module("broken").BROKEN)
        pairs = [*CAUGHT.items(), *((name, case) for name, cases in IN_EACH_ORDER.items() for case in cases)]
        self.assertEqual({name for name, _ in pairs} | ROOMS.keys(), broken, "each needs a case")
        for (_, name), case, result in self.play([(["broken.py", n], c) for n, c in pairs]):
            with self.subTest(broken=name, case=case):
                self.assertEqual((bool(result.failures), result.errors, result.skipped), (True, [], []))
                is_silent = any("does not answer" in why for _, why in result.failures)
                self.assertEqual(is_silent, name == "Hangs", "Only silence shows that one hangs, and nothing else")

    def test_an_honest_runner_with_a_limit_or_a_room_passes(self):
        cases = [c.removeprefix("test_") for c in unittest.TestLoader().getTestCaseNames(RunnerCases)]
        pairs = [(["limited.py"], case) for case in cases if "room" not in case]
        pairs += [(["roomy.py"], case) for case in cases]
        for _, case, result in self.play(pairs):
            with self.subTest(case=case):
                self.assertEqual((result.failures, result.errors, result.skipped), ([], [], []))


if __name__ == "__main__":
    if sys.argv[1:] == ["RunnerCases"] and (at_once := runner_cases.load(RunnerCases.bench).at_once) > 1:
        sys.exit(side_by_side(unittest.defaultTestLoader.loadTestsFromTestCase(RunnerCases), at_once))
    # With names of tests, or -v, unittest itself plays them.
    if len(sys.argv) > 1:
        unittest.main()
    sys.exit(side_by_side(unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__]), 1))
