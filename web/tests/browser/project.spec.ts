// Guards tap, rights, data: a check or a right changes only as it was on screen, and nothing written is lost
import { noProgram, STOPPED } from "../../mock/server.ts";
import { useRepository, audit, dock, expect, startLater, test, toSettings, type Orchard, takes, beside, projectChoice, SEND, tray } from "./orchard.ts";
import type { Page } from "@playwright/test";

const FIELD = "Write to the Lead";

const project = (orchard: Orchard) => orchard.mock.project("prj-orchard");
type Group = "General" | "Lead" | "Work" | "Always needs a person" | "Connections";
const groups = (page: Page) => page.getByRole("navigation", { name: "Groups of settings" });
/** One group of the settings, with everything open that one can change. */
async function settings(orchard: Orchard, page: Page, group: Group = "Work"): Promise<void> {
  await orchard.open("projects/prj-orchard/settings");
  await toGroup(page, group);
}
async function toGroup(page: Page, group: Group): Promise<void> {
  await groups(page).getByRole("link", { name: new RegExp(`^${group}`) }).click();
  await expect(page.getByRole("region", { name: group, exact: true })).toBeVisible();
  await unfold(page);
}
async function unfold(page: Page): Promise<void> {
  const closed = page.getByRole("main").locator("button[aria-expanded=false]").filter({ hasText: "Change" });
  while (await closed.count()) await closed.first().click();
}
const saving = (page: Page) => page.getByRole("button", { name: "Save the settings" });

test("the settings have the command for each lock file, and say so if there is none", async ({ page, orchard }) => {
  await settings(orchard, page);
  await page.getByText("If a check wants to download something").click();
  const part = page.getByRole("group").filter({ hasText: "If a check wants to download something" });
  await expect(part.getByRole("listitem")).toHaveCount(2);
  await expect(part.getByRole("listitem").nth(1)).toContainText("bun install --frozen-lockfile)");
  await expect(part.getByRole("listitem").nth(1)).toContainText("sh -c 'cd web && bun install --frozen-lockfile && bun test'");
  await expect(part.getByRole("button", { name: "Copy the command for web/bun.lock" })).toBeVisible();
  await audit(page);

  const [one] = orchard.mock.downloads.preparing;
  orchard.mock.downloads = { preparing: [{ ...one!, file: "a <b>/Cargo.lock" }], more: 2 };
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(part.getByRole("listitem")).toHaveCount(1);
  await expect(part.getByRole("listitem")).toContainText("a <b>/Cargo.lock");
  await expect(part).toContainText("This project has 2 more lock files. Do the same for them where a check needs them.");
  orchard.mock.downloads = { preparing: [], more: 0 };
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(part).toContainText("Orchard found no lock file that it knows on");
  await expect(part.getByRole("button", { name: "Copy the path" })).toBeVisible();
});

test("a project says which checks nobody has seen run, until they were tried", async ({ page, orchard }) => {
  await settings(orchard, page);
  const line = page.getByText("Nobody has seen yet whether");
  await expect(line).toHaveCount(0);
  project(orchard).checks.push({ name: "Lint <all>", command: ["cargo", "clippy"] });
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(line).toContainText("whether Lint <all> can pass here.");
  await audit(page);
  await unfold(page);
  await page.getByRole("button", { name: "Try Lint <all>" }).click();
  await expect(page.getByText("Being tried on")).toBeVisible();
  orchard.mock.endTrial("prj-orchard", { state: "fail", output: "No." });
  await expect(page.getByText("it failed")).toBeVisible();
  await expect(line).toHaveCount(0);
});

test("the settings name the agent for new work, and the owner chooses another or none", async ({ page, orchard }) => {
  project(orchard).agent = { accountId: "acc-codex", asks: { effort: "low" } };
  await orchard.open("projects/prj-orchard/settings/work");
  const area = page.getByRole("region", { name: "Agent for new tasks" });
  await expect(area).toContainText("Codex chooses the model · low");
  await area.getByRole("button", { name: "Change the agent for new tasks" }).click();
  await expect(area.getByRole("heading")).toHaveText("Agent for new tasks (default)");
  await expect(area).toContainText("You can choose another when you approve a task.");
  await expect(area.getByRole("button", { name: "Save this agent" })).toHaveCount(0);
  await audit(page);
  await takes(area, /^Ask me each time/);
  await expect(area).toContainText("Saved");
  await expect(area).toContainText("You choose at each start");
  await expect(area).not.toContainText("Nothing was sent");
  expect(project(orchard).agent).toBeUndefined();
  await expect(area.getByRole("button", { name: /^Agent for new tasks/ })).toBeFocused();
});

test("the default agent warns when another window changed it", async ({ page, orchard }) => {
  project(orchard).agent = { accountId: "acc-codex", asks: { effort: "low" } };
  await orchard.open("projects/prj-orchard/settings/work");
  const area = page.getByRole("region", { name: "Agent for new tasks" });
  await area.getByRole("button", { name: "Change the agent for new tasks" }).click();
  await page.route("**/api/projects/*/agent", async (route) => {
    project(orchard).agent = { accountId: "acc-codex", asks: { effort: "high" } };
    await route.continue();
  }, { times: 1 });
  await takes(area, /^Ask me each time/);
  await expect(area).toContainText("Saved elsewhere: Codex · high");
  await expect(area).toContainText("Yours: Ask me each time");
  await area.getByRole("button", { name: "Use saved" }).click();
  await expect(area).toContainText("Codex chooses the model · high");
  await expect(area).not.toContainText("Saved elsewhere");
  expect(project(orchard).agent?.asks?.effort).toBe("high");
});

