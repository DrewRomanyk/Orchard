// Guards leaves, rights, data: no token shows or goes to another server, no action without asking first, and a lost answer does nothing twice
// Plays the cases against a GitHub that answers like the real one: only what a request asks for.
// `orchard check-kind` gives each recorded answer whole, so it cannot notice a field that the program forgot to ask for.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";

const HERE = import.meta.dirname;
const TOKENS = { "api.github.com": "a-recorded-token", "git.cafe.example": "of-the-cafe" };
const read = (name) => JSON.parse(readFileSync(join(HERE, "cases", name), "utf8"));

/** What a GraphQL request asks for, as a tree, and the variables that it declares and uses. */
function parse(query) {
  const words = query.match(/"(?:\\.|[^"\\])*"|\.\.\.|\$?\w+|[^\s,]/g);
  const skip = () => { for (let deep = 1; deep;) { const word = words.shift(); deep += (word === "(") - (word === ")"); } };
  const fields = () => {
    const all = [];
    while (words[0] !== "}") {
      const name = words.shift();
      const one = { key: name, on: name === "..." };
      if (one.on) words.splice(0, 2);
      else if (words[0] === ":") words.splice(0, 2);
      if (words[0] === "(") { words.shift(); skip(); }
      if (words[0] === "{") { words.shift(); one.inside = fields(); }
      all.push(one);
    }
    words.shift();
    return all;
  };
  const count = (name) => words.filter((word) => word === name).length;
  const variables = [...new Set(words.filter((word) => word[0] === "$"))];
  const unused = variables.filter((name) => count(name) < 2);
  words.splice(0, words.indexOf("{") + 1);
  return { asks: fields(), variables: variables.map((name) => name.slice(1)), unused };
}

/** Of a recorded answer only what was asked for. */
function only(value, asks, path) {
  if (Array.isArray(value)) return value.map((one) => only(one, asks, path));
  if (value === null || !asks) return value;
  const out = {};
  for (const { key, on, inside } of asks) {
    if (on) {
      const known = inside.filter((field) => field.on || field.key in value);
      Object.assign(out, only(value, known, path));
      continue;
    }
    assert(key in value, `It asks for ${path}.${key}, and the case does not know that`);
    const said = only(value[key], inside, `${path}.${key}`);
    out[key] = said && typeof said === "object" && !Array.isArray(said) ? { ...out[key], ...said } : said;
  }
  return out;
}

const within = (part, all) => (part && typeof part === "object" && !Array.isArray(part)
  ? all && typeof all === "object" && Object.entries(part).every(([name, value]) => within(value, all[name])) : JSON.stringify(part) === JSON.stringify(all));

