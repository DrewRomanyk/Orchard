// Guards rights, tap: another Lead or none ends what this one may do, and the question said so
import type { Page } from "@playwright/test";
import { chosen, SEND, takes } from "../browser/orchard.ts";
import { expect, test, toApprove } from "./orchard.ts";

const asked = (page: Page, path: string, body?: object): Promise<any> => page.evaluate(async ([path, body]) => {
  const headers = { accept: "application/json", "content-type": "application/json", "x-orchard-page-key": localStorage.getItem("orchard.page-key") ?? "" };
  const answer = await fetch(path!, { headers, ...(body !== undefined && { method: "POST", body: body! }) });
  if (!answer.ok) throw new Error(`${path}: ${await answer.text()}`);
  return answer.json();
}, [path, body && JSON.stringify({ requestId: crypto.randomUUID(), ...body })] as const);

for (const lost of [false, true]) test(`whoever goes on without a Lead stops it and ends what it might accept, as the question said${lost ? ", also if the answer to the tap was lost" : ""}`, async ({ page, orchard, wrong }) => {
  await toApprove(page, orchard, ["finish\n"]);
  const [project] = await asked(page, "/api/projects");
  const lead = `/api/projects/${project.id}/lead`, accepts = `/api/projects/${project.id}/accepts`;
  orchard.script("lead", "call take_messages {}\nsay I am in the middle of it.\nhang\n");
  await page.goto(`${orchard.url}#/projects/${project.id}?panel=lead.${project.id}`);
  const field = page.getByRole("textbox", { name: "Write to the Lead" });
  await field.fill("Look at the export");
  await takes(page, /^Stand-in/);
  await page.getByRole("button", { name: SEND }).click();
  await expect(page.getByText("I am in the middle of it.")).toBeVisible();
  const [now] = await asked(page, "/api/projects");
  const flow = (await asked(page, "/api/packs")).flatMap(({ workflows }: any) => workflows).find(({ name }: any) => name === "Build a change");
  const names: string[] = flow.phases.map(({ name }: any) => name);
  const letLeadAccept = (step: string) => ({
    workflow: flow.id, fingerprint: flow.fingerprint, leadAccountId: now.lead.accountId,
    phases: names.map((phase) => phase === step ? { phase, who: "lead_when_sure", needs: ["checks_passed"] } : { phase, who: "owner", needs: [] }),
  });
  if (!lost) {
    await expect(asked(page, accepts, letLeadAccept("Draft the design"))).rejects.toThrow("In Draft the design an agent works out the design, and only you approve a design.");
    expect(wrong.shift()).toBe(`400 ${new URL(accepts, orchard.url)}`);
    expect(await asked(page, accepts)).toMatchObject({ settings: [] });
  }
  const setting = letLeadAccept("Implement");
  await asked(page, accepts, setting);
  expect(await asked(page, accepts)).toMatchObject({ leadActs: false, settings: [setting] });

  await field.fill("Never mind the rest");
  await takes(page, "Nobody");
  const question = page.getByRole("dialog", { name: "Go on without a Lead?" });
  await expect(question).toContainText("The Lead is at work, and this stops it now. Questions that it was looking at come to you.");
  await expect(question).toContainText("This ends what the Lead may accept.");
  // Whoever leaves keeps all of it.
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(chosen(page)).toBeFocused();
  expect(orchard.sent().filter(({ path }) => path === lead)).toEqual([]);
  await takes(page, "Nobody");
  orchard.loseAnswers = lost;
  await question.getByRole("button", { name: "Remove the Lead" }).click();
  if (lost) await expect.poll(() => orchard.sent().filter(({ path }) => path === lead).length).toBeGreaterThan(0);
  orchard.loseAnswers = false;
  await expect(question).toHaveCount(0);
  await expect(page.getByText("Bells has no Lead yet.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Write to the Lead" })).toHaveValue("Never mind the rest");
  expect((await asked(page, "/api/projects"))[0]).not.toHaveProperty("lead");
  const { settings: [ended] } = await asked(page, accepts);
  expect(ended.endedAt).toBeTruthy();
  expect(new Set(orchard.sent().filter(({ path }) => path === lead).map(({ body }) => (body as { requestId: string }).requestId)).size, "one tap").toBe(1);
  // The page can ask for its log once more before it hears that this Lead is gone.
  wrong.splice(0, wrong.length, ...wrong.filter((what) => !/^404 .*\/lead\/log\?after=\d+$/.test(what)));
});
