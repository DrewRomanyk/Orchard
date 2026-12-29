// Guards leaves, rights: local address recognition matches only installed kinds without spoofing, and linking text states only what is allowed
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArtifactSummary, Kind, Project, Rules } from "../../src/api/types.ts";
import { activeAgentRules, asFound, knownForProject, linkMeaning, matchKinds, mayKnow, shortKindName } from "../../src/ui/linkArtifact.ts";

const makeKind = (id: string, title: string, icon: string | undefined, finds: Kind["finds"], agreed = true): Kind => ({
  id, title, version: "1.0.0", description: "", folder: "/kinds", own: true, command: "node ./main.mjs", reaches: [], shown: "s1",
  finds, fields: [], entries: [], events: [], actions: [], moments: [], creates: false, hasPanel: false, contains: false, changed: [],
  people: [], everyone: false, uses: [], settings: [], ...(agreed && { agreedAt: "2026-12-20T00:00:00Z" }), ...(icon !== undefined && { icon }),
});

const PULL = makeKind("orchard/pull-request", "Pull request", "pull_request", [
  { says: "Its link on github.com", example: "https://github.com/cafe/shop/pull/12", starts: ["https://github.com/", "github.com/"] },
  { says: "Its link on a GitHub of your company", example: "https://git.cafe.example/kitchen/menu/pull/12", starts: ["https://"] },
]);
const DEPLOY = makeKind("orchard/deployment", "Deployment", "deployment", [
  { says: "The page of its place on github.com", example: "https://github.com/cafe/shop/deployments/production", starts: ["https://github.com/", "github.com/"] },
  { says: "The same on a GitHub of your company", example: "https://git.cafe.example/kitchen/menu/deployments/production", starts: ["https://"] },
]);
const JIRA = makeKind("orchard/jira-ticket", "Jira ticket", "ticket", [
  { says: "Its link in Jira", example: "https://acme.atlassian.net/browse/SHOP-12", starts: ["https://"] },
]);
const FLAG = makeKind("orchard/flag-file", "Local flagd flag", "flag", [
  { says: "Full file path, then # and the flag name.", example: "/home/kim/flags.json#menu", starts: ["/", "~/"] },
]);
const NUMBER = makeKind("orchard/number-file", "Number in a file", "chart", [
  { says: "Path ending with .jsonl", example: "/home/kim/shop/errors.jsonl", starts: ["/", "~/"] },
]);
const SLACK = makeKind("orchard/slack-thread", "Slack thread", "page", [
  { says: "Message link in Slack", example: "https://acme.slack.com/archives/C123ABC456/p1482960137003543", starts: ["https://"] },
]);
const CUSTOM = makeKind("acme/ticket", "Ticket", "ticket", [
  { says: "The address of a ticket", example: "https://tracker.example.com/T-1204", starts: ["https://tracker.example.com/"] },
], false);

const ALL = [PULL, DEPLOY, JIRA, FLAG, NUMBER, SLACK, CUSTOM];

test("short names match chips for built-in and custom kinds", () => {
  assert.equal(shortKindName(PULL), "Pull request");
  assert.equal(shortKindName(FLAG), "Flag");
  assert.equal(shortKindName(JIRA), "Ticket");
  assert.equal(shortKindName(DEPLOY), "Deployment");
  assert.equal(shortKindName(NUMBER), "Number in a file");
  assert.equal(shortKindName(SLACK), "Slack thread");
  assert.equal(shortKindName(CUSTOM), "Ticket");
});

test("addresses match only the kinds that this Orchard actually has", () => {
  const ids = (address: string, kinds = ALL) => matchKinds(address, kinds).map((k) => k.id);

  assert.deepEqual(ids("https://github.com/cafe/shop/pull/42"), ["orchard/pull-request"]);
  assert.deepEqual(ids("github.com/cafe/shop/pull/42"), ["orchard/pull-request"]);
  assert.deepEqual(ids("https://git.cafe.example/kitchen/menu/pull/12/files"), ["orchard/pull-request"]);
  assert.deepEqual(ids("https://github.com/cafe/shop/deployments/production"), ["orchard/deployment"]);
  assert.deepEqual(ids("https://github.com/cafe/shop/deployments/activity_log?environment=staging"), ["orchard/deployment"]);
  assert.deepEqual(ids("https://acme.atlassian.net/browse/SHOP-12"), ["orchard/jira-ticket"]);
  assert.deepEqual(ids("https://jira.cafe.example/jira/software/projects/SHOP/boards/1?selectedIssue=SHOP-12"), ["orchard/jira-ticket"]);
  assert.deepEqual(ids("https://acme.atlassian.net/issues/SHOP-9"), ["orchard/jira-ticket"]);
  assert.deepEqual(ids("/home/kim/flags.json#menu"), ["orchard/flag-file"]);
  assert.deepEqual(ids("~/flags.json#new-checkout"), ["orchard/flag-file"]);
  assert.deepEqual(ids("/home/kim/shop/errors.jsonl"), ["orchard/number-file"]);
  assert.deepEqual(ids("https://acme.slack.com/archives/C123ABC456/p1482960137003543"), ["orchard/slack-thread"]);
  assert.deepEqual(ids("https://tracker.example.com/T-7"), ["acme/ticket"]);

  // A kind that is absent from this Orchard is never guessed.
  assert.deepEqual(ids("https://github.com/cafe/shop/deployments/production", [PULL, FLAG]), []);
  assert.deepEqual(ids("https://acme.atlassian.net/browse/SHOP-12", [PULL, FLAG]), []);
  assert.deepEqual(ids("https://tracker.example.com/T-7", [PULL, FLAG]), []);
});

