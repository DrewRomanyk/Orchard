import { audit, expect, test } from "./orchard.ts";

// What a walk through the first part of version 6 found in the pages: words that said too little, or twice.

const phone = () => test.info().project.name === "phone";

test("an answer of the Lead says whose it is, what else there was to choose, and leads to the Lead", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.world.projects.find(({ id }) => id === "prj-orchard")!.lead ??= { accountId: "acc-codex", startsItself: false, status: "idle", isEnding: false, had: 0, waiting: [] };
  await orchard.open("answers");
  await expect(page.locator("h1")).toHaveText("Which one comes first when two journeys have the same name?");
  const [, task] = mock.request("req-sort");
  const of = page.getByRole("group", { name: "What it belongs to" });
  await expect(of).toContainText("Orchard");
  await expect(of).toContainText(task.shortName);
  await expect(of).toContainText("List every journey in one index");
  const other = page.getByRole("region", { name: "The other choice" });
  await expect(other).toContainText("Keep the order on disk");
  await expect(other).toContainText("The order may differ between computers.");
  await expect(other).not.toContainText("Sort by folder next");
  await audit(page);
  await page.getByRole("link", { name: "Talk to the Lead about it" }).click();
  await expect(page).toHaveURL(/panel=lead\.prj-orchard\.question\.t-index\.req-sort/);
  expect(orchard.sent()).toEqual([]);
});

test("whoever corrects the Lead reads that work was saved since", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-index-build");
  phase.status = "working";
  await orchard.open("answers");
  await page.getByRole("button", { name: "Correct…" }).click();
  await expect(page.getByText("The worker has saved work since this answer, with save 2.")).toBeVisible();
  phase.save!.at = "2020-01-01T00:00:00Z";
  mock.changed(["t-index"]);
  await expect(page.getByText("The worker has saved work since this answer")).toHaveCount(0);
});

test("the settings name an agent as every other page does", async ({ page, orchard }) => {
  const project = orchard.mock.world.projects.find(({ id }) => id === "prj-orchard")!;
  const asks = { model: "gpt-6.2-sol", effort: "medium" };
  project.agent = { accountId: "acc-codex", asks };
  Object.assign(project.lead!, { accountId: "acc-codex", asks });
  await orchard.open();
  for (const [group, name] of [["work", "Agent for new tasks"], ["lead", "Project Lead"]] as const) {
    await page.goto(`${orchard.url}#/projects/prj-orchard/settings/${group}`);
    await expect(page.getByRole("region", { name, exact: true })).toContainText("GPT-6.2 Sol · medium");
    await expect(page.getByText("gpt-6.2-sol")).toHaveCount(0);
  }
});

test("an older answer of the Lead keeps the name of its model", async ({ page, orchard }) => {
  const { mock } = orchard;
  const talk = mock.world.leadTalk.get("prj-orchard")!;
  Object.assign(talk[1]!, { ran: { asks: { effort: "high" }, models: [{ name: "gpt-6.2-sol", answered: true }] } });
  talk.push({ n: 3, from: "owner", by: "Drew", at: "2026-12-21T09:00:00Z", text: "And then?", state: "answered" }, { n: 4, from: "lead", by: "acc-codex", at: "2026-12-21T09:01:00Z", text: "The guide." });
  await orchard.open("projects/prj-orchard?panel=lead.prj-orchard");
  await expect(page.getByRole("log").getByText("GPT-6.2 Sol · high")).toHaveCount(1);
});

test("choosing a workflow moves none of the others, and shows its phases below them", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/write");
  const list = page.getByRole("group", { name: "Workflow" });
  const all = list.getByRole("radio");
  await expect(all.first()).toBeVisible();
  const places = () => list.evaluate((group) => [...group.querySelectorAll("input[type=radio]")].map((one) => one.getBoundingClientRect().top - group.getBoundingClientRect().top));
  await all.nth(0).check();
  const before = await places();
  await all.nth(1).check();
  expect(await places()).toEqual(before);
  const phases = await list.getByRole("list", { name: /^Phases of/ }).boundingBox();
  expect(phases!.y).toBeGreaterThan((await all.last().boundingBox())!.y);
  const fonts = await page.evaluate(() => ["body", "h1", "legend"].map((one) => getComputedStyle(document.querySelector(one)!).fontFamily));
  expect(new Set(fonts).size, fonts.join(" | ")).toBe(1);
});

test("the branch comes from a list, and another name can still be typed", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/settings/work");
  const field = page.getByLabel("Branch new work starts from");
  await field.click();
  const list = page.getByRole("listbox", { name: "Branches" });
  await expect(list.getByRole("option")).toHaveText(["export/faster", "main", "next"]);
  await audit(page);
  await field.fill("Exp");
  await expect(list.getByRole("option")).toHaveText(["export/faster"]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("export/faster");
  await expect(list).toHaveCount(0);
  // Escape closes the list, and what stands in the field stays.
  await field.press("Escape");
  await field.press("Escape");
  await expect(field).toHaveValue("export/faster");
  // The first letter counts already while the list is closed.
  await field.press("ControlOrMeta+a");
  await page.keyboard.type("n");
  await expect(list.getByRole("option")).toHaveText(["main", "next"]);
  await field.fill("only-there");
  await expect(field).toHaveValue("only-there");
  // With nothing to choose the list is closed, so that nobody loses the rest of the page behind it.
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Save the settings" }).click();
  await expect.poll(() => orchard.sent().at(-1)?.body).toMatchObject({ base: "only-there" });
});

