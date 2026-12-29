// Whose code runs on somebody's own computer, and what it gets to see of it. merge.mjs and on-trunk.mjs both start what a pull request brings.
import { homedir } from "node:os";
import { join } from "node:path";

export class Refused extends Error {}
export const refuse = (why) => { throw new Refused(why); };

/**
 * The last commit of an open pull request that comes from this repository and from somebody who may write to it. Of a public repository
 * everybody can open one. Whatever GitHub does not say is a no. Ask before anything is fetched. `gh` runs that program and gives what it says.
 */
export function commitFromHere(gh, number) {
  const told = (what) => {
    try {
      return JSON.parse(gh("api", `repos/{owner}/{repo}/${what}`)) ?? {};
    } catch {
      return {};
    }
  };
  const { state, user, head, base } = told(`pulls/${number}`), here = base?.repo?.id, by = user?.login;
  if (state !== "open") refuse(`#${number} is ${state ? "not open" : "not known: GitHub does not say what it is"}.`);
  if (!Number.isInteger(here) || head?.repo?.id !== here) refuse(`#${number} comes from ${head?.repo?.full_name ?? "a repository that GitHub does not name"}, so its code neither runs nor merges here. Somebody who may write here can read it and bring it on a branch of their own.`);
  if (!by || !["admin", "write"].includes(told(`collaborators/${encodeURIComponent(by)}/permission`).permission)) refuse(`#${number} was opened by ${by ?? "somebody whom GitHub does not name"}, and GitHub does not say that they may write here, so its code neither runs nor merges here.`);
  if (!/^[0-9a-f]{40}$/.test(head.sha ?? "")) refuse(`GitHub does not say which commit #${number} is at.`);
  return head.sha;
}

const NAMES = ["HOME", "USER", "LOGNAME", "SHELL", "PATH", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "DEVELOPER_DIR", "SDKROOT", "CARGO_HOME", "RUSTUP_HOME",
  "MISE_CACHE_DIR", "MISE_CONFIG_DIR", "MISE_DATA_DIR", "MISE_STATE_DIR", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "CARGO_BUILD_JOBS", "RUST_TEST_THREADS"];
/**
 * All that such code gets of the environment of whoever starts it, beside what the script sets itself: who and where they are, and where the tools keep their things.
 * A list of what it does not get would miss the next token, or the socket of an agent that holds keys.
 */
export const handedOn = env => ({
  ...Object.fromEntries(NAMES.filter(name => name in env).map(name => [name, env[name]])),
  PLAYWRIGHT_BROWSERS_PATH: env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), process.platform === "darwin" ? "Library/Caches/ms-playwright" : ".cache/ms-playwright"),
});
