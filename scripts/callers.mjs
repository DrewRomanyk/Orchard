// Prints who uses a function or another name of this repository, as a language server knows it:
//
//   node scripts/callers.mjs <file> <name>…
//
// <file> is where the names are defined. It starts the server, waits until that knows the whole
// project, asks and ends it again. So nothing stays, and it takes some seconds and up to 1.5 GB of
// memory. Give all names of a file at once.
//
// Exit code 0 means that every answer is sure. With 1 at least one is not, and a sentence says why.
// Then search for the text. CALLERS_LIMIT is how many seconds it waits, 120 without it.

import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const LIMIT = Number(process.env.CALLERS_LIMIT ?? 120) * 1000;
/** The project changed while it answered. */
const AGAIN = [-32801, -32802];

/** Why nobody can be sure. */
class Unsure extends Error {}

const rust = {
  id: "rust",
  name: "rust-analyzer",
  command: ["rust-analyzer"],
  missing: "rust-analyzer is not installed on this computer.",
  // It runs no code of the project: no build scripts, no macros of other crates and no cargo check.
  settings: {
    cargo: { buildScripts: { enable: false }, features: "all" },
    procMacro: { enable: false },
    checkOnSave: false,
    cachePriming: { enable: false },
  },
  saysReady: true,
};
const tsc = join(root, "web/node_modules/.bin/tsc");
const typescript = {
  name: "TypeScript's server",
  command: [tsc, "--lsp", "--stdio"],
  missing: "The web packages are not installed. Run: node web/scripts/offline.mjs",
  settings: {},
};
const SERVERS = { ".rs": rust, ".ts": { ...typescript, id: "typescript" }, ".tsx": { ...typescript, id: "typescriptreact" } };

/** The one process that this starts. */
let child;
async function end() {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const ended = new Promise(done => child.once("exit", done));
  child.kill("SIGTERM");
  const force = setTimeout(() => child.kill("SIGKILL"), 2000);
  await ended;
  clearTimeout(force);
}
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
  process.on(signal, () => void end().then(() => process.exit(code)));
}

/** Starts the server and speaks with it. Everything here fails once it ended or the time is over. */
function connect({ name, command, missing }) {
  const waiting = new Map();
  let status, wake, broken, last = 0, said = "", input = Buffer.alloc(0);
  const fail = (why) => {
    broken ??= new Unsure(why);
    for (const { reject } of waiting.values()) reject(broken);
    waiting.clear();
    wake?.();
  };
  child = spawn(command[0], command.slice(1), { cwd: root, stdio: "pipe" });
  child.on("error", error => fail(error.code === "ENOENT" ? missing : `${name} did not start: ${error.message}`));
  child.on("close", () => fail(`${name} ended before it answered. ${said.trim().split("\n").at(-1)}`.trim()));
  child.stderr.on("data", data => said = (said + data).slice(-2000));
  // It can end while this writes. "close" says so.
  child.stdin.on("error", () => {});
  setTimeout(() => fail(`${name} was not ready after ${LIMIT / 1000} seconds.`), LIMIT).unref();

  const send = (message) => {
    const body = JSON.stringify({ jsonrpc: "2.0", ...message });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  };
  const take = ({ id, method, params, result, error }) => {
    if (method === "experimental/serverStatus") {
      status = params;
      wake?.();
    }
    // It asks for settings, for example. It gets none.
    if (method && id !== undefined) send({ id, result: params?.items?.map(() => null) ?? null });
    if (method) return;
    const one = waiting.get(id);
    waiting.delete(id);
    if (error) one?.reject(Object.assign(new Unsure(`${name} refused: ${error.message}`), { code: error.code }));
    else one?.resolve(result);
  };
  child.stdout.on("data", (data) => {
    input = Buffer.concat([input, data]);
    for (;;) {
      const head = input.indexOf("\r\n\r\n");
      if (head < 0) return;
      const length = Number(/content-length: *(\d+)/i.exec(input.subarray(0, head))?.[1]);
      if (input.length < head + 4 + length) return;
      const body = input.subarray(head + 4, head + 4 + length);
      input = input.subarray(head + 4 + length);
      take(JSON.parse(body));
    }
  });

  return {
    tell: (method, params) => send({ method, params }),
    ask: (method, params) => new Promise((resolve, reject) => {
      if (broken) return reject(broken);
      waiting.set(++last, { resolve, reject });
      send({ id: last, method, params });
    }),
    /** Until it says that it read the whole project. */
    async ready() {
      while (!broken && !status?.quiescent) await new Promise(done => wake = done);
      if (broken) throw broken;
      if (status.health !== "ok") throw new Unsure(`${name} could not read the whole project. ${status.message ?? ""}`.trim());
    },
    isReady: () => status?.quiescent === true && status.health === "ok",
  };
}

const flat = (symbols) => symbols.flatMap(one => [one, ...flat(one.children ?? [])]);
const line = (place) => place.start.line + 1;

