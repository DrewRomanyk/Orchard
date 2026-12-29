// Guards nothing: a trial that is never committed.
import { expect, test } from "./orchard.ts";
for (const part of [1, 2, 3]) test(`who orders it ${part}`, async ({ page, orchard }) => {
  test.setTimeout(60_000);
  let log: string[] = [];
  await page.addInitScript(() => {
    const p = (s: string) => console.log(`#${performance.now().toFixed(1)} ${s}`);
    const stack = () => new Error().stack!.split("\n").slice(2).map((l) => l.trim().replace(/https?:\S+\/assets\//, "").replace(/web-inspector:\S+/, "own").replace(/^at /, "")).filter((l) => !/commitMutation|recursivelyTraverse|^set@|updateInput|updateProperties/.test(l)).map((l) => l.slice(0, 70)).join(" < ");
    let during = false, n = 0; const { get, set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")! as { get: () => string; set: (v: string) => void };
    Object.defineProperty(HTMLInputElement.prototype, "value", { configurable: true, enumerable: true, get, set(v: string) {
      const was = get.call(this as HTMLInputElement); if (was !== v) p(`SET "${was}" -> "${v}" ${during ? "DURING" : "outside"} by ${stack()}`);
      set.call(this as HTMLInputElement, v);
    } });
    const queue = window.queueMicrotask.bind(window);
    window.queueMicrotask = (run) => { const id = ++n; p(`micro ${id} ordered${during ? " DURING" : ""} by ${stack()}`); queue(() => { p(`micro ${id} runs${during ? " DURING" : ""}`); run(); }); };
    const f = window.fetch; window.fetch = async (...a) => { const u = String(a[0]); const r = await f(...a); p(`answer ${u}`); const json = r.json.bind(r); r.json = async () => { const v = await json(); p(`read ${u}${during ? " DURING" : ""}`); return v; }; return r; };
    for (const kind of ["focusin", "focusout", "keydown", "selectionchange", "beforeinput", "textInput"]) addEventListener(kind, () => p(kind), true);
    addEventListener("input", (e) => { during = true; p(`input goes down "${get.call(e.target as HTMLInputElement)}"`); }, true);
    addEventListener("input", (e) => { p(`input is up again "${get.call(e.target as HTMLInputElement)}"`); during = false; });
  });
  page.on("console", (m) => log.push(m.text().slice(0, 1500)));
  await orchard.open("projects/new");
  const box = page.getByLabel("Repository folder"); let bad = 0, all = 0; const end = Date.now() + 22_000;
  while (Date.now() < end) {
    all++; log = [];
    await page.goto(`${orchard.url}#/projects/new`); await expect(box).toHaveValue(""); await box.fill("/a"); await page.waitForTimeout(60);
    if (await box.inputValue() !== "/a") { if (bad++ < 3) console.log(`LOST ${test.info().project.name}\n${log.slice(-45).join("\n")}\nEND`); }
    await box.fill(""); await page.waitForTimeout(15);
  }
  console.log(`COUNT ${test.info().project.name}: ${bad} lost of ${all}`);
});
