// The shared Omnigent, and who Orchard is there.
import { label } from "./text.mjs";

/** It gave no answer that says anything. */
export class Away extends Error {}
/** It answered, and does not take this sign-in. */
export class SignedOut extends Error {}

const PATIENCE = 8000, MOST = 1024 * 1024;
const isText = (value) => typeof value === "string" && value !== "";
// These steer a terminal, or turn the direction of a text.
const STEERS = /[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

/** A name or code from the server, as it can be printed. */
export const plain = (text, most) => label(isText(text) ? text.replace(STEERS, " ") : null, most);

/** The address as the owner wrote it, in one form. Without TLS a sign-in would be open to everybody
 * on the way, so that is fine only on this computer. */
export function address(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error("This is no address. Write it like https://omnigent.example.com.");
  }
  const isHere = ["127.0.0.1", "localhost"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isHere)) {
    throw new Error("The address has to begin with https://.");
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Write only the name of the server, and its port if it has one.");
  }
  return url.origin;
}

/** The name and port, as a room needs it. */
export function place(server) {
  const { hostname, port, protocol } = new URL(server);
  return `${hostname}:${port || (protocol === "https:" ? 443 : 80)}`;
}

/** Whoever answers could go on for ever. */
async function read(body) {
  const parts = [];
  let size = 0;
  for await (const part of body ?? []) {
    parts.push(part);
    size += part.length;
    if (size > MOST) throw new Error("This is too long.");
  }
  return Buffer.concat(parts).toString("utf8");
}

/** Follows nothing, because a sign-in must not go to another address. */
export async function ask(server, path, { method = "GET", headers = {}, body } = {}) {
  let answer, text;
  try {
    answer = await fetch(new URL(path, server), {
      method, headers, body, redirect: "manual", signal: AbortSignal.timeout(PATIENCE),
    });
    text = await read(answer.body);
  } catch {
    if (answer) throw strange(server, answer.status);
    throw new Away(`${place(server)} does not answer.`);
  }
  let said = null;
  try {
    said = JSON.parse(text);
  } catch {
    // Something in between can answer with a page. Then only the number counts.
  }
  return { status: answer.status, said: said ?? {} };
}

const strange = (server, status) =>
  new Away(`${place(server)} answered in a way that this plugin does not know (HTTP ${status}).`);

/** Ends the lasting sign-in there, and every access that came from it. */
export async function revoke({ server, refresh }) {
  const { status, said } = await ask(server, "/oauth/revoke", {
    method: "POST", body: new URLSearchParams({ refresh_token: refresh }),
  });
  if (status !== 200 || said.revoked !== true) throw strange(server, status);
}

/** An access for an hour. Omnigent gives a new one each time and leaves `refresh` as it is. */
export async function access({ server, refresh }) {
  const { status, said } = await ask(server, "/oauth/token", {
    method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh }),
  });
  if (status === 200 && isText(said.access_token)) return said.access_token;
  if (status === 400 && ["invalid_grant", "expired_token"].includes(said.error)) {
    throw new SignedOut("Omnigent no longer accepts Orchard's sign-in. Sign in again.");
  }
  throw strange(server, status);
}

/** Who this is there, by the server's own word. */
export async function who(server, token) {
  const headers = { authorization: `Bearer ${token}` };
  const { status, said } = await ask(server, "/v1/me", { headers });
  if (status === 200 && isText(said.user_id) && plain(said.user_id) === said.user_id) return said.user_id;
  if (status === 401) throw new SignedOut("Omnigent does not know Orchard's sign-in.");
  throw strange(server, status);
}
