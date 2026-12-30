// Guards tap: what the owner reads before their yes to a design is about that design, and every way to what its agent needs leads there
import type { Locator, Page } from "@playwright/test";
import type { Approval, DesignReview, DesignVersion, HelpRequest, Phase, Run, Task } from "../../src/api/types.ts";
import { about, audit, dock, expect, type Orchard, part, step, tapRow, test } from "./orchard.ts";

const AT = "2026-12-28T09:00:00Z";
const run: Run = { generation: 1, accountId: "acc-codex", startedAt: AT, ownLogins: false, publication: 1, revision: 1, endedAt: AT, ending: "finished" };
const yes = (number: number, revision: number) => ({ number, revision, by: "Drew", at: AT });
const DRAFT = "t-guide-draft";
const READS = "t-guide-reads";

/** The first text is the brief, and `designs` says which of the others are designs. The accepted brief is the first one. */
function designed({ mock }: Orchard, texts: string[], designs: number[], more: { version?: Partial<DesignVersion>; draft?: Partial<Phase>; reads?: Partial<Phase> } = {}): Task {
  const task = mock.task("t-guide");
  const [first] = task.phaseDetails;
  const phase = (id: string, name: string, more: Partial<Phase>): Phase => ({ ...structuredClone(first!), id, name, purpose: `${name}.`, yes: 1, ...more });
  const done = (id: string) => ({ status: "done", run, result: { id, commit: "", publication: 1, revision: 1, at: AT, summary: "One page.", gaps: [], decision: { kind: "accepted", by: "Orchard", at: AT } } }) satisfies Partial<Phase>;
  task.phaseDetails = [
    phase(DRAFT, "Draft the design", { partOf: "Design", designs: true, readOnly: true, ...done("res-draft"), ...more.draft }),
    ...(more.reads ? [phase(READS, "Read the design", { partOf: "Design", designs: true, review: true, readOnly: true, ...done("res-reads"), ...more.reads })] : []),
    phase("t-guide-build", "Build", { partOf: "Build", yes: 0, blockedBy: "The design is not approved yet." }),
  ];
  const revisions = texts.map((_, i) => ({ number: i + 1, author: designs.includes(i + 1) ? "acc-codex" : "Drew", at: AT }));
  mock.world.texts.set(task.id, new Map(texts.map((text, i) => [i + 1, text])));
  const newest = (all: number[]) => ({ number: all.at(-1)!, text: texts[all.at(-1)! - 1]! });
  task.design = { id: task.design.id, title: task.title, revisions, latest: newest([texts.length]) };
  task.designing = {
    brief: newest(revisions.map(({ number }) => number).filter((number) => !designs.includes(number))),
    versions: designs.map((revision) => ({ revision, by: "acc-codex", at: AT, accepted: 1, forBrief: true, reviews: [], wrote: { phaseId: DRAFT, generation: 1 }, ...more.version })),
    undoes: [], template: "", accepted: yes(1, 1), ...(designs.length && { design: newest(designs) }),
  };
  mock.changed([task.id]);
  return task;
}

const BRIEF = "# Guide\n\n## Outcome\n\nSomeone new gets there alone.\n";
const V1 = "# Guide\n\nThree pages.\n";
const V2 = "# Guide\n\nOne page.\n";
const approve = (page: Page, name: string) => page.getByRole("region", { name: `Approve ${name}` });
const asked = (page: Page) => page.getByRole("region", { name: "What is asked of you" });

const REVIEW: DesignReview = { resultId: "res-reads", accountId: "acc-codex", at: AT, word: "findings", summary: "The first page is missing.", gaps: ["Nobody says who signs in."], findings: [{ found: { weight: "blocks", text: "Nobody finds the door.", evidence: "I read each page." } }] };