test("the owner changes the settings of a project", async ({ page, orchard }) => {
  const had = structuredClone(project(orchard).checks);
  project(orchard).checks[1]!.command = ["sh", "-c", "cargo build && cargo test"];
  const was = structuredClone(project(orchard).checks);
  await orchard.open("projects/prj-orchard");
  await toSettings(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings of Orchard");
  await groups(page).getByRole("link", { name: "Work" }).click();
  await expect(page.getByText("sh -c 'cargo build && cargo test'")).toBeVisible();
  await unfold(page);
  await expect(page.getByLabel("Command of check 2")).toHaveValue("sh -c 'cargo build && cargo test'");
  await expect(saving(page)).toHaveCount(0);
  await audit(page);

  await page.getByLabel("Branch new work starts from").fill("main");
  // Only new checks have something to say about tasks.
  await expect(page.getByText("The new checks count for")).toHaveCount(0);
  await page.getByRole("button", { name: `Remove ${had[0]!.name}` }).click();
  await expect(page.getByRole("heading", { name: "Checks" })).toBeFocused();
  await page.getByRole("button", { name: "Add a check" }).click();
  await expect(page.getByLabel("Name of check 2")).toBeFocused();
  await page.getByLabel("Name of check 2").fill("Ports");
  await expect(saving(page)).toHaveAccessibleDescription("Every check needs a name and a command.");
  await page.getByLabel("Command of check 2").fill("dotnet test 'My App'");
  await page.getByRole("checkbox").nth(1).check();
  await expect(page.getByText("If Orchard runs on a Mac, the check can then reach every program that listens on that Mac")).toBeVisible();
  await expect(page.getByText("If Orchard runs on Linux, this changes nothing: a check reaches only servers that it starts itself.")).toBeVisible();
  await expect(page.getByText("The new checks count for")).toBeVisible();
  await audit(page);

  // Leaving the page loses nothing.
  await page.goto(`${orchard.url}#/settings`);
  await page.goBack();
  await expect(page.getByLabel("Command of check 2")).toHaveValue("dotnet test 'My App'");
  await toGroup(page, "General");
  await page.getByLabel("Name", { exact: true }).fill("Orchard two");
  await expect(saving(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings of Orchard two");
  expect(orchard.sent()).toHaveLength(1);
  expect(project(orchard).checks).toEqual(was);
  await toGroup(page, "Work");
  await saving(page).click();
  await expect(saving(page)).toHaveCount(0);
  expect(orchard.sent()).toHaveLength(2);
  expect(orchard.sent()[1]).toMatchObject({
    path: "/api/projects/prj-orchard/settings",
    body: { name: "Orchard two", base: "main", checks: [was[1], { name: "Ports", command: ["dotnet", "test", "My App"], loopback: true }], was: { name: "Orchard two", base: "next", checks: was } },
  });
});

test("the settings show one group at a time, each at its own address, and Back leads to the one before", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/settings");
  const all: [Group, string, string[]][] = [
    ["General", "", ["Name", "Icon, color and key", "Folder", "Archive"]],
    ["Lead", "/lead", ["Project Lead", "Who accepts results"]],
    ["Work", "/work", ["Agent for new tasks (default)", "Work starts from", "Trying a result", "What workers reported", "Repository checks", "Recovery journey"]],
    ["Always needs a person", "/person", ["Start an agent", "Accept a result", "Push a commit", "Open a pull request", "Answer on a pull request", "Merge a pull request", "Open a flag for more people", "Change anything else outside Orchard"]],
    ["Connections", "/connections", ["On GitHub", "Your own tools"]],
  ];
  const at = async ([group, address, names]: (typeof all)[number]) => {
    await expect(page.getByRole("main").getByRole("heading", { level: 3 })).toHaveText(names);
    expect(page.url()).toBe(`${orchard.url}#/projects/prj-orchard/settings${address}`);
    await expect(groups(page).locator("[aria-current=page]")).toHaveText(group);
  };
  for (const one of all) {
    await groups(page).getByRole("link", { name: one[0], exact: true }).click();
    await at(one);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    for (const link of await groups(page).getByRole("link").all()) await expect(link).toBeInViewport({ ratio: 1 });
    await audit(page);
  }
  for (const one of all.slice(0, -1).reverse()) {
    await page.goBack();
    await at(one);
  }
  await page.goto(`${orchard.url}#/projects/prj-orchard/settings/constructor`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("There is nothing at this address");
});

test("what is not saved is marked at its group, and no save takes along another group", async ({ page, orchard }) => {
  await settings(orchard, page, "General");
  const begun = groups(page).getByRole("link", { name: /not saved yet/ });
  await expect(begun).toHaveCount(0);
  await page.getByLabel("Name", { exact: true }).fill("");
  await expect(begun).toHaveText([/^General/]);
  await expect(page.getByText("This also saves what you changed under")).toHaveCount(0);
  await toGroup(page, "Work");
  await expect(page.getByText("This also saves what you changed under General.")).toHaveCount(0);
  await page.getByLabel("A line beside the link").fill("Mine");
  await toGroup(page, "Connections");
  await page.getByLabel("Repository on GitHub").fill("tide/timer");
  await groups(page).getByRole("link", { name: "Lead" }).click();
  await page.getByRole("button", { name: "Change the Lead" }).click();
  await takes(page, /^Nobody/);
  await expect(begun).toHaveText([/^General/, /^Lead/, /^Work/, /^Connections/]);
  await audit(page);
  // What was begun is open again, so nobody has to look for it.
  await toGroup(page, "General");
  await groups(page).getByRole("link", { name: /^Lead/ }).click();
  await expect(page.getByRole("button", { name: "Save without a Lead" })).toBeVisible();
  await expect(saving(page)).toHaveCount(0);
  await groups(page).getByRole("link", { name: /^General/ }).click();
  await expect(groups(page).getByRole("link", { name: /^General/ })).toBeFocused();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("");
  await page.getByLabel("Name", { exact: true }).fill("Orchard two");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings of Orchard two");
  await expect(begun).toHaveText([/^Lead/, /^Work/, /^Connections/]);
  // Another one's change is nothing that the owner began.
  project(orchard).name = "Theirs";
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings of Theirs");
  await expect(begun).toHaveCount(3);
});

test("a project without checks says calmly what counts instead", async ({ page, orchard }) => {
  project(orchard).checks = [];
  await settings(orchard, page);
  const checks = page.getByRole("region", { name: "Checks", exact: true });
  await expect(checks).toContainText("None here, so nothing tests a new task’s result before you accept it. The checks of your repository count at its pull request, once you say under Connections where it is on GitHub. Agents read in AGENTS.md how to verify their work.");
  await expect(checks).not.toContainText("on every saved commit");
  // Trying a result takes its downloads from the same folder.
  await expect(checks.getByText("If a check wants to download something")).toBeVisible();
  await audit(page);
  project(orchard).upstream = { host: "github.com", repository: "tide/timer", branch: "next" };
  project(orchard).checks = [{ name: "Lint", command: ["true"] }];
  orchard.mock.changed([], ["prj-orchard"]);
  await checks.getByRole("button", { name: "Remove Lint" }).click();
  await expect(checks).toContainText("None, once you save this. The checks of your repository count at its pull request. Agents");
});

test("what the owner took from the Lead stays away while they look at another group", async ({ page, orchard }) => {
  await settings(orchard, page, "Lead");
  const may = page.getByRole("checkbox", { name: "A worker’s question may start the Lead" });
  const lead = groups(page).getByRole("link", { name: /^Lead/ });
  await page.getByRole("button", { name: "Change the Lead" }).click();
  await may.uncheck();
  await toGroup(page, "Work");
  await expect(lead).toHaveAccessibleName(/not saved yet/);
  await lead.click();
  await expect(may).not.toBeChecked();
  await page.getByRole("button", { name: "Save this Lead" }).click();
  await expect.poll(() => orchard.sent().at(-1)?.body).toMatchObject({ startsItself: false, was: { startsItself: true } });
  await expect(lead).toHaveAccessibleName("Lead");
});

test("a choice for pull requests and pasted checks are marked too, and open again", async ({ page, orchard }) => {
  project(orchard).upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" };
  await settings(orchard, page, "Connections");
  const begun = groups(page).getByRole("link", { name: /not saved yet/ });
  const [gh, worker] = [page.getByRole("radio", { name: "GitHub’s program gh" }), page.getByRole("radio", { name: "The worker of a task, if it asks for one" })];
  for (const one of [gh, worker]) {
    await one.check();
    await groups(page).getByRole("link", { name: "Work" }).click();
    await expect(begun).toHaveText([/^Connections/]);
    await begun.click();
    await expect(one).toBeChecked();
    await page.getByRole("radio", { name: one === gh ? "Pull request" : "Only you" }).check();
    await expect(begun).toHaveCount(0);
  }
  await groups(page).getByRole("link", { name: "Work" }).click();
  await page.getByText("Paste several checks").click();
  await page.getByLabel("Table with a name").fill("Ports");
  await groups(page).getByRole("link", { name: "Lead" }).click();
  await begun.click();
  await expect(page.getByLabel("Table with a name")).toHaveValue("Ports");
  await expect(page.getByLabel("Table with a name")).toBeVisible();
});

test("what only counted with a choice, or with the repository, is not left behind as begun", async ({ page, orchard }) => {
  project(orchard).upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" };
  await settings(orchard, page, "Connections");
  const begun = groups(page).getByRole("link", { name: /not saved yet/ });
  const worker = page.getByRole("radio", { name: "The worker of a task, if it asks for one" });
  await worker.check();
  await page.getByRole("checkbox", { name: "Always as a draft" }).uncheck();
  await expect(begun).toHaveCount(1);
  await page.getByRole("radio", { name: "Only you" }).check();
  await expect(begun).toHaveCount(0);
  await worker.check();
  await page.getByRole("radio", { name: "GitHub’s program gh" }).check();
  await expect(begun).toHaveCount(1);
  await page.getByRole("button", { name: "Stop reading it" }).click();
  await expect(page.getByText("Not connected. Orchard looks only at your folder.")).toBeVisible();
  await expect(begun).toHaveCount(0);
});

test("Back and Forward between groups put the page where it was, also from a second link to the same group", async ({ page, orchard }) => {
  project(orchard).checks = [];
  delete project(orchard).upstream;
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 });
  await orchard.open("projects/prj-orchard/settings");
  await groups(page).getByRole("link", { name: "Work" }).click();
  await expect(page.getByRole("heading", { name: "Checks", exact: true })).toBeVisible();
  const link = page.getByRole("region", { name: "Checks", exact: true }).getByRole("link", { name: "Connections" });
  await link.evaluate((it) => it.scrollIntoView({ block: "center" }));
  const y = await page.evaluate(() => scrollY);
  expect(y).toBeGreaterThan(100);
  await link.click();
  await expect(groups(page).getByRole("link", { name: "Connections" })).toBeFocused();
  const moved = () => page.evaluate((y) => Math.abs(scrollY - y), y);
  await page.goBack();
  await expect(link).toBeFocused();
  await expect.poll(moved).toBeLessThanOrEqual(2);
  await page.goBack();
  await page.getByLabel("Name", { exact: true }).focus();
  await page.goForward();
  await expect(link).toBeInViewport();
  // A focus that comes late would scroll it away again.
  await page.waitForTimeout(200);
  expect(await moved()).toBeLessThanOrEqual(2);
  await expect(groups(page).getByRole("link", { name: "Work" })).toBeFocused();
  // What the link was for is done there, so it is gone. The other one to the same group is no place to go back to.
  await link.click();
  await expect(groups(page).getByRole("link", { name: "Connections" })).toBeFocused();
  project(orchard).upstream = { host: "github.com", repository: "tide/timer", branch: "next" };
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(page.getByText("github.com/tide/timer").first()).toBeVisible();
  const there = await page.evaluate(() => scrollY);
  await page.goBack();
  await expect(page.getByText("None here, so nothing tests")).toBeInViewport();
  await expect(link).toHaveCount(0);
  expect(there).toBeLessThan(50);
  await expect.poll(moved).toBeLessThanOrEqual(20);
  // The groups stay, and with them the focus.
  await expect(groups(page).getByRole("link", { name: "Connections" })).toBeFocused();
});

test("a link about one setting opens its group right there", async ({ page, orchard }) => {
  project(orchard).checks = [];
  await orchard.open("projects/prj-orchard/accepts?workflow=flow-build");
  await page.getByRole("radio", { name: "The Lead, and you when it is unsure" }).first().check();
  await page.getByRole("link", { name: "Add a check" }).first().click();
  await expect(page.getByRole("heading", { name: "Checks", exact: true })).toBeFocused();
  await expect(page.getByRole("heading", { name: "Checks", exact: true })).toBeInViewport();
});

test("several checks are pasted at once, read in their fields and only then saved", async ({ page, orchard }) => {
  const had = structuredClone(project(orchard).checks);
  await settings(orchard, page);
  await page.getByText("Paste several checks").click();
  const table = page.getByLabel("Table with a name and a command in each row");
  const fill = page.getByRole("button", { name: "Fill them in" });
  await table.fill("Ports\tjust ports\nand more");
  await fill.click();
  await expect(page.getByText("Line 2 is not a name and a command. Nothing was added.")).toBeVisible();
  await expect(saving(page)).toHaveCount(0);
  await expect(table).toHaveValue("Ports\tjust ports\nand more");

  await table.fill("| Name | Command |\n|---|---|\n| Ports | `just ports` |\n| Both | `sh -c 'a && b'` |");
  await audit(page);
  await fill.click();
  const n = had.length + 1;
  await expect(page.getByLabel(`Name of check ${n}`, { exact: true })).toBeFocused();
  await expect(page.getByText("2 added. Read them above, then save.")).toBeVisible();
  await expect(page.getByLabel(`Command of check ${n}`)).toHaveValue("just ports");
  await expect(page.getByLabel(`Command of check ${n + 1}`)).toHaveValue("sh -c 'a && b'");
  expect(orchard.sent()).toHaveLength(0);
  await saving(page).click();
  await expect(saving(page)).toHaveCount(0);
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body).toMatchObject({ checks: [...had, { name: "Ports", command: ["just", "ports"] }, { name: "Both", command: ["sh", "-c", "a && b"] }] });
});