/** Those who use the name that is defined once in this file. */
async function callers(server, talk, uri, file, name) {
  for (;;) {
    if (server.saysReady) await talk.ready();
    try {
      const textDocument = { uri };
      const all = flat(await talk.ask("textDocument/documentSymbol", { textDocument }) ?? []);
      const found = all.filter(one => one.name === name);
      if (found.length === 0) throw new Unsure(`${name} is not defined in ${file}.`);
      if (found.length > 1) {
        throw new Unsure(`${name} is defined ${found.length} times in ${file}, in the lines ${found.map(one => line(one.selectionRange)).join(", ")}. This cannot tell which one you mean.`);
      }
      const position = found[0].selectionRange.start;
      const ask = (includeDeclaration) => talk.ask("textDocument/references", { textDocument, position, context: { includeDeclaration } });
      // A server that has not read the file yet answers with nothing, as if nobody used the name.
      const knows = (await ask(true) ?? []).some(one => one.uri === uri && one.range.start.line === position.line);
      const users = await ask(false);
      if (server.saysReady && !talk.isReady()) continue;
      if (!knows || !users) throw new Unsure(`${server.name} does not find ${name} itself, so its answer says nothing.`);
      return users.map(one => ({ file: relative(root, fileURLToPath(one.uri)), line: line(one.range) }));
    } catch (error) {
      if (!AGAIN.includes(error.code)) throw error;
      await new Promise(done => setTimeout(done, 200));
    }
  }
}

/** Files of the repository in which this name stands as a word. */
function withTheName(name) {
  try {
    const said = execFileSync("git", ["grep", "-lwFz", "--untracked", "-e", name, "--", "*.rs", "*.ts", "*.tsx", "*.mjs"], { cwd: root, encoding: "utf8" });
    return said.split("\0").filter(Boolean);
  } catch (error) {
    // Its word for none.
    if (error.status === 1) return [];
    throw new Unsure(`git could not search for ${name}: ${error.message}`);
  }
}

function show(name, file, users) {
  const seen = new Set([file, ...users.map(one => one.file)]);
  const others = withTheName(name).filter(one => !seen.has(one));
  const also = others.slice(0, 10).join(", ") + (others.length > 10 ? ` and ${others.length - 10} more` : "");
  if (users.length === 0 && others.length > 0) {
    throw new Unsure(`The server finds nobody who uses ${name}, but the name also stands in ${also}. It does not see everything, such as code for another system, so look there.`);
  }
  console.log(users.length === 0 ? `${name}: no callers` : `${name}:`);
  const lines = new Map(users.map(one => [`${one.file}:${one.line}`, one]));
  for (const [place, one] of lines) console.log(`  ${place}: ${readFileSync(join(root, one.file), "utf8").split("\n")[one.line - 1].trim()}`);
  if (others.length > 0) console.log(`  The name also stands in ${also}. That is something else, or code that the server does not see, such as for another system.`);
}

async function main([given, ...names]) {
  if (!given || names.length === 0) {
    console.error("Usage: node scripts/callers.mjs <file> <name>…");
    return 2;
  }
  if (!existsSync(given)) throw new Unsure(`There is no file ${given}.`);
  const path = realpathSync(resolve(given));
  const file = relative(root, path);
  const server = SERVERS[extname(path)];
  if (file.startsWith(".." + sep)) throw new Unsure(`${given} is not in this repository.`);
  if (!server) throw new Unsure(`This knows only .rs, .ts and .tsx, and not ${file}.`);
  // Several test programs can share a file. The server takes it for a part of only one of them.
  if (server === rust && !/^crates\/[^/]+\/src\//.test(file)) {
    throw new Unsure(`${file} is not in the src folder of a crate, and only there the server finds everybody.`);
  }
  if (server !== rust) {
    if (!existsSync(tsc)) throw new Unsure(server.missing);
    // For a file outside of the project, the server would look nowhere else and not say so.
    const listed = execFileSync(tsc, ["--listFilesOnly", "-p", join(root, "web")], { encoding: "utf8" });
    if (!listed.split("\n").includes(path)) throw new Unsure(`${file} is not in the project of web/tsconfig.json.`);
  }

  const talk = connect(server);
  const uri = pathToFileURL(path).href;
  const rootUri = pathToFileURL(root).href;
  await talk.ask("initialize", {
    processId: process.pid,
    rootUri,
    workspaceFolders: [{ uri: rootUri, name: "orchard" }],
    capabilities: {
      textDocument: { documentSymbol: { hierarchicalDocumentSymbolSupport: true } },
      experimental: { serverStatusNotification: true },
    },
    initializationOptions: server.settings,
  });
  talk.tell("initialized", {});
  talk.tell("textDocument/didOpen", { textDocument: { uri, languageId: server.id, version: 1, text: readFileSync(path, "utf8") } });
  let code = 0;
  for (const name of names) {
    try {
      show(name, file, await callers(server, talk, uri, file, name));
    } catch (error) {
      code = notSure(error);
    }
  }
  return code;
}

function notSure(error) {
  if (!(error instanceof Unsure)) throw error;
  console.error(`Not sure: ${error.message}`);
  return 1;
}

process.exitCode = await main(process.argv.slice(2)).catch(notSure).finally(end);
