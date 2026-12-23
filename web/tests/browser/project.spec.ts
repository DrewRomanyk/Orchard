import { STOPPED } from "../../mock/server.ts";
import { audit, expect, test, type Orchard } from "./orchard.ts";
import type { Page } from "@playwright/test";

const project = (orchard: Orchard) => orchard.mock.project("prj-orchard");
const saving = (page: Page) => page.getByRole("button", { name: "Save the settings" });

test("the owner changes the settings of a project", async ({ page, orchard }) => {
  const had = structuredClone(project(orchard).checks);
  project(orchard).checks[1]!.command = ["sh", "-c", "cargo build && cargo test"];
  const was = structuredClone(project(orchard).checks);
  await orchard.open("projects/prj-orchard");
  await expect(page.getByText("sh -c 'cargo build && cargo test'")).toBeVisible();
  await page.getByRole("link", { name: "Change the settings" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings of Orchard");
  await expect(page.getByLabel("Command of check 2")).toHaveValue("sh -c 'cargo build && cargo test'");
  await expect(saving(page)).toHaveAccessibleDescription("Nothing is changed.");
  await audit(page);

  await page.getByLabel("Name", { exact: true }).fill("Orchard two");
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
  await expect(page.getByText("It can then reach every program that listens on this computer")).toBeVisible();
  await expect(page.getByText("The new checks count for")).toBeVisible();
  await audit(page);

  // Leaving the page loses nothing.
  await page.goto(`${orchard.url}#/settings`);
  await page.goBack();
  await expect(page.getByLabel("Command of check 2")).toHaveValue("dotnet test 'My App'");
  await saving(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings of Orchard two");
  await expect(saving(page)).toHaveAccessibleDescription("Nothing is changed.");
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]).toMatchObject({
    path: "/api/projects/prj-orchard/settings",
    body: { name: "Orchard two", base: "main", checks: [was[1], { name: "Ports", command: ["dotnet", "test", "My App"], loopback: true }], was: { name: "Orchard", base: "next", checks: was } },
  });
});

test("a command is tried as it is typed, and its end is never shown under another one", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-orchard/settings");
  const [first, second] = [page.getByRole("listitem").filter({ has: page.getByLabel("Name of check 1") }), page.getByRole("listitem").filter({ has: page.getByLabel("Name of check 2") })];
  await page.getByLabel("Name of check 1").fill("Tests");
  await page.getByLabel("Command of check 1").fill("cargo test --locked");
  await first.getByRole("button", { name: "Try Tests" }).click();
  await expect(first).toContainText("Running on next a4576e1");
  await expect(first.getByRole("status").filter({ hasText: "Running on" })).toBeFocused();
  await expect(second.getByRole("button", { name: /^Try / })).toHaveAccessibleDescription("One command at a time.");
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/projects/prj-orchard/trials", body: { base: "next", check: { name: "Tests", command: ["cargo", "test", "--locked"] } } });
  mock.endTrial("prj-orchard", { state: "fail", output: "could not resolve host" });
  await expect(first).toContainText("Failed on next a4576e1");
  await expect(first.getByText("could not resolve host")).toBeVisible();
  await audit(page);

  // Another command has not been tried, and neither has this one on another branch or with a network.
  await page.getByLabel("Command of check 1").fill("cargo test");
  await expect(first).not.toContainText("Failed on");
  await page.getByLabel("Command of check 1").fill("cargo test --locked");
  await expect(first).toContainText("Failed on");
  await page.getByRole("checkbox").first().check();
  await expect(first).not.toContainText("Failed on");
  await page.getByLabel("Branch new work starts from").fill("main");
  await first.getByRole("button", { name: "Try Tests" }).click();
  await expect(first).toContainText("Running on main");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ base: "main", check: { loopback: true }, newest: orchard.sent()[0]!.body.requestId });

  // One that runs can be stopped, also if its command is not on the page any more.
  await page.getByLabel("Command of check 1").fill("true");
  await expect(page.getByText("This is being tried on main: cargo test --locked")).toBeVisible();
  await page.getByRole("button", { name: "Stop trying Tests" }).click();
  await expect.poll(() => orchard.sent().at(-1)!.path).toBe("/api/projects/prj-orchard/trials/stop");
  mock.endTrial("prj-orchard", { state: "cancelled", output: STOPPED });
  await expect(page.getByRole("button", { name: "Stop trying Tests" })).toHaveCount(0);
  await page.getByLabel("Command of check 1").fill("cargo test --locked");
  await expect(first).toContainText("Cancelled on main");
  await expect(first.getByText("You stopped it.")).toBeVisible();
  // Trying saves nothing.
  expect(orchard.sent().filter(({ path }) => path.endsWith("/settings"))).toEqual([]);
});