test("what a review found in a design stands beside the yes to it, and a version that came after it says so", async ({ page, orchard }) => {
  const task = designed(orchard, [BRIEF, V1], [2], { version: { reviews: [{ phaseId: READS, generation: 1 }], review: REVIEW }, reads: {} });
  await orchard.open("tasks/t-guide");
  await expect(approve(page, "v1")).toBeVisible();
  const text = part(page, "Design");
  await expect(text).toContainText("The review of v1: 1 finding, 1 open.");
  await text.getByRole("button", { name: "Read it", exact: true }).click();
  const found = text.getByRole("region", { name: "Review of v1" });
  await expect(found.getByRole("heading", { name: "Review of v1" })).toBeFocused();
  await expect(found).toContainText("Nobody says who signs in.");
  await expect(found).toContainText("Nobody finds the door.");
  await expect(found).toContainText("You still decide.");
  await expect(page.getByText(/[Cc]hanged since (the|its) review/)).toHaveCount(0);
  await audit(page);

  // Its agent writes another one, which nobody looked at. That one needs no review.
  const { versions } = task.designing!;
  orchard.mock.world.texts.get(task.id)!.set(3, V2);
  task.design.revisions.push({ number: 3, author: "acc-codex", at: AT });
  task.design.latest = task.designing!.design = { number: 3, text: V2 };
  const { review: _, ...before } = versions[0]!;
  versions.push({ ...before, revision: 3, reviews: [] });
  orchard.mock.changed([task.id]);
  await page.reload();
  await expect(approve(page, "v2")).toBeVisible();
  await expect(asked(page)).toContainText("It changed since its review.");
  await expect(text).toContainText("Changed since the review. The review of v1:");
  await expect(found).toContainText("v2 came after it.");
  await dock(page).getByRole("button", { name: "Approve the design and start Build" }).click();
  await expect.poll(() => sentApproval(orchard).length).toBe(1);
  expect(sentApproval(orchard)[0], "the Host hears which review the owner saw").toMatchObject({ revision: 3, review: "res-reads" });
});

for (const [what, taps] of [["goes back", "/reopen"], ["is reviewed again", "/continue"]] as const) test(`a design ${what} as the version that was on screen`, async ({ page, orchard }) => {
  const task = designed(orchard, [BRIEF, V1, V2], [2, 3], { reads: { status: "ready", baseCommit: "a1b2c3d", result: undefined } as unknown as Partial<Phase> });
  Object.assign(task.designing!.versions[0]!, { reviews: [{ phaseId: READS, generation: 1 }], review: REVIEW });
  task.designing!.reviewAgain = READS;
  orchard.mock.changed([task.id]);
  await orchard.open("tasks/t-guide");
  const text = part(page, "Design");
  if (taps === "/reopen") {
    await text.getByText("Ask for changes, with 1 finding").click();
    await text.getByRole("button", { name: "Send it back" }).click();
  } else {
    await text.getByRole("link", { name: "Have v2 reviewed" }).click();
    await expect(page.getByRole("heading", { name: "Have v2 reviewed" })).toBeVisible();
    await audit(page);
    await page.getByRole("button", { name: "approve v2 as it is" }).click();
    await expect(approve(page, "v2")).toBeVisible();
    await page.goBack();
    await dock(page).getByRole("button", { name: /^Review v2 with/ }).click();
  }
  const sent = () => orchard.sent().filter(({ path }) => path.endsWith(taps)).map(({ body }) => (body as { design?: unknown }).design);
  await expect.poll(sent).toEqual([taps === "/reopen" ? { revision: 3, review: "res-reads" } : 3]);
});

/** The one that reads the design failed, so no review is complete. */
function unread(orchard: Orchard): Task {
  const task = designed(orchard, [BRIEF, V1], [2], { reads: { status: "stopped", run: { ...run, ending: "lost", detail: "Its tool ended." }, result: undefined } as unknown as Partial<Phase> });
  task.designing!.needsReview = READS;
  orchard.mock.changed([task.id]);
  return task;
}
const WITHOUT = "Approve without a review and start Build";
const sentApproval = (orchard: Orchard) => orchard.sent().filter(({ path }) => path.endsWith("/approve")).map(({ body }) => body as Approval);