/** One question to the program in `folder`, with its answers. */
async function play(step, folder = HERE, reply = { yes: true }, prepared = reply?.yes) {
  const waits = [...(step.outside ?? [])];
  const wrong = [];
  const server = createServer(async (request, response) => {
    const sent = JSON.parse(Buffer.concat(await request.toArray()).toString() || "null");
    try {
      const url = request.url.slice(1);
      const at = waits.findIndex((one) => (one.method ?? "GET") === request.method && one.url === url && (one.sends === undefined || within(one.sends, sent)));
      assert(at >= 0, `It sent what the case does not know: ${request.method} ${url} ${JSON.stringify(sent?.variables ?? sent)}`);
      assert.equal(request.headers.authorization, `Bearer ${TOKENS[new URL(url).host]}`, `The wrong token for ${url}`);
      const [{ status, headers = {}, body }] = waits.splice(at, 1);
      let answer = body;
      if (sent?.query) {
        const { asks, variables, unused } = parse(sent.query);
        assert.deepEqual([unused, Object.keys(sent.variables).sort()], [[], variables.sort()], "GitHub refuses a variable that is not used or not declared");
        if (body?.data) answer = { ...body, data: only(body.data, asks, "") };
      }
      response.writeHead(status, { ...headers, ...(headers.location && { location: `http://${request.headers.host}/${headers.location}` }) }).end(JSON.stringify(answer));
    } catch (error) {
      wrong.push(error.message);
      response.writeHead(500).end();
    }
  });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  const home = mkdtempSync(join(tmpdir(), "pull-request-"));
  const program = spawn(process.execPath, ["main.mjs"], {
    cwd: folder,
    env: { PATH: `${join(folder, "cases/bin")}:/usr/bin:/bin`, HOME: home, ORCHARD_TOKEN: TOKENS["api.github.com"], ORCHARD_OUTSIDE: `http://127.0.0.1:${server.address().port}` },
  });
  program.stdin.write(JSON.stringify({ format: 1, ...step.ask }) + "\n");
  let output = "";
  program.stdout.on("data", (chunk) => {
    output += chunk;
    if (output === '{"prepareMerge":true}\n') {
      output = "";
      if (prepared) program.stdin.write('{"ready":true}\n');
      else program.stdin.end(reply ? JSON.stringify(reply) + "\n" : "");
    } else if (output === '{"mayI":true}\n') program.stdin.end(reply ? JSON.stringify(reply) + "\n" : "");
  });
  if (step.ask.question !== "act") program.stdin.end();
  const [said, log] = await Promise.all([program.stdout, program.stderr].map(async (stream) => Buffer.concat(await stream.toArray()).toString()));
  server.close();
  rmSync(home, { recursive: true });
  assert.deepEqual(wrong, []);
  assert.deepEqual(waits.map(({ url }) => url), [], "It did not send all that the case knows");
  for (const token of Object.values(TOKENS)) assert(!`${said}${log}`.includes(token), "It told a token");
  const lines = said.trim().split("\n").map((line) => JSON.parse(line));
  if (lines[0]?.prepareMerge) assert.deepEqual(lines.shift(), { prepareMerge: true });
  if (lines[0]?.mayI) assert.deepEqual(lines.shift(), { mayI: true });
  else if (step.ask.question === "act") assert(lines[0]?.refused || lines[0]?.held || lines[0]?.accountChanged, "An action succeeded without asking.");
  assert.deepEqual(lines.pop(), { done: true }, log);
  return lines;
}

async function playCase(name, folder) {
  const steps = read(name).steps;
  if (name === "merge.json") {
    // The extra look at failed checks may be the only one that sees the hold.
    const held = structuredClone(steps.find(({ ask, answers }) => ask.input.despite && answers[0].did));
    held.outside.splice(2);
    const pr = held.outside[1].body.data.node;
    pr.labels = { nodes: [{ name: "hold" }], totalCount: 1 };
    held.answers = [{ held: { version: pr.headRefOid, says: "It is on hold: the label “hold”, and GitHub does not say who set it. Nothing was merged." } }];
    steps.push(held);
  }
  for (const [at, step] of steps.entries()) {
    await play(step, folder).then((lines) => assert.deepEqual(lines, step.answers)).catch((error) => {
      throw new Error(`${name}, step ${at + 1}: ${error.message}`);
    });
  }
}