test("a command is tried as it is typed, and its end is never shown under another one", async ({ page, orchard }) => {
  const { mock } = orchard;
  await settings(orchard, page);
  const [first, second] = [page.getByRole("listitem").filter({ has: page.getByLabel("Name of check 1") }), page.getByRole("listitem").filter({ has: page.getByLabel("Name of check 2") })];
  await page.getByLabel("Name of check 1").fill("Tests");
  await page.getByLabel("Command of check 1").fill("cargo test --locked");
  await first.getByRole("button", { name: "Try Tests" }).click();
  await expect(first).toContainText("Being tried on next a4576e1, without a network. It ends after 30 minutes at the latest.");
  await expect(first.getByRole("status").filter({ hasText: "Being tried on" })).toBeFocused();
  await expect(second.getByRole("button", { name: /^Try / })).toHaveAccessibleDescription("One command at a time.");
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/projects/prj-orchard/trials", body: { base: "next", check: { name: "Tests", command: ["cargo", "test", "--locked"] } } });
  mock.endTrial("prj-orchard", { state: "fail", output: "could not resolve host" });
  await expect(first).toContainText("Tried on next a4576e1, without a network: it failed");
  await expect(first.getByText("could not resolve host")).toBeVisible();
  await audit(page);

  // Another command has not been tried, and neither has this one on another branch or with a network.
  await page.getByLabel("Command of check 1").fill("cargo test");
  await expect(first).not.toContainText("Tried on");
  await page.getByLabel("Command of check 1").fill("cargo test --locked");
  await expect(first).toContainText("Tried on");
  await page.getByLabel("Branch new work starts from").fill("main");
  await expect(first).not.toContainText("Tried on");
  await page.getByLabel("Branch new work starts from").fill("next");
  await expect(first).toContainText("Tried on");
  await page.getByRole("checkbox").first().check();
  await expect(first).not.toContainText("Tried on");
  await page.getByLabel("Branch new work starts from").fill("main");
  await first.getByRole("button", { name: "Try Tests" }).click();
  await expect(first).toContainText("Being tried on main a4576e1, with this computer’s own network");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ base: "main", check: { loopback: true }, newest: orchard.sent()[0]!.body.requestId });

  // One that runs can be stopped, also if its command is not on the page any more.
  await page.getByLabel("Command of check 1").fill("true");
  await expect(page.getByText("This is being tried on main, with this computer’s own network: cargo test --locked")).toBeVisible();
  await page.getByRole("button", { name: "Stop Tests" }).click();
  await expect.poll(() => orchard.sent().at(-1)!.path).toBe("/api/projects/prj-orchard/trials/stop");
  mock.endTrial("prj-orchard", { state: "cancelled", output: STOPPED });
  await expect(page.getByRole("button", { name: "Stop Tests" })).toHaveCount(0);
  await page.getByLabel("Command of check 1").fill("cargo test --locked");
  await expect(first).toContainText("with this computer’s own network: it was stopped");
  await expect(first.getByText("You stopped it.")).toBeVisible();
  // Trying saves nothing.
  expect(orchard.sent().filter(({ path }) => path.endsWith("/settings"))).toEqual([]);
});

test("a command that cannot work says why, before the tap or after it", async ({ page, orchard }) => {
  await settings(orchard, page);
  const first = page.getByRole("listitem").filter({ has: page.getByLabel("Name of check 1") });
  const command = page.getByLabel("Command of check 1");
  const trying = first.getByRole("button", { name: "Try Repository checks" });
  await command.fill("crago test");
  await trying.click();
  await expect(first).toContainText("Being tried on");
  orchard.mock.endTrial("prj-orchard", { state: "fail", output: noProgram("crago") });
  await expect(first).toContainText("without a network: it failed");
  await expect(first.getByText("Could not run. There is no program with this name: crago")).toBeVisible();

  await command.fill("cargo test ''");
  await expect(trying).toHaveAccessibleDescription("No argument can be empty.");
  await expect(saving(page)).toHaveAccessibleDescription("No argument of a check can be empty.");
  await command.fill("'cargo test --locked'");
  await expect(first).toContainText("take the quotes away");
  await command.fill("just");
  await expect(first).toContainText("Runs just");
  await expect(first).not.toContainText("take the quotes away");

  // The Host would have to guess which of them is meant.
  await page.getByLabel("Name of check 2").fill("Repository checks");
  await expect(saving(page)).toHaveAccessibleDescription("Every check needs a name of its own.");
  await page.getByLabel("Name of check 2").fill("");
  await page.getByLabel("Command of check 2").fill("");
  await expect(saving(page)).toHaveAccessibleDescription("Every check needs a name and a command.");
  expect(orchard.sent()).toHaveLength(1);
});

test("a long output opens at its end", async ({ page, orchard }) => {
  await settings(orchard, page);
  const first = page.getByRole("listitem").filter({ has: page.getByLabel("Name of check 1") });
  await first.getByRole("button", { name: /^Try / }).click();
  await expect(first).toContainText("Being tried on");
  const lines = Array.from({ length: 1200 }, (_, n) => `line ${n + 1}`);
  orchard.mock.endTrial("prj-orchard", { state: "fail", output: [...lines, "the reason"].join("\n").slice(-8000) });
  await expect(first.getByText("The end of its output")).toBeVisible();
  const left = () => first.locator("pre").evaluate((pre) => pre.scrollHeight - pre.scrollTop - pre.clientHeight);
  await expect.poll(left).toBeLessThan(2);
});

test("the owner's own save is never news, also if they went on writing or the answer was lost", async ({ page, orchard }) => {
  const { mock } = orchard;
  await settings(orchard, page, "General");
  const name = page.getByLabel("Name", { exact: true });
  const newer = page.getByRole("group", { name: "Changed since you began" });
  const pendingChange = mock.holdChange();
  await name.fill("One");
  await pendingChange.asked;
  expect(orchard.sent()).toHaveLength(1);
  await name.fill("One two");
  pendingChange.release();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings of One");
  await expect(newer).toHaveCount(0);
  await expect(page.getByText(/Saved elsewhere/)).toHaveCount(0);
  await expect(name).toHaveValue("One two");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings of One two");
  expect(orchard.sent().at(-1)!.body.was).toBe("One");

  await name.fill("Three");
  mock.loseAnswers = true;
  await expect.poll(() => project(orchard).name).toBe("Three");
  mock.loseAnswers = false;
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings of Three", { timeout: 15_000 });
  await expect(newer).toHaveCount(0);
  await expect(page.getByText(/Saved elsewhere/)).toHaveCount(0);
  await expect(saving(page)).toHaveCount(0);
});

test("settings that were not saved survive a lost sign-in, and still know what they were written for", async ({ page, orchard }) => {
  await settings(orchard, page);
  await page.getByLabel("Command of check 1").fill("just check");
  orchard.mock.endSessions();
  await expect(page.getByText("What you were writing is still here")).toBeVisible();
  project(orchard).name = "Theirs";
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Command of check 1")).toHaveValue("just check");
  await expect(page.getByRole("button", { name: "Go on with what I wrote" })).toHaveCount(0);
  await toGroup(page, "General");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Theirs");
  await toGroup(page, "Work");
  await saving(page).click();
  await expect(saving(page)).toHaveCount(0);
  expect(project(orchard)).toMatchObject({ name: "Theirs", checks: [{ command: ["just", "check"] }, {}] });
});

test("an old draft never gives a check the network back that was taken away elsewhere", async ({ page, orchard }) => {
  project(orchard).checks[0]!.loopback = true;
  await settings(orchard, page);
  await page.getByLabel("Name of check 2").fill("Mine");
  delete project(orchard).checks[0]!.loopback;
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(page.getByText("what you changed stays, and everything else becomes what is saved now")).toBeVisible();
  await page.getByRole("button", { name: "Go on with what I wrote" }).click();
  await expect(page.getByRole("checkbox").first()).not.toBeChecked();
  await saving(page).click();
  await expect(saving(page)).toHaveCount(0);
  expect(orchard.sent()[0]!.body.checks).toMatchObject([{ name: "Repository checks" }, { name: "Mine" }]);
  expect(project(orchard).checks[0]).not.toHaveProperty("loopback");
});

