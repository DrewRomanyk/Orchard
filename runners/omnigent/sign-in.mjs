// The owner runs this once. Orchard names the plugin's own folder in ORCHARD_PLUGIN_DATA.
//
// It asks the shared Omnigent to let Orchard in as the owner. Only what gets a new access for an hour
// is kept, in that folder, and never printed. With the word `out` it takes that back.
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

import { Lasting } from "./notes.mjs";
import { access, address, ask, Away, plain, refuseAdmin, revoke, who } from "./server.mjs";

const lasting = new Lasting();
const isText = (value) => typeof value === "string" && value !== "";
// Without an output of its own it leaves it to the terminal to show what is typed.
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();

async function question(words) {
  process.stdout.write(words);
  const { value, done } = await lines.next();
  if (done) throw new Error("Nobody answered.");
  return value;
}

/** The terminal shows nothing meanwhile. */
async function secretly(words) {
  const echo = (word) => !process.stdin.isTTY || spawnSync("stty", [word], { stdio: "inherit" }).status === 0;
  if (!echo("-echo")) throw new Error("This terminal would show your password. Try another one.");
  try {
    return await question(words);
  } finally {
    echo("echo");
    console.log();
  }
}

const json = (body) => ({
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

/** Omnigent's own accounts, with a name and a password. */
async function byPassword(server) {
  const username = await question("Your name there: ");
  const password = await secretly("Your password there: ");
  const { status, said } = await ask(server, "/auth/login", json({ username, password, issue_refresh: true }));
  if (status === 401) throw new Error("This name and password do not fit.");
  if (status !== 200) throw new Error(`Omnigent answered with HTTP ${status}.`);
  return said;
}

/** The sign-in of a company, on a page in the browser. */
async function byPage(server) {
  const verifier = randomBytes(36).toString("base64url");
  const code_challenge = createHash("sha256").update(verifier).digest("base64url");
  const wanted = json({ code_challenge, code_challenge_method: "S256" });
  const { status, said } = await ask(server, "/auth/cli-login", wanted);
  if (status !== 200 || ![said.ticket, said.login_url, said.user_code].every(isText)) {
    throw new Error("This Omnigent offers no sign-in that this plugin knows.");
  }
  const page = new URL(said.login_url, server);
  if (page.origin !== server) throw new Error("Omnigent sent the sign-in to another server.");
  console.log(`Open this page and sign in:\n\n${page}\n\nIt has to show this code: ${plain(said.user_code, 40)}\n`);
  const poll = `/auth/cli-poll?${new URLSearchParams({ ticket: said.ticket })}`;
  for (const end = Date.now() + 600_000; Date.now() < end; await sleep(2000)) {
    try {
      const now = await ask(server, poll, { headers: { "x-omnigent-code-verifier": verifier } });
      if (now.status === 200) return now.said;
      if (now.status !== 202) throw new Error("The sign-in was refused, or it took too long.");
    } catch (error) {
      if (!(error instanceof Away)) throw error;
    }
  }
  throw new Error("Nobody signed in within ten minutes.");
}

async function signOut() {
  const signIn = lasting.signIn();
  if (signIn.why) throw new Error(signIn.why);
  // Only after the server let go of it, because without the file nobody could ask for that again.
  await revoke(signIn);
  lasting.forget();
  console.log(`Orchard is signed out of ${signIn.server}.`);
}

/** The server already keeps this sign-in. So if it is of no use here, it has to end there too. */
async function keep(signIn) {
  try {
    const me = await who(signIn.server, (await access(signIn)).token);
    refuseAdmin(me);
    lasting.allow({ ...signIn, user: me.user });
    return me.user;
  } catch (error) {
    const ended = await revoke(signIn).then(() => true, () => false);
    if (ended) throw error;
    throw new Error(`${error.message} Omnigent may still keep this sign-in for up to 30 days. `
      + "With Omnigent's own accounts, a new password ends it.");
  }
}

const isOut = process.argv[2] === "out";
try {
  if (isOut) {
    await signOut();
    process.exit();
  }
  const server = address((await question("The address of your Omnigent: ")).trim());
  const { status, said } = await ask(server, "/v1/me");
  if (status !== 401 || !isText(said.login_url)) {
    throw new Error("This Omnigent asks nobody to sign in, so everybody there could steer the agent.");
  }
  const { refresh_token: refresh } = await (said.login_url === "/login" ? byPassword : byPage)(server);
  if (!isText(refresh)) throw new Error("This Omnigent gives no sign-in that lasts.");
  const user = await keep({ server, refresh });
  console.log(`Orchard is signed in to ${server} as ${user}.`);
  process.exit();
} catch (error) {
  console.error(`Orchard is not signed ${isOut ? "out" : "in"}. ${error.message}`);
  process.exit(1);
}