test("settings that changed elsewhere are not written over unseen", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/settings");
  await page.getByLabel("Name", { exact: true }).fill("Mine");
  Object.assign(project(orchard), { name: "Theirs", checks: [{ name: "One", command: ["just", "one thing"] }] });
  orchard.mock.changed([], ["prj-orchard"]);
  const newer = page.getByRole("group", { name: "Changed since you began" });
  await expect(newer).toContainText("Name: Theirs");
  await expect(newer).toContainText("One: just 'one thing'");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Mine");
  await expect(saving(page)).toHaveAccessibleDescription("First decide what counts, above.");
  await audit(page);
  await newer.getByRole("button", { name: "Go on with what I wrote" }).click();
  await expect(newer).toHaveCount(0);
  await saving(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings of Mine");
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body.was).toMatchObject({ name: "Theirs" });

  await page.getByLabel("Name", { exact: true }).fill("Mine again");
  project(orchard).name = "Theirs again";
  orchard.mock.changed([], ["prj-orchard"]);
  await newer.getByRole("button", { name: "Take the saved ones" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Theirs again");
  expect(orchard.sent()).toHaveLength(1);
});

test("a task keeps its older checks until the owner takes the new ones, also beside the approval", async ({ page, orchard }) => {
  const { mock } = orchard;
  const older = structuredClone(project(orchard).checks);
  await orchard.open("projects/prj-orchard/settings");
  await page.getByLabel("Command of check 2").fill("cargo test --workspace");
  await saving(page).click();
  await page.getByRole("link", { name: "Refuse late saves from a stopped worker" }).last().click();
  const now = structuredClone(project(orchard).checks);
  const group = page.getByRole("group", { name: "Older checks" });
  await expect(group).toContainText("Of this taskRepository checks: mise exec -- node scripts/check.mjsRecovery journey: cargo test --locked --test recovery");
  await expect(group).toContainText("Recovery journey: cargo test --workspace");
  await audit(page);
  await group.getByRole("button", { name: "Use the new checks for this task" }).click();
  await expect(group).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Build: checks" })).toBeFocused();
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

  // If the list changes under the tap, the owner reads it first.
  await page.goto(`${orchard.url}#/projects/prj-orchard/settings`);
  const link = page.getByRole("link", { name: mock.world.projects[0]!.olderChecks![0]!.title }).last();
  await link.click();
  await expect(group).toBeVisible();
  project(orchard).checks = [{ name: "Other", command: ["true"] }];
  mock.changed([], ["prj-orchard"]);
  await expect(group.getByText("Changed while you were here: the checks of the project")).toBeVisible();
  await expect(group.getByRole("button", { name: "Use the new checks for this task" })).toHaveAttribute("aria-disabled", "true");
});

test("a refused branch stays as it was typed", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/settings");
  await page.getByLabel("Branch new work starts from").fill("nowhere");
  await saving(page).click();
  await expect(page.getByRole("alert")).toContainText("There is no branch nowhere.");
  await expect(page.getByRole("alert")).toBeFocused();
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("nowhere");
});
