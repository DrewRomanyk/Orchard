// Talks to one GitHub: github.com, a *.ghe.com or somebody's own server.
import { execFileSync } from "node:child_process";

const outside = process.env.ORCHARD_OUTSIDE;
const tokens = { "github.com": process.env.ORCHARD_TOKEN };
let stopped;

/** GitHub itself said no, so nothing happened there. Any other error leaves that open. */
export class Refused extends Error {}

/** gh keeps a token in the keyring of the system if there is one, and a program that Orchard starts may not reach that. */
export const signIn = (host) => `This program finds no sign-in for ${host}. If it is a GitHub of yours, run this once in a terminal: gh auth login --hostname ${host} --insecure-storage. That keeps the sign-in in a file that this program can read, and not in the keyring of your computer.`;

/** A link can name any host, so none gets the token of another one. gh prints one only where it is signed in. */
export function signedIn(host) {
  try {
    tokens[host] ||= execFileSync("gh", ["auth", "token", `--hostname=${host}`], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    // gh ends with an error if it knows no such host.
  }
  return Boolean(tokens[host]);
}

function address(host, path) {
  if (host === "github.com" || host.endsWith(".ghe.com")) return `https://api.${host}${path}`;
  return `https://${host}/api${path === "/graphql" ? "" : "/v3"}${path}`;
}

/** GitHub blocks who goes on asking after a limit. So the first one ends all requests of this run. */
function limit(headers, message) {
  const wait = Number(headers.get("retry-after"));
  const until = headers.get("x-ratelimit-remaining") === "0" && Number(headers.get("x-ratelimit-reset"));
  if (!wait && !until && !/rate limit/i.test(message)) return;
  // GitHub wants a minute if it names no time.
  const end = until || Date.parse(headers.get("date") ?? new Date()) / 1000 + (wait || 60);
  stopped = new Refused("GitHub answers this account no more questions for a while, because there were too many.");
  stopped.notBefore = new Date(end * 1000).toISOString();
}

export async function send(host, method, path, body) {
  if (stopped) throw stopped;
  if (!signedIn(host)) throw new Refused(signIn(host));
  const url = address(host, path);
  const answer = await fetch(outside ? `${outside}/${url}` : url, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${tokens[host]}`,
      "content-type": "application/json",
      // Without it an older pull request has an ID of the old sort, until GitHub changes that some day.
      "x-github-next-global-id": "1",
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(25_000),
  }).catch(() => {
    throw new Error("GitHub could not be reached, or gave no answer in time.");
  });
  const said = await answer.json().catch(() => null);
  const message = [said?.message, ...(said?.errors ?? []).map((error) => error.message ?? error)].filter(Boolean).join(" ");
  if (!answer.ok || (said?.errors && !said.data)) limit(answer.headers, message);
  if (stopped) throw stopped;
  if (answer.ok && said) return said;
  if (answer.status === 401) throw new Refused(`GitHub does not accept the sign-in any more. Run this once in a terminal: gh auth login --hostname ${host}`);
  if (answer.status === 404) throw new Refused(HIDDEN);
  if (answer.status >= 400 && answer.status < 500 && answer.status !== 408) throw new Refused(`GitHub refused it: ${message}`);
  throw new Error(`GitHub has a problem of its own (${answer.status}).`);
}

const HIDDEN = "GitHub does not show it. It was deleted, or this account may not see it.";
const NO = ["NOT_FOUND", "FORBIDDEN", "UNPROCESSABLE", "INSUFFICIENT_SCOPES"];

/** GraphQL can answer in part. `hidden` has the names on the way to everything that it did not say. */
export async function graphql(host, query, variables) {
  const { data, errors = [] } = await send(host, "POST", "/graphql", { query, variables });
  if (!data || Object.values(data).includes(null)) {
    if (errors.some(({ type }) => type === "NOT_FOUND")) throw new Refused(HIDDEN);
    const words = errors.map(({ message }) => message).join(" ");
    throw errors.length && errors.every(({ type }) => NO.includes(type)) ? new Refused(`GitHub refused it: ${words}`) : new Error(`GitHub gave no clear answer. ${words}`.trim());
  }
  return { ...data, hidden: new Set(errors.flatMap(({ path = [] }) => path)) };
}
