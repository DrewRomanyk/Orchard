// Guards rights: a permission takes only an answer that it offers
// node --test runners/t3-code/trial/log.test.mjs
// What the stand-in agent cannot bring about in T3 Code, with items in the shape that T3 Code has.
import assert from "node:assert/strict";
import { test } from "node:test";

import { cut } from "../clean.mjs";
import { endOf, isFromNobody, isFromSomebody, permission, question, take } from "../log.mjs";

const item = (position, type, text, more) => ({
  position, type, text, title: null, status: "completed", runId: "run-1", itemId: `i-${position}`,
  ...more,
});
const app = { createdBy: "user", creationSource: "web" };
const tool = { createdBy: "agent", creationSource: "mcp" };
const options = [{ label: "Left", description: "Goes left", value: "l" }, { label: "Right" }];
const which = { id: "which", question: "Which one?", options, allowCustomAnswer: false };

test("a question takes only what it offers, as it was shown", () => {
  const { wish, answers } = question({ requestId: "r", questions: [which] });
  assert.deepEqual(wish.options, ["Left: Goes left", "Right"]);
  assert.deepEqual(answers("Left: Goes left"), { which: "l" });
  assert.equal(answers("Left"), null);
  const free = question({ requestId: "r", questions: [{ ...which, allowCustomAnswer: true }] });
  assert.deepEqual([free.wish.free, free.answers("Up")], [true, { which: "Up" }]);
});

test("what one text cannot answer is no question for Orchard", () => {
  const same = { ...which, options: [{ label: "Same" }, { label: "Same" }] };
  for (const questions of [[which, which], [{ ...which, multiSelect: true }], [same], []]) {
    const { wish, answers } = question({ requestId: "r", questions });
    assert.deepEqual([wish.for, answers], ["permission", undefined]);
    assert.match(wish.text, /^Answer this in T3 Code/);
  }
});

test("a permission shows what the agent wants, and its long ID becomes a short one", () => {
  const wish = permission(item(3, "approval_request", "Run it", { itemId: "i".repeat(400) }));
  assert.equal(wish.text, "Run it");
  assert.ok(wish.id.length <= 200);
  assert.ok(permission(item(3, "approval_request", " ")).text);
});

test("a growing message waits, a long command holds up nothing", () => {
  const running = { status: "running" };
  const items = [
    item(0, "user_message", "Do it"), item(1, "command_execution", "$ serve", running),
    item(2, "assistant_message", "It ru", running), item(3, "error", "No"),
  ];
  assert.deepEqual(take(items, "run-1", false).place, 1);
  assert.equal(take(items.slice(0, 2), "run-1", false).place, 0);
  assert.deepEqual(take(items, "run-1", true).lines.map((line) => line.kind), ["ran", "said", "problem"]);
});

test("long texts keep every character, and lines stay below their limits", () => {
  const long = "😀".repeat(9000), many = Array.from({ length: 100 }, (_, n) =>
    item(n + 1, "assistant_message", long, { textTruncated: true }));
  const { lines, place } = take(many, "run-1", true);
  assert.ok(lines.length <= 200 && place < 100);
  assert.equal(lines.slice(0, 3).map((line) => line.text).join(""), long);
  assert.match(lines[3].text, /only in T3 Code/);
  assert.ok(lines.every((line) => [...line.text].length <= 4000));
  assert.equal(cut("\u200a\u0000 "), null);
});

test("somebody else's words and a second turn are told", () => {
  const items = [
    item(0, "user_message", "Do it", tool), item(1, "user_message", "Hurry", app),
    item(2, "user_message", "Which one?\nLeft", tool),
    item(3, "notification", "T3 Code restarted", { runId: "run-2" }),
    item(4, "user_message", null, app), item(5, "user_message", " ", tool),
  ];
  assert.deepEqual(take(items, "run-1", true).lines.map(({ kind, text }) => [kind, text]), [
    ["said", "Somebody wrote in T3 Code: Hurry"], ["said", "Written to the agent: Which one?\nLeft"],
    ["problem", "T3 Code restarted"], ["said", "Somebody wrote in T3 Code: a message without text"],
    ["said", "Written to the agent: a message without text"],
  ]);
});

test("only what was written in the app is certainly from a person", () => {
  const says = (position, type, more) => {
    const one = item(position, type, "Hurry", more);
    return [isFromSomebody(one), isFromNobody(one)];
  };
  assert.deepEqual(says(0, "user_message", tool), [false, true]);
  assert.deepEqual(says(1, "command_execution"), [false, true]);
  assert.deepEqual(says(1, "user_message", app), [true, false]);
  assert.deepEqual(says(0, "user_message", app), [true, false]);
  for (const more of [tool, {}, { ...app, creationSource: "server" }, { createdBy: "user" }]) {
    assert.deepEqual(says(1, "user_message", more), [false, false]);
  }
  // Orchard's own message is the first one, and it says who sent it.
  for (const [type, more] of [["user_message", {}], ["command_execution", tool]]) {
    assert.deepEqual(says(0, type, more), [false, false]);
  }
  // The last one is made up, as one that a later T3 Code could bring.
  for (const type of [
    "user_input_request", "approval_request", "secret_request", "subagent", "notification",
    "user_command",
  ]) {
    assert.deepEqual(says(1, type), [false, false]);
  }
  assert.deepEqual(says(1, "command_execution", app), [false, false]);
});

test("why it failed is read from the words of T3 Code", () => {
  const reasons = {
    "Provider process exited with code 9.": "unknown", "Usage limit reached.": "usage_limit",
    "You are not logged in.": "signed_out", "connect ECONNREFUSED": "connection", "": "unknown",
  };
  for (const [text, because] of Object.entries(reasons)) {
    const end = endOf({ runId: "run-1", status: "failed" }, [item(1, "error", text)]);
    assert.equal(end.because, because);
    assert.ok(end.detail);
  }
  assert.deepEqual(endOf({ runId: "run-1", status: "cancelled" }, []), { is: "interrupted" });
});

test("a call of a tool is one line without what came back, also if T3 Code cut it off", () => {
  const told = (toolName, output) => JSON.stringify({ toolName, input: {}, output });
  const brief = told("orchard.get_brief", [{ type: "text", text: "The design. ".repeat(900) }]);
  const failed = { status: "failed" }, no = [{ type: "text", text: "Save first." }];
  const items = [
    item(1, "dynamic_tool", brief), item(2, "dynamic_tool", brief.slice(0, 5000)),
    item(3, "dynamic_tool", told("t3.t3_thread_list", [])),
    item(4, "dynamic_tool", told("orchard.attach_evidence", no), failed),
    item(5, "dynamic_tool", told("orchard.finish_phase", null), failed),
    item(6, "dynamic_tool", "Something else"),
  ];
  assert.deepEqual(take(items, "run-1", true).lines.map(({ kind, text }) => [kind, text]), [
    ["orchard", "orchard get_brief"], ["orchard", "orchard get_brief"],
    ["ran", "t3 t3_thread_list"], ["problem", "orchard attach_evidence: Save first."],
    ["problem", "orchard finish_phase failed."], ["ran", "Something else"],
  ]);
});
