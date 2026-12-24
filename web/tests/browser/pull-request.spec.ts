import type { Locator, Page } from "@playwright/test";
import { audit, expect, test, type Orchard } from "./orchard.ts";

const PATH = "/api/tasks/t-index/pull-request";

/** A finished task that is not merged, in a project whose work goes to GitHub. */
function accepted({ mock }: Orchard) {
  mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" };
  const task = mock.task("t-index");
  task.stage = "on_its_way";
  return task;
}

const card = (page: Page): Locator => page.getByRole("region", { name: "Pull request" });

async function look(page: Page, orchard: Orchard): Promise<Locator> {
  await orchard.open("tasks/t-index");
  await card(page).getByRole("button", { name: "Open a pull request…" }).click();
  await expect(card(page).getByRole("heading", { name: "Pull request" })).toBeFocused();
  return card(page);
}

test("the owner sees all that would leave the computer, sends it, and hears of the merge", async ({ page, orchard }) => {
  const task = accepted(orchard);
  const { mock } = orchard;
  mock.wouldSend = {
    changes: { of: "sent", from: "c0", to: "c1", files: mock.world.changes.get("b7c4410e9d2f")!, more: 12, moreBecome: 2 },
    sends: { ...sends(), public: true, programs: [".github/workflows/check.yml"], notPassed: [{ name: "Recovery journey", state: "fail" }] },
    programsUnsure: true,
  };
  let asked = 0;
  page.on("request", (request) => { if (request.method() === "GET" && request.url().endsWith(PATH)) asked++; });
  const part = await look(page, orchard);
  await expect(part).toContainText("tide/timer at github.com. Everybody can read it.");
  await expect(part).toContainText("Drew <drew@example.com> as your git says, for everybody to read");
  await expect(part).toContainText("list-journeys.mjs2 added, 0 removed, can be run now");
  await expect(part).toContainText("12 more files changed and are not listed here. Your repository has all of them. 2 of them can be run from now on, or not any more, or became a link.");
  await expect(part).toContainText("GitHub can run this file as soon as it is there, before anybody merges:.github/workflows/check.yml");
  await expect(part).toContainText("did not say whether from yours");
  await expect(part).toContainText("You accepted it without 1 check: Recovery journey (failed).");
  await expect(part).toContainText("With this tap it leaves your computer.");
  await audit(page);
  // What happens in Orchard asks GitHub nothing.
  const before = asked;
  mock.changed(["t-index"], ["prj-orchard"]);
  mock.changed([], []);
  await part.getByLabel("Title").fill("One index for all journeys");
  await expect(part.getByLabel("Text", { exact: true })).toHaveValue(/^No problem found/);
  expect(asked).toBe(before);
  // Loading the page again leads back here, because it is in the address.
  await expect(page).toHaveURL(/send=1/);
  expect(orchard.sent()).toEqual([]);

  await part.getByRole("button", { name: "Send it to tide/timer" }).click();
  await expect(part).toContainText("Orchard is sending it to tide/timer. This page says how it went.");
  await expect(part.getByRole("heading", { name: "Pull request" })).toBeFocused();
  const { sends: sent, ...words } = orchard.sent().at(-1)!.body;
  expect(sent).toEqual(mock.wouldSend.sends);
  expect(words).toMatchObject({ title: "One index for all journeys", text: expect.stringMatching(/^No problem found/) });

  mock.sent(task);
  const link = part.getByRole("link", { name: "#7 at tide/timer" });
  await expect(link).toHaveAttribute("href", "https://github.com/tide/timer/pull/7");
  await expect(part).toContainText("After a squash or a rebase it cannot tell yet");
  await audit(page);
  mock.merged("t-index");
  await expect(part).toContainText("Merged: #7 at tide/timer");
  await expect(part).toContainText("Orchard found it in next.");
});

function sends() {
  return {
    resultId: "res-index-r", host: "github.com", repository: "tide/timer", public: false, base: "next", branch: "orchard/t-index", parent: "66714c6e02ab",
    author: "Drew <drew@example.com>", credit: "Made with Orchard by Codex and Claude Code", programs: [], notPassed: [],
  };
}

