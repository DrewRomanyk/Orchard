// The Codex of this computer, and the owner's sign-in to it. Its form is from Codex's own source,
// codex-rs/login/src/auth/storage.rs and token_data.rs in version 0.180.0.
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { CODEX, find, Missing } from "./programs.mjs";

// In a room nobody can renew the sign-in, because its file is only there to read. So what is left of
// it has to be enough for a whole run.
const ENOUGH = 6 * 60 * 60 * 1000;

/** The folder that OpenAI's own installer makes for each version, with everything that Codex needs. */
export function program() {
  const file = find("codex"), folder = dirname(dirname(file));
  let version, isWhole;
  try {
    const its = JSON.parse(readFileSync(join(folder, "codex-package.json"), "utf8"));
    ({ version } = its);
    isWhole = join(folder, its.entrypoint) === file;
  } catch {
    // It came some other way.
  }
  if (!isWhole) {
    throw new Missing("This trial needs the Codex that OpenAI's own installer puts on this computer.");
  }
  if (version !== CODEX) throw new Missing(`This trial works only with Codex ${CODEX}.`);
  return { folder, version };
}

/** What a token says of itself. Only its maker can check that, so this protects nothing. It tells
 * accounts apart. */
function claims(token) {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")) ?? {};
  } catch {
    return {};
  }
}

/** Who it is and how long it lasts. `secrets` is only for taking them out of a text. */
export function signIn(now = Date.now()) {
  const folder = process.env.CODEX_HOME || join(homedir(), ".codex");
  let file, said;
  try {
    file = realpathSync(join(folder, "auth.json"));
    said = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Missing("Codex is signed out. Run `codex login`.");
  }
  const isPlan = said?.auth_mode ? said.auth_mode === "chatgpt" : !said?.OPENAI_API_KEY;
  // An API key would bill someone other than the plan that the owner was shown.
  if (!isPlan || !said?.tokens) throw new Missing("Codex is not signed in with ChatGPT.");
  const { exp } = claims(said.tokens.access_token);
  const own = claims(said.tokens.id_token)["https://api.openai.com/auth"] ?? {};
  const user = own.chatgpt_user_id ?? own.user_id;
  const account = said.tokens.account_id ?? own.chatgpt_account_id;
  if (typeof user !== "string" || typeof account !== "string") {
    throw new Missing("Codex's sign-in does not say whose it is.");
  }
  const lasts = Number.isFinite(exp) && exp * 1000 - now >= ENOUGH;
  const why = "Codex's sign-in is almost used up, and nobody can renew it in a closed room. Run "
    + "`codex login`.";
  const { access_token: access, refresh_token: refresh, id_token: id } = said.tokens;
  return { file, who: [user, account], secrets: [access, refresh, id], ...lasts ? {} : { why } };
}
