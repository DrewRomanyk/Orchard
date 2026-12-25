// Talks to one GitHub: github.com, a *.ghe.com or somebody's own server.
import { execFileSync } from "node:child_process";

const outside = process.env.ORCHARD_OUTSIDE;
const tokens = { "github.com": process.env.ORCHARD_TOKEN };
let stopped;

/** GitHub itself said no, so nothing happened there. Any other error leaves that open. */
export class Refused extends Error {}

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
  const wait = headers.get("retry-after");
  const until = headers.get("x-ratelimit-remaining") === "0" && Number(headers.get("x-ratelimit-reset"));
  if (!wait && !until && !/rate limit/i.test(message)) return;
  const end = wait ? ` It ends in ${wait} seconds.` : until ? ` It ends at ${new Date(until * 1000).toISOString()}.` : "";
  stopped = `A limit of GitHub is reached.${end}`;
}

export async function send(host, method, path, body) {
  if (stopped) throw new Refused(stopped);
  if (!signedIn(host)) throw new Refused(`gh is not signed in at ${host}.`);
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
  });
  const said = await answer.json().catch(() => null);
  const message = [said?.message, ...(said?.errors ?? []).map((error) => error.message ?? error)].filter(Boolean).join(" ");
  if (!answer.ok || (said?.errors && !said.data)) limit(answer.headers, message);
  if (stopped) throw new Refused(stopped);
  if (answer.ok && said) return said;
  const words = `GitHub answered ${answer.status}. ${message}`.trim();
  throw answer.status >= 400 && answer.status < 500 && answer.status !== 408 ? new Refused(words) : new Error(words);
}

const NO = ["NOT_FOUND", "FORBIDDEN", "UNPROCESSABLE", "INSUFFICIENT_SCOPES"];

/** GraphQL can answer in part. `hidden` has the names on the way to everything that it did not say. */
export async function graphql(host, query, variables) {
  const { data, errors = [] } = await send(host, "POST", "/graphql", { query, variables });
  if (!data || Object.values(data).includes(null)) {
    const lost = errors.some(({ type }) => type === "NOT_FOUND") ? " It is gone, or this account may not see it." : "";
    const words = (errors.map(({ message }) => message).join(" ") || "GitHub answered without data.") + lost;
    throw errors.length && errors.every(({ type }) => NO.includes(type)) ? new Refused(words) : new Error(words);
  }
  return { ...data, hidden: new Set(errors.flatMap(({ path = [] }) => path)) };
}
