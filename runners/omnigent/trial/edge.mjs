// Loaded before the plugin by the bench, so the plugin itself knows nothing of tests. Around each
// effect, which is a note that is written or a question to Omnigent, it can die or stand still.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";

const at = (name) => join(dirname(process.env.ORCHARD_PLUGIN_DATA), name);
const { renameSync } = fs, { fetch } = globalThis;

function edge() {
  if (fs.existsSync(at("freeze"))) {
    renameSync(at("freeze"), at("frozen"));
    while (fs.existsSync(at("frozen"))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
  if (!fs.existsSync(at("fuse"))) return;
  const left = Number(fs.readFileSync(at("fuse"), "utf8")) - 1;
  fs.writeFileSync(at("fuse"), String(left));
  if (left > 0) return;
  fs.unlinkSync(at("fuse"));
  process.kill(process.pid, "SIGKILL");
}

fs.renameSync = (from, to) => {
  edge();
  renameSync(from, to);
  edge();
};
syncBuiltinESMExports();
globalThis.fetch = async (...all) => {
  edge();
  const answer = await fetch(...all);
  edge();
  return answer;
};