test("settings that changed elsewhere are not written over unseen", async ({ page, orchard }) => {
  await settings(orchard, page, "General");
  await page.getByLabel("Name", { exact: true }).fill("Mine");
  Object.assign(project(orchard), { name: "Theirs", checks: [{ name: "One", command: ["just", "one thing"] }] });
  orchard.mock.changed([], ["prj-orchard"]);
  const newer = page.getByRole("status").filter({ hasText: "Saved elsewhere" });
  await expect(newer).toContainText("Saved elsewhere: Theirs");
  await expect(newer).toContainText("Yours: Mine");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Mine");
  await expect(saving(page)).toHaveCount(0);
  await audit(page);
  await newer.getByRole("button", { name: "Keep mine" }).click();
  await expect(newer).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings of Mine");
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body.was).toBe("Theirs");
  expect(project(orchard).checks).toEqual([{ name: "One", command: ["just", "one thing"] }]);

  await page.getByLabel("Name", { exact: true }).fill("Mine again");
  project(orchard).name = "Theirs again";
  orchard.mock.changed([], ["prj-orchard"]);
  await newer.getByRole("button", { name: "Use saved" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Theirs again");
  expect(orchard.sent()).toHaveLength(1);
});

test("a task keeps its older checks until the owner takes the new ones, also beside the approval", async ({ page, orchard }) => {
  const { mock } = orchard;
  const older = structuredClone(project(orchard).checks);
  await settings(orchard, page);
  await page.getByLabel("Command of check 2").fill("cargo test --workspace");
  await saving(page).click();
  const list = page.getByRole("main").getByText(/keeps? older checks/);
  await list.click();
  await page.getByRole("main").getByRole("link", { name: "Refuse late saves from a stopped worker" }).click();
  const now = structuredClone(project(orchard).checks);
  const group = page.getByRole("group", { name: "Older checks" });
  await expect(group).toContainText("Of this taskRepository checks: mise exec -- node scripts/check.mjsRecovery journey: cargo test --locked --test recovery");
  await expect(group).toContainText("Recovery journey: cargo test --workspace");
  await audit(page);
  await group.getByRole("button", { name: "Use the new checks for this task" }).click();
  await expect(group).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Must pass" })).toBeFocused();
  // What the older command found says nothing about the new one.
  const checks = () => mock.phase("t-late-build")[0].checks.map(({ name, state }) => `${name}: ${state}`);
  expect(checks()).toEqual(["Repository checks: pass", "Recovery journey: running"]);
  await expect(page.getByRole("main")).toContainText(/Recovery journey.{0,40}Running/i);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-late/checks", body: { checks: now, was: older } });

  // An approval does not take them by itself, so it says so. Taking them first is no news to read about.
  const logs = mock.task("t-logs");
  mock.addRevision(logs, `${logs.design.latest.text}

## Later

More.`, "Lead");
  await page.goto(`${orchard.url}#/tasks/t-logs?show=design`);
  const approve = page.getByRole("region", { name: /^Approve r/ });
  await expect(approve).toContainText("This task keeps its checks from its first approval.");
  await audit(page);
  await approve.getByRole("button", { name: "Use the new checks for this task" }).click();
  await expect(group).toHaveCount(0);
  await expect(page.getByText("Changed while you were here:")).toHaveCount(0);

  // What another window takes is news, also beside the approval.
  project(orchard).olderChecks = [{ taskId: "t-logs", title: logs.title, checks: older }];
  mock.changed([], ["prj-orchard"]);
  await expect(dock(page).getByText("Changed while you were here: the checks that count for this task")).toBeVisible();
  await expect(dock(page).getByRole("button", { name: /^Approve/ })).toHaveAttribute("aria-disabled", "true");
  await dock(page).getByRole("button", { name: "I read what changed" }).click();
  delete project(orchard).olderChecks;
  mock.changed([], ["prj-orchard"]);
  await expect(dock(page).getByText("Changed while you were here: the checks that count for this task")).toBeVisible();

  // If the list changes under the tap, the owner reads it first.
  project(orchard).olderChecks = [{ taskId: "t-logs", title: logs.title, checks: older }];
  mock.changed([], ["prj-orchard"]);
  await page.goto(`${orchard.url}#/projects/prj-orchard/settings/work`);
  await list.click();
  await page.getByRole("main").getByRole("link", { name: mock.world.projects[0]!.olderChecks![0]!.title }).click();
  const opened = beside(page, "Checks").getByRole("group", { name: "Older checks" });
  await expect(opened).toBeVisible();
  project(orchard).checks = [{ name: "Other", command: ["true"] }];
  mock.changed([], ["prj-orchard"]);
  await expect(opened.getByText("Changed while you were here: the checks of the project")).toBeVisible();
  await expect(opened.getByRole("button", { name: "Use the new checks for this task" })).toHaveAttribute("aria-disabled", "true");
});

test("a result says that its checks are older ones, and other ones withdraw accepting", async ({ page, orchard }) => {
  const { mock } = orchard;
  const older = structuredClone(project(orchard).checks);
  await orchard.open("tasks/t-late");
  const result = page.getByRole("region", { name: "Result of Build" });
  const accept = dock(page).getByRole("button", { name: /^Accept/ });
  await expect(accept).toHaveAttribute("aria-disabled", "false");
  await expect(result.getByText(/^The project has other checks now\./)).toHaveCount(0);

  // The same names and other commands: nothing else on the card would tell.
  project(orchard).checks = older.map((check) => ({ ...check, command: ["true"] }));
  project(orchard).olderChecks = [{ taskId: "t-late", title: mock.task("t-late").title, checks: older }];
  mock.changed([], ["prj-orchard"]);
  await expect(result.getByText(/^The project has other checks now\./)).toBeVisible();
  await expect(dock(page).getByText("Changed while you were here: the checks of the project")).toBeVisible();
  await expect(accept).toHaveAttribute("aria-disabled", "true");
  await audit(page);
  await result.getByRole("link", { name: /^Checks/ }).click();
  await expect(page.getByRole("group", { name: "Older checks" })).toBeVisible();
});

test("an approval waits for the project, and neither its late arrival nor the owner's own tap is news", async ({ page, orchard }) => {
  const { mock } = orchard;
  const logs = mock.task("t-logs");
  mock.addRevision(logs, `${logs.design.latest.text}\n\n## Later\n\nMore.`, "Lead");
  let answer = () => {};
  const held = new Promise<void>((go) => { answer = go; });
  await page.route("**/api/projects", async (route) => { await held; await route.continue(); });
  await orchard.open("tasks/t-logs?show=design");
  const button = await startLater(page);
  await expect(button).toHaveAttribute("aria-disabled", "true");
  answer();
  await expect(button).toHaveAttribute("aria-disabled", "false");
  // The task keeps what it had, so the approval means the same as before.
  const { checks } = project(orchard);
  Object.assign(project(orchard), { checks: [{ name: "New", command: ["true"] }], olderChecks: [{ taskId: "t-logs", title: logs.title, checks }] });
  mock.changed([], ["prj-orchard"]);
  const older = page.getByRole("group", { name: "Older checks" });
  await older.getByRole("button", { name: "Use the new checks for this task" }).click();
  await expect(older).toHaveCount(0);
  await expect(button).toHaveAttribute("aria-disabled", "false");
  await expect(page.getByText("Changed while you were here:")).toHaveCount(0);
});

test("a refused branch stays as it was typed", async ({ page, orchard }) => {
  await settings(orchard, page);
  await page.getByLabel("Branch new work starts from").fill("nowhere");
  await saving(page).click();
  await expect(page.getByRole("alert")).toContainText("There is no branch nowhere.");
  await expect(page.getByRole("alert")).toBeFocused();
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("nowhere");
});

test("the owner says where the project is on GitHub, and reads why it cannot be read", async ({ page, orchard }) => {
  await settings(orchard, page, "Connections");
  const connect = page.getByRole("button", { name: "Read this branch" });
  await expect(connect).toHaveAccessibleDescription("Enter the repository.");
  await page.getByLabel("Repository on GitHub").fill("timer");
  await expect(connect).toHaveAccessibleDescription("Write it as owner/name, or paste its address.");
  await page.getByLabel("Repository on GitHub").fill("https://github.com/tide/timer.git");
  await page.getByLabel("Branch you merge into").fill("nowhere");
  await connect.click();
  await expect(page.getByText("The branch nowhere at github.com/tide/timer could not be read")).toBeVisible();
  await page.getByLabel("Branch you merge into").fill("next");
  await audit(page);
  await connect.click();
  const part = page.getByRole("region", { name: "On GitHub" });
  await expect(part).toContainText("Orchard reads the branch next of github.com/tide/timer.");
  await expect(part).toContainText("Last read");
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/projects/prj-orchard/upstream", body: { upstream: { host: "github.com", repository: "tide/timer", branch: "next" } } });

  const opens = part.getByRole("group", { name: "Who opens a pull request that you send" });
  const save = part.getByRole("button", { name: "Save who opens them" });
  await expect(opens.getByRole("radio", { name: "Pull request" })).toBeChecked();
  await expect(save).toHaveCount(0);
  await opens.getByRole("radio", { name: "GitHub’s program gh" }).check();
  await audit(page);
  await save.click();
  await expect(save).toHaveCount(0);
  await expect(opens.getByRole("radio", { name: "GitHub’s program gh" })).toBeChecked();
  await expect(part).not.toContainText("Changed while you were here");
  const at = { host: "github.com", repository: "tide/timer", branch: "next" };
  expect(orchard.sent().at(-1)!.body).toMatchObject({ upstream: { ...at, opens: "gh" }, was: at });

  Object.assign(project(orchard).upstream!, { problem: "Could not resolve host: github.com", problemSince: "2026-12-21T09:00:00Z" });
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(part).toContainText("It cannot be read since");
  await expect(part).toContainText("Until then it goes by what it read last.");
  await audit(page);
  const apart = "main in your folder is at aaaaaaaaaaaa, and next at github.com/tide/timer is at bbbbbbbbbbbb. Each has commits that the other has not.";
  delete project(orchard).upstream!.problemSince;
  project(orchard).upstream!.problem = apart;
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(part).toContainText(apart);
  await expect(part).not.toContainText("It cannot be read");
  await part.getByRole("button", { name: "Stop reading it" }).click();
  await expect(page.getByLabel("Repository on GitHub")).toBeVisible();
  expect(orchard.sent().at(-1)!.body).toMatchObject({ was: { ...at, opens: "gh" } });
  await expect(page.getByLabel("Repository on GitHub")).toHaveValue("");
});

test("write to the Lead at work and at rest, always with the same button", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-orchard?panel=lead.prj-orchard");
  await expect(page.getByRole("heading", { name: "The Lead of Orchard" })).toBeVisible();
  const talk = page.getByRole("log", { name: "What you and the Lead wrote" });
  const field = page.getByRole("textbox", { name: FIELD });
  const [send, stop] = [SEND, /^Stop$/].map((name) => page.getByRole("button", { name }));
  const mine = page.getByRole("group", { name: "You" });
  await expect(talk).toContainText("The question about kept edits.");
  await expect(talk.getByText("The Lead").first()).toBeVisible();
  await expect(stop!).toBeVisible();
  await expect(send!).toHaveAccessibleDescription("Write your message first.");
  await audit(page);
  await field.fill("  Look at the guide too.  ");
  await expect(stop!).toBeVisible();
  await page.keyboard.press("Shift+Enter");
  await expect(field).toHaveValue("  Look at the guide too.  \n");
  if (test.info().project.name === "phone") await send!.click();
  else await page.keyboard.press("Enter");
  await expect(mine.last()).toHaveText(/^Look at the guide too\.Waits in line · \d\d:\d\dChangeTake backInterrupt now$/);
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/projects/prj-orchard/lead/messages", body: { text: "Look at the guide too.", accountId: "acc-codex", generation: 4, working: true, newest: 2 } });
  // It answers and ends while the owner writes the next one. Their words stay, and the same button sends them.
  await field.fill("And the logs?");
  mock.leadReplies("prj-orchard", "I did. **Nothing** is missing there.");
  await expect(talk.getByText("I did. Nothing is missing there.")).toBeVisible();
  await expect(page.getByRole("group", { name: "What changed" })).toHaveCount(0);
  await send!.click();
  await expect(mine.last()).toContainText("Waits in line");
  mock.leadReads("prj-orchard");
  await expect(mine.last()).not.toContainText("Waits in line");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ text: "And the logs?", generation: 4, working: false, newest: 4 });
  mock.leadReplies("prj-orchard", "They are fine.");
  await expect(talk.getByText("They are fine.")).toBeVisible();
  await expect(send!).toHaveAccessibleDescription("Write your message first.");
  await field.fill("x".repeat(4001));
  await expect(page.getByText("The message has 4001 characters. At most 4000 are possible.")).toBeVisible();
});

