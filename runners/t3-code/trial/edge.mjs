// Loaded before the plugin by the bench, so the plugin itself knows nothing of tests.
//
// It stands around each effect: a note that is written, and a call that changes something in T3
// Code. There the plugin can die or stand still. T3 Code can also seem to be away, or a start can
// be kept on its way until the bench delivers it. Or it starts the run and says that it refused,
// and the next look at the thread fails in the way that the bench chose.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const FOLDER = dirname(process.env.ORCHARD_PLUGIN_DATA);
const LOOKS = ["t3_thread_read", "t3_thread_list", "t3_project_list", "orchestrator_capabilities"];
const at = (name) => join(FOLDER, name);
const { renameSync } = fs, reach = globalThis.fetch;

function edge() {
  if (fs.existsSync(at("freeze"))) {
    renameSync(at("freeze"), at("frozen"));
    while (fs.existsSync(at("frozen"))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
  if (fs.existsSync(at("fuse"))) {
    const left = Number(fs.readFileSync(at("fuse"), "utf8")) - 1;
    fs.writeFileSync(at("fuse"), String(left));
    if (left === 0) {
      fs.unlinkSync(at("fuse"));
      process.kill(process.pid, "SIGKILL");
    }
  }
}

async function some(file) {
  for (let left = 400; left && !fs.existsSync(file); left--) await sleep(50);
}

fs.renameSync = (from, to) => {
  edge();
  renameSync(from, to);
  edge();
};
syncBuiltinESMExports();

const refusal = (id, error) => Response.json({ jsonrpc: "2.0", id, error });
const FAILS = {
  "signed out": () => new Response("", { status: 401 }),
  refused: (id) => refusal(id, { code: -32000, message: "Not now." }),
  gone: (id) => refusal(id, { code: "thread_not_found", message: "Not found." }),
};
let lied = false;

globalThis.fetch = async (url, options) => {
  if (fs.existsSync(at("away"))) throw new TypeError("fetch failed");
  const { id, method, params } = JSON.parse(options.body);
  if (lied && params?.name === "t3_thread_read") {
    return FAILS[fs.readFileSync(at("lie"), "utf8")](id);
  }
  const acts = method === "tools/call" && !LOOKS.includes(params.name)
    && params.arguments.action !== "read";
  if (!acts) return reach(url, options);
  edge();
  if (params.name === "t3_thread_send" && fs.existsSync(at("hold"))) {
    fs.writeFileSync(at("held"), JSON.stringify(params));
    throw new TypeError("fetch failed");
  }
  const answer = await reach(url, options);
  // The cases stop these agents at once, and count on something that they left before.
  if (/(leaves|detaches) @/.test(params.arguments.message)) await some(at("helped"));
  edge();
  if (params.name === "t3_thread_send" && fs.existsSync(at("lie"))) {
    lied = true;
    return refusal(id, { code: -32000, message: "It did not start." });
  }
  return answer;
};