/** Without each of these a case has to fail. The first three are those that nobody noticed once. */
const FAULTS = [
  ["merge.json", "look.mjs", "checkHold?.(hold, pr?.headRefOid);", ""],
  ["merge-queue.json", "act.mjs", "  await stillFree();\n  await permission();", "  await permission();"],
  ["merge-queue.json", "act.mjs", "  await beforeWrite();\n  written = true;\n  return graphql", "  written = true;\n  return graphql"],
  ["comment.json", "github.mjs", "answer.status === 408 || answer.status >= 500", "false"],
  ["create.json", "github.mjs", "answer.status === 408 || answer.status >= 500", "false"],
  ["merge-queue.json", "act.mjs", ", expectedHeadOid: $head", ""],
  ["conversations.json", "look.mjs", "id isResolved isOutdated", "id isOutdated"],
  ["many-files.json", "look.mjs", "MOST_FILES = 300", "MOST_FILES = 100"],
  ["skipped.json", "checks.mjs", '? "passed" : "passed_some_skipped"', '? "passed" : "passed"'],
  ["whose-check.json", "checks.mjs", "(app === null || check.checkSuite?.app?.databaseId === app)", "true"],
  ["whose-check.json", "checks.mjs", "if (!known) return null;", ""],
  ["apps-review.json", "look.mjs", ' && author?.__typename === "User"', ""],
  ["ask-review.json", "act.mjs", "organization.toLowerCase() !== owner.toLowerCase() || ", ""],
  ["ask-review.json", "act.mjs", "if (!names.some(", "if (false && !names.some("],
  ["merge-unsure.json", "act.mjs", " || pr.timelineItems.nodes.length > 0", ""],
  ["make-ready.json", "act.mjs", 'make_ready: (pr) => pr.state === "OPEN" && ', "make_ready: (pr) => "],
  ["accepted.json", "act.mjs", "|| commit !== version", "|| (commit && commit !== version)"],
  ["test-merge.json", "look.mjs", "checksOf(head.checks, test.checks,", "checksOf(head.checks, [],"],
  ["test-merge.json", "look.mjs", " && !unsettled", ""],
  ["test-merge.json", "checks.mjs", " || (check.on !== where && meets(check, one))", ""],
  ["merge.json", "act.mjs", "if (unnamed.length) no(", "if (false) no("],
  ["merge.json", "act.mjs", "if (seen !== version) no(", "if (false) no("],
  ["old-run.json", "checks.mjs", " && newest(run(check), runs.filter(({ event }) => event === run(check).event))", ""],
  ["old-run.json", "checks.mjs", "check.current && ", ""],
  ["old-run.json", "checks.mjs", "EVENTS.includes(run(check).event) && ", ""],
  ["old-run.json", "checks.mjs", "whole: !silent && ", "whole: "],
  ["create.json", "create.mjs", "if (made.head.sha !== id)", "if (false)"],
  ["create.json", "create.mjs", "base, draft });", "base });"],
  ["create.json", "create.mjs", "error instanceof Refused ? ", "true ? "],
  ["create.json", "create.mjs", "if (!name || rest.length)", "if (false)"],
  ["find.json", "main.mjs", "${ownerNow}/${nameNow}", "${owner}/${repository}"],
  ["odd-links.json", "github.mjs", "if (BELOW.test(host)) return false;", ""],
  ["two-servers.json", "github.mjs", "const token = tokens.get(host);", 'const token = tokens.get("github.com");'],
  ["two-servers.json", "github.mjs", "if (!signedIn(host)) throw new Refused(signIn(host));", ""],
  ["token.json", "github.mjs", 'redirect: "manual",', ""],
  ["token.json", "github.mjs", '.replaceAll(token, "…")', ""],
  ["asked.json", "look.mjs", " && submittedAt > at", ""],
  ["asked.json", "look.mjs", "if (!one) return null;", "if (!one) continue;"],
  ["asked.json", "look.mjs", 'if (one.__typename !== "Bot") ', ""],
  ["asked.json", "look.mjs", 'waits: __typename === "ReviewRequestedEvent"', "waits: true"],
  ["asked.json", "look.mjs", '"APPROVED" && commit?.oid === version', '"APPROVED"'],
  ["asked.json", "look.mjs", "hidden.size || ", ""],
  ["parts.json", "checks.mjs", " || at === 0", ""],
  ["parts.json", "checks.mjs", 'state !== "pending" || ', "true || "],
  ["parts.json", "checks.mjs", "(one.at === other.at ? 0 : one.at < other.at ? 1 : -1)", "0"],
  ["parts.json", "checks.mjs", "one.at === other.at ? 0 : ", ""],
  ["parts.json", "checks.mjs", "?? QUEUED", '?? ""'],
  ["parts.json", "look.mjs", "counted.every(isFine) && ", ""],
  ["parts.json", "look.mjs", "=> !required && follow", "=> follow"],
  ["hold.json", "act.mjs", 'merges || action === "merge"', "merges"],
  ["hold.json", "act.mjs", "prepareMerge = merges ||", "prepareMerge ="],
  ["hold.json", "act.mjs", "if (on) throw", "if (false) throw"],
  ["hold.json", "act.mjs", "if (error instanceof Held)", "if (false)"],
  ["hold.json", "act.mjs", "if (on === null) no(", "if (false) no("],
  ["hold.json", "labels.mjs", '!hidden.has("labels") && pr.labels && shown.length === pr.labels.totalCount', "true"],
  ["hold.json", "labels.mjs", " && shown.length === pr.labels.totalCount", ""],
  ["hold.json", "labels.mjs", "shown.some((_, from) => shown.some((_, to) => shown.slice(from, to + 1).join(\"\") === all))", 'shown.join("").includes(all)'],
  ["hold.json", "labels.mjs", "shown.some((_, from) => shown.some((_, to) => shown.slice(from, to + 1).join(\"\") === all))", '` ${shown.join(" ")} `.includes(` ${words(wanted).join(" ")} `)'],
  ["hold-and-push.json", "act.mjs", "version: error.version", "version"],
  ["hold-and-push.json", "act.mjs", "if (node?.headRefOid !== version) no(", "if (false) no("],
  ["hold-and-push.json", "act.mjs", "      await stillFree();\n      no(", "      no("],
  ["hold-and-push.json", "act.mjs", "  const { on, by } = heldBy(", '  if (node?.headRefOid !== version) no("Another one.");\n  const { on, by } = heldBy('],
  ["hold.json", "labels.mjs", "label.includes(wanted)", "false"],
  ["hold.json", "labels.mjs", "findLast", "find"],
  ["merge-queue.json", "act.mjs", ".mergeQueueEntry.position}.`, version, asked: true }", ".mergeQueueEntry.position}.`, version }"],
  ["drafts.json", "look.mjs", "known(name, pr[name]?.filteredCount)", "pr[name]?.filteredCount ?? 0"],
  ["drafts.json", "look.mjs", "if (![readied, again].every(", "if (![readied, again].some("],
  ["drafts.json", "look.mjs", " || readied > 0", ""],
  ["drafts.json", "look.mjs", "itemTypes: CONVERT_TO_DRAFT_EVENT, last: 1) { filteredCount }", "itemTypes: CONVERT_TO_DRAFT_EVENT, last: 1) { totalCount }"],
];

