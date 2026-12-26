import type { Locator, Page } from "@playwright/test";
import type { ActsThen, PullRequest } from "../../src/api/types.ts";
import { audit, dock, expect, more, standing, step, test, type Orchard } from "./orchard.ts";

const PATH = "/api/tasks/t-index/pull-request";

/** A finished task that is not merged, in a project whose work goes to GitHub. */
function accepted({ mock }: Orchard) {
  mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" };
  const task = mock.task("t-index");
  task.stage = "on_its_way";
  task.plan.words = [];
  return task;
}

/** Where the page of the task says how it stands with the pull request, and the bar that decides about it. */
const card = (page: Page): Locator => page.getByRole("main");
const SEND = { name: /^(Open the pull request|Open it as a draft|Send it to #\d+)$/ };

/** Opens the line that says what goes out, where to and as whom. */
const unfold = (page: Page) => page.getByText(/ goes to \S+ as /).click();

async function look(page: Page, orchard: Orchard, { closed = false } = {}): Promise<Locator> {
  await orchard.open("tasks/t-index");
  await expect(step(page, "Pull request")).toHaveAttribute("aria-current", "page");
  if (!closed) await unfold(page);
  return card(page);
}

test("the owner sees all that would leave the computer, sends it, and hears of the merge", async ({ page, orchard }) => {
  const task = accepted(orchard);
  const { mock } = orchard;
  const would = {
    changes: { of: "sent" as const, from: "c0", to: "c1", files: mock.world.changes.get("b7c4410e9d2f")!, more: [{ path: "docs/one.md", added: 3, removed: 1 }, { path: "tools/run\u202E", added: 1, removed: 0, becomes: "program" as const }] },
    sends: { ...sends(), public: true, programs: [".github/workflows/check.yml"], notPassed: [{ name: "Recovery journey", state: "fail" as const }] },
    programsUnsure: true,
  };
  mock.wouldSend = would;
  let asked = 0;
  page.on("request", (request) => { if (request.method() === "GET" && request.url().endsWith(PATH)) asked++; });
  const part = await look(page, orchard);
  await expect(part).toContainText("goes to tide/timer as Drew <drew@example.com>. Everybody can read it.");
  await expect(part).toContainText("Drew <drew@example.com> as your git says, for everybody to read");
  await expect(part).toContainText("list-journeys.mjs2 added, 0 removed, can be run now");
  const names = part.getByRole("group").filter({ hasText: "2 more files changed" }).last();
  await expect(names.getByRole("listitem")).toHaveCount(0);
  await names.getByText("2 more files changed").click();
  await expect(names).toContainText("1 of them can be run from now on, or not any more, or became a link");
  await expect(names.getByRole("listitem")).toHaveText(["docs/one.md3 added, 1 removed", "tools/run[U+202E]1 added, 0 removed, can be run now"]);
  await expect(part).toContainText("GitHub can run this file as soon as it is there, before anybody merges:.github/workflows/check.yml");
  await expect(part).toContainText("did not say whether from yours");
  await expect(part).toContainText("1 check had not passed when you accepted it: Recovery journey (failed).");
  await expect(part).toContainText("It goes as one commit, as you on GitHub");
  await expect(part).toContainText("That may start programs there with the secrets of the repository, before anybody merges.");
  await audit(page);
  // What happens in Orchard asks GitHub nothing.
  const before = asked;
  mock.changed(["t-index"], ["prj-orchard"]);
  mock.changed([], []);
  await part.getByLabel("Title").fill(" One index for all journeys ");
  await expect(part.getByLabel("Text", { exact: true })).toHaveValue(/^You can find and run any recovery journey from one page\.\n\nNo problem found/);
  expect(asked).toBe(before);
  expect(orchard.sent()).toEqual([]);

  await part.getByLabel("Text", { exact: true }).fill("My own words");
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("Orchard is sending it to tide/timer. This page says how it went.");
  await expect(part.getByRole("heading", { name: "Pull request" })).toBeFocused();
  const { sends: sent, ...words } = orchard.sent().at(-1)!.body;
  expect(sent).toEqual(would.sends);
  expect(words).toMatchObject({ title: "One index for all journeys", text: "My own words" });

  mock.sent(task);
  await expect(standing(page)).toContainText("Accepted, on its way");
  await expect(step(page, "Checks and reviewers")).toHaveAttribute("aria-current", "page");
  const link = part.getByRole("link", { name: "GitHub" });
  await expect(link).toHaveAttribute("href", "https://github.com/tide/timer/pull/7");
  await expect(part).toContainText("Merge it on GitHub, in whichever way you like. Orchard sees it by itself.");
  await audit(page);
  mock.merged("t-index");
  // The work can be there in some other way, so that says nothing about the pull request.
  await expect(step(page, "Merged")).toHaveAttribute("aria-current", "page");
  await expect(part.getByRole("heading", { name: /#7$/ })).toBeVisible();
  // Somebody took the merge back.
  const merged = task.plan.words.at(-1)!;
  task.plan.words.push({ ...merged, number: merged.number + 1, reached: false });
  task.stage = "on_its_way";
  mock.changed([task.id], [task.projectId]);
  await expect(step(page, "Merged"), "nobody got there yet").toHaveCount(0);
});

function sends() {
  return {
    resultId: "res-index-r", host: "github.com", repository: "tide/timer", public: false, internal: false, base: "next", branch: "orchard/t-index", parent: "66714c6e02ab",
    author: "Drew <drew@example.com>", credit: "Made with Orchard by Codex and Claude Code", programs: [], notPassed: [],
    becomes: { kindId: "orchard/pull-request", title: "Pull request", opens: true, shown: "files-of-pull-request", byItself: [] as ActsThen[] },
  };
}

/** The owner lets this happen by itself at every pull request of the project. */
function byItself(mock: Orchard["mock"], action: string) {
  const { shown } = mock.artifacts.kind("orchard/pull-request");
  const rule = { kindId: "orchard/pull-request", action, who: "by_itself", conditions: [{ field: "state", is: "open" }], input: [], number: 0, shown };
  mock.artifacts.change(["projects", "prj-orchard", "rules"], rule as never, "prj-orchard");
}

test("files that conflict with the base branch are named before the send, and hold nothing back", async ({ page, orchard }) => {
  const { mock } = orchard;
  accepted(orchard);
  const part = await look(page, orchard);
  await expect(part).toContainText("It goes as one commit, as you on GitHub");
  await expect(part).not.toContainText("fit");
  await expect(part).toContainText(/No file conflicts with next, which Orchard read last: .+\. That does not prove that both work together\./);

  const shows = async (would: Partial<PullRequest>) => {
    mock.wouldSend = would;
    await page.reload();
    await look(page, orchard);
  };
  mock.gitIsSlow = true;
  await shows({});
  await expect(part).toContainText("Nobody knows whether this fits together with next, because git could not tell.");
  await audit(page);
  await shows({ conflicts: ["a", "b", "c", "d", "e", "f"], baseReadAt: "2026-12-21T09:00:00Z" });
  await expect(part).toContainText("in these files:abcdeAnd in 1 more file.");
  await expect(part).toContainText("until somebody has decided what should become of them.");
  await shows({ conflicts: ["web/src/screens/Needs\u202E.tsx"], baseReadAt: "2026-12-21T09:00:00Z" });
  await expect(part).toContainText("Since this task started, next got other changes that do not fit together with it, in this file:web/src/screens/Needs[U+202E].tsx");
  await expect(part).toContainText("You can still send it: GitHub opens the pull request, but nobody can merge it there until somebody has decided what should become of it.");
  await expect(part.locator("time[datetime='2026-12-21T09:00:00Z']")).toBeVisible();
  await audit(page);
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("Orchard is sending it to tide/timer.");
});

test("one that did not get to the end is finished with a tap, or sent anew", async ({ page, orchard }) => {
  const task = accepted(orchard);
  const { mock } = orchard;
  mock.github = "lost";
  const part = await look(page, orchard);
  await expect(part).toContainText("It is private.");
  await part.getByLabel("Title").fill("My title");
  await part.getByRole("button", SEND).click();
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
  // What they wrote for the one before is still theirs.
  await unfold(page);
  await expect(part.getByLabel("Title")).toHaveValue("My title");
  await part.getByRole("button", { name: "Not now" }).click();

  mock.github = "takes";
  await part.getByRole("button", { name: "Finish" }).click();
  await expect(part).toContainText("is sending it");
  const { body, path } = orchard.sent().at(-1)!;
  expect([path, body.shown]).toEqual([`${PATH}/finish`, { id: expect.any(String), tries: 1 }]);
  mock.sent(task);
  await expect(part.getByRole("link", { name: "GitHub" })).toHaveAttribute("href", /tide\/timer\/pull\/7$/);
});

test("one that waits for the owner stands under what needs them, and leads to its card", async ({ page, orchard }) => {
  const task = accepted(orchard);
  const { mock } = orchard;
  const row = page.getByRole("link", { name: "Pull request: List every journey in one index" });
  const others = page.getByRole("table", { name: "Needs you" }).getByRole("row");
  await orchard.open("needs-you");
  await expect(others.first()).toBeVisible();
  // An accepted task that nobody sent is no row. Neither is one that can still arrive by itself.
  await expect(row).toHaveCount(0);
  mock.github = "lost";
  const part = await look(page, orchard);
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("is sending it");
  mock.sent(task);
  await expect(part).toContainText("It did not get to the end.");
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(others.first()).toBeVisible();
  await expect(row).toHaveCount(0);

  mock.waitedLong = true;
  mock.changed([task.id], [task.projectId]);
  await expect(row).toBeVisible();
  // A merge that somebody else made settles it, until it is taken back.
  const word = { number: 90, by: "repository" as const, point: "merged" as const, reached: true, resultId: "res-index-r", at: "2026-12-23T10:00:00Z", readAt: "2026-12-23T10:00:00Z", fresh: true, proof: "" };
  task.plan.words.push(word);
  mock.changed([task.id], [task.projectId]);
  await expect(row).toHaveCount(0);
  task.plan.words.push({ ...word, number: 91, reached: false });
  mock.changed([task.id], [task.projectId]);
  await expect(row).toBeVisible();
  await expect(page.getByRole("row").filter({ has: row })).toContainText("It stopped halfway");
  await audit(page);
  await row.click();
  await expect(card(page)).toContainText("It did not get to the end.");
  // They leave it as it is, and can still finish it later. Only what they read is left.
  const { pullRequest } = task;
  const problem = pullRequest!.problem;
  pullRequest!.problem = "Nobody knows whether the pull request was opened. GitHub was slow.";
  mock.changed([task.id], []);
  await expect(dock(page)).toContainText("Changed while you were here: how far it came");
  await expect(dock(page).getByRole("button", { name: "Leave it" })).toHaveAttribute("aria-disabled", "true");
  pullRequest!.problem = problem!;
  mock.changed([task.id], []);
  await card(page).getByRole("button", { name: "Leave it" }).click();
  await expect(card(page)).toContainText("You left it as it is.");
  await expect(card(page)).toContainText("Nobody knows whether the pull request was opened.");
  await expect(card(page).getByRole("heading", { name: "Pull request" })).toBeFocused();
  await expect(dock(page).getByRole("button")).toHaveText(["Send it anew…", "Finish"]);
  expect(orchard.sent().at(-1)).toMatchObject({ path: `${PATH}/leave`, body: { shown: { tries: 1 }, problem: expect.stringContaining("Nobody knows") } });
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(others.first()).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.goBack();
  mock.github = "takes";
  await card(page).getByRole("button", { name: "Finish" }).click();
  await expect(card(page)).toContainText("is sending it");
  mock.sent(task);
  await expect(card(page).getByRole("heading", { name: /#7$/ })).toBeVisible();
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(others.first()).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("nothing is sent that the owner has not read, and their words stay", async ({ page, orchard }) => {
  accepted(orchard);
  const { mock } = orchard;
  mock.wouldSend = { title: "Fixes #12", titleProblem: "The title says “Fixes #12”, and GitHub would close that issue." };
  const part = await look(page, orchard);
  const send = part.getByRole("button", SEND);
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
  await orchard.open("tasks/t-index?show=pull-request");
  await expect(card(page).getByRole("button", SEND)).toHaveCount(0);
  await page.getByRole("link", { name: "the settings of the project" }).click();
  await expect(page.getByLabel("Repository on GitHub")).toBeVisible();
});

/** Accepts another result of the last phase. */
function later(task: ReturnType<typeof accepted>, id = "res-later") {
  const last = task.phaseDetails.at(-1)!;
  last.result = { ...last.result!, id };
}

test("another one takes the place of what stopped, once, and says what stays at GitHub", async ({ page, orchard }) => {
  const task = accepted(orchard);
  const { mock } = orchard;
  mock.github = "lost";
  const part = await look(page, orchard);
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("is sending it");
  mock.sent(task);
  await part.getByRole("button", { name: "Send it anew…" }).click();
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("is sending it");
  expect(orchard.sent().at(-1)!.body.instead).toEqual({ id: expect.any(String), tries: 1 });
  await expect(part).toContainText("This may still be at GitHub from what you sent before.");
  // This one stops too. What was open before belonged to the first one, so the page shows how it went.
  await page.goBack();
  mock.sent(task);
  await expect(part.getByRole("button", { name: "Finish" })).toBeVisible();
});

test("a later result goes onto the open pull request, and opens another one after that is closed", async ({ page, orchard }) => {
  const task = accepted(orchard);
  const { mock } = orchard;
  const part = await look(page, orchard);
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("is sending it");
  mock.sent(task);
  await expect(part).toContainText("Merge it on GitHub, in whichever way you like.");
  await expect(dock(page).getByRole("button", { name: /pull request|later result/ })).toHaveCount(0);
  const { commit } = task.pullRequest!;

  later(task);
  task.phaseDetails.at(-1)!.result!.summary = "Alarms ring twice. Nothing else changed.";
  // Somebody changed the words at GitHub.
  mock.words.set(task.id, { title: "One index for all", text: "It is **faster**." });
  mock.wouldSend = { conflicts: ["notes.txt"] };
  mock.changed([task.id], [task.projectId]);
  await part.getByRole("button", { name: "Send the later result…" }).click();
  await expect(part.getByRole("heading", { name: "Pull request" })).toBeFocused();
  await unfold(page);
  await expect(part).toContainText("On top of");
  await expect(part).not.toContainText("did not get to the end");
  // Its title and text are at GitHub. Only the commit gets a line.
  await expect(part.getByRole("textbox")).toHaveCount(1);
  const line = part.getByLabel("First line of the commit");
  await expect(line).toHaveValue("Alarms ring twice");
  await expect(line).toHaveAccessibleDescription(/Say in it what changed\./);
  const stays = part.getByRole("region", { name: "Title and text of #7" });
  await expect(stays).toContainText("They stay as they are. Look if they still fit what you send now.");
  await expect(stays).toContainText("One index for all");
  await expect(stays.locator("strong")).toHaveText("faster");
  await expect(stays.getByRole("link", { name: "#7 on GitHub" })).toHaveAttribute("href", "https://github.com/tide/timer/pull/7");
  await expect(part).toContainText("next has other changes that do not fit together with it, in this file:notes.txt");
  await expect(part).toContainText("You can still send it, but nobody can merge #7 there until");
  await audit(page);
  await line.fill("Ring louder");
  mock.github = "lost";
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("is sending it");
  const { sends: sent, ...words } = orchard.sent().at(-1)!.body;
  expect(sent).toMatchObject({ onto: 7, parent: commit });
  expect(words).toMatchObject({ title: "Ring louder", text: "" });
  mock.sent(task);
  await expect(part).toContainText("It did not get to the end. It is a later commit for #7 at tide/timer.");
  mock.github = "takes";
  await part.getByRole("button", { name: "Finish" }).click();
  await expect(part).toContainText("is sending it");
  mock.sent(task);
  await part.getByText("What was sent").click();
  await expect(part).toContainText("Last commitRing louder");

  // After the later commit, another pull request needs a whole text. Nobody has sent that before.
  task.pullRequest!.stands = "closed";
  mock.changed([task.id], [task.projectId]);
  await part.getByRole("button", { name: "Open another pull request…" }).click();
  await unfold(page);
  await expect(part.getByLabel("Text", { exact: true })).toHaveValue(/^It comes after #7, which was closed\.\n\n\S/);
  await expect(part).toContainText("Orchard took words apart");
  await part.getByRole("button", { name: "Not now" }).click();
  task.pullRequest!.stands = "open";

  // Somebody goes on with it there. The Host says what to do, and what the owner sees goes along with it.
  later(task, "res-even-later");
  task.pullRequest!.changed = true;
  mock.changed([task.id], [task.projectId]);
  await expect(part).toContainText("Close that on GitHub first.");
  await part.getByRole("button", { name: "Send the later result…" }).click();
  await expect(part).toContainText("so Orchard sends nothing there. Close pull request #7 at GitHub.");
  task.pullRequest!.stands = "closed";
  mock.changed([task.id], [task.projectId]);
  await unfold(page);
  await expect(part.getByLabel("Text", { exact: true })).toHaveValue(/^It comes after #7, which was closed\./);
  await expect(part).toContainText("New branch");
  await expect(part).toContainText("This may stay at GitHub from what you sent before.");
  await part.getByRole("button", { name: "Not now" }).click();
  await part.getByRole("button", { name: "Open another pull request…" }).click();
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("is sending it");
  mock.sent(task);
  await expect(part.getByRole("heading", { name: /#8$/ })).toBeVisible();

  // The same result again. Orchard adds a line to the owner's words, and says so. Others changed what was merged.
  task.pullRequest!.stands = "closed";
  mock.wouldSend = { mergedUnsure: true };
  mock.changed([task.id], [task.projectId]);
  await part.getByRole("button", { name: "Open another pull request…" }).click();
  await unfold(page);
  await expect(part.getByLabel("Text", { exact: true })).toHaveValue(/^It comes after #8, which was closed\./);
  await expect(part).toContainText("It is what you sent before, and the first line names the pull request that it comes after.");
  await expect(part).toContainText("Orchard cannot tell whether everything that was merged before is still in next.");
});

test("other words about a failure do not ask GitHub again", async ({ page, orchard }) => {
  const task = accepted(orchard);
  const { mock } = orchard;
  mock.github = "lost";
  const part = await look(page, orchard);
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("is sending it");
  mock.sent(task);
  await part.getByRole("button", { name: "Send it anew…" }).click();
  await unfold(page);
  await expect(part).toContainText("It goes as one commit, as you on GitHub");
  let asked = 0;
  page.on("request", (request) => { if (request.method() === "GET" && request.url().endsWith(PATH)) asked++; });
  for (const after of ["21 ms", "34 ms", "19 ms"]) {
    task.pullRequest!.problem = `The host did not answer after ${after}.`;
    mock.changed([task.id], [task.projectId]);
    await expect(part).toContainText(after);
  }
  expect(asked).toBe(0);
});

test("an address that was left open hides neither how it went nor Finish", async ({ page, orchard }) => {
  const task = accepted(orchard);
  const { mock } = orchard;
  mock.github = "lost";
  // As if another window had sent it, or the answer to the tap was lost.
  const part = await look(page, orchard);
  task.pullRequest = {
    shown: { id: "elsewhere", tries: 1 }, state: "sending", resultId: "res-index-r", host: "github.com", repository: "tide/timer", base: "next",
    branch: "orchard/t-index", commit: "8fb29250", title: "One index", letBe: false, sentAt: "2026-12-23T10:00:00Z", left: [], changed: false, onto: false, draft: false, notLinked: false,
  };
  mock.sent(task);
  await expect(part).toContainText("It did not get to the end.");
  await expect(part.getByRole("button", { name: "Finish" })).toBeVisible();
});

test("what changed behind a refusal is still a change, and a new place or result asks GitHub again", async ({ page, orchard }) => {
  const task = accepted(orchard);
  const { mock } = orchard;
  const part = await look(page, orchard);
  const send = part.getByRole("button", SEND);
  await expect(send).toBeEnabled();
  await part.getByLabel("Title").fill("My title");
  await part.getByLabel("Text", { exact: true }).fill("My text");

  mock.wouldSend = "The branches of tide/timer could not be read.";
  mock.project("prj-orchard").upstream!.branch = "main";
  mock.changed([], ["prj-orchard"]);
  await expect(part).toContainText("could not be read");
  mock.wouldSend = { sends: { ...sends(), base: "main", public: true, author: "Kim <kim@example.com>" }, changes: { of: "sent", from: "c0", to: "c1", files: [], more: [{ path: "a", added: 1, removed: 0 }] } };
  await part.getByRole("button", { name: "Look again" }).click();
  await expect(part).toContainText("Changed while you were here: who can read the repository, the branch it is for, the author and the files.");
  await expect(send).toHaveAccessibleDescription("Off until you have read what changed.");

  // Words for an earlier result are never sent for a later one by themselves.
  later(task);
  mock.wouldSend = {};
  mock.changed([task.id], [task.projectId]);
  await expect(part.getByRole("blockquote")).toHaveText(["My title", "My text"]);
  await unfold(page);
  await expect(part.getByLabel("Title")).toHaveValue("List every journey in one index");
  // What they wrote meanwhile stays too.
  await part.getByLabel("Title").fill("New title,");
  await part.getByRole("button", { name: "Use it here" }).first().click();
  await expect(part.getByLabel("Title")).toHaveValue("New title, My title");
  await expect(part.getByRole("blockquote")).toHaveText(["My text"]);
});

test("signs that nobody can see are marked before they are sent, and can be taken out", async ({ page, orchard }) => {
  accepted(orchard);
  orchard.mock.wouldSend = { title: "One\u202Eindex", text: "Fine\nhid\u200Bden\n<!-- only here -->" };
  const part = await look(page, orchard);
  await expect(part).toContainText("It has signs that one cannot see.");
  await expect(part).toContainText("Orchard sends no title with them.");
  await expect(part).toContainText("One[U+202E]index");
  await expect(part.getByRole("button", SEND)).toHaveAccessibleDescription("Take the signs that one cannot see out of the title first.");
  await expect(part).toContainText("hid[U+200B]den");
  await expect(part).toContainText("GitHub does not show what stands behind <!--.");
  await audit(page);
  await part.getByRole("button", { name: "Take them out" }).click();
  await expect(part).not.toContainText("one cannot see");
  await expect(part.getByLabel("Title")).toHaveValue("Oneindex");
  await expect(part.getByLabel("Text", { exact: true })).toHaveValue("Fine\nhidden\n<!-- only here -->");
});

test("the card says what is true of a pull request once the task went on", async ({ page, orchard }) => {
  const task = accepted(orchard);
  const { mock } = orchard;
  const one = task.pullRequest = {
    shown: { id: "s", tries: 1 }, letBe: false, state: "opened" as "opened" | "half", stands: "open" as "open" | "closed" | "merged", resultId: "res-index-r", host: "github.com", repository: "tide/timer",
    base: "next", branch: "orchard/t-index", commit: "8fb29250", title: "One index", sentAt: "2026-12-23T10:00:00Z", left: [], changed: false as boolean, onto: false, draft: false, notLinked: false, number: 7, address: "https://github.com.example/tide/timer/pull/7",
  };
  await orchard.open("tasks/t-index");
  const part = card(page);
  const says = async (what: string, change: () => void) => {
    change();
    mock.changed([task.id], [task.projectId]);
    await expect(part).toContainText(what);
  };
  await says("Merge it on GitHub, in whichever way you like.", () => {});
  await says("choose “Create a merge commit”", () => { one.changed = true; });
  one.changed = false;
  // Only an address at the host that it was sent to is a link.
  await expect(part.getByRole("link", { name: "GitHub" })).toHaveCount(0);
  await says("It was closed without a merge.", () => { one.stands = "closed"; });
  await says("Orchard has not found your work in next.", () => { one.stands = "merged"; });
  await expect(part).toContainText("say so below, under “Say it by hand”.");
  // The base branch shows it, and the owner had said no. Both parts of the page say the same.
  const word = { point: "merged" as const, resultId: "res-index-r", at: "2026-12-23T11:00:00Z", readAt: "2026-12-23T11:00:00Z", fresh: true, proof: "" };
  await says("somebody said no to that, and a no holds.", () => { task.plan.words = [{ ...word, number: 1, by: "owner", reached: false }]; mock.merged(task.id); });
  expect(task.stage).toBe("on_its_way");
  await expect(step(page, "Merged")).toHaveCount(0);
  await page.getByText("Who says that it is merged").click();
  await expect(page.getByRole("region", { name: "Is it merged?" })).toContainText("Counts as not merged.");
  await expect(part).toContainText("It is said to be in next, but");
  await says("Below stands who said what.", () => { mock.project("prj-orchard").base = "main"; });
  await expect(part).toContainText("It is said to be in the base branch of the project, but");
  mock.project("prj-orchard").base = "next";
  await says("Who says that it is merged", () => { task.plan.words.push({ ...word, number: 999, by: "owner", reached: true }); });
  await expect(step(page, "Merged")).toHaveAttribute("aria-current", "page");
  // The no is about this result, also once a later one is accepted. The part below is about that one then.
  await says("A later result is accepted since.", () => { task.plan.words.pop(); later(task); });
  await expect(part).toContainText("a no holds.");
  await expect(part).not.toContainText("Orchard has not found your work");
  await expect(part).not.toContainText("Below stands");
  later(task, "res-index-r");
  task.plan.words = [];
  await expect(part).not.toContainText("Merge it on GitHub");
  await says("The pull request has the older one", () => { one.stands = "open"; later(task); });
  await expect(part).not.toContainText("Merge it on GitHub");
  await says("So this one goes no further.", () => { one.state = "half"; });
  await expect(dock(page).getByRole("button")).toHaveText(["Leave it", "Send it anew…"]);
  await expect(part).toContainText("What is at GitHub stays there.");
  await says("Orchard sends nothing more of it.", () => { task.stage = "dropped"; });
  await expect(dock(page).getByRole("button")).toHaveCount(0);
  await says("was open when Orchard looked last. Close it on GitHub if nobody should merge it", () => { one.state = "opened"; });
});

test("reopening says before the tap what becomes of the pull request", async ({ page, orchard }) => {
  const task = accepted(orchard);
  const { mock } = orchard;
  const send = (await look(page, orchard)).getByRole("button", SEND);
  await send.click();
  await expect(card(page)).toContainText("is sending it");
  await orchard.open("tasks/t-index?phase=t-index-review");
  const main = await more(page, "Reopen Review…");
  await main.getByLabel("What should change?").fill("Look again.");
  await expect(main).toContainText("Orchard is sending what you accepted to tide/timer right now. Reopening does not stop that.");
  mock.sent(task);
  await expect(main).toContainText("The pull request #7 at tide/timer stays open with what you sent. Somebody can still merge it. What you accept next can go onto it.");
  // The owner reads what became of it before they reopen.
  await expect(main).toContainText("Changed while you were here: how the pull request stands");
  const sent = task.pullRequest!;
  const says = async (change: Partial<typeof sent>, words: string) => {
    Object.assign(sent, change);
    mock.changed([task.id], [task.projectId]);
    await expect(main).toContainText(words);
  };
  await says({ changed: true }, "What you accept next cannot go onto it, because somebody changed it. Close it on GitHub first.");
  await audit(page);
  await says({ stands: "closed" }, "The pull request #7 at tide/timer stays closed. What you accept next can go into another one.");
  await says({ stands: "merged" }, "What was merged with #7 at tide/timer stays in next. What you accept next needs another pull request.");
  delete sent.stands;
  await says({ state: "half" }, "did not get to the end, and “Finish” ends with this. What is at GitHub already stays there.");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await page.getByRole("button", { name: "Reopen Review" }).click();
  await expect(main).toHaveCount(0);
  await expect(card(page).getByRole("button", { name: "Finish" })).toHaveCount(0);
});

test("one is opened as a draft by its kind, and stands on the card and under no other list", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  mock.kindFinds = false;
  const part = await look(page, orchard);
  await expect(part).toContainText("It goes as one commit, as you on GitHub, and its kind “Pull request” opens the pull request.");
  await expect(part).toContainText("From then on Orchard follows it under this task. What you allowed in this project for “Pull request” counts for it at once.");
  await expect(part).not.toContainText("by itself");
  const draft = part.getByRole("checkbox", { name: "As a draft" });
  await expect(draft).not.toBeChecked();
  await draft.check();
  // It is part of what the owner wrote.
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(part).toHaveText(/need you/);
  await page.goBack();
  await unfold(page);
  await expect(draft).toBeChecked();
  await expect(part.getByRole("button", SEND)).toHaveText("Open it as a draft");
  await audit(page);
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("Orchard is sending it");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ draft: true, sends: { becomes: { kindId: "orchard/pull-request", opens: true } } });

  mock.sent(task);
  await part.getByText("What was sent").click();
  await expect(part).toContainText(/You sent it.+, as a draft/);
  await expect(part).toContainText("Orchard does not follow it under this task yet. It looks for it again by itself.");
  await audit(page);
  mock.linked(task);
  await expect(part).not.toContainText("does not follow it");
  const row = part.getByRole("button", { name: "All about this pull request" });
  await expect(row).toBeVisible();
  await expect(page.getByRole("region", { name: "Beside this task" }).getByRole("listitem")).toHaveCount(0);
  await audit(page);
  await row.click();
  await expect(page.getByLabel("How it is now")).toContainText("Still a draftYes");
  await expect(page.getByRole("region", { name: "A link that you did not make" })).toHaveCount(0);
});

test("a later commit is no draft and opens nothing", async ({ page, orchard }) => {
  const task = accepted(orchard);
  task.pullRequest = {
    shown: { id: "s-1", tries: 1 }, letBe: false, state: "opened", stands: "open", resultId: "res-older", host: "github.com", repository: "tide/timer", base: "next", branch: "orchard/t-index", commit: "8fb29250",
    title: "One index", sentAt: "2026-12-23T10:00:00Z", left: [], changed: false, onto: false, draft: false, notLinked: false, number: 7, address: "https://github.com/tide/timer/pull/7",
  };
  await orchard.open("tasks/t-index");
  await card(page).getByRole("button", { name: "Send the later result…" }).click();
  await unfold(page);
  await expect(card(page)).toContainText("It goes as one commit, as you on GitHub.");
  await expect(card(page).getByRole("checkbox", { name: "As a draft" })).toHaveCount(0);
  await expect(card(page)).not.toContainText("From then on Orchard follows it");
});

test("what a rule does by itself then is named before each tap that leads to it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  byItself(mock, "merge");
  mock.github = "lost";
  const part = await look(page, orchard);
  const says = "What you allowed in this project for “Pull request” counts for it at once. Merge can then happen by itself, by your rule, also right away.";
  await expect(part).toContainText(`From then on Orchard follows it under this task. ${says}`);
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("is sending it");
  mock.sent(task);
  await expect(part).toContainText(`Orchard follows it under this task once it is there. ${says}`);
  await audit(page);
  byItself(mock, "close");
  Object.assign(task.pullRequest!.becomes!, { byItself: mock.artifacts.would(task.id, "orchard/pull-request", "tide/timer#7").byItself });
  mock.changed([task.id], [task.projectId]);
  await expect(part).toContainText("Changed while you were here: how it is opened and followed, and what happens by itself.");
  await expect(part).toContainText("Close without a merge and Merge can then happen by themselves, by your rules, also right away.");
  await part.getByRole("button", { name: "I read what changed" }).click();
  // One less is no news to whoever said yes to it.
  task.pullRequest!.becomes!.byItself.shift();
  mock.changed([task.id], [task.projectId]);
  await expect(part).toContainText(`Orchard follows it under this task once it is there. ${says}`);
  await expect(part).not.toContainText("Changed while you were here");
  mock.github = "takes";
  await part.getByRole("button", { name: "Finish" }).click();
  await expect(part).toContainText("is sending it");
  expect(orchard.sent().findLast(({ path }) => path.endsWith("/pull-request/finish"))).toMatchObject({ body: { byItself: [{ action: "merge" }] } });
  mock.sent(task);
  await expect(part.getByRole("heading", { name: /#7$/ })).toBeVisible();
  await expect(part).not.toContainText("by themselves");

  // A later commit merges by itself just the same.
  task.pullRequest!.resultId = "res-older";
  mock.changed([task.id], [task.projectId]);
  await part.getByRole("button", { name: "Send the later result…" }).click();
  await expect(part).toContainText("Orchard follows it under this task. What you allowed in this project for “Pull request” counts for it at once. Close without a merge and Merge can then happen by themselves, by your rules, also right away.");
  await unfold(page);
  await expect(part).toContainText("It goes as one commit, as you on GitHub. That may start programs there");
  await audit(page);
});

test("a rule that begins after the page showed what can happen holds the send back, and one that ended does not", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  byItself(mock, "merge");
  const part = await look(page, orchard);
  await expect(part).toContainText("Merge can then happen by itself, by your rule, also right away.");
  // Nobody asks GitHub again for it, so the page still shows what was there before.
  byItself(mock, "close");
  const send = part.getByRole("button", SEND);
  await send.click();
  await expect(part).toContainText("What would be sent has changed.");
  await expect(part).toContainText("Close without a merge and Merge can then happen by themselves, by your rules, also right away.");
  await expect(part).toContainText("Changed while you were here: how it is opened and followed, and what happens by itself.");
  await expect(send).toBeDisabled();
  expect(task.pullRequest).toBeUndefined();
  await audit(page);
  await part.getByRole("button", { name: "I read what changed" }).click();
  mock.artifacts.rules = () => ({ rules: [], everywhere: [] });
  await send.click();
  await expect(part).toContainText("is sending it");
});

test("who opens it can change while the owner reads, and then nothing is sent", async ({ page, orchard }) => {
  const { mock } = orchard;
  accepted(orchard);
  const part = await look(page, orchard);
  await expect(part).toContainText("its kind “Pull request” opens the pull request");
  mock.project("prj-orchard").upstream!.opens = "gh";
  // Another place or result asks GitHub again. This stands for any of them.
  mock.project("prj-orchard").upstream!.branch = "main";
  mock.changed([], ["prj-orchard"]);
  await expect(part).toContainText("Changed while you were here: the branch it is for, how it is opened and followed, and what happens by itself.");
  await expect(part.getByRole("button", SEND)).toHaveAccessibleDescription("Off until you have read what changed.");
  expect(orchard.sent()).toEqual([]);
});

test("one that was open already is linked by Orchard, and the owner still says that it belongs here", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  mock.project("prj-orchard").upstream!.opens = "gh";
  const part = await look(page, orchard);
  await expect(part).toContainText("It goes as one commit, as you on GitHub. That may start programs there");
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("Orchard is sending it");
  mock.kindFinds = false;
  mock.sent(task);
  mock.linked(task, false);
  await part.getByRole("button", { name: "All about this pull request" }).click();
  const asks = page.getByRole("region", { name: "A link that you did not make" });
  await expect(asks).toContainText("Orchard linked this as “The pull request of this work”. Your rules do not count for it before you say that it belongs here.");
  await asks.getByRole("button", { name: "It belongs here" }).click();
  await expect(asks).toHaveCount(0);
});

/** What is different for the owner at how a pull request is opened, by its place. */
function differs({ mock }: Orchard, places: Record<string, object>) {
  const pull = mock.artifacts.kind("orchard/pull-request");
  const text = JSON.stringify({ format: 1, kind: pull.id, places: Object.fromEntries(Object.entries(places).map(([place, create]) => [place, { actions: { create } }])) });
  pull.override = { number: 1, text, changes: [], rests: [], unusedPlaces: [], by: "Drew", at: "2026-12-21T09:00:00Z" };
}

test("how the owner wants it opened at this repository stands before the tap, and at another one nothing does", async ({ page, orchard }) => {
  accepted(orchard);
  const mine = { title: "Open it for the shop", says: "Opens it with the template.", with: { draft: true }, starts: { text: "Ask @kim. Fixes #12" } };
  differs(orchard, { "github.com/tide/clock": mine });
  let part = await look(page, orchard);
  const draft = () => part.getByRole("checkbox", { name: "As a draft" });
  await expect(draft()).toBeEnabled();
  await expect(draft()).not.toBeChecked();
  await expect(part).not.toContainText("for the shop");
  await draft().check();
  await draft().uncheck();

  differs(orchard, { "github.com/tide/timer": mine });
  part = await look(page, orchard);
  await part.getByRole("button", { name: "I read what changed" }).click();
  await expect(part).toContainText("Open it for the shop: Opens it with the template. from you, for github.com/tide/timer");
  // The tick that the owner took away before does not count here.
  await expect(draft()).toBeChecked();
  await expect(draft()).toBeDisabled();
  await expect(part).toContainText("It is always this, from you, for github.com/tide/timer.");
  const words = part.getByLabel("Text");
  await expect(words).toHaveValue("Ask @kim. Fixes #12");
  await expect(words).toBeEditable();
  await expect(words).toHaveAccessibleDescription("It begins with your own words, from you, for github.com/tide/timer. It is sent as it is.");
  await expect(part).not.toContainText("Orchard took words apart");
  const does = "On GitHub, “@kim” would call them, “Fixes #12” would close that issue.";
  await expect(part).toContainText(does);
  await audit(page);
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("Orchard is sending it");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ draft: true, text: "Ask @kim. Fixes #12", sends: { becomes: { opens: true, shown: expect.stringContaining("for the shop") } } });
});

test("one that begins as a draft can be sent as none, and a fixed text stays", async ({ page, orchard }) => {
  accepted(orchard);
  differs(orchard, { "github.com/tide/timer": { starts: { draft: true }, with: { text: "Read the ticket." } } });
  const part = await look(page, orchard);
  const draft = part.getByRole("checkbox", { name: "As a draft" });
  await expect(draft).toBeChecked();
  await draft.uncheck();
  await expect(part.getByLabel("Text")).toHaveValue("Read the ticket.");
  await expect(part.getByLabel("Text")).not.toBeEditable();
  await part.getByRole("button", SEND).click();
  await expect(part).toContainText("Orchard is sending it");
  const { body } = orchard.sent().at(-1)!;
  expect(body).toMatchObject({ text: "Read the ticket." });
  expect(body).not.toHaveProperty("draft");
});

test("where opening one is hidden the page says so, and where nobody knows the place too", async ({ page, orchard }) => {
  const { mock } = orchard;
  accepted(orchard);
  differs(orchard, { "github.com/tide/timer": { hide: true } });
  let part = await look(page, orchard, { closed: true });
  await expect(part).toContainText("You hid “Open a pull request” of the kind Pull request for github.com/tide/timer, so nobody can use it there. GitHub's program gh can open it instead");
  await expect(part.getByRole("button", { name: "Look again" })).toBeVisible();
  await expect(part.getByRole("button", SEND)).toHaveCount(0);
  await audit(page);

  delete mock.artifacts.kind("orchard/pull-request").override;
  const create = mock.artifacts.opening(mock.project("prj-orchard").upstream!)!;
  const unsure = "Nobody knows for sure where this is, and at some places you changed this action.";
  mock.wouldSend = { create: { ...create, unsure } };
  part = await look(page, orchard);
  await expect(part).toContainText(unsure);
  await audit(page);
});