test("a message to the Lead that waits goes out without more words, and the page says how the last run ended", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lead = mock.project("prj-pack").lead!;
  const at = new Date().toISOString();
  Object.assign(lead, { status: "stopped", run: { generation: 4, accountId: "acc-claude", ownLogins: true, startedAt: at, endedAt: at, ending: "stopped", detail: "You stopped it.", publication: 0, revision: 0 } });
  mock.world.logs.set("lead prj-pack", [{ n: 1, run: 4, at, kind: "ran", text: "gh pr list" }]);
  mock.leftForLead("prj-pack", "Is the review skill still too long?");
  // Nothing was said before it, so it stands in the conversation. By the clock it could be later than the log.
  mock.world.leadTalk.get("prj-pack")![0]!.at = at;
  await orchard.open("projects/prj-pack?panel=lead.prj-pack");
  const talk = page.getByRole("log");
  await expect(talk).toContainText(/It was stopped at .*\. You stopped it\./);
  await expect(talk.getByRole("group", { name: "You" })).toContainText("Not read yet");
  await page.getByRole("button", { name: "Send it now" }).click();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body).toMatchObject({ generation: 4, working: false, newest: 1 });
  expect(orchard.sent()[0]!.body).not.toHaveProperty("text");
  // Without a Lead what was written stays, and the same field begins with a new one.
  delete mock.project("prj-pack").lead;
  mock.changed([], ["prj-pack"]);
  await expect(page.getByText("Engineering pack has no Lead yet.")).toBeVisible();
  await expect(talk).toContainText("Is the review skill still too long?");
  await page.getByRole("textbox", { name: FIELD }).fill("Go on");
  await expect(page.getByRole("button", { name: SEND })).toHaveAccessibleDescription(/Choose a model for the Lead first\./);
  expect(orchard.sent()).toHaveLength(1);
});


const said = (orchard: Orchard, id = "prj-orchard") => orchard.mock.world.leadTalk.get(id)!.filter((one) => one.from === "owner").map((one) => one.text);

test.describe("without a service worker, which can take a request past the route", () => {
  test.use({ serviceWorkers: "block" });
  test("a message that may not have arrived goes out again as it was, also if another way is the usual one meanwhile", async ({ page, orchard }) => {
    await orchard.open("projects/prj-orchard?panel=lead.prj-orchard");
    const field = page.getByRole("textbox", { name: FIELD });
    const send = page.getByRole("button", { name: SEND });
    let lose = () => {};
    const lost = new Promise<void>((done) => { lose = done; });
    await page.route("**/prj-orchard/lead/messages", async (route) => { if (route.request().method() !== "POST") return route.fallback(); await lost; await route.abort(); });
    await field.fill("Do it once");
    await send.click();
    await page.evaluate(() => localStorage.setItem("orchard.settings", '{"sends":"interrupt"}'));
    await page.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "orchard.settings" })));
    lose();
    await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
    // It is named after what it does once more, and leaves no choice.
    await expect(send).toHaveText("Queue");
    await expect(page.getByRole("button", { name: "Other ways to send" })).toHaveCount(0);
    await expect(send).toHaveAccessibleDescription("");
    await page.unroute("**/prj-orchard/lead/messages");
    await send.click();
    await expect(field).toHaveValue("");
    expect(said(orchard).slice(1)).toEqual(["Do it once"]);
  });
});

test("a link beside words that may have arrived has room for a finger in any font", async ({ page, orchard }) => {
  test.skip(test.info().project.name !== "phone", "Only a finger needs it.");
  await orchard.open("projects/prj-orchard?panel=lead.prj-orchard");
  await page.getByRole("textbox", { name: FIELD }).fill("Do this too");
  orchard.mock.leavesAtTap = true;
  await page.getByRole("button", { name: SEND }).click();
  await expect(page.getByRole("alert")).toContainText("not known whether this happened");
  orchard.mock.up = true;
  const link = page.getByRole("button", { name: "Change it", exact: true });
  await expect(link).toBeVisible();
  // Another font gives the line another height, and what stands above it moves it by parts of a pixel, which the browser rounds.
  const missed = await link.evaluate((el) => [16, 17, 18, 19, 19.56, 20, 21, 22].flatMap((height) => [0, 0.25, 0.5, 0.75].flatMap((moved) => {
    el.style.lineHeight = `${height}px`;
    el.parentElement!.style.marginTop = `${moved}px`;
    el.scrollIntoView({ block: "center" });
    const { left, top, height: now } = el.getBoundingClientRect();
    if (Math.abs(now - height) > 0.1) return [`${height} px became ${now}`];
    return [-20, 20].filter((d) => document.elementFromPoint(left + 20, top + now / 2 + d) !== el).map((d) => `${height} px high and moved by ${moved}: ${d}`);
  })));
  expect(missed).toEqual([]);
});

test("a message to the Lead whose answer was lost arrives once, whatever happens meanwhile", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-orchard?panel=lead.prj-orchard");
  const field = page.getByRole("textbox", { name: FIELD });
  const send = page.getByRole("button", { name: SEND });
  // It arrived, and only the answer was lost.
  await field.fill("Do it once");
  mock.loseAnswers = true;
  await send.click();
  await expect(tray(page)).toContainText("Do it once");
  mock.loseAnswers = false;
  await expect(field).toHaveValue("");
  await expect(field).toBeEnabled();
  await expect(page.getByText("not known whether this")).toHaveCount(0);
  // It did not arrive. Meanwhile the Lead says something, and the same tap is still safe.
  await field.fill("Do this too");
  mock.leavesAtTap = true;
  await send.click();
  await expect(page.getByRole("alert")).toContainText("not known whether this happened");
  await expect(field).toBeDisabled();
  mock.up = true;
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  await expect(field).toHaveValue("Do this too");
  await expect(send).toHaveAccessibleDescription("");
  await expect(page.getByRole("button", { name: "Other ways to send" }), "the same tap goes out again").toHaveCount(0);
  await audit(page);
  if (test.info().project.name === "phone") {
    // Every width breaks the sentence with the link in it elsewhere.
    const size = page.viewportSize()!;
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ ...size, width });
      await audit(page);
    }
    await page.setViewportSize(size);
  }
  await send.click();
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  expect(said(orchard).slice(1)).toEqual(["Do it once", "Do this too"]);
  // The session ends before the answer. What was written is there again after the sign-in, unless it arrived.
  await field.fill("And that");
  const pendingChange = mock.holdChange();
  await send.click();
  await pendingChange.asked;
  await expect(field).toBeDisabled();
  mock.endSessions();
  await expect(page.getByLabel("One-time code")).toBeVisible();
  pendingChange.release();
  await expect.poll(() => said(orchard).length).toBe(4);
  await page.getByLabel("One-time code").fill(mock.code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(tray(page)).toContainText("And that");
  await expect(field).toHaveValue("");
  await expect(field).toBeEnabled();
  expect(said(orchard)).toHaveLength(4);
});

test("a tap to the Lead that rests on something older is refused after a lost answer, and what was written can be sent anew", async ({ page, orchard }) => {
  const { mock } = orchard;
  let free = Promise.resolve();
  let go = () => {};
  await page.route("**/lead/messages", async (route) => { if (route.request().method() === "GET") await free; await route.fallback(); });
  await orchard.open("projects/prj-orchard?panel=lead.prj-orchard");
  const field = page.getByRole("textbox", { name: FIELD });
  await field.fill("Look again");
  mock.leavesAtTap = true;
  await page.getByRole("button", { name: SEND }).click();
  await expect(field).toBeDisabled();
  // Brought back sooner, the browser would send the tap once more by itself. Stop says it too, only for a screen reader.
  await expect(page.getByText("Off until Orchard answers again.").last()).toBeVisible();
  mock.leadReplies("prj-orchard", "I am done.");
  free = new Promise((done) => (go = done));
  mock.up = true;
  go();
  await expect(page.getByRole("log")).toContainText("I am done.");
  const button = page.getByRole("button", { name: SEND });
  await button.click();
  await expect(page.getByRole("alert")).toContainText("This has changed since the page showed it.");
  await expect(field).toHaveValue("Look again");
  await expect(field).toBeEnabled();
  await button.click();
  await expect(field).toHaveValue("");
  expect(said(orchard).slice(1)).toEqual(["Look again"]);
  expect(mock.project("prj-orchard").lead!.run!.generation).toBe(5);
});

test("the field for the Lead is locked while a message is sent, and stays in view while messages come in", async ({ page, orchard }) => {
  const { mock } = orchard;
  for (let i = 0; i < 20; i++) mock.leftForLead("prj-orchard", `Line ${i}`);
  await orchard.open("projects/prj-orchard?panel=lead.prj-orchard");
  const field = page.getByRole("textbox", { name: FIELD });
  const send = page.getByRole("button", { name: SEND });
  // A long conversation opens at its end.
  await expect(field).toBeInViewport({ ratio: 1 });
  await field.fill("First");
  const pendingChange = mock.holdChange();
  await send.click();
  await pendingChange.asked;
  await expect(field).toBeDisabled();
  pendingChange.release();
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await page.keyboard.type("Second");
  mock.leadReplies("prj-orchard", Array.from({ length: 30 }, (_, i) => `Answer ${i}`).join("\n"));
  await expect(page.getByRole("log")).toContainText("Answer 29");
  await expect(field).toBeInViewport({ ratio: 1 });
  await expect(field).toHaveValue("Second");
  await expect(field).toBeFocused();
});

test("a message goes to a Lead at work whatever a start would cost, and the line at the field says who pays", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-orchard?panel=lead.prj-orchard");
  const field = page.getByRole("textbox", { name: FIELD });
  await field.fill("One more thing");
  const codex = mock.world.accounts.find((one) => one.id === "acc-codex")!;
  codex.pays = "Paid by use, which has changed.";
  codex.billed = "by_use";
  mock.changed();
  const send = page.getByRole("button", { name: SEND });
  await expect.poll(() => page.evaluate(() => fetch("/api/accounts", { headers: { "x-orchard-page-key": localStorage.getItem("orchard.page-key")! } }).then((answer) => answer.text()))).toContain("which has changed");
  await send.click();
  await expect(field).toHaveValue("");
  mock.leadReplies("prj-orchard", "Done.");
  await expect(page.getByRole("log").getByText("Done.")).toBeVisible();
  await page.getByRole("button", { name: /^Who answers: Codex/ }).click();
  await expect(page.getByRole("dialog").getByText("Paid by use, which has changed.")).toBeVisible();
});

