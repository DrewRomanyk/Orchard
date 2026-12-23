# /// script
# requires-python = ">=3.11"
# dependencies = ["jsonschema==4.25.1"]
# ///
import json
import sys
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

sys.dont_write_bytecode = True
from runner_cases import FAKE, RunnerCases

ROOT = Path(__file__).resolve().parents[1]
CONTRACTS = ROOT / "contracts"


# A value of each kind with the given size.
SIZED = {
    "text": lambda size: "\U0001f333" * size,
    "ref": lambda size: "r" * size,
    "texts": lambda size: [f"t {n}" for n in range(size)],
    "refs": lambda size: [f"r{n}" for n in range(size)],
    "options": lambda size: [{"label": f"{n}", "consequence": "c"} for n in range(size)],
    "number": lambda size: size,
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

    def test_subscription_events_match_the_artifact_type(self):
        schema = validator("subscribe")
        request = load("subscribe", "example.json")
        schema.validate(request)
        for field, value in [
            ("events", [{"kind": "guardrail_changed"}]),
            ("events", [{"kind": "head_changed", "requiredOnly": True}]),
            ("events", []),
            ("artifactType", "design"),
            ("artifactRef", "https://example.org"),
            ("delivery", "interrupt"),
            ("phase", "someone-elses-phase"),
            ("recipient", "owner"),
        ]:
            with self.subTest(field=field, value=value):
                self.assertFalse(schema.is_valid({**request, field: value}))
        self.assertFalse(schema.is_valid({k: v for k, v in request.items() if k != "cursor"}))
        issue = {"artifactType": "jira_issue", "events": [{"kind": "status_changed"}]}
        schema.validate({**request, **issue})

    def test_worker_tools_are_valid_and_strict(self):
        schemas = sorted((CONTRACTS / "worker-tools").glob("*.schema.json"))
        self.assertTrue(schemas)
        for path in schemas:
            with self.subTest(path=path.name):
                schema = json.loads(path.read_text(encoding="utf-8"))
                Draft202012Validator.check_schema(schema)
                self.assertFalse(schema["additionalProperties"])
                self.assertFalse(Draft202012Validator(schema).is_valid({}))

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
        """Every listed change to a valid example makes it invalid. The loader reads the same list."""
        for case in load(contract, "refused.json"):
            schema, example = examples[case["file"]]
            with self.subTest(contract=contract, why=case["why"]):
                self.assertFalse(schema.is_valid({**example, **case["change"]}))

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

    def test_runner_examples(self):
        """Each request gets the answer that belongs to it, and only for a handle it was given."""
        request = validator("runner", "request.schema.json")
        answer = validator("runner", "answer.schema.json")
        files = [
            path.name for path in (CONTRACTS / "runner").glob("*.json")
            if "schema" not in path.name and path.name != "refused.json"
        ]
        self.assertGreaterEqual(len(files), 4)
        for filename in files:
            asked = None
            for number, step in enumerate(load("runner", filename)["steps"]):
                with self.subTest(filename=filename, step=number):
                    if "orchard" in step:
                        self.assertIsNone(asked)
                        asked = step["orchard"]
                        request.validate(asked)
                    elif "runner" in step:
                        answer.validate(step["runner"])
                        self.assertEqual(step["runner"]["call"], asked["call"])
                        asked = None
                    elif "lost" in step:
                        asked = None
                    else:
                        self.assertTrue(step["then"])
            self.assertIsNone(asked, filename)

    def test_runner_refusals(self):
        """Every listed change to the first line of its kind in the example makes it invalid."""
        steps = load("runner", "example.json")["steps"]
        schemas = {
            "request": ("orchard", validator("runner", "request.schema.json")),
            "answer": ("runner", validator("runner", "answer.schema.json")),
        }
        for case in load("runner", "refused.json"):
            (side,) = schemas.keys() & case.keys()
            speaker, schema = schemas[side]
            lines = [step[speaker] for step in steps if speaker in step]
            line = next(line for line in lines if line["call"] == case[side])
            with self.subTest(why=case["why"]):
                schema.validate(line)
                self.assertFalse(schema.is_valid({**line, **case["change"]}))

    def test_a_runner_that_breaks_a_rule_is_caught(self):
        """Without this, a case that can never fail would look like a proof."""
        caught = {
            "accepts": ["what_it_cannot_promise_is_refused_before_the_start"],
            "eager": ["preparing_starts_nothing", "a_lost_answer_to_prepare_is_asked_for_again"],
            "twice": ["a_lost_answer_to_go_starts_no_second_agent"],
            "quiet": [
                "a_line_is_there_once_or_said_to_be_missing",
                "a_place_it_does_not_know_is_a_gap_and_not_a_failure",
            ],
            "idle": ["waiting_for_a_permission_is_not_the_end"],
            "ended": ["lost_contact_is_not_the_end"],
            "clean": ["lost_contact_is_not_the_end", "something_left_running_is_not_nothing"],
            "steers": ["a_message_says_what_became_of_it"],
            "zero": ["what_nobody_reported_is_unknown_and_not_zero"],
            "leaks": ["preparing_starts_nothing"],
        }
        for lie, names in caught.items():
            cases = type("Lying", (RunnerCases,), {"extra": ("--lie", lie), "bench": FAKE})
            for name in names:
                with self.subTest(lie=lie, case=name):
                    result = unittest.TestResult()
                    cases(f"test_{name}").run(result)
                    self.assertEqual((len(result.failures) > 0, result.errors), (True, []))


if __name__ == "__main__":
    unittest.main()