async function withFault([name, file, right, wrong]) {
  const folder = mkdtempSync(join(tmpdir(), "pull-request-"));
  try {
    cpSync(HERE, folder, { recursive: true });
    const text = readFileSync(join(folder, file), "utf8");
    assert.equal(text.split(right).length, 2, `${file} does not have this once: ${right}`);
    writeFileSync(join(folder, file), text.replace(right, () => wrong));
    await assert.rejects(playCase(name, folder), `${name} does not notice ${file} without: ${right}`);
  } finally {
    rmSync(folder, { recursive: true });
  }
}

/** What the panel shows of a reading, as text, or what it says to Orchard once somebody taps `tapped`. An element that is made of text makes this fail. */
function panel({ title, link, version, fields, entries, data }, { actions, tapped } = {}) {
  class Element {
    children = []; style = { setProperty() {} }; dataset = {}; classList = { add() {} };
    append(...all) { this.children.push(...all); }
    replaceChildren(...all) { this.children = all; }
    setAttribute() {}
    focus() {}
    set textContent(text) { this.children = [text]; }
    get textContent() { return this.children.map((one) => (one instanceof Element ? one.textContent : String(one))).join(" "); }
    get firstChild() { return this.children[0]; }
    get lastChild() { return this.children.at(-1); }
    set innerHTML(_) { throw new Error("The panel makes elements of text"); }
    set outerHTML(_) { throw new Error("The panel makes elements of text"); }
  }
  const main = new Element();
  let hear;
  const said = [];
  const parent = { postMessage: (message) => said.push(message) };
  const document = {
    title: "", documentElement: new Element(), createElement: () => new Element(), createElementNS: () => new Element(),
    querySelector: () => main, querySelectorAll: () => [], getElementById: () => null,
  };
  const [, script] = readFileSync(join(HERE, "panel.html"), "utf8").match(/<script type="module">([^]*)<\/script>/);
  vm.runInNewContext(script, { document, parent, addEventListener: (_, listen) => { hear = listen; }, ResizeObserver: class { observe() {} } });
  const artifact = {
    title, link, version, state: "known", news: [], drafts: [], data, ...(actions && { actions }),
    fields: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null)),
    entries: entries.map(({ by, where, ...entry }) => ({ ...entry, by: by.name, place: where })),
  };
  hear({ source: parent, data: { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: artifact } } });
  if (!tapped) return main.textContent;
  const all = (one) => (one instanceof Element ? [one, ...one.children.flatMap(all)] : []);
  all(main).find(({ id }) => id === tapped).onclick();
  return said.at(-1);
}

