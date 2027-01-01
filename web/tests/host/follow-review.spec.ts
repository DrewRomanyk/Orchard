// Guards rights, tap, data: the review follows only through the selected endings
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { audit, useRepository } from "../browser/orchard.ts";
import { expect, test, type Orchard } from "./orchard.ts";

const link = "https://github.com/tide/timer/pull/12";

function played({ dir, repo, script }: Orchard) {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const base = git("rev-parse", "HEAD");
  const upstream = join(dir, "scripts/upstreams/github.com/tide/timer.git");
  git("clone", "--quiet", "--bare", repo, upstream);
  writeFileSync(join(repo, "bell.txt"), "Later");
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "-m", "Later");
  const version = git("rev-parse", "HEAD");
  git("push", "--quiet", upstream, "HEAD:refs/pull/12/head");
  git("reset", "--quiet", "--hard", base);
  const full_name = "tide/timer";
  const pr = { number: 12, state: "open", merged_at: null, title: "Ring later", user: { login: "author" }, head: { sha: version, repo: { full_name } }, base: { ref: "main", sha: base, repo: { full_name } } };
  writeFileSync(join(dir, "scripts/gh"), `#!/bin/sh\ncase "$*" in *pulls/12) echo '${JSON.stringify(pr)}';; *) exit 1;; esac\n`, { mode: 0o700 });
  const folder = join(dir, "data/kinds/review");
  mkdirSync(folder, { mode: 0o700, recursive: true });
  const place = "github.com/tide/timer";
  writeFileSync(join(folder, "kind.json"), JSON.stringify({
    format: 1, name: "test/review", version: "1.0.0", title: "Review source", description: "A played pull request.",
    command: ["node", "./read.mjs"], every: 60, finds: [{ says: "Pull request", example: link, starts: ["https://github.com/"] }],
    place: { title: "Repository", example: place }, fields: [{ name: "state", title: "State", type: "choice", values: ["open", "merged", "closed"] }],
    supports: { family: "change_request", form: "pull_request", state: { field: "state", final: ["merged", "closed"] } }, reaches: ["The played answer"],
  }));
  writeFileSync(join(folder, "read.mjs"), `
    import readline from "node:readline";
    const lines = readline.createInterface({ input: process.stdin });
    const ask = JSON.parse((await lines[Symbol.asyncIterator]().next()).value);
    lines.close();
    const found = ${JSON.stringify({ id: "subject", title: "Ring later", link, place })};
    const reading = ${JSON.stringify({ title: "Ring later", link, place, version, fields: { state: "open" }, actsAs: "reader" })};
    console.log(JSON.stringify(ask.question === "find" ? { found } : { id: found.id, reading }));
    console.log('{"done":true}');
  `);
  script("review", 'call take_messages {}\ncall finish_phase {"summary":"The bell works.","gaps":[],"review":"clear","handled":"$ids"}\nfinish\n');
}

test("a pasted review waits for the chosen ending and can end without a new run", async ({ page, orchard }) => {
  played(orchard);
  await orchard.open("kinds");
  await page.getByRole("link", { name: /Review source/ }).click();
  await page.getByRole("button", { name: "Let Orchard run “Review source”" }).click();
  await page.goto(`${orchard.url}#/accounts`);
  await page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Stand-in", exact: true }) }).getByRole("button", { name: "Allow without a limit" }).click();
  await page.goto(`${orchard.url}#/projects/new`);
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.locator("h1")).toHaveText("Bells");
  const project = page.url().split("/projects/")[1]!;
  const open = (part: string) => page.goto(`${orchard.url}#/projects/${project}/${part}`);
  await open("settings/connections");
  await page.getByRole("button", { name: "Change where it is on GitHub" }).click();
  await page.getByLabel("Repository on GitHub").fill("tide/timer");
  await page.getByLabel("Branch you merge into").fill("main");
  await page.getByRole("button", { name: "Read this branch" }).click();
  await expect(page.getByRole("region", { name: "On GitHub" })).toContainText("Orchard reads the branch main");
  await open("settings/workflow");
  await page.getByLabel("Use project settings").uncheck();
  await expect(page.getByText("Follow until merged or closed")).toBeVisible();
  await page.getByRole("button", { name: "Change", exact: true }).click();
  await page.getByLabel("closed", { exact: true }).uncheck();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await open("review");
  await page.getByLabel("Pull request link").fill(link);
  await expect(page.getByText("Follow until merged", { exact: true })).toBeVisible();
  await audit(page);
  await page.getByRole("button", { name: /^Review #12/ }).click();
  await expect(page.getByText("The bell works.").first()).toBeVisible();
  await page.getByRole("button", { name: "Accept review", exact: true }).first().click();
  await expect(page.getByText("Waiting until it is merged")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "End now" }).click();
  await expect(page.getByText("Ended by you")).toBeVisible();
  await expect(page.getByText("The bell works.").first()).toBeVisible();
  await audit(page);
  expect(orchard.sent().filter(({ path }) => path.endsWith("/reviews"))).toMatchObject([{ body: { follow: { endOn: ["merged"] } } }]);
});