test("while no review is complete the page offers one, and to go without is a choice of its own", async ({ page, orchard }) => {
  unread(orchard);
  await orchard.open("tasks/t-guide");
  // What failed comes first, and leads to the design.
  await expect(dock(page).getByRole("button", { name: /^Continue/ })).toBeVisible();
  await page.getByRole("button", { name: "approve it without a review" }).click();
  const waits = page.getByRole("region", { name: "Review v1" });
  await expect(waits).toContainText("No review of this design is complete.");
  await expect(asked(page)).toContainText("No review of it is complete.");
  await expect(dock(page).getByRole("button", { name: /and start Build/ })).toHaveCount(0);
  await audit(page);
  await dock(page).getByRole("link", { name: "Review again" }).click();
  await expect(dock(page).getByRole("button", { name: /^Continue/ })).toBeVisible();
  await page.goBack();
  await dock(page).getByRole("button", { name: "Approve without a review", exact: true }).click();
  await expect(approve(page, "v1")).toBeFocused();
  expect(orchard.sent()).toEqual([]);
  await audit(page);
  await dock(page).getByRole("button", { name: WITHOUT }).click();
  await expect.poll(() => sentApproval(orchard).length).toBe(1);
  expect(sentApproval(orchard)[0]).toMatchObject({ withoutReview: true, startsItself: { phases: [{ phaseId: "t-guide-build" }] } });
  expect(sentApproval(orchard)[0]).not.toHaveProperty("review");
});

test("a second review that failed says why, and the design can still be approved", async ({ page, orchard }) => {
  const task = designed(orchard, [BRIEF, V1, V2], [2, 3], { reads: { status: "stopped", baseCommit: "a1b2c3d", run: { ...run, generation: 2, ending: "lost", detail: "Its tool ended." }, result: undefined } as unknown as Partial<Phase> });
  Object.assign(task.designing!.versions[0]!, { reviews: [{ phaseId: READS, generation: 1 }], review: REVIEW });
  Object.assign(task.designing!.versions[1]!, { reviews: [{ phaseId: READS, generation: 2 }] });
  task.designing!.reviewAgain = READS;
  orchard.mock.changed([task.id]);
  await orchard.open("tasks/t-guide");
  await part(page, "Design").getByRole("link", { name: "Have v2 reviewed" }).click();
  await expect(page.getByRole("heading", { name: /^The last worker/ })).toBeVisible();
  await expect(page.getByText("Its tool ended.").first()).toBeVisible();
  await expect(page.getByText("An agent reads v2")).toHaveCount(0);
  await expect(dock(page).getByRole("button", { name: /^Continue with/ })).toBeVisible();
  await audit(page);
  await page.getByRole("button", { name: "approve v2 as it is" }).click();
  await expect(approve(page, "v2")).toBeVisible();
});

for (const between of [80, 450]) test(`two taps in one place, ${between} ms apart, are no choice to go without a review`, async ({ page, orchard }) => {
  const task = unread(orchard);
  // The owner wrote it, so the first button stands where the second one comes.
  Object.assign(task.phaseDetails[1]!, { status: "blocked", run: undefined });
  delete task.designing!.versions[0]!.wrote;
  orchard.mock.changed([task.id]);
  await orchard.open("tasks/t-guide?show=design");
  const first = dock(page).getByRole("button", { name: "Approve without a review", exact: true });
  await expect(first).toBeVisible();
  const box = (await first.boundingBox())!;
  const at = [box.x + box.width / 2, box.y + box.height / 2] as const;
  // Each is a click of its own, as with a finger. The browser marks the second one of a mouse itself.
  await page.mouse.click(...at);
  await page.waitForTimeout(between);
  const second = await dock(page).getByRole("button", { name: WITHOUT }).boundingBox();
  expect(second && at[0] > second.x && at[0] < second.x + second.width && at[1] > second.y && at[1] < second.y + second.height, "it is the other button now").toBe(true);
  await page.mouse.click(...at);
  await expect(dock(page)).toContainText("The page had just changed here, so nothing was sent.");
  expect(orchard.sent()).toEqual([]);
  await expect(page.locator("[data-moved]")).toHaveCount(0);
  await dock(page).getByRole("button", { name: WITHOUT }).click();
  await expect.poll(() => sentApproval(orchard).length).toBe(1);
});