test("the list of branches never opens by itself after the owner has left the field", async ({ page, orchard }) => {
  // Two of the names have this in them.
  orchard.mock.world.projects.find(({ id }) => id === "prj-orchard")!.base = "ex";
  await orchard.open("projects/prj-orchard/settings/work");
  const field = page.getByLabel("Branch new work starts from");
  await field.fill("only-there");
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(field).toHaveValue("ex");
  await page.waitForTimeout(300);
  await expect(field).toHaveAttribute("aria-expanded", "false");
  // Whoever types on finds it again, also after a name that it does not have.
  await field.fill("only-there");
  await field.fill("ne");
  await expect(page.getByRole("listbox", { name: "Branches" }).getByRole("option")).toHaveText(["next"]);
});

test("on a phone the way back to the settings stands once above a section", async ({ page, orchard }) => {
  test.skip(!phone(), "Beside the list of sections no page needs a way back.");
  await orchard.open("accounts");
  for (const [address, name] of [["accounts", "Agents and plans"], ["packs", "Workflows"], ["settings/appearance", "Appearance"], ["settings/projects", "Projects"]] as const) {
    await page.goto(`${orchard.url}#/${address}`);
    await expect(page.locator("h1")).toHaveText(name);
    await expect(page.getByRole("link", { name: "Settings", exact: true })).toHaveCount(1);
  }
});

test("on a phone the top of a task has the whole name of its project", async ({ page, orchard }) => {
  test.skip(!phone(), "There is room for the whole way elsewhere.");
  orchard.mock.world.projects.find(({ id }) => id === "prj-orchard")!.name = "orchard-web";
  await orchard.open("tasks/t-late");
  const name = page.getByRole("navigation", { name: "Where you are" }).getByText("orchard-web");
  await expect(name).toBeVisible();
  const cut = () => name.evaluate((one) => Math.max(one.scrollWidth - one.clientWidth, one.scrollHeight - one.clientHeight));
  const bar = page.getByRole("banner");
  const { height } = (await bar.boundingBox())!;
  // Each computer has another font. Letters further apart stand for a wider one.
  for (const wider of ["0", "0.1em", "0.2em"]) {
    await page.evaluate((by) => { document.body.style.letterSpacing = by; }, wider);
    expect(await cut(), `letters ${wider} further apart`).toBeLessThanOrEqual(1);
    expect((await bar.boundingBox())!.height).toBe(height);
    // What stands beside it keeps its place in the window.
    expect(await bar.evaluate((one) => one.scrollWidth - one.clientWidth)).toBeLessThanOrEqual(0);
  }
});

test("what waits for a budget leads to where one chooses it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase, task] = mock.phase("t-drafts-build");
  phase.goesOn = { number: 1001, accountId: "acc-codex", holds: true, says: "It goes on with Codex.", stuck: "Codex has used up what you allowed." };
  const codex = mock.world.accounts.find(({ id }) => id === "acc-codex")!;
  codex.budget = "spent";
  await orchard.open("tasks/t-drafts");
  const goes = page.getByRole("region", { name: "Continue Build" });
  await expect(goes).toContainText("It could not go on yet: Codex has used up what you allowed. Orchard tries again.");
  await expect(goes.getByRole("link", { name: "Allow it more" })).toHaveAttribute("href", "#/accounts");
  // What follows the owner's answer needs no choice of a budget, so without one something else holds it.
  codex.budget = "not_set";
  mock.changed([task.id]);
  await page.reload();
  await expect(goes).toContainText("It could not go on yet");
  await expect(goes.getByRole("link", { name: /spend|Allow/ })).toHaveCount(0);
  // What the owner let start by itself does need one.
  delete phase.goesOn;
  const [fresh, other] = mock.phase("t-logs-build");
  other.startsItself = { number: 1, accountId: "acc-codex", holds: true, says: "Build starts by itself.", by: "Drew", triesUsed: 0, at: "2026-12-21T09:00:00Z", phaseIds: [fresh.id], tries: 0, stuck: "Decide first what Codex may spend." };
  await page.goto(`${orchard.url}#/tasks/t-logs`);
  await expect(page.getByRole("region", { name: "Starts by itself" }).getByRole("link", { name: "Decide what it may spend" })).toHaveAttribute("href", "#/accounts");
});

test("before the tap the owner reads whether the same agent goes on, and what it still has", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase, task] = mock.phase("t-drafts-build");
  delete phase.save;
  await orchard.open("tasks/t-drafts");
  const goes = page.getByRole("region", { name: "Continue Build" });
  await expect(goes).toContainText("Nothing was saved, so the next one starts from the beginning.");
  phase.sameAgent = { phaseId: phase.id, generation: phase.run!.generation };
  mock.changed([task.id]);
  await expect(goes).toContainText("Nothing was saved, so the files are those of the beginning. The same agent goes on, if it can. Then it remembers what it did.");
  await expect(goes).not.toContainText("the next one starts");
});

test("where the field names the model, the conversation still says that the same agent goes on", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-pays-review");
  phase.run!.agent = "The same agent goes on.";
  await orchard.open("tasks/t-pays?show=log&phase=t-pays-review");
  const log = page.getByRole("log");
  await expect(log.getByText("The same agent goes on.")).toHaveCount(1);
  await expect(log.locator("[title]", { hasText: /Opus|Sonnet/ })).toHaveCount(0);
});
