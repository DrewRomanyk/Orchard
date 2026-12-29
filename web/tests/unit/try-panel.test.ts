// Guards leaves: no engine is left out of the trial of the closed frame without a word
import assert from "node:assert/strict";
import { test } from "node:test";
import { here } from "../../scripts/try-panel.ts";

const MISSING = `browserType.launch: \n╔══════════╗\n║ Host system is missing dependencies to run browsers. ║\n║ Missing libraries: ║\n╚══════════╝`;
const fails = () => Promise.reject(new Error(MISSING));

test("an engine that cannot start is left out by its name, and never without a word", async () => {
  const { args, leftOut } = await here("linux", fails);
  assert.deepEqual(args, ["--project=chrome"]);
  assert.match(leftOut!, /^Not tried: Safari's engine.*Host system is missing dependencies to run browsers\. .*install-deps webkit$/);
});

test("an engine that starts is tried, whatever its tests say then", async () => {
  let closed = 0;
  assert.deepEqual(await here("linux", async () => ({ close: async () => { closed += 1; } })), { args: [] });
  assert.equal(closed, 1);
});

test("a Mac never goes without it", async () => {
  await assert.rejects(here("darwin", fails), /missing dependencies/);
});