test("an approval says which findings it leaves, and leads to where they go back", async ({ page, orchard }) => {
  designed(orchard, [BRIEF, V1], [2], { version: { reviews: [{ phaseId: READS, generation: 1 }], review: REVIEW }, reads: {} });
  await orchard.open("tasks/t-guide");
  await expect(asked(page)).toContainText("Finding 1 of its review is open.");
  await expect(dock(page)).toContainText("Finding 1 does not go back with this.");
  await audit(page);
  await dock(page).getByRole("button", { name: "Ask for changes instead" }).click();
  await expect(part(page, "Design").getByText("Ask for changes, with 1 finding")).toBeInViewport();
  const tick = part(page, "Design").getByRole("checkbox", { name: "Send back finding 1" });
  await expect(tick).toHaveAccessibleDescription("Nobody finds the door.");
  await tick.uncheck();
  await expect(dock(page)).not.toContainText("go back with this");
});

test("the way to a review says what stands there, and is as wide as the button beside it on a phone", async ({ page, orchard }) => {
  const task = unread(orchard);
  await orchard.open("tasks/t-guide?show=design");
  const way = (name: string) => dock(page).getByRole("link", { name, exact: true });
  await expect(way("Review again")).toBeVisible();
  await expect(asked(page).getByText("Waits for you too"), "the bar offers it already").toHaveCount(0);
  if (page.viewportSize()!.width < 500) {
    const without = await dock(page).getByRole("button", { name: "Approve without a review", exact: true }).boundingBox();
    expect((await way("Review again").boundingBox())!.width).toBeGreaterThanOrEqual(without!.width - 1);
  }
  const reads = task.phaseDetails[1]!;
  reads.status = "asks";
  orchard.mock.changed([task.id]);
  await expect(way("Answer its question")).toBeVisible();
  // While somebody reads it, the owner sees this only with an edit of their own, which they began before.
  await dock(page).getByRole("button", { name: "Edit the design" }).click();
  await page.getByRole("textbox", { name: "Design" }).fill(V2);
  Object.assign(reads, { status: "working", run: { ...run, endedAt: undefined, ending: undefined } });
  orchard.mock.changed([task.id]);
  await orchard.open("tasks/t-guide?show=design&rev=2");
  await expect(way("See the review")).toBeVisible();
  await expect(page.getByRole("region", { name: "Review v1" })).toContainText("An agent is still at work on one.");
});

test("a review that is complete by now is read before a yes that was meant to go without", async ({ page, orchard }) => {
  const task = unread(orchard);
  await orchard.open("tasks/t-guide?show=design");
  await dock(page).getByRole("button", { name: "Approve without a review", exact: true }).click();
  await expect(dock(page).getByRole("button", { name: WITHOUT })).toBeEnabled();
  delete task.designing!.needsReview;
  Object.assign(task.designing!.versions[0]!, { reviews: [{ phaseId: READS, generation: 2 }], review: REVIEW });
  task.phaseDetails[1]!.status = "done";
  orchard.mock.changed([task.id]);
  await expect(dock(page).getByRole("status").filter({ hasText: "Changed while you were here:" })).toContainText("that a review of it is complete");
  await expect(dock(page).getByRole("button", { name: WITHOUT })).toHaveCount(0);
  await expect(part(page, "Design")).toContainText("Nobody finds the door.");
  await dock(page).getByRole("button", { name: "I read what changed" }).click();
  await dock(page).getByRole("button", { name: "Approve the design and start Build" }).click();
  await expect.poll(() => sentApproval(orchard).length).toBe(1);
  expect(sentApproval(orchard)[0]).toMatchObject({ review: "res-reads" });
  expect(sentApproval(orchard)[0]).not.toHaveProperty("withoutReview");
});

test("where nobody can review yet the page says why, and only offers to go without", async ({ page, orchard }) => {
  const task = unread(orchard);
  // The owner wrote it, so the agent before the review never handed anything in.
  const [draft, reads] = task.phaseDetails;
  Object.assign(draft!, { status: "ready", run: undefined, result: undefined });
  Object.assign(reads!, { status: "blocked", run: undefined, blockedBy: "Draft the design is not done yet." });
  delete task.designing!.versions[0]!.wrote;
  // The owner let the review start by itself, and not the agent before it.
  task.startsItself = { number: 1, accountId: "acc-claude", phaseIds: [reads!.id], by: "Drew", at: AT, holds: true, tries: 0, triesUsed: 0, says: "It starts after the step before it." };
  orchard.mock.changed([task.id]);
  await orchard.open("tasks/t-guide");
  await expect(page.getByRole("region", { name: "Review v1" })).toContainText("You wrote it yourself, and only a design from an agent can be reviewed so far.");
  await expect(asked(page).getByText("Waits for you too"), "nobody waits for the agent that the owner did without").toHaveCount(0);
  await expect(step(page, "Read the design"), "nobody left it out yet").toHaveText(/, later$/);
  await expect(dock(page).getByRole("link", { name: /review/i })).toHaveCount(0);
  await expect(dock(page).getByRole("button", { name: "Approve without a review", exact: true })).toBeVisible();
});