test("the owner says how a result is tried, changes it and takes it away", async ({ page, orchard }) => {
  const had = structuredClone(project(orchard).howToTry!);
  delete project(orchard).howToTry;
  await settings(orchard, page);
  const part = page.getByRole("region", { name: "Trying a result" });
  const save = part.getByRole("button", { name: "Save how to try it" });
  const command = part.getByLabel("Command that serves the page");
  const opens = part.getByLabel("Address to open");
  const line = part.getByLabel("A line beside the link");
  await expect(save).toHaveAccessibleDescription("Nothing is changed.");
  await expect(opens).toHaveValue("/");
  await expect(part.getByRole("button", { name: "Remove this command" })).toHaveCount(0);
  await opens.fill("needs");
  await expect(save).toHaveAccessibleDescription("Enter the command first.");
  // The table of what cannot work is in try-draft.test.ts.
  await command.fill("vite --port $PORT");
  await expect(part.getByText("Only a shell puts the port in place of $PORT. Write sh -c '…' around the whole command")).toBeVisible();
  await expect(save).toHaveAccessibleDescription("First change the command, above.");
  await command.fill("  sh -c 'vite --port $PORT'  ");
  await expect(part.getByText("Runs sh -c vite --port $PORT")).toBeVisible();
  for (const wrong of ["needs", "//other.example", "/a b", "/\\other.example", ""]) {
    await opens.fill(wrong);
    await expect(save).toHaveAccessibleDescription("The address to open starts with one /, such as /needs, and has no spaces.");
  }
  await opens.fill("/needs");
  await line.fill("x".repeat(201));
  await expect(save).toHaveAccessibleDescription("The line beside the link has at most 200 characters.");
  await line.fill("");
  await audit(page);
  // It is no part of the other settings, and those do not wait for it.
  await expect(saving(page)).toHaveCount(0);
  await save.click();
  await expect(save).toHaveAccessibleDescription("Nothing is changed.");
  await expect(part.getByRole("heading")).toBeFocused();
  const first = { command: ["sh", "-c", "vite --port $PORT"], opens: "/needs" };
  const path = "/api/projects/prj-orchard/how-to-try";
  expect(orchard.sent()).toMatchObject([{ path, body: { howToTry: first } }]);
  expect(orchard.sent()[0]!.body).not.toHaveProperty("was");

  await command.fill("sh -c 'npm start'");
  await line.fill("Sample data.");
  await expect(part.getByRole("button", { name: "Remove this command" })).toHaveCount(0);
  await save.click();
  const second = { command: ["sh", "-c", "npm start"], opens: "/needs", note: "Sample data." };
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path, body: { howToTry: second, was: first } });

  // Another window changes it while the owner is about to remove it.
  const remove = part.getByRole("button", { name: "Remove this command" });
  await expect(remove).toHaveAttribute("aria-disabled", "false");
  project(orchard).howToTry = had;
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(part.getByText("Changed while you were here: the command, its address or its line")).toBeVisible();
  await expect(remove).toHaveAttribute("aria-disabled", "true");
  await part.getByRole("button", { name: "I read what changed" }).click();
  // Whoever empties the field to take it away finds the button, and nothing that they wrote is left.
  await line.fill("Mine");
  await expect(remove).toHaveCount(0);
  await command.fill("");
  await expect(save).toHaveAccessibleDescription("Enter the command, or remove it below.");
  await remove.click();
  await expect(line).toHaveValue("");
  await expect(opens).toHaveValue("/");
  await expect(part.getByRole("group", { name: "Changed since you began" })).toHaveCount(0);
  await expect(remove).toHaveCount(0);
  expect(project(orchard).howToTry).toBeUndefined();
  expect(orchard.sent().at(-1)!.body).toMatchObject({ was: had });
  expect(orchard.sent().at(-1)!.body).not.toHaveProperty("howToTry");
});

test("a command to try a result that changed elsewhere is not written over unseen, and a refusal keeps the words", async ({ page, orchard }) => {
  const { mock } = orchard;
  const had = structuredClone(project(orchard).howToTry!);
  await settings(orchard, page);
  const part = page.getByRole("region", { name: "Trying a result" });
  const save = part.getByRole("button", { name: "Save how to try it" });
  const line = part.getByLabel("A line beside the link");
  const newer = part.getByRole("group", { name: "Changed since you began" });
  await line.fill("Mine");
  await page.goto(`${orchard.url}#/settings`);
  await page.goBack();
  await expect(line).toHaveValue("Mine");
  const theirs = { command: ["npm", "start"], opens: "/theirs" };
  project(orchard).howToTry = theirs;
  mock.changed([], ["prj-orchard"]);
  await expect(newer).toContainText("Commandnpm start");
  await expect(newer).toContainText("Opens/theirs");
  await expect(newer).toContainText("Beside itNothing");
  await expect(save).toHaveAccessibleDescription("First decide what counts, above.");
  await audit(page);
  await newer.getByRole("button", { name: "Go on with what I wrote" }).click();
  await save.click();
  await expect.poll(() => orchard.sent().at(-1)?.body).toMatchObject({ howToTry: { ...had, note: "Mine" }, was: theirs });

  await line.fill("Mine again");
  delete project(orchard).howToTry;
  mock.changed([], ["prj-orchard"]);
  await expect(newer).toContainText("The command was removed.");
  await newer.getByRole("button", { name: "Leave it removed" }).click();
  await expect(part.getByLabel("Command that serves the page")).toHaveValue("");

  // The Host counts bytes, and the page leaves that to it.
  await part.getByLabel("Command that serves the page").fill("npm start");
  await part.getByLabel("Address to open").fill(`/${"é".repeat(300)}`);
  await save.click();
  await expect(part.getByRole("alert")).toContainText('The address to open starts with one "/", such as /needs, and has no spaces. Orchard puts the name and the port before it.');
  await expect(part.getByLabel("Command that serves the page")).toHaveValue("npm start");
});

test("a command to try a result that was saved without an answer is not sent twice", async ({ page, orchard }) => {
  const { mock } = orchard;
  await settings(orchard, page);
  const part = page.getByRole("region", { name: "Trying a result" });
  await part.getByLabel("A line beside the link").fill("Three");
  mock.loseAnswers = true;
  await part.getByRole("button", { name: "Save how to try it" }).click();
  await expect.poll(() => project(orchard).howToTry?.note).toBe("Three");
  mock.loseAnswers = false;
  await expect(part.getByRole("button", { name: "Save how to try it" })).toHaveAccessibleDescription("Nothing is changed.", { timeout: 15_000 });
  await expect(part.getByRole("group", { name: "Changed since you began" })).toHaveCount(0);
});

const letters = (from: number, to: number, state: "waits" | "answered") => Array.from({ length: to - from + 1 }, (_, i) => ({
  n: from + i, from: "owner" as const, by: "Owner", at: "2026-01-01T00:00:00Z", text: `Letter ${from + i}`, state,
}));
const letter = (page: Page, n: number) => page.getByRole("log").getByText(`Letter ${n}`, { exact: true });
/** Beside a page the panel scrolls, and in its place the window. */
const toTop = (page: Page) => page.evaluate(() => (document.querySelector("[data-panel] .overflow-y-auto") ?? window).scrollTo(0, 0));

test("older messages with the Lead come in by themselves, in place, and a page that failed is asked for again", async ({ page, orchard }) => {
  orchard.mock.world.leadTalk.set("prj-orchard", letters(1, 201, "answered"));
  orchard.mock.world.logs.delete("lead prj-orchard");
  await page.route("**/lead/messages?before=102", route => route.abort(), { times: 1 });
  await orchard.open("projects/prj-orchard?panel=lead.prj-orchard");
  await expect(letter(page, 201)).toBeInViewport();
  await expect(letter(page, 101)).toHaveCount(0);
  await toTop(page);
  await expect(page.getByText("Could not load what is older.")).toBeVisible();
  await expect(letter(page, 102)).toBeInViewport();
  const top = () => letter(page, 102).evaluate((one) => one.getBoundingClientRect().top);
  const before = await top();
  await page.getByRole("button", { name: "Load what is older" }).click();
  await expect(letter(page, 101)).toBeAttached();
  // The line that said so is gone, and the first letter has taken no more than its place.
  expect(Math.abs(await top() - before)).toBeLessThan(80);
  await expect(async () => {
    await toTop(page);
    await expect(letter(page, 1)).toBeInViewport({ timeout: 500 });
  }).toPass();
  await expect(page.getByText(/older/)).toHaveCount(0);
});

test("a task of this project that the Lead names is a chip below its words that opens it beside the page, and its words make no other link", async ({ page, orchard }) => {
  const { mock } = orchard;
  const elsewhere = mock.world.tasks.find((one) => one.projectId !== "prj-orchard" && one.projectId !== undefined)!;
  mock.world.leadTalk.set("prj-orchard", [
    { n: 1, from: "owner", by: "Owner", at: "2026-01-01T00:00:00Z", text: "How does t-late stand?", state: "answered" },
    { n: 2, from: "lead", by: "acc-claude", at: "2026-01-01T00:01:00Z", text: `First ${mock.task("t-logs").title}, then t-index. Not t-names-build and not ${elsewhere.title}. [Here](https://evil.example)` },
  ]);
  mock.world.logs.delete("lead prj-orchard");
  await orchard.open("projects/prj-orchard?panel=lead.prj-orchard");
  const chips = page.getByRole("log").getByRole("link");
  await expect(chips).toHaveCount(2);
  for (const id of ["t-logs", "t-index"]) await expect(chips.filter({ hasText: mock.task(id).title })).toHaveAttribute("href", `#/projects/prj-orchard?panel=task.${id}`);
});

test("an older message to the Lead never shows a state that may be over", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.world.leadTalk.set("prj-orchard", letters(1, 150, "waits"));
  mock.world.logs.delete("lead prj-orchard");
  await orchard.open("projects/prj-orchard?panel=lead.prj-orchard");
  const waits = page.getByRole("group", { name: "You" }).filter({ hasText: /Waits in line|Not read yet/ });
  await expect(waits).toHaveCount(100);
  // Letter 51 leaves the newest ones while it waits, and then the Lead answers everything.
  mock.world.leadTalk.set("prj-orchard", letters(1, 151, "waits"));
  mock.changed();
  await expect(waits.last()).toContainText("Letter 151");
  await expect(waits).toHaveCount(100);
  await expect(letter(page, 51)).toBeAttached();
  mock.world.leadTalk.set("prj-orchard", letters(1, 151, "answered"));
  mock.changed();
  await expect(waits).toHaveCount(0);
});