test("unrecognized, malformed, and spoofed addresses match no kind", () => {
  const ids = (address: string) => matchKinds(address, ALL).map((k) => k.id);

  for (const bad of [
    "",
    "   ",
    "not an address",
    "https://example.com/plain/page",
    "http://github.com/cafe/shop/pull/12",
    "git.cafe.example/kitchen/menu/pull/12",
    "git.cafe.example/kitchen/menu/deployments/production",
    "https://github.com/cafe/shop/issues/12",
    "https://user:pass@github.com/cafe/shop/pull/12",
    "https://github.com@evil.example/cafe/shop/pull/12",
    "https://user:pass@acme.atlassian.net/browse/SHOP-12",
    "https://user:pass@acme.slack.com/archives/C123ABC456/p1482960137003543",
    "https://github.com/cafe/shop/deployments/",
    "https://github.com/cafe/shop/deployments/activity_log",
    "https://github.com/cafe/shop/deployments/%E0%A4%A",
    "https://acme.slack.com/archives/D123456/p1482960137003543",
    "~/flags.json",
    "/home/kim/flags.json#",
    "/home/../flags.json#menu",
    "/#menu",
    "/.jsonl",
    "/home/../errors.jsonl",
    "https://tracker.example.com/",
    "https://tracker.example.com.evil.example/T-7",
    "javascript:alert(1)",
    "https://github.com/cafe/shop/pull/12\nsecond-line",
  ]) {
    assert.deepEqual(ids(bad), [], bad);
  }
});

test("custom kinds with generic starts match by their example host or extension without false positives", () => {
  const genericUrl = makeKind("team/doc", "Team doc", "page", [
    { says: "A doc on docs.cafe.example", example: "https://docs.cafe.example/spec/1", starts: ["https://"] },
  ]);
  const genericFile = makeKind("example/switch-file", "Switch in a file", "switch", [
    { says: "Full path of switch file", example: "/home/kim/shop/new-menu.switch.json", starts: ["/"] },
  ]);
  assert.deepEqual(matchKinds("https://docs.cafe.example/spec/9", [genericUrl]).map((k) => k.id), ["team/doc"]);
  assert.deepEqual(matchKinds("https://other.example/spec/9", [genericUrl]), []);
  assert.deepEqual(matchKinds("/home/kim/other.switch.json", [genericFile]).map((k) => k.id), ["example/switch-file"]);
  assert.deepEqual(matchKinds("/home/kim/other.txt", [genericFile]), []);
  const noSlashPrefix = makeKind("team/noslash", "No slash", "ticket", [
    { says: "Ticket link", example: "https://tracker.example.com/T-1", starts: ["https://tracker.example.com"] },
  ]);
  assert.deepEqual(matchKinds("https://tracker.example.com/T-9", [noSlashPrefix]).map((k) => k.id), ["team/noslash"]);
  assert.deepEqual(matchKinds("https://tracker.example.com.evil.example/T-9", [noSlashPrefix]), []);
  assert.equal(mayKnow(genericFile, "relative/other.switch.json"), false);
});

test("enabled kinds sort ahead of unagreed kinds when both match", () => {
  const enabledCustom = makeKind("team/tracker", "Team ticket", "ticket", [
    { says: "Ticket link", example: "https://tracker.example.com/T-1", starts: ["https://tracker.example.com/"] },
  ]);
  assert.deepEqual(matchKinds("https://tracker.example.com/T-9", [CUSTOM, enabledCustom]).map((k) => k.id), ["team/tracker", "acme/ticket"]);
});

const artifact = (more: Partial<ArtifactSummary> = {}, dropLink = false): ArtifactSummary => {
  const base: ArtifactSummary = {
    id: "a1", kindId: "orchard/pull-request", theirs: "cafe/shop#12", kind: "Pull request", icon: "pull_request",
    title: "Add menu search", ...(dropLink ? {} : { link: "https://github.com/cafe/shop/pull/12" }), place: "github.com/cafe/shop",
    state: "known", reading: 2, fields: [], steps: [], links: [], asks: 0, unseen: 0, ...more,
  };
  return base;
};

const project: Pick<Project, "repo" | "git" | "upstream"> = {
  repo: "/code/shop", git: "/code/shop", upstream: { host: "github.com", repository: "cafe/shop", branch: "main" },
};