test("a question that the agent of a design asked leads to that question", async ({ page, orchard }) => {
  const task = designed(orchard, [BRIEF, V1], [2]);
  const answered = structuredClone(orchard.mock.world.tasks.flatMap(({ requests }) => requests).find(({ state, with: whose }) => state === "answered" && whose === "lead")!) satisfies HelpRequest;
  task.requests = [{ ...answered, with: "owner", id: "req-guide", taskId: task.id, phaseId: DRAFT, ask: "Who reads the guide first?" }];
  orchard.mock.changed([task.id]);
  await orchard.open("tasks/t-guide");
  await expect(approve(page, "v1")).toBeVisible();
  await part(page, "Design").getByRole("region", { name: "Questions and answers" }).getByRole("link", { name: "Who reads the guide first?" }).click();
  await expect(asked(page).getByRole("heading", { name: "Who reads the guide first?" })).toBeVisible();
  await expect(approve(page, "v1")).toHaveCount(0);
});

test("what waits beside the yes to a design can be opened", async ({ page, orchard }) => {
  designed(orchard, [BRIEF, V1], [2], { draft: { status: "stopped", run: { ...run, ending: "lost", detail: "Its tool ended." }, result: undefined } as unknown as Partial<Phase> });
  await orchard.open("tasks/t-guide?show=design");
  await expect(approve(page, "v1")).toBeVisible();
  const other = asked(page).getByRole("listitem").filter({ hasText: "Waits for you too" });
  await other.getByRole("link", { name: "Draft the design" }).click();
  await expect(approve(page, "v1")).toHaveCount(0);
  await expect(dock(page).getByRole("button", { name: /^Continue/ })).toBeVisible();
});

test("the address of a brief leaves the design as it is", async ({ page, orchard }) => {
  designed(orchard, [BRIEF, V1, V2], [2, 3]);
  await orchard.open("tasks/t-guide?show=brief&rev=1");
  await expect(part(page, "Brief")).toContainText("Someone new gets there alone.");
  await expect(part(page, "Design")).toContainText("One page.");
  await expect(part(page, "Design")).not.toContainText("Someone new gets there alone.");
  // The exact text is of the same part, by the menu and by an address without a number.
  await page.getByRole("button", { name: "More about this task" }).click();
  await tapRow(page.getByRole("menuitem", { name: "Show the exact text of the brief" }));
  await expect(page).toHaveURL(/show=brief&rev=1&read=exact/);
  await page.goto(`${orchard.url}#/tasks/t-guide?show=brief&read=exact`);
  await expect(part(page, "Brief").locator("pre")).toHaveText(BRIEF);
  await expect(part(page, "Design").locator("pre")).toHaveCount(0);
  // And the other way round.
  await page.goto(`${orchard.url}#/tasks/t-guide?show=design&rev=2`);
  await expect(part(page, "Design")).toContainText("Three pages.");
  await expect(part(page, "Brief")).not.toContainText("Three pages.");
});

test("a design from before the brief that was accepted since can still be decided about", async ({ page, orchard }) => {
  const task = designed(orchard, [BRIEF, V1, "# Guide\n\nFor two people.\n"], [2], { version: { forBrief: false }, draft: { status: "ready", run: undefined, result: undefined } as unknown as Partial<Phase> });
  task.designing!.accepted = yes(2, 3);
  orchard.mock.changed([task.id]);
  await orchard.open("tasks/t-guide");
  await expect(approve(page, "v1")).toHaveCount(0);
  await part(page, "Design").locator("summary").first().click();
  await part(page, "Design").getByRole("button", { name: "Decide about v1" }).click();
  await expect(approve(page, "v1")).toBeVisible();
  await expect(approve(page, "v1"), "beside the yes, because the text can be long").toContainText("This builds v1, which was made from an earlier brief than the one that you sent. Brief r3 is not part of it.");
});

