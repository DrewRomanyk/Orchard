import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Page } from "@playwright/test";
import { expect, test } from "./orchard.ts";

test("a tool leaves a draft over its own line, and the owner makes a task of it", async ({ page, orchard }) => {
  await orchard.open("projects/new");
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.getByRole("link", { name: "Change the settings" })).toBeVisible();

  await page.goto(`${orchard.url}#/connected-tools`);
  await page.getByRole("radiogroup", { name: "Tool" }).getByRole("radio", { name: "Other" }).check();
  await page.getByLabel("Name").fill("My laptop");
  await page.getByRole("button", { name: "Allow reading" }).click();
  const tool = page.getByRole("article", { name: "My laptop" });
  const line = await tool.locator("code:not(p code)").innerText();
  const given = { project: await projectOf(page), title: "Quiet \u202e hours", outcome: "At night nothing rings.", design: "## Outcome\n\nQuiet.\n\n## Money\n\nBuy a bell." };
  expect(await asked(line, given)).toContain("it may not leave drafts");
  await tool.getByText("Allow task drafts", { exact: true }).click();
  await tool.getByRole("button", { name: "Allow My laptop to leave drafts" }).click();
  await expect(tool).toContainText("Can leave task drafts");
  expect(await asked(line, given)).toContain("/new?draft=1");

  await page.goto(`${orchard.url}#/needs-you`);
  await page.getByRole("link", { name: /Read a draft by My laptop/ }).click();
  await expect(page.locator(".note").first()).toContainText("It says something under Money.");
  await expect(page.getByLabel("Title")).toHaveValue("Quiet \\u{202e} hours");
  await page.getByLabel("Title").fill("Quiet hours");
  await page.getByRole("radio", { name: /^Build a change/ }).check();
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(page.locator("h1")).toHaveText("Quiet hours");
  await expect(page.getByText("First written by My laptop, a connected tool.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve r1" })).toBeVisible();
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.getByText("Read a draft by")).toHaveCount(0);
});

/** The page's address of the only project has its ID. */
async function projectOf(page: Page): Promise<string> {
  const to = await page.locator('a[href^="#/projects/"]:not([href="#/projects/new"])').first().getAttribute("href");
  return to!.split("/")[2]!;
}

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