async function longLists() {
  const [step] = read("skipped.json").steps;
  const { node } = step.outside[0].body.data;
  const { nodes } = node.statusCheckRollup.contexts;
  const passed = nodes.find(({ conclusion }) => conclusion === "SUCCESS");
  node.statusCheckRollup.contexts.nodes = [...Array.from({ length: 2000 }, (_, at) => ({ ...passed, name: `part ${at}` })), { ...passed, name: "the last one", conclusion: "FAILURE" }];
  node.baseRef.rules.nodes = [];
  const [{ reading }] = await play(step);
  const shown = panel(reading);
  assert.equal(reading.fields.checks, "failed");
  assert.deepEqual(reading.data.cut, ["checks"]);
  assert.equal(reading.data.checks[0].name, "the last one");
  assert.deepEqual(reading.data.sums.checks, { failed: 1, missing: 0, running: 0, skipped: 0, passed: 2000 });
  assert.match(shown, /Checks: 2000 of 2001 passed/);
  assert.match(shown, /1 check failed\./);
  assert.match(shown, new RegExp(`Only ${reading.data.checks.length} of 2001 are here`));
}

async function strangers() {
  const [{ reading }] = read("strangers.json").steps[0].answers;
  const shown = panel(reading);
  for (const text of ["<img src=x onerror=alert(1)>", "</script><script>alert(2)</script>", "<svg onload=alert(3)>", "<b>src</b>/"]) assert(shown.includes(text), `The panel does not show as text: ${text}`);
  const words = panel(read("skipped.json").steps[0].answers[0].reading);
  assert.match(words, /was skipped, and is required/);
  assert.doesNotMatch(words, /All \d+ checks passed/);
  const [failed, , unknown] = read("test-merge.json").steps.map(({ answers }) => panel(answers[0].reading));
  assert.match(failed, /failed on GitHub's test merge/);
  assert.match(unknown, /2 of 2 checks that can be seen passed/);
  assert.match(unknown, /Nobody can tell which ones are required/);
  assert.doesNotMatch(unknown, /All 2 checks passed/);
}

/** How it is merged at its place only Orchard says. Without that word the panel names no way of its own. */
function merges() {
  const [{ reading }] = read("conversations.json").steps[0].answers;
  const suggests = (actions) => JSON.parse(JSON.stringify(panel(reading, { actions, tapped: "merge" }).params));
  const { base } = reading.fields;
  for (const method of ["merge", "rebase"]) assert.deepEqual(suggests({ merge: { input: { method, base } } }), { action: "merge", input: { method, base } });
  assert.deepEqual(suggests(undefined), { action: "merge", input: { base } });
  assert.deepEqual(suggests({ merge: { input: { base } } }), { action: "merge", input: { base } });
}

async function fourAtOnce(all, run) {
  const left = [...all];
  await Promise.all(Array.from({ length: 4 }, async () => { while (left.length) await run(left.shift()); }));
}

// This tip is only the tip in the last reading. The owner approved the
// difference against the merge base, which may survive a later tip.
async function oneComparison() {
  const first = read("merge.json").steps[0];
  const [asked, labels, sent] = first.outside;
  const { node, viewer } = asked.body.data;
  const tip = "ab".repeat(20), from = "cd".repeat(20);
  const target = { repository: node.repository.nameWithOwner, number: node.number, base: node.baseRefName, tip, queue: false };
  const last = structuredClone(labels);
  last.body.data.viewer = viewer;
  Object.assign(last.body.data.node, node, { baseRefOid: tip, reviewDecision: null, autoMergeRequest: null });
  const compare = {
    ask: { question: "comparison", artifact: first.ask.artifact, account: viewer.id },
    outside: [last, {
      url: `https://api.github.com/repos/${target.repository}/compare/${tip}...${node.headRefOid}?per_page=1`,
      status: 200, body: { base_commit: { sha: tip }, merge_base_commit: { sha: from } },
    }],
  };
  assert.deepEqual(await play(compare), [{ comparison: { ...target, from, head: node.headRefOid } }]);
  const ask = { ...first.ask, comparison: target };
  const exact = (outside) => play({ ask, outside }, HERE, { yes: true }, true);
  assert.deepEqual(await exact([asked, last, sent]), first.answers);
  const moved = structuredClone(asked);
  moved.body.data.node.isMergeQueueEnabled = true;
  assert.ok((await exact([moved]))[0].refused);
  const switched = structuredClone(last);
  switched.body.data.viewer = { id: "other" };
  assert.ok((await exact([asked, switched]))[0].refused);
  for (const name of ["merge-queue.json", "make-ready.json"]) {
    const step = read(name).steps[0];
    const before = step.outside[0], write = step.outside.at(-1);
    before.body.data.viewer = viewer;
    const check = structuredClone(last);
    Object.assign(check.body.data.node, before.body.data.node);
    step.ask.account = viewer.id;
    step.ask.comparison = { ...target, queue: name === "merge-queue.json" };
    step.outside = [before, check, write];
    assert.deepEqual(await play(step), step.answers);
    step.outside.pop();
    check.body.data.node.baseRefOid = "ef".repeat(20);
    assert.ok((await play(step))[0].refused);
    check.body.data.node.baseRefOid = tip;
    check.body.data.node.labels = { nodes: [{ name: "hold" }], totalCount: 1 };
    assert.ok((await play(step))[0].held);
  }
  for (const changed of [
    { baseRefName: "elsewhere" }, { baseRefOid: "ef".repeat(20) },
    { headRefOid: "ee".repeat(20) }, { isMergeQueueEnabled: true }, { isInMergeQueue: true },
    { reviewDecision: "CHANGES_REQUESTED" }, { mergeStateStatus: "BLOCKED" }, { mergeStateStatus: "UNKNOWN" },
    { autoMergeRequest: { enabledAt: "2026-01-01T00:00:00Z" } },
  ]) {
    const newer = structuredClone(last);
    Object.assign(newer.body.data.node, changed);
    assert.ok((await exact([asked, newer]))[0].refused, JSON.stringify(changed));
  }
}
await oneComparison();

const { token } = JSON.parse(readFileSync(join(HERE, "kind.json"), "utf8"));
assert.deepEqual(token.slice(-2), ["--hostname", "github.com"], "Without a name gh gives the token of its default server");
await fourAtOnce(readdirSync(join(HERE, "cases")).filter((name) => name.endsWith(".json")), (name) => playCase(name));
// A local hold taken during the last label check stops both kinds of write.
for (const name of ["merge.json", "merge-queue.json"]) {
  const step = read(name).steps.find(({ answers }) => answers[0].did);
  step.outside.pop();
  const no = "On hold in Orchard.";
  assert.deepEqual(await play(step, HERE, { no }, true), [{ refused: no }]);
}
for (const action of ["merge", "comment"]) {
  const step = read(`${action}.json`).steps[0];
  step.ask.account = "first";
  step.outside = step.outside.slice(0, 1);
  const data = step.outside[0].body.data;
  data.viewer = { id: "other" };
  assert.match((await play(step))[0].accountChanged, /account changed/);
  data.viewer.id = "first";
  for (const no of ["Paused.", "You said no.", "The rule changed."]) {
    assert.deepEqual(await play(step, HERE, { no }), [{ refused: no }]);
  }
  assert.match((await play(step, HERE, null))[0].refused, /no answer/);
}
for (const action of ["comment", "answer"]) {
  const { steps } = read(`${action}.json`);
  const send = steps[0];
  const line = "From Orchard, for kim\n\n";
  send.ask.input.text = line + send.ask.input.text;
  const body = send.outside.at(-1).sends;
  body.body = line + body.body;
  assert.deepEqual(await play(send), send.answers);
  const recover = steps.find((step) => step.ask.question === "did_it" && step.answers[0].did);
  const pr = recover.outside[0].body.data.node;
  const comments = action === "comment" ? pr.comments : pr.reviewThreads.nodes[0].comments;
  const own = comments.nodes.find((one) => one.viewerDidAuthor);
  for (const text of [body.body, body.body.slice(line.length)]) {
    own.body = text;
    assert.deepEqual(await play(recover), recover.answers);
  }
  own.body = send.ask.input.text;
  assert.ok((await play(recover))[0].unsure);
}
await fourAtOnce(FAULTS, withFault);
await longLists();
await strangers();
merges();
console.log(`All cases fit, and ${FAULTS.length} deliberate faults were noticed.`);