test("older messages that arrive after the conversation moved far on are not shown", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.world.leadTalk.set("prj-orchard", letters(1, 201, "answered"));
  mock.world.logs.delete("lead prj-orchard");
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route("**/lead/messages?before=102", async (route) => { await held; await route.continue(); }, { times: 1 });
  await orchard.open("projects/prj-orchard?panel=lead.prj-orchard");
  await expect(letter(page, 201)).toBeInViewport();
  const asks = page.waitForRequest("**/lead/messages?before=102");
  await toTop(page);
  await asks;
  mock.world.leadTalk.set("prj-orchard", letters(1, 401, "answered"));
  mock.changed();
  await expect(letter(page, 401)).toBeAttached();
  const late = page.waitForResponse("**/lead/messages?before=102");
  release();
  await (await late).finished();
  await expect(async () => {
    await toTop(page);
    await expect(letter(page, 202)).toBeAttached({ timeout: 500 });
  }).toPass();
  await expect(letter(page, 101)).toHaveCount(0);
});

const base = (page: Page) => page.getByLabel("Branch new work starts from");
const add = (page: Page) => page.getByRole("button", { name: "Add project" });

test("new work starts from the branch that the folder stands on, unless the owner says another one", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.standsOn.set("/Users/drew/guide", "next");
  mock.standsOn.set("/Users/drew/loose", undefined);
  await orchard.open("projects/new");
  await useRepository(page);
  await expect(page.locator("label").filter({ hasText: "Repository folder" })).toHaveText("Repository folder Required");
  await expect(page.getByLabel("Repository folder")).toHaveAccessibleName("Repository folder");
  // That folder stands on no branch, and nothing is guessed.
  await page.getByLabel("Repository folder").fill("/Users/drew/loose");
  await page.getByLabel("Name", { exact: true }).fill("Guide");
  await expect(base(page)).toHaveAccessibleDescription("Orchard cannot tell which branch this folder stands on, so enter one.");
  await expect(base(page)).toHaveValue("");
  await expect(add(page)).toHaveAccessibleDescription("Enter the branch new work starts from.");

  await page.getByLabel("Repository folder").fill("/Users/drew/guide");
  await expect(base(page)).toHaveValue("next");
  await expect(base(page)).toHaveAccessibleDescription("This folder stands on next.");
  await expect(add(page)).toHaveAttribute("aria-disabled", "false");
  await audit(page);
  // Somebody checks out another branch before the tap, and the page reads the folder again.
  mock.standsOn.set("/Users/drew/guide", "topic");
  mock.changed([], []);
  await expect(base(page)).toHaveValue("topic");
  await expect(page.getByText("Changed while you were here: the branch the folder stands on")).toBeVisible();
  await expect(add(page)).toHaveAttribute("aria-disabled", "true");
  // What the owner types holds, whatever the folder does.
  await base(page).fill("main");
  await page.getByRole("button", { name: "I read what changed" }).click();
  mock.standsOn.set("/Users/drew/guide", "next");
  mock.changed([], []);
  await expect(base(page)).toHaveAccessibleDescription("This folder stands on next.");
  await expect(base(page)).toHaveValue("main");
  await add(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Guide");
  expect(orchard.sent()).toMatchObject([{ path: "/api/projects", body: { repo: "/Users/drew/guide", base: "main" } }]);
});

test("a lost answer is asked again for the same branch, also if the folder stands on another one by then", async ({ page, orchard }) => {
  const { mock } = orchard;
  orchard.oneRequestPerConnection();
  await orchard.open("projects/new");
  await useRepository(page);
  await page.getByLabel("Repository folder").fill("/Users/drew/guide");
  await page.getByLabel("Name", { exact: true }).fill("Guide");
  await expect(base(page)).toHaveValue("main");
  mock.loseAnswers = true;
  await add(page).click();
  await expect(page.getByRole("alert")).toContainText("not known whether this happened");
  expect(orchard.sent()).toHaveLength(1);
  mock.loseAnswers = false;
  mock.standsOn.set("/Users/drew/guide", "topic");
  await page.goto(`${orchard.url}#/accounts`);
  await page.goto(`${orchard.url}#/projects/new`);
  await expect(base(page)).toHaveValue("main");
  await add(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Guide");
  expect(orchard.sent()).toHaveLength(2);
  const [first, again] = orchard.sent();
  expect(again!.body).toEqual(first!.body);
});

test("a repository is chosen from the folders here, and comes with the checks that fit to it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const folder = "/Users/drew/code/door-scanner";
  const checks = [{ name: "Tests", command: ["sh", "-c", "npm ci && npm run test"] }, { name: "Lint", command: ["npm", "run", "lint"] }];
  const howToTry = { command: ["sh", "-c", "npm ci && exec node_modules/.bin/vite --port $PORT"], opens: "/" };
  mock.fits.set(folder, { checks, howToTry });
  await orchard.open("projects/new");
  await useRepository(page);
  const folders = page.getByRole("region", { name: "Folders" });
  await expect(folders.getByRole("listitem")).toHaveText([/^door-scanner/, /^guide/, /^website/, /^experiments$/]);
  await audit(page);
  // Any other folder opens, and the way back up is there.
  await folders.getByRole("button", { name: "experiments" }).click();
  await expect(page.getByLabel("Repository folder")).toHaveValue("/Users/drew/code/experiments/");
  await expect(folders.getByRole("listitem")).toHaveText([/^clock/]);
  await expect(folders).toBeFocused();
  await folders.getByRole("button", { name: "One folder up" }).click();
  await expect(folders.getByRole("listitem")).toHaveCount(4);
  await page.getByLabel("Repository folder").fill("scan");
  await expect(folders.getByRole("listitem")).toHaveText([/^door-scanner/]);
  await folders.getByRole("button", { name: "door-scanner" }).click();

  const name = page.getByLabel("Name", { exact: true });
  await expect(name).toHaveValue("");
  await expect(add(page)).toHaveAttribute("aria-disabled", "true");
  await name.fill("Door scanner");
  await expect(folders).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Tests" })).toContainText("npm ci && npm run test");
  await expect(page.getByRole("region", { name: "Trying a result" })).toContainText("vite --port $PORT");
  await audit(page);
  // Something else fits by now. Nobody has read that, so nothing is added with it.
  mock.fits.set(folder, { checks: [...checks, { name: "Build", command: ["npm", "run", "build"] }], howToTry });
  mock.changed([], []);
  await expect(page.getByText("Changed while you were here: the checks that were found")).toBeVisible();
  await expect(add(page)).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await page.getByRole("button", { name: "Remove Lint" }).click();
  await page.getByRole("button", { name: "Remove Build" }).click();
  await page.getByRole("button", { name: "Add a check" }).click();
  await expect(add(page)).toHaveAttribute("aria-disabled", "false");
  await page.getByLabel("Name of check 2").fill("Links");
  await expect(add(page)).toHaveAccessibleDescription("Every check needs a name and a command.");
  await page.getByLabel("Command of check 2").fill("npm run links");
  await add(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Door scanner");
  expect(orchard.sent()).toMatchObject([{ body: { name: "Door scanner", repo: folder, base: "main", howToTry, checks: [checks[0], { name: "Links", command: ["npm", "run", "links"] }] } }]);
});

test("a folder that is a project already is opened instead, and never added twice for one branch", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [own] = mock.world.projects;
  Object.assign(own!, { repo: "/Users/drew/code/guide", git: "/Users/drew/code/guide/.git", base: "main" });
  await orchard.open("projects/new");
  await useRepository(page);
  await expect(page.getByRole("link", { name: /^guide/ })).toContainText(`Added already as ${own!.name}`);
  await page.getByLabel("Repository folder").fill(own!.repo);
  await page.getByLabel("Name", { exact: true }).fill("Guide");
  await expect(add(page)).toHaveAccessibleDescription("There is a project for this branch already. Use that, or enter another branch.");
  await base(page).fill("next");
  await expect(add(page)).toHaveAttribute("aria-disabled", "false");
  await page.getByRole("link", { name: `open ${own!.name}` }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(own!.name);
  expect(orchard.sent()).toEqual([]);
});

for (const allowed of [true, false]) {
  test(`the folder for downloads stands there whole, to copy ${allowed ? "with a tap" : "by hand if the browser wants that"}`, async ({ page, orchard, context }) => {
    const path = "/Users/drew/Library/Application Support/Orchard/prepared/prj-orchard";
    if (allowed) await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    else await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
    await settings(orchard, page);
    await page.getByText("If a check wants to download something").click();
    await expect(page.getByText(path, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Copy the path" }).click();
    await expect(page.getByText(allowed ? "Copied." : "It is selected now, so you can copy it yourself.")).toBeVisible();
    expect(await page.evaluate((read) => (read ? navigator.clipboard.readText() : getSelection()!.toString()), allowed)).toBe(path);
    await audit(page);
  });
}

test("somebody new signs in with a command that is there, and is led to a first project", async ({ page, orchard }) => {
  const { world } = orchard.mock;
  for (const all of [world.projects, world.tasks, world.initiatives, world.threads, world.drafts, world.proposals]) all.length = 0;
  await page.goto(orchard.url);
  await expect(page.getByText("target/release/orchard link", { exact: true })).toBeVisible();
  await orchard.open();
  await page.getByRole("main").getByRole("link", { name: "add a repository", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New project");
  await useRepository(page);
  await expect(page.getByRole("button", { name: "door-scanner" })).toBeVisible();
  await audit(page);
  // Who has none yet does not need one.
  await page.getByRole("main").getByRole("link", { name: "Say what you want" }).click();
  await expect(page.getByLabel("What should be done?")).toBeFocused();
  await expect(projectChoice(page)).toHaveAccessibleName("Project: New project");
});

test("each task of a project says what it needs, also when no phase is concerned", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard");
  const row = page.getByRole("region", { name: /^Needs you/ }).getByRole("listitem").filter({ hasText: "Write the first-run guide" });
  await expect(row).toContainText("Ready to approve");
});

test("a long project name stays on one line in the phone header", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  project(orchard).name = "ridgeline-web-and-mobile-applications";
  await orchard.open("tasks/t-index");
  const name = page.locator("header [data-project-name] .inert").filter({ hasText: project(orchard).name }).first();
  await expect(name).toHaveCSS("white-space", "nowrap");
  await expect(name).toHaveCSS("text-overflow", "ellipsis");
  expect(await name.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
});

test("a pending name belongs to its project and cannot save hidden work", async ({ page, orchard }) => {
  await settings(orchard, page);
  await page.getByLabel("Command of check 1").fill("false");
  await toGroup(page, "General");
  await page.getByLabel("Name", { exact: true }).fill("Chimes");
  await expect(saving(page)).toHaveCount(0);
  await page.goto(orchard.url + "#/projects/prj-pack/settings");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Engineering pack");
  await expect.poll(() => project(orchard).name).toBe("Chimes");
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/projects/prj-orchard/name"]);
  expect(project(orchard).checks[0]!.command).not.toEqual(["false"]);
  await page.goBack();
  await toGroup(page, "Work");
  await expect(page.getByLabel("Command of check 1")).toHaveValue("false");
});

test("a refused preference remains editable and retry sends only the name", async ({ page, orchard }) => {
  await settings(orchard, page, "General");
  const name = page.getByLabel("Name", { exact: true });
  await page.route("**/api/projects/*/name", (route) => route.fulfill({ status: 422, json: { error: "invalid", message: "Choose another name." } }), { times: 1 });
  await name.fill("Rejected");
  await expect(page.getByText("Choose another name.")).toBeVisible();
  await expect(name).toHaveValue("Rejected");
  expect(project(orchard).name).toBe("Orchard");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("Settings of Rejected");
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/projects/prj-orchard/name"]);
});

test("the save status appears only beside the edited preference and moves no controls", async ({ page, orchard }) => {
  await settings(orchard, page, "General");
  const name = page.getByLabel("Name", { exact: true });
  const saved = page.getByText("Saved", { exact: true });
  await expect(saved).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await name.focus();
  const before = await name.boundingBox();
  await name.fill("Bells");
  await expect(page.getByRole("status").filter({ hasText: "Saving…" })).toBeAttached();
  expect(await name.boundingBox()).toEqual(before);
  await expect(saved).toBeVisible();
  expect(await name.boundingBox()).toEqual(before);
  await expect(saved).toHaveCount(0);
  expect(await name.boundingBox()).toEqual(before);
  await toGroup(page, "Work");
  await expect(saved).toHaveCount(0);
});

test("leaving a preference sends it now and closing warns only while it is unsaved", async ({ page, orchard }) => {
  const mayClose = () => page.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true })));
  await page.clock.install();
  await settings(orchard, page, "General");
  const name = page.getByLabel("Name", { exact: true });
  expect(await mayClose()).toBe(true);
  await page.clock.pauseAt(new Date(Date.now() + 2000));
  await name.fill("Leave");
  expect(await mayClose()).toBe(false);
  await name.blur();
  await expect(page.locator("h1")).toHaveText("Settings of Leave");
  await expect.poll(mayClose).toBe(true);
  await name.fill("Hide");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    try { document.dispatchEvent(new Event("visibilitychange")); }
    finally { Reflect.deleteProperty(document, "hidden"); }
  });
  await expect(page.locator("h1")).toHaveText("Settings of Hide");
  await expect.poll(mayClose).toBe(true);
  await page.clock.resume();
  await page.route("**/api/projects/*/name", (route) => route.fulfill({ status: 422, json: { error: "invalid", message: "Choose another name." } }), { times: 1 });
  await name.fill("Refused");
  await name.blur();
  await expect(page.getByText("Choose another name.")).toBeVisible();
  expect(await mayClose()).toBe(false);
  await page.reload();
  await expect(name).toHaveValue("Refused");
  expect(await mayClose()).toBe(false);
  await name.fill("");
  await name.blur();
  expect(await mayClose()).toBe(false);
  await name.fill("Hide");
  await expect.poll(mayClose).toBe(true);
  expect(orchard.sent().map(({ body }) => body.name)).toEqual(["Leave", "Hide"]);
});

