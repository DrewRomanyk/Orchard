// Loaded before the plugin by the bench, so the plugin itself knows nothing of tests.
//
// It stands around each effect: a note that is written, and a call that changes something in T3
// Code. There the plugin can die or stand still. T3 Code can also seem to be away, or a start can
// be kept on its way until the bench delivers it. Or it starts the run and says that it refused,
// and the next look at the thread fails in the way that the bench chose.
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

const FOLDER = dirname(process.env.ORCHARD_PLUGIN_DATA);
const LOOKS = ["t3_thread_read", "t3_thread_list", "t3_project_list", "orchestrator_capabilities"];
const at = (name) => join(FOLDER, name);
const { renameSync } = fs, { request } = http;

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

const says = (statusCode, text, headers = {}) =>
  Object.assign(Readable.from([Buffer.from(text)]), { statusCode, headers });
const refusal = (id, error) => says(200, JSON.stringify({ jsonrpc: "2.0", id, error }));
const FAILS = {
  "signed out": () => says(401, "-"),
  refused: (id) => refusal(id, { code: -32000, message: "Not now." }),
  gone: (id) => refusal(id, { code: "thread_not_found", message: "Not found." }),
};
let lied = false;

async function answers(body, reach) {
  if (fs.existsSync(at("away"))) throw new Error("It is away.");
  const { id, method, params } = JSON.parse(body);
  if (lied && params?.name === "t3_thread_read") {
    return FAILS[fs.readFileSync(at("lie"), "utf8")](id);
  }
  const acts = method === "tools/call" && !LOOKS.includes(params.name)
    && params.arguments.action !== "read";
  if (!acts) return reach();
  edge();
  if (params.name === "t3_thread_send" && fs.existsSync(at("hold"))) {
    fs.writeFileSync(at("held"), JSON.stringify(params));
    throw new Error("It is on its way.");
  }
  const answer = await reach();
  // The cases stop these agents at once, and count on something that they left before.
  if (/(leaves|detaches) @/.test(params.arguments.message)) await some(at("helped"));
  edge();
  if (params.name === "t3_thread_send" && fs.existsSync(at("lie"))) {
    lied = true;
    return refusal(id, { code: -32000, message: "It did not start." });
  }
  return answer;
}

http.request = (url, options, done) => {
  const asked = new EventEmitter();
  asked.end = (body) => {
    const reach = async () => {
      const answer = await new Promise((heard, fail) => {
        request(url, options, heard).on("error", fail).end(body);
      });
      const parts = await Array.fromAsync(answer);
      return says(answer.statusCode, Buffer.concat(parts), answer.headers);
    };
    answers(body, reach).then(done, (error) => asked.emit("error", error));
  };
  return asked;
};
syncBuiltinESMExports();