test("one that did not get to the end is finished with a tap, or sent anew", async ({ page, orchard }) => {
  const task = accepted(orchard);
  const { mock } = orchard;
  mock.github = "lost";
  const part = await look(page, orchard);
  await expect(part).toContainText("It is private.");
  await part.getByRole("button", { name: "Send it to tide/timer" }).click();
  await expect(part).toContainText("is sending it");
  mock.sent(task);
  await expect(part).toContainText("It did not get to the end.");
  await expect(part).toContainText("Nobody knows whether the pull request was opened.");
  await audit(page);

  // As long as it can still arrive, there is no other one.
  mock.wouldSend = "The pull request from before can still arrive, and a new one would be a second one. Finish it, or send it anew in 9 minutes.";
  await part.getByRole("button", { name: "Send it anew…" }).click();
  await expect(part).toContainText("send it anew in 9 minutes");
  mock.wouldSend = {};
  await part.getByRole("button", { name: "Look again" }).click();
  await expect(part).toContainText("It takes the place of the one that did not get to the end.");
  await expect(part).toContainText("remove it yourself if nobody should read it:orchard/t-index at tide/timer");
  await audit(page);
  await part.getByRole("button", { name: "Not now" }).click();

  mock.github = "takes";
  await part.getByRole("button", { name: "Finish" }).click();
  await expect(part).toContainText("is sending it");
  const { body, path } = orchard.sent().at(-1)!;
  expect([path, body.shown]).toEqual([`${PATH}/finish`, { id: expect.any(String), tries: 1 }]);
  mock.sent(task);
  await expect(part.getByRole("link")).toHaveText("#7 at tide/timer");
});

test("one that waits for the owner stands under what needs them, and leads to its card", async ({ page, orchard }) => {
  const task = accepted(orchard);
  const { mock } = orchard;
  const row = page.getByRole("link", { name: "Finish the pull request, or send it anew List every journey in one index" });
  const others = page.getByRole("table", { name: "Needs you" }).getByRole("row");
  await orchard.open("needs-you");
  await expect(others.first()).toBeVisible();
  // An accepted task that nobody sent is no row. Neither is one that can still arrive by itself.
  await expect(row).toHaveCount(0);
  mock.github = "lost";
  const part = await look(page, orchard);
  await part.getByRole("button", { name: "Send it to tide/timer" }).click();
  await expect(part).toContainText("is sending it");
  mock.sent(task);
  await expect(part).toContainText("It did not get to the end.");
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(others.first()).toBeVisible();
  await expect(row).toHaveCount(0);

  mock.waitedLong = true;
  mock.changed([task.id], [task.projectId]);
  await expect(row).toBeVisible();
  await expect(page.getByRole("row", { name: /Finish the pull request/ })).toContainText("Nobody knows whether the pull request was opened.");
  await audit(page);
  await row.click();
  await expect(card(page)).toContainText("It did not get to the end.");
  mock.github = "takes";
  await card(page).getByRole("button", { name: "Finish" }).click();
  await expect(card(page)).toContainText("is sending it");
  mock.sent(task);
  await expect(card(page)).toContainText("Opened:");
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(others.first()).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("nothing is sent that the owner has not read, and their words stay", async ({ page, orchard }) => {
  accepted(orchard);
  const { mock } = orchard;
  mock.wouldSend = { title: "Fixes #12", titleProblem: "The title says “Fixes #12”, and GitHub would close that issue." };
  const part = await look(page, orchard);
  const send = part.getByRole("button", { name: "Send it to tide/timer" });
  await expect(send).toHaveAccessibleDescription("Change the title first.");
  await expect(part).toContainText("GitHub would close that issue");
  await part.getByLabel("Title").fill("");
  await expect(send).toHaveAccessibleDescription("Write a title first.");
  await part.getByLabel("Title").fill("One index");

  // It became public after the page showed it.
  mock.wouldSend = { ...mock.wouldSend, sends: { ...sends(), public: true } };
  await send.click();
  await expect(part).toContainText("What would be sent has changed.");
  await expect(part).toContainText("Changed while you were here: who can read the repository.");
  await expect(part).toContainText("Everybody can read it.");
  await expect(send).toHaveAccessibleDescription("Off until you have read what changed.");
  await expect(part.getByLabel("Title")).toHaveValue("One index");
  await part.getByRole("button", { name: "I read what changed" }).click();
  await send.click();
  await expect(part).toContainText("is sending it");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ title: "One index", sends: { public: true } });
});

test("a project without a repository on GitHub leads to its settings", async ({ page, orchard }) => {
  accepted(orchard);
  delete orchard.mock.project("prj-orchard").upstream;
  await orchard.open("tasks/t-index");
  await expect(card(page)).toHaveCount(0);
  await page.getByRole("link", { name: "the settings of the project" }).click();
  await expect(page.getByLabel("Repository on GitHub")).toBeVisible();
});