test("a repeated rename receipt cannot confirm a value another window replaced", async ({ page, orchard }) => {
  await settings(orchard, page, "General");
  const name = page.getByLabel("Name", { exact: true });
  orchard.mock.loseNews = true;
  await page.route("**/api/projects/*/name", async (route) => {
    await route.fetch();
    expect(project(orchard).name).toBe("Mine");
    project(orchard).name = "Orchard";
    await route.abort();
  }, { times: 1 });
  await name.fill("Mine");
  await page.getByRole("button", { name: "Retry", exact: true }).click({ timeout: 15000 });
  const conflict = page.getByRole("status").filter({ hasText: "Saved elsewhere: Orchard" });
  await expect(conflict).toContainText("Yours: Mine");
  await expect(name).toHaveValue("Mine");
  await expect(page.getByText("Saved", { exact: true })).toHaveCount(0);
  const ids = orchard.sent().map(({ body }) => body.requestId);
  expect(ids).toEqual([ids[0], ids[0]]);
  await conflict.getByRole("button", { name: "Keep mine" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  expect(project(orchard).name).toBe("Mine");
  expect(orchard.sent()[2]!.body.requestId).not.toBe(ids[0]);
});

test("the receipt of an earlier rename leaves the newer offline words alone", async ({ page, orchard }) => {
  await settings(orchard, page, "General");
  const name = page.getByLabel("Name", { exact: true });
  orchard.mock.loseNews = true;
  await page.route("**/api/projects/*/name", async (route) => {
    await route.fetch();
    orchard.mock.up = false;
    await route.abort();
  }, { times: 1 });
  await name.fill("One");
  await expect(page.getByText("Offline. Not saved.")).toBeVisible();
  await name.fill("Orchard");
  await expect(page.getByText("Offline. Not saved.")).toBeVisible();
  await name.fill("One two");
  orchard.mock.up = true;
  await expect(page.locator("h1")).toHaveText("Settings of One", { timeout: 15000 });
  await expect(name).toHaveValue("One two");
  await expect(page.getByText(/Saved elsewhere/)).toHaveCount(0);
  expect(orchard.sent()).toHaveLength(1);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("Settings of One two");
  expect(orchard.sent()[1]!.body.was).toBe("One");
});

test("a rename answer still counts when the next project read is lost", async ({ page, orchard }) => {
  await settings(orchard, page, "General");
  const { mock } = orchard;
  mock.loseNews = true;
  const rename = mock.holdChange();
  const name = page.getByLabel("Name", { exact: true });
  await name.fill("One");
  await rename.asked;
  await name.fill("One two");
  await page.route("**/api/projects", async (route) => {
    mock.up = false;
    await route.abort();
  }, { times: 1 });
  rename.release();
  await expect(page.getByText("Offline. Not saved.")).toBeVisible();
  expect(project(orchard).name).toBe("One");
  mock.up = true;
  await expect(page.locator("h1")).toHaveText("Settings of One", { timeout: 15000 });
  await expect(name).toHaveValue("One two");
  await expect(page.getByText(/Saved elsewhere/)).toHaveCount(0);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("Settings of One two");
  expect(orchard.sent().map(({ body }) => body.was)).toEqual(["Orchard", "One"]);
});

test("a refused name goes with a deleted project even away from its settings", async ({ page, orchard }) => {
  const mayClose = () => page.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true })));
  await settings(orchard, page, "General");
  await page.route("**/api/projects/*/name", (route) => route.fulfill({ status: 422, json: { error: "invalid", message: "Choose another name." } }), { times: 1 });
  await page.getByLabel("Name", { exact: true }).fill("Refused");
  await expect(page.getByText("Choose another name.")).toBeVisible();
  await page.goto(orchard.url + "#/projects/prj-pack/settings");
  const other = page.getByLabel("Name", { exact: true });
  await expect(other).toHaveValue("Engineering pack");
  expect(await mayClose()).toBe(false);
  const projects = orchard.mock.world.projects;
  projects.splice(projects.indexOf(project(orchard)), 1);
  orchard.mock.changed([], ["prj-orchard"]);
  await expect.poll(mayClose).toBe(true);
  await page.reload();
  await expect(other).toHaveValue("Engineering pack");
  expect(await mayClose()).toBe(true);
  expect(orchard.sent()).toEqual([]);
});

test("a name stays with a project brought back between the list and archive reads", async ({ page, orchard }) => {
  await settings(orchard, page, "General");
  await page.route("**/api/projects/*/name", (route) => route.fulfill({ status: 422, json: { error: "invalid", message: "Choose another name." } }), { times: 1 });
  const name = page.getByLabel("Name", { exact: true });
  await name.fill("Refused");
  await expect(page.getByText("Choose another name.")).toBeVisible();
  await page.goto(orchard.url + "#/projects/prj-pack/settings");
  await expect(name).toHaveValue("Engineering pack");
  const projects = orchard.mock.world.projects;
  const one = project(orchard);
  await page.route("**/api/archived-projects", async (route) => {
    projects.push(one);
    await route.continue();
  }, { times: 1 });
  const archived = page.waitForResponse("**/api/archived-projects");
  projects.splice(projects.indexOf(one), 1);
  orchard.mock.changed([], [one.id]);
  await (await archived).finished();
  await page.reload();
  await expect(name).toHaveValue("Engineering pack");
  await page.goto(orchard.url + "#/projects/prj-orchard/settings");
  await expect(name).toHaveValue("Refused");
  await expect(page.getByText("Choose another name.")).toBeVisible();
});

test("an answered rename still shows the saved name during a lost refresh", async ({ page, orchard }) => {
  await settings(orchard, page, "General");
  const { mock } = orchard;
  mock.loseNews = true;
  const rename = mock.holdChange();
  const name = page.getByLabel("Name", { exact: true });
  await name.fill("One");
  await rename.asked;
  await page.route("**/api/projects", async (route) => {
    mock.up = false;
    await route.abort();
  }, { times: 1 });
  rename.release();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(name).toHaveValue("One");
  await expect(page.locator("h1")).toHaveText("Settings of One");
  mock.up = true;
  await expect(page.getByText("Orchard is not answering.")).toHaveCount(0, { timeout: 15000 });
  await expect(name).toHaveValue("One");
  expect(orchard.sent()).toHaveLength(1);
});