test("an edit of a brief is still there to copy after its design was approved in another window", async ({ page, orchard }) => {
  const task = designed(orchard, [BRIEF, V1], [2]);
  await orchard.open("tasks/t-guide?show=brief");
  await part(page, "Brief").getByRole("button", { name: "Edit the brief" }).click();
  await page.getByRole("textbox", { name: "Brief" }).fill("# Guide\n\nWith a film.\n");
  task.design.publication = yes(1, 2);
  task.phaseDetails.at(-1)!.status = "ready";
  orchard.mock.changed([task.id]);
  const mine = part(page, "Brief").getByRole("textbox", { name: "Your edit that was not saved" });
  await expect(mine).toHaveValue("# Guide\n\nWith a film.\n");
  await expect(part(page, "Brief")).toContainText("You approved design v1 since, so this edit of the brief cannot be saved any more.");
  await audit(page);
  await part(page, "Brief").getByRole("button", { name: "Throw my edit away" }).click();
  await expect(mine, "it is the only copy").toBeVisible();
  await part(page, "Brief").getByRole("button", { name: "Yes, throw my edit away" }).click();
  await expect(page.locator("#brief")).toBeFocused();
  await expect(mine).toHaveCount(0);
  await expect(part(page, "Brief")).toContainText("Someone new gets there alone.");
});

test("the agent and the model of the design stand there again at the yes to it, and nothing of Build starts before", async ({ page, orchard }) => {
  const asks = { model: "gpt-large", effort: "high" };
  const task = designed(orchard, [BRIEF, V1], [2], { draft: { run: { ...run, asks } } });
  await orchard.open("tasks/t-guide");
  await expect(approve(page, "v1").getByRole("button", { name: /^Agent and model: .*(large · high)/i })).toBeVisible();
  expect(task.startsItself).toBeUndefined();
  expect(orchard.sent()).toEqual([]);
  await dock(page).getByRole("button", { name: "Approve the design and start Build" }).click();
  await expect.poll(() => orchard.sent().map(({ path }) => path)).toEqual(["/api/tasks/t-guide/approve"]);
  expect(orchard.sent()[0]!.body).toMatchObject({ startsItself: { accountId: "acc-codex", asks, phases: [{ phaseId: "t-guide-build" }] } });
});

