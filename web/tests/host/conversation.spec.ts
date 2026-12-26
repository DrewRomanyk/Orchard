import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { audit } from "../browser/orchard.ts";
import { expect, test, type Orchard } from "./orchard.ts";

// What each agent's tool prints, from its adapter to the page. The lines are the samples of the runner's own tests, and a
// stand-in repeats them.

const lines = (sample: string) => readFileSync(fileURLToPath(new URL(`../../../crates/runner/tests/samples/${sample}.jsonl`, import.meta.url)), "utf8").trim().split("\n");
const asks = async (page: Page, orchard: Orchard, script: string) => {
  orchard.script("thread", script);
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Why is it slow?");
  await page.getByRole("button", { name: "Choose who answers" }).click();
  await page.getByRole("radio", { name: /Stand-in/ }).check();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("Why is it slow?");
  return page.getByRole("log", { name: "What you and the agent wrote" });
};
const END = 'call take_messages {}\ncall reply_to_owner {"answers": 1, "text": "Here is why."}\ncall finish {"note": "Said why"}\nfinish\n';
const step = (page: Page, text: string | RegExp) => page.getByRole("log").locator("details", { has: page.locator("summary", { hasText: text }) }).last();
const open = async (page: Page, text: string | RegExp) => {
  const one = step(page, text);
  await one.locator("summary").first().click();
  return one;
};

test("Claude Code: words as they come, helpers and background commands above the field, and every step behind one line", async ({ page, orchard }) => {
  const all = lines("claude-steps.documentation");
  // Both the helper and the command in the background have begun by then, and the words are half there.
  const half = all.findIndex((line) => line.includes("stream_event")) + 4;
  const [first, rest] = ["first", "rest"].map((name) => join(orchard.dir, `${name}.jsonl`));
  writeFileSync(first!, `${all.slice(0, half).join("\n")}\n`);
  writeFileSync(rest!, `${all.slice(half).join("\n")}\n`);
  const talk = await asks(page, orchard, `repeat claude ${first}\nwait 6\nrepeat claude ${rest}\n${END}`);

  const beside = page.getByRole("group", { name: "At work beside it" });
  await expect(beside.getByRole("button")).toHaveCount(2);
  await expect(talk.getByText("The export reads every row")).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await beside.getByRole("button", { name: /Look for other places/ }).click();
  await expect(beside.getByText("Names are enough.")).toBeVisible();
  await expect(beside.getByText("cache(")).toBeVisible();
  await audit(page);

  await expect(talk.getByText("Here is why.")).toBeVisible({ timeout: 15_000 });
  await expect(beside).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  // Everything it did is one closed line.
  await expect(talk.getByText("The export reads every row")).toHaveCount(0);
  await open(page, /^Worked.* · 2 commands · 1 file · 1 failed$/);
  // Its words, with the table and the code.
  await expect(talk.getByRole("table").getByRole("row")).toHaveText(["PageRowsTime", "Calendar4,1201.9 s", "Passes960.1 s"]);
  await expect(talk.getByText("src/export.ts", { exact: true }).first()).toBeVisible();
  // A command that failed, with its whole output and without the signs of a terminal.
  const tests = await open(page, /^Ran npm test/);
  await expect(tests).toContainText("failed with 1");
  await expect(tests.locator("pre")).toContainText(["npm test", "FAIL export.test.ts\n1 failed, 11 passed"]);
  // An edit is a difference, a list of equal things a table, a plan a list.
  const edit = await open(page, /^Changed /);
  await expect(edit).toContainText("const kept = read();");
  const call = await open(page, /orchard list_tasks/);
  // What it asked for stands first, and then what came back.
  await expect(call.getByRole("table").nth(0)).toHaveText("stateopen");
  await expect(call.getByRole("table").nth(1).getByRole("row")).toHaveCount(3);
  const list = call.locator("details", { hasText: "Raw data" }).first();
  await expect(list).toBeVisible();
  await expect(call.getByRole("columnheader")).toHaveText(["task", "steps"]);
  await open(page, "Plan, 2 of 3 done");
  await expect(talk.getByText("Say what to do")).toBeVisible();
  // What the helper did stands in it, with what it was asked and what it said.
  const helper = await open(page, /Look for other places/);
  await expect(helper).toContainText("Names are enough.");
  await expect(helper).toContainText("Two places use it");
  await expect(helper).toContainText("cache(");
  await audit(page);
});

for (const { tool, sample, title, shows, says } of [
  { tool: "codex", sample: "codex-steps.documentation", title: /^Worked.* · 2 commands · 1 failed$/, shows: [[/^Ran npm test/, "12 passed"], ["Look for every place", "Only src/list.ts uses it."], ["Plan, 2 of 2 done", "Change it"]] },
  { tool: "codex", sample: "codex-finished.capture", title: /^Worked.* · 1 command · 1 file/, shows: [[/^Ran sh checks\.sh/, "Operation not permitted"], [/^Changed .*b\.txt/, "b.txt"]] },
  { tool: "antigravity", sample: "antigravity-finished.capture", title: /^Worked.* · 1 command · 1 file/, shows: [[/^Ran sh checks\.sh/, "sh checks.sh"], [/^Changed .*b\.txt/, "b.txt"]] },
  { tool: "antigravity", sample: "antigravity-refused-tools.capture", title: /^Worked.* · 1 command · 1 file/, shows: [[/^Ran sh checks\.sh/, "Operation not permitted"]], says: /^It tried search_web and was refused: .*\spomelo season$/s },
] as { tool: string; sample: string; title: RegExp; shows: [string | RegExp, string][]; says?: RegExp }[]) {
  test(`the lines of ${sample} become steps that one can open`, async ({ page, orchard }) => {
    const file = join(orchard.dir, "lines.jsonl");
    writeFileSync(file, `${lines(sample).join("\n")}\n`);
    const talk = await asks(page, orchard, `repeat ${tool} ${file}\n${END}`);
    await expect(talk.getByText("Here is why.")).toBeVisible();
    await expect(talk.getByText(/^Working/)).toHaveCount(0);
    await open(page, title);
    for (const [line, inside] of shows) await expect(await open(page, line)).toContainText(inside);
    if (says) await expect(talk.getByText(says)).toBeVisible();
    await audit(page);
  });
}

test("a long output comes only when its step is opened, and then whole", async ({ page, orchard }) => {
  const file = join(orchard.dir, "long.jsonl");
  const out = Array.from({ length: 5_000 }, (_, i) => `line ${i + 1}`).join("\n");
  writeFileSync(file, `${JSON.stringify({ type: "item.completed", item: { id: "a", type: "command_execution", command: "cat long", aggregated_output: out, exit_code: 0, status: "completed" } })}\n`);
  const logs: string[] = [];
  page.on("response", (response) => { if (/\/log(\/|\?|$)/.test(response.url())) logs.push(new URL(response.url()).pathname); });
  const talk = await asks(page, orchard, `repeat codex ${file}\n${END}`);
  await expect(talk.getByText("Here is why.")).toBeVisible();
  await open(page, /^Worked/);
  expect(logs.filter((path) => /\/log\/\d+$/.test(path))).toEqual([]);
  const command = await open(page, /^Ran cat long/);
  await expect(command.locator("pre").last()).toContainText("line 5000");
  expect(logs.filter((path) => /\/log\/\d+$/.test(path))).toHaveLength(1);
});
