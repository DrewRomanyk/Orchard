// Guards rights, tap: a tool only leaves a draft
import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { useRepository, about as aboutTask, startLater, takes, SEND } from "../browser/orchard.ts";
import { expect, QUIET_PLAN, test } from "./orchard.ts";

test("a tool leaves a draft over its own line, and the Lead makes a task of it word for word", async ({ page, orchard, wrong }) => {
  await orchard.open("projects/new");
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.locator("h1")).toHaveText("Bells");
  const project = page.url().split("/projects/")[1]!;

  await page.goto(`${orchard.url}#/connected-tools`);
  await page.getByRole("radiogroup", { name: "Tool" }).getByRole("radio", { name: "Other" }).check();
  await page.getByLabel("Name").fill("My laptop");
  await page.getByRole("button", { name: "Allow reading" }).click();
  const tool = page.getByRole("article", { name: "My laptop" });
  const line = await tool.locator("code:not(p code)").innerText();
  const given = { project, title: "Quiet \u202e hours", outcome: "At night nothing rings.", design: `${QUIET_PLAN}\n## Money\n\nBuy a bell.` };
  expect(await asked(line, given)).toContain("it may not leave drafts");
  await tool.getByText("Allow task drafts", { exact: true }).click();
  await tool.getByRole("button", { name: "Allow My laptop to leave drafts" }).click();
  await expect(tool).toContainText("Can leave task drafts");
  expect(await asked(line, given)).toContain("/new?draft=1");

  await page.goto(`${orchard.url}#/needs-you`);
  await page.getByRole("link", { name: /^Draft: Quiet/ }).click();
  const about = page.getByRole("region", { name: "The draft" });
  await expect(about).toContainText("It says something under Money.");
  await about.getByText("Read all of the draft").click();
  await expect(about).toContainText("Quiet \\u{202e} hours");
  await expect(about).toContainText("Buy a bell.");
  await expect(page.getByText("Bells has no Lead yet.")).toBeVisible();
  await takes(page, /^Stand-in/);
  // The Lead gives no text of its own for the brief, so what the owner accepts is what the tool wrote.
  const list = { message: 1, why: "You gave me this draft.", tasks: [{ key: "quiet", title: "Quiet hours", outcome: "At night nothing rings.", workflow: "engineering/small-change", waits: [], design: { draft: 1, accept: false } }] };
  orchard.script("lead", `call take_messages {}\ncall propose_tasks ${JSON.stringify(list)}\ncall reply_to_owner {"answers": 1, "text": "One task waits for you."}\ncall finish {"note": "Proposed one"}\nfinish\n`);
  await page.getByRole("button", { name: SEND }).click();
  await expect(page.getByText("One task waits for you.")).toBeVisible();
  await expect(page.getByRole("group", { name: "You" }).first()).toContainText("of My laptop");
  await page.goto(`${orchard.url}#/projects/${project}/proposal`);
  const task = page.getByRole("region", { name: "Quiet hours" });
  await task.getByText("All about it").click();
  await expect(task).toContainText("Its brief is the draft of My laptop, word for word.");
  await expect(task).toContainText("Buy a bell.");
  await page.getByRole("button", { name: /^Accept/ }).click();
  await page.getByRole("main").getByRole("link", { name: "Quiet hours" }).first().click();
  await expect(page.locator("h1")).toHaveText("Quiet hours");
  await (await startLater(page)).click();
  await expect(page.getByText("Write your own plan before approving a connected tool’s draft.")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: /^Your yes/ })).toContainText("Ready to approve");
  const id = /#\/tasks\/([^/?]+)/.exec(page.url())![1]!;
  expect(wrong.shift()).toBe(`422 ${orchard.url}api/tasks/${id}/approve`);
  await expect(await aboutTask(page)).toContainText("First written byMy laptop, a connected tool");
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.locator("main [data-slot=many]")).toBeVisible();
  await expect(page.getByRole("link", { name: /^Draft:/ })).toHaveCount(0);
});

/** What the tool hears, started with exactly the line that the page shows. */
async function asked(line: string, given: object): Promise<string> {
  const words = await new Promise<string[]>((done, fail) => execFile("/bin/sh", ["-c", `printf '%s\\n' ${line}`], (error, out) => (error ? fail(error) : done(out.trimEnd().split("\n")))));
  const child = spawn(words[0]!, words.slice(1), { env: {}, stdio: ["pipe", "pipe", "inherit"] });
  try {
    const say = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    say({ id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
    say({ method: "notifications/initialized" });
    say({ id: 2, method: "tools/call", params: { name: "draft_task", arguments: given } });
    for await (const answer of createInterface(child.stdout)) {
      const { id, result } = JSON.parse(answer);
      if (id === 2) return result.content[0].text;
    }
    throw new Error("The bridge ended without an answer");
  } finally {
    child.kill();
  }
}