test("a brief that waits shows the whole choice before the tap, in a few words", async ({ page, orchard }) => {
  const task = designed(orchard, [BRIEF], [], { draft: { status: "ready", yes: 0, run: undefined, result: undefined } as unknown as Partial<Phase> });
  delete task.designing!.accepted;
  orchard.mock.project(task.projectId).agent = { accountId: "acc-codex", asks: { model: "gpt-large" } };
  orchard.mock.changed([task.id]);
  await orchard.open("tasks/t-guide");
  const send = page.getByRole("region", { name: "Send brief r1" });
  await expect(send.locator("summary").first()).toHaveText(/^.+: Design \(Draft the design\), then Build · .*large.* · up to 4 runs$/i);
  await expect(send).not.toContainText(/plan|pays|by itself|accept/i);
  await expect(dock(page).getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await audit(page);
  await send.locator("summary").first().click();
  await expect(send.getByRole("list", { name: "Phases" })).toHaveText(/Draft the design reads only, changes no files, with .*large.*Build may change files, with .*large/i);
  await expect(send).toContainText("You approve the design before anything is built.");
  await audit(page);

  // What costs money for each use is no small print.
  const account = orchard.mock.world.accounts.find(({ id }) => id === "acc-codex")!;
  Object.assign(account, { billed: "by_use", pays: "Your own key. About $3 for an hour.", byUse: { mark: "m", number: 1 } });
  await page.reload();
  await expect(send.getByText(/^(.+, )?paid by use$/)).toBeVisible();
  await expect(send).not.toContainText("Your own key.");
});

test("another brief is saved alone only if the owner says so, and then the page names nobody that it stops", async ({ page, orchard }) => {
  const working = { status: "working", run: { ...run, endedAt: undefined, ending: undefined }, result: undefined } as unknown as Partial<Phase>;
  designed(orchard, [BRIEF], [], { draft: working });
  await orchard.open("tasks/t-guide?show=brief");
  await part(page, "Brief").getByRole("button", { name: "Edit the brief" }).click();
  const again = dock(page).getByRole("button", { name: "Save and start the design again" });
  await expect(again).toHaveAccessibleDescription("Nothing changed yet.");
  await page.getByRole("textbox", { name: "Brief" }).fill("# Guide\n\nWith a film.\n");
  await expect(again).toHaveAccessibleDescription("");
  const region = page.getByRole("region", { name: "Start the design again" });
  await expect(region).toContainText("This stops work that is running now:");
  await expect(region.getByRole("listitem").filter({ hasText: "Draft the design on Codex" })).toBeVisible();
  await audit(page);
  await dock(page).getByRole("button", { name: "Other ways" }).click();
  await tapRow(page.getByRole("menuitemradio", { name: "Save only" }));
  await expect(region).not.toContainText("stops work");
  await expect(region).toContainText("Saving alone starts nothing. An agent at work goes on with the brief that you sent. Whatever comes after that asks you first.");
  await dock(page).getByRole("button", { name: "Save as a new revision" }).click();
  await expect.poll(() => orchard.sent().map(({ path }) => path)).toEqual(["/api/tasks/t-guide/design"]);
});

/** The owner edits the brief of a design that goes on, and taps a button whose request never comes back. */
async function losesTap(page: Page, orchard: Orchard, only: boolean): Promise<{ box: Locator; saves: (text: string, sent?: boolean) => void }> {
  const working = { status: "working", run: { ...run, endedAt: undefined, ending: undefined }, result: undefined } as unknown as Partial<Phase>;
  const task = designed(orchard, [BRIEF], [], { draft: working });
  await orchard.open("tasks/t-guide?show=brief");
  await part(page, "Brief").getByRole("button", { name: "Edit the brief" }).click();
  const box = page.getByRole("textbox", { name: "Brief" });
  await box.fill(FILM);
  await page.route(only ? "**/api/tasks/t-guide/design" : "**/api/tasks/t-guide/accept-brief", (route) => route.abort());
  if (only) {
    await dock(page).getByRole("button", { name: "Other ways" }).click();
    await tapRow(page.getByRole("menuitemradio", { name: "Save only" }));
  }
  await dock(page).getByRole("button", { name: only ? "Save as a new revision" : AGAIN }).click();
  await expect(page.getByText("it is not known whether this happened")).toBeVisible();
  return {
    box,
    saves: (text, sent = false) => {
      const number = task.design.latest.number + 1;
      orchard.mock.world.texts.get(task.id)!.set(number, text);
      task.design.revisions.push({ number, author: "Drew", at: AT });
      task.design.latest = task.designing!.brief = { number, text };
      if (sent) task.designing!.accepted = yes(task.designing!.accepted!.number + 1, number);
    },
  };
}
const FILM = "# Guide\n\nWith a film.\n";
const OTHER = "# Guide\n\nWith a map.\n";
const AGAIN = "Save and start the design again";

test("after a lost save the design cannot start again over what another window saved since", async ({ page, orchard }) => {
  const { box, saves } = await losesTap(page, orchard, true);
  // The owner looks elsewhere meanwhile, so nothing on this page can say that something changed.
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(box).toHaveCount(0);
  saves(FILM);
  saves(OTHER);
  orchard.mock.changed(["t-guide"]);
  await page.goto(`${orchard.url}#/tasks/t-guide?show=brief`);
  await expect(part(page, "Brief")).toContainText("r3 was saved while you were editing.");
  await dock(page).getByRole("button", { name: "Other ways" }).click();
  await tapRow(page.getByRole("menuitemradio", { name: AGAIN }));
  const again = dock(page).getByRole("button", { name: AGAIN });
  await expect(again).toHaveAccessibleDescription(/First look at the newer revision above\./);
  await expect(box).toHaveValue(FILM);
  await page.getByRole("button", { name: "I included what I need. Save mine after r3" }).click();
  await expect(again).not.toHaveAccessibleDescription(/First look/);
});

test("the same words that another window only saved are no yes of this one", async ({ page, orchard }) => {
  const { box, saves } = await losesTap(page, orchard, false);
  saves(FILM);
  orchard.mock.changed(["t-guide"]);
  await expect(part(page, "Brief")).toContainText("r2 was saved while you were editing.");
  await expect(box).toHaveValue(FILM);
  await expect(page.getByText("it is not known whether this happened")).toBeVisible();
});

for (const typesOn of [true, false]) test(`a lost yes is recognized under a newer brief, ${typesOn ? "and what the owner typed since goes on from its own" : "and its edit is over"}`, async ({ page, orchard }) => {
  const { box, saves } = await losesTap(page, orchard, false);
  if (typesOn) await box.fill(`${FILM}And a song.\n`);
  saves(FILM, true);
  saves(OTHER);
  orchard.mock.changed(["t-guide"]);
  await expect(page.getByText("it is not known whether this happened")).toHaveCount(0);
  if (!typesOn) return expect(box).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Editing r2" })).toBeVisible();
  await expect(part(page, "Brief")).toContainText("r3 was saved while you were editing.");
  await expect(box).toHaveValue(`${FILM}And a song.\n`);
});

for (const typesOn of [true, false]) test(`a lost yes that is recognized late leaves the edit after r3 alone, ${typesOn ? "with more words" : "with the same words"}`, async ({ page, orchard }) => {
  const { box, saves } = await losesTap(page, orchard, false);
  const kept = typesOn ? `${FILM}And a song.\n` : FILM;
  await box.fill(kept);
  let comes = () => {};
  const late = new Promise<void>((resolve) => { comes = resolve; });
  await page.route("**/api/tasks/t-guide/design/2", async (route) => { await late; await route.continue(); });
  saves(FILM, true);
  saves(OTHER);
  orchard.mock.changed(["t-guide"]);
  await page.getByRole("button", { name: "I included what I need. Save mine after r3" }).click();
  comes();
  await expect(page.getByText("it is not known whether this happened")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Editing r3" })).toBeVisible();
  await expect(box).toHaveValue(kept);
});

test("what the owner types before the answer comes goes on from the brief that it saved", async ({ page, orchard }) => {
  const task = designed(orchard, [BRIEF], [], { draft: { status: "working", run: { ...run, endedAt: undefined, ending: undefined }, result: undefined } as unknown as Partial<Phase> });
  await orchard.open("tasks/t-guide?show=brief");
  await part(page, "Brief").getByRole("button", { name: "Edit the brief" }).click();
  const box = page.getByRole("textbox", { name: "Brief" });
  await box.fill(FILM);
  let answers = () => {};
  const late = new Promise<void>((resolve) => { answers = resolve; });
  // The answer is the first that the page hears of it.
  await page.route("**/api/tasks/t-guide/accept-brief", async (route) => {
    await late;
    orchard.mock.world.texts.get(task.id)!.set(2, FILM);
    task.design.revisions.push({ number: 2, author: "Drew", at: AT });
    task.design.latest = task.designing!.brief = { number: 2, text: FILM };
    task.designing!.accepted = yes(2, 2);
    await route.fulfill({ response: await route.fetch({ url: new URL("/api/tasks/t-guide", route.request().url()).href, method: "GET" }) });
  });
  await dock(page).getByRole("button", { name: AGAIN }).click();
  await box.fill(`${FILM}And a song.\n`);
  answers();
  await expect(page.getByRole("heading", { name: "Editing r2" })).toBeVisible();
  await expect(box).toHaveValue(`${FILM}And a song.\n`);
  await expect(part(page, "Brief")).not.toContainText("was saved while you were editing.");
});

test("the permission for a draft ends when the design changes too", async ({ page, orchard }) => {
  const task = designed(orchard, [BRIEF, V1], [2]);
  task.design.publication = yes(1, 2);
  task.drafts = { number: 1, says: "Open the work as a draft.", by: orchard.mock.world.owner, at: AT };
  await orchard.open("tasks/t-guide");
  const panel = await about(page);
  await panel.getByText("Opens a draft by itself").click();
  await expect(panel).toContainText("A new brief, a new design or a pause ends it.");
});
