// Guards nothing
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ViteDevServer } from "vite";
import { Host } from "../../src/api/host.ts";
import * as paths from "../../src/api/paths.ts";
import type { Account, HelpRequest, Inbox, Task, Thread, ThreadMessage } from "../../src/api/types.ts";
import { pageLoader } from "./page.ts";
import { tab } from "./tab.ts";

// The Host overwrites the samples with its real answers. Every screen must still draw them.

const folder = new URL("../../src/api/fixtures/", import.meta.url);
const sample = (name: string) => JSON.parse(readFileSync(new URL(`${name}.json`, folder), "utf8"));
const tasks = readdirSync(folder).filter((f) => f.startsWith("task-")).map((f) => f.replace(".json", ""));

let vite: ViteDevServer;
before(async () => {
  vite = await pageLoader();
});
after(() => vite.close());

async function draw(file: string, name: string, props: object, watched: string[], answers: Record<string, unknown>): Promise<string> {
  const screen = (await vite.ssrLoadModule(`/src/screens/${file}.tsx`))[name] as (props: object) => null;
  const { HostContext } = (await vite.ssrLoadModule("/src/ui/use.ts")) as typeof import("../../src/ui/use.ts");
  const host = new Host({
    tabs: tab(),
    fetch: ((path: string, { signal }: RequestInit) => path === "/api/events" ? Promise.resolve(new Response(new ReadableStream({ start: (stream) => signal?.addEventListener("abort", () => stream.error(signal.reason)) })))
      : Promise.resolve(path in answers ? Response.json(answers[path]) : Response.json({ error: "not_found", message: `No sample for ${path}` }, { status: 404 }))) as typeof fetch,
  });
  await host.open();
  for (const path of watched) host.watch(path);
  await new Promise((done) => setTimeout(done, 10));
  return renderToStaticMarkup(createElement(HostContext, { value: host }, createElement(screen, props)));
}

/** What an account without a budget asks before the owner can allow it. */
const allowing = (sample("accounts") as Account[]).map(({ id }) => paths.read.allowing(id));

const common = {
  "/api/session": sample("session"), [paths.read.projects]: sample("projects"), [paths.read.accounts]: sample("accounts"),
  [paths.read.packs]: sample("packs"), [paths.read.workflowCopies]: [], [paths.read.bundles]: sample("bundles"), [paths.read.workflowUses]: sample("host/WorkflowUse"), [paths.read.leftRuns]: sample("host/LeftRun"), [paths.read.inbox]: sample("inbox"), [paths.read.allTasks]: sample("tasks"),
  [paths.read.initiatives]: sample("host/InitiativeSummary"), [paths.read.artifacts]: [],
  ...Object.fromEntries(allowing.map((path) => [path, sample("host/Allowing")[0]])),
};

/** What the page of a task waits for. */
const readByTask = (task: Task) => [
  paths.read.task(task.id), paths.read.projects, paths.read.accounts, paths.read.inbox,
  ...task.phaseDetails.flatMap(({ run }) => (run ? [paths.read.models(run.accountId)] : [])),
];

for (const name of tasks) {
  test(`${name} is drawn`, async () => {
    const task = sample(name) as Task;
    for (const phase of task.phaseDetails) {
      const html = await draw("Task", "TaskPage", { id: task.id, params: new URLSearchParams({ phase: phase.id }) },
        readByTask(task), { ...common, [paths.read.task(task.id)]: task });
      assert.match(html, /<h1/);
      assert.match(html, /aria-label="The way of this task"/);
      if (task.stage === "open") assert.match(html, /aria-current="step"/);
      assert.doesNotMatch(html, /undefined|NaN|\[object/);
      assert.doesNotMatch(html, /\bgeneration\b|\bpublication\b/i, "people do not know these words");
    }
  });
}

/** What the first rows of Home read, which it waits for. */
const { items, proposals } = sample("inbox") as Inbox;
const rows = [paths.read.artifacts, ...items.map(({ taskId }) => paths.read.task(taskId)), ...proposals.map(({ projectId }) => paths.read.proposals(projectId))];

for (const [file, name, path, section] of [
  ["Home", "HomePage", paths.read.inbox, undefined],
  ["Settings", "SettingsPage", paths.read.accounts, "accounts"], ["Settings", "SettingsPage", paths.read.packs, "packs"], ["Work", "WorkPage", paths.read.allTasks, undefined],
] as const) {
  test(`${name} ${section ?? ""} is drawn`, async () => {
    const html = await draw(file, name, { params: new URLSearchParams(), section }, [path, paths.read.projects, paths.read.inbox, paths.read.workflowCopies, paths.read.bundles, paths.read.leftRuns, paths.read.initiatives, paths.read.allTasks, paths.read.accounts, ...allowing, ...rows], common);
    assert.match(html, /<h1/);
    assert.doesNotMatch(html, /undefined|NaN|\[object|Loading/);
    if (section === "accounts") assert.match(html, /as soon as you tap/, "what allowing one would let start");
  });
}

for (const thread of sample("host/Thread") as Thread[]) {
  test(`a thread that is ${thread.status} is drawn`, async () => {
    const talk = (sample("host/ThreadMessage") as ThreadMessage[]).map((one, i) => ({ ...one, n: i + 1 }));
    const [here, said, log] = [paths.read.thread(thread.id), paths.read.threadTalk(thread.id), paths.read.threadLog(thread.id)];
    const html = await draw("Threads", "ThreadPage", { id: thread.id }, [here, said, log, paths.read.accounts], { ...common, [here]: thread, [said]: talk, [log]: sample("log") });
    assert.match(html, /<h1/);
    assert.match(html, thread.status === "working" ? />Stop</ : />Send it now</);
    assert.doesNotMatch(html, /undefined|NaN|\[object|Loading/);
  });
}

test("a question is said to be the worker's own only while the Lead changed no word of it", async () => {
  const task = sample("task-question") as Task;
  const original = (sample("host/HelpRequest") as HelpRequest[]).find((one) => one.original)!.original!;
  const [asked] = task.requests;
  const says = async (requests: HelpRequest[]) => {
    const html = await draw("Task", "TaskPage", { id: task.id, params: new URLSearchParams({ phase: asked!.phaseId }) },
      readByTask(task), { ...common, [paths.read.task(task.id)]: { ...task, requests } });
    assert.ok(html.includes(asked!.ask), "the question is there");
    return /The (Lead|worker) asks/.exec(html)?.[0];
  };
  assert.equal(await says([{ ...asked!, original }]), "The Lead asks");
  assert.equal(await says([asked!]), "The worker asks");
});

test("a step that is over without an agent is none that can start by itself", async () => {
  const { canStart, unstarted } = (await vite.ssrLoadModule("/src/screens/ByItself.tsx")) as typeof import("../../src/screens/ByItself.tsx");
  const steps = [{ id: "d", name: "Draft the design", status: "done" }, { id: "b", name: "Implement", status: "ready" }, { id: "r", name: "Look again", status: "left_out" }];
  assert.deepEqual(unstarted({ phaseDetails: steps } as Task).map(({ id }) => id), ["b"]);
  assert.equal(canStart({ stage: "open", phaseDetails: [steps[0], steps[2]] } as Task), false);
});
