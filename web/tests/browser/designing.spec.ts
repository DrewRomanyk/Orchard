// Guards tap: what the owner reads before their yes to a design is about that design, and every way to what its agent needs leads there
import type { Locator, Page } from "@playwright/test";
import type { DesignVersion, HelpRequest, Phase, Run, Task } from "../../src/api/types.ts";
import { audit, dock, expect, part, tapRow, test, type Orchard } from "./orchard.ts";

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
    versions: designs.map((revision) => ({ revision, by: "acc-codex", at: AT, forBrief: true, reviews: [], wrote: { phaseId: DRAFT, generation: 1 }, ...more.version })),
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

test("what a review found in a design stands beside the yes to it, and a version that nobody reviewed says so", async ({ page, orchard }) => {
  const review = { word: "findings" as const, generation: 1 };
  const result = { id: "res-reads", commit: "", publication: 1, revision: 1, at: AT, summary: "The first page is missing.", gaps: ["Nobody says who signs in."], review, decision: { kind: "accepted" as const, by: "Orchard", at: AT } };
  const task = designed(orchard, [BRIEF, V1], [2], { version: { reviews: [{ phaseId: READS, generation: 1 }] }, reads: { result } });
  await orchard.open("tasks/t-guide");
  await expect(approve(page, "v1")).toBeVisible();
  const text = part(page, "Design");
  await expect(text).toContainText("The review of v1: something has to be repaired or could not be checked.");
  await text.getByRole("button", { name: "Read it", exact: true }).click();
  const found = text.getByRole("region", { name: "Review of the design" });
  await expect(found.getByRole("heading", { name: "Review of the design" })).toBeFocused();
  await expect(found).toContainText("Nobody says who signs in.");
  await expect(found).toContainText("The first page is missing.");
  await expect(found).toContainText("Codex reviewed v1, ");
  await expect(page.getByText(/Nobody (has )?reviewed/)).toHaveCount(0);
  await audit(page);

  // Its agent writes another one, which nobody looked at.
  const { versions } = task.designing!;
  orchard.mock.world.texts.get(task.id)!.set(3, V2);
  task.design.revisions.push({ number: 3, author: "acc-codex", at: AT });
  task.design.latest = task.designing!.design = { number: 3, text: V2 };
  versions.push({ ...versions[0]!, revision: 3, reviews: [] });
  orchard.mock.changed([task.id]);
  await page.reload();
  await expect(approve(page, "v2")).toBeVisible();
  await expect(asked(page)).toContainText("Nobody has reviewed v2 yet.");
  await expect(text).toContainText("Nobody has reviewed v2 yet. The review of v1:");
  await expect(found).toContainText("v2 came after it.");

  // While somebody reads it, nothing is missing.
  Object.assign(task.phaseDetails[1]!, { status: "working", run: { ...run, generation: 2, endedAt: undefined, ending: undefined }, result: undefined });
  orchard.mock.changed([task.id]);
  await page.goto(`${orchard.url}#/tasks/t-guide?show=design`);
  await expect(text).not.toContainText("Nobody has reviewed");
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
  Object.assign(account, { pays: "Your own key. About $3 for an hour.", byUse: { mark: "m", number: 1 } });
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
