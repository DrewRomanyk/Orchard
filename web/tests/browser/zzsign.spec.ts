// Guards nothing: a trial that is never merged.
import { expect, test } from "./orchard.ts";
test.use({ trace: "retain-on-failure" });
for (const slow of [1, 4, 10, 20]) test(`signing out right after loading, ${slow} times slower`, async ({ page, orchard }) => {
  test.setTimeout(60_000);
  await orchard.open("projects/new");
  await page.getByLabel("Repository folder").fill("Half a name");
  const other = await page.context().newPage();
  await (await page.context().newCDPSession(other)).send("Emulation.setCPUThrottlingRate", { rate: slow });
  await other.addInitScript(() => { BroadcastChannel.prototype.postMessage = () => {}; addEventListener("click", () => console.log("tapped"), true); });
  const log: string[] = [], from = Date.now(), say = (s: string) => log.push(`${Date.now() - from} ${s}`);
  other.on("console", (m) => m.text() === "tapped" && say("tapped"));
  other.on("request", (r) => say(`${r.method()} ${new URL(r.url()).pathname}`)); other.on("requestfinished", (r) => say(`  done ${new URL(r.url()).pathname}`));
  await other.goto(`${orchard.url}#/settings`);
  await other.getByRole("button", { name: "Sign out" }).click();
  const isOut = await other.getByLabel("One-time code").waitFor({ timeout: 4000 }).then(() => true, () => false);
  const at = log.findIndex((l) => l.endsWith("tapped")), sent = log.some((l) => l.includes("DELETE /api/session"));
  const open = new Set<string>(); for (const l of log.slice(0, at)) { const p = l.split(" ").at(-1)!; if (l.includes("done")) open.delete(p); else open.add(p); }
  console.log(`SIGN ${test.info().project.name} x${slow}: ${isOut ? "signed out" : "NOTHING HAPPENED"}, DELETE ${sent ? "sent" : "NEVER SENT"}, on their way at the tap: ${[...open].filter((p) => p.startsWith("/api")).join(" ")}`);
  if (!isOut) { await other.getByRole("button", { name: "Sign out" }).click(); console.log(`SIGN again: ${await other.getByLabel("One-time code").waitFor({ timeout: 4000 }).then(() => "the second tap signed out", () => "nothing again")}`); }
  expect(isOut).toBe(true);
});
