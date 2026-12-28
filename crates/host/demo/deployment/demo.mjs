// Stands before the kind's own program in the demo. The GitHub that it asks is the small one of the kind's tests, in this
// same program. Each merge at the demo's GitHub is deployed: the page at once, the payments a few minutes later.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { GitHub } from "./stand-in.mjs";

const HOST = "github.com";
const TOKEN = "nobody-checks-this";
const upstreams = fileURLToPath(new URL(`../../scripts/upstreams/${HOST}/ridgeline/`, import.meta.url));
const SECOND = 1000;

class Repository extends GitHub {
  constructor(name, url, waits, runs) {
    super({ owner: "ridgeline", name, id: `R_ridgeline_${name}`, says: `Bearer ${TOKEN}` });
    const [commits, now] = [this.git("log", "--reverse", "--first-parent", "--format=%H %ct %s", "main").split("\n"), Date.now()];
    this.deployments = commits.flatMap((line, at) => {
      const [, commit, seconds, title] = line.match(/^(\S+) (\d+) (.*)$/);
      // The first one was there long before. Two in one second still come one after the other.
      const begun = at === 0 ? seconds * SECOND - 50 * 60 * 60 * SECOND : seconds * SECOND + waits + at;
      const said = (state, after, environmentUrl = "") => ({ state, createdAt: new Date(begun + after).toISOString(), environmentUrl });
      const states = [said("SUCCESS", at === 0 ? SECOND : runs, url), said("IN_PROGRESS", 0)];
      return begun > now ? [] : [{ databaseId: 5001 + at, commitOid: commit, createdAt: new Date(begun).toISOString(), task: "deploy", latestEnvironment: this.place, description: title, by: "ridgeline-deploy", states: states.filter(({ createdAt }) => Date.parse(createdAt) <= now) }];
    }).reverse();
    const [newest, ...before] = this.deployments.filter(({ states }) => states[0].state === "SUCCESS");
    for (const one of before) one.states.unshift({ state: "INACTIVE", createdAt: newest.states[0].createdAt, environmentUrl: "" });
  }

  git(...args) {
    const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
    return execFileSync("git", ["--git-dir", `${upstreams}${this.name}.git`, ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  }

  history(commit) {
    try {
      return new Set(this.git("rev-list", commit).split("\n"));
    } catch {
      return undefined;
    }
  }
}

const web = new Repository("web", "https://ridgeline.example/", 0, 0);
const payments = new Repository("payments", "https://pay.ridgeline.example/", 2 * 60 * SECOND, 90 * SECOND);
const github = new GitHub();
github.own = (method, path, says, sent) => {
  const asked = sent?.variables;
  const isPayments = asked ? [asked.id, asked.name].some((one) => [payments.id, payments.name].includes(one)) : path.startsWith("/repos/ridgeline/payments/");
  return (isPayments ? payments : web).own(method, path, says, sent);
};
process.env.ORCHARD_OUTSIDE = await github.listen();
github.server.unref();
process.env.ORCHARD_TOKEN = TOKEN;
await import("./main.mjs");