test("guided choice lists only artifacts Orchard read before for this project, excluding unread, gone, other projects, and already linked", () => {
  const projectTasks = new Set(["t-this", "t-other"]);
  const onOtherTask = artifact({ id: "a-other-task", links: [{ id: "l1", taskId: "t-other", role: "PR", wants: [], by: "owner", confirmed: true, number: 1 }] });
  const unlinkedSameUpstream = artifact({ id: "a-unlinked", theirs: "cafe/shop#14", title: "Speed up build", link: "https://github.com/cafe/shop/pull/14", links: [] });
  const unknownReadableBefore = artifact({ id: "a-unknown", theirs: "cafe/shop#15", state: "unknown", reading: 1, links: [{ id: "l2", taskId: "t-other", role: "PR", wants: [], by: "owner", confirmed: true, number: 1 }] });
  const alreadyHere = artifact({ id: "a-here", theirs: "cafe/shop#16", links: [{ id: "l3", taskId: "t-this", role: "PR", wants: [], by: "owner", confirmed: true, number: 1 }] });
  const neverRead = artifact({ id: "a-unread", theirs: "cafe/shop#17", state: "new", reading: 0, links: [{ id: "l4", taskId: "t-other", role: "PR", wants: [], by: "owner", confirmed: true, number: 1 }] });
  const gone = artifact({ id: "a-gone", theirs: "cafe/shop#18", state: "gone", reading: 3, links: [{ id: "l5", taskId: "t-other", role: "PR", wants: [], by: "owner", confirmed: true, number: 1 }] });
  const otherProject = artifact({ id: "a-elsewhere", theirs: "other/repo#1", link: "https://github.com/other/repo/pull/1", place: "github.com/other/repo", links: [{ id: "l6", taskId: "t-foreign", role: "PR", wants: [], by: "owner", confirmed: true, number: 1 }] });
  const localFlag = artifact({ id: "a-flag", kindId: "orchard/flag-file", theirs: "/code/shop/flags.json#search", kind: "Local flagd flag", icon: "flag", title: "search", place: "/code/shop/flags.json", links: [] }, true);
  const foreignFlag = artifact({ id: "a-flag-other", kindId: "orchard/flag-file", theirs: "/code/shop-two/flags.json#x", kind: "Local flagd flag", icon: "flag", title: "x", place: "/code/shop-two/flags.json", links: [] }, true);

  const all = [unknownReadableBefore, onOtherTask, unlinkedSameUpstream, alreadyHere, neverRead, gone, otherProject, localFlag, foreignFlag];
  const prRes = knownForProject(all, "orchard/pull-request", { id: "t-this", artifacts: [] }, project, projectTasks);
  assert.deepEqual(prRes.available.map((a) => a.id), ["a-other-task", "a-unlinked", "a-unknown"], "known before unknown, excluding unread/gone/other-project/already-on-task");
  assert.deepEqual(prRes.alreadyOnTask.map((a) => a.id), ["a-here"]);

  const flagRes = knownForProject(all, "orchard/flag-file", { id: "t-this", artifacts: [] }, project, projectTasks);
  assert.deepEqual(flagRes.available.map((a) => a.id), ["a-flag"], "local file inside repo matches, sibling prefix folder does not");

  assert.deepEqual(asFound(localFlag), {
    kindId: "orchard/flag-file", theirs: "/code/shop/flags.json#search", title: "search", place: "/code/shop/flags.json", artifactId: "a-flag",
  });
});

test("link meaning reflects what the code actually allows today, including existing rules", () => {
  const writableKind = { ...PULL, actions: [{ name: "comment", title: "Write a comment" } as Kind["actions"][number]] };
  const readOnlyKind = { ...DEPLOY, actions: [] };

  const defaultWritable = linkMeaning({ kind: writableKind, byItself: [], agentRules: [] });
  assert.match(defaultWritable.summary, /Orchard may read it/);
  assert.match(defaultWritable.summary, /Nothing more is allowed/);
  assert.doesNotMatch(defaultWritable.summary, /by itself/);
  assert.equal(defaultWritable.agentNote, undefined);

  const defaultReadOnly = linkMeaning({ kind: readOnlyKind, byItself: [], agentRules: [] });
  assert.match(defaultReadOnly.summary, /Orchard may read it/);
  assert.match(defaultReadOnly.summary, /changes nothing outside/);

  const rules: Rules = {
    rules: [{ kindId: "orchard/pull-request", action: "comment", title: "Write a comment", who: "worker", conditions: [], input: [], says: "", by: "owner", at: "2026-12-20T00:00:00Z", number: 1 }],
    everywhere: [],
  };
  const foundAgentRules = activeAgentRules(rules, writableKind, "t-1", undefined, "github.com/cafe/shop");
  assert.deepEqual(foundAgentRules, [{ action: "comment", title: "Write a comment", who: "worker" }]);

  const withRules = linkMeaning({ kind: writableKind, byItself: [], agentRules: foundAgentRules });
  assert.match(withRules.summary, /Orchard may read it/);
  assert.match(withRules.summary, /Linking adds no new rights/);
  assert.match(withRules.agentNote ?? "", /Write a comment/);

  const restingRules: Rules = {
    rules: [{ ...rules.rules[0]!, rests: "Kind files changed" }],
    everywhere: [],
  };
  assert.deepEqual(activeAgentRules(restingRules, writableKind, "t-1"), []);
});
