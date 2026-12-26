// The home folder in the closed room of one run. The plugin fills it before the room starts. From then
// on the programs in the room write there too, so everything in it is foreign.
import { randomUUID } from "node:crypto";
import {
  closeSync, constants, existsSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { Unfit } from "./notes.mjs";

const { O_CREAT, O_DIRECTORY, O_EXCL, O_NOFOLLOW, O_RDONLY, O_WRONLY } = constants;
// Omnigent takes a sign-in from here, and reads it again whenever it connects.
const ACCESS = ".omnigent/auth_tokens.json";
// What reaches past the run's folder, starts other agents or brings in more than the brief. Codex's
// hooks stay on, because Omnigent asks its server for permissions through them.
const OFF = [
  "apps", "browser_use", "browser_use_external", "browser_use_full_cdp_access", "computer_use",
  "daemon_auto_start", "goals", "image_generation", "in_app_browser", "in_app_local_automation",
  "memories", "multi_agent", "plugins", "remote_plugin", "shell_snapshot",
  "skill_mcp_dependency_install", "tool_suggest", "workspace_dependencies",
];
// Like Orchard's own runner: an answer that may be long, in what Codex counts, and a call in seconds.
const LONGEST_ANSWER = 500_000, LONGEST_CALL = 900;

/** A text of JSON is also one of TOML, apart from one character that no path here has. */
const quoted = (text) => JSON.stringify(text.replaceAll("\u007f", ""));

/** Codex takes the program that builds its sandbox from the PATH of the agent's commands and starts it
 * outside of any. No order helps: it skips one below the folder of the command, which the agent chooses.
 * So none may be in what a project pins. Orchard sees to that, and to it that these folders stay as they
 * are during the run. Here it is only looked at again. */
const BUILDS = "bwrap";

function bringsNone(folders) {
  for (const folder of folders) {
    if (readdirSync(folder).includes(BUILDS)) {
      throw new Unfit(`One of the programs that the project pins is named ${BUILDS}. Codex would start it outside `
        + "of its sandbox.");
    }
  }
}

/** Only for the agent's commands. Omnigent and Codex themselves start with the PATH of inside.sh, which ends
 * like this one, so a `codex` that a project pins is never the one of the run. */
function variables(home, place, codex) {
  const { path, variables: more } = place.programs ?? { path: [], variables: [] };
  const own = { TMPDIR: place.scratch, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const all = { ...Object.fromEntries(more.map(({ name, value }) => [name, value])), ...own };
  if (path.length) {
    all.PATH = [...path, join(home, "bin"), join(codex, "bin"), "/usr/bin", "/bin"].join(":");
  }
  return Object.entries(all).map(([name, value]) => `${name} = ${quoted(value)}`).join(", ");
}

/** Codex's own settings. In the room there are none of the owner's. Codex may not ask a person anything there,
 * because Omnigent keeps no trace of the answer. The agent asks through Orchard's tools. */
function settings(home, place, codex) {
  const { program, args, names } = place.tools;
  // A name may stand there once, and a project can pin the same Codex that this plugin uses. The last one
  // counts, so what stays closed comes after what a project chose.
  const rules = new Map([
    [":root", "deny"], [":minimal", "read"], [":slash_tmp", "deny"], [codex, "read"],
    ...[...place.readable, ...place.programs?.readable ?? []].map((path) => [path, "read"]),
    [place.scratch, "write"], [place.private, "deny"],
  ]);
  return `approval_policy = "never"
approvals_reviewer = "user"
web_search = "disabled"
allow_login_shell = false
check_for_update_on_startup = false
default_permissions = "orchard"
[analytics]
enabled = false
[history]
persistence = "none"
[agents]
enabled = false
[skills]
include_instructions = false
bundled = { enabled = false }
[tools]
experimental_request_user_input = { enabled = false }
[features]
code_mode = { direct_only_tool_namespaces = ["mcp__orchard"] }
${OFF.map((name) => `${name} = false\n`).join("")}[permissions.orchard]
extends = ":workspace"
network = { enabled = false }
[permissions.orchard.filesystem]
${[...rules].map(([path, access]) => `${quoted(path)} = "${access}"\n`).join("")}[shell_environment_policy]
inherit = "core"
set = { ${variables(home, place, codex)} }
[mcp_servers.orchard]
command = ${quoted(program)}
args = [${args.map(quoted).join(", ")}]
enabled_tools = [${names.map(quoted).join(", ")}]
required = true
tool_timeout_sec = ${LONGEST_CALL}
default_tools_approval_mode = "approve"
${names.map((name) => `[mcp_servers.orchard.tools.${name}]\noutput_token_limit = ${LONGEST_ANSWER}\n`).join("")}`;
}

// What Omnigent 0.27.0 sets for the Codex of a run. Everything else could open the sandbox.
const SET = ["model=*", "'model_provider=\"openai\"'", "mcp_servers.omnigent.*", "features.hooks=true",
  "check_for_update_on_startup=false"];

/** The `codex` that Omnigent finds. Only Codex's own sandbox keeps the agent's commands from the access
 * to Omnigent in this folder. So it takes only what Omnigent says to ask for the version and the models,
 * and to start Codex's server and its window. It takes no `resume`, which would go on with what ended.
 *
 * Omnigent calls every project trusted, and then a `.codex` folder in it could end that sandbox or start
 * programs beside it. Of two settings with one name, Codex takes the last. */
function guarded(folder, codex) {
  const word = (text) => `'${text.replaceAll("'", `'\\''`)}'`;
  const own = ['default_permissions="orchard"', 'approval_policy="never"',
    `projects={${quoted(folder)}={trust_level="untrusted"}}`].map((one) => ` -c ${word(one)}`).join("");
  return `#!/bin/sh
codex=${word(join(codex, "bin/codex"))}
case "$#:$*" in
  "1:--version" | "2:debug models") exec "$codex" "$@" ;;
esac
# The first program in the room tries the sandbox with it.
if [ "$1" = sandbox ] && [ "$2" = -- ]; then shift; exec "$codex" sandbox${own} "$@"; fi
no() { echo "Orchard does not let Codex start with $1." >&2; exit 1; }
next=
for word; do
  case "$next:$word" in
    :-c) next=setting ;;
    ${SET.map((one) => `setting:${one}`).join(" | ")}) next= ;;
    :--listen | :--remote) next=address ;;
    address:ws://127.0.0.1:*) next= ;;
    :app-server | :--dangerously-bypass-hook-trust) ;;
    *) no "$word" ;;
  esac
done
[ -z "$next" ] || no "half an option"
exec "$codex" "$@"${own}
`;
}

/** Codex runs what a person writes behind `!` beside its sandbox, in a login shell of its own choice. The
 * agent never gets one. So a login shell ends here, before it runs anything. */
export const NO_BANG = "Orchard does not let commands with ! run here.";
const REFUSES = `echo '${NO_BANG}' >&2\nexit 77\n`;
// The one that bash reads, the one of zsh, and the one of every other.
const PROFILES = [".bash_profile", ".zprofile", ".profile"];

/** Before the room starts. A second time does no harm. */
export function fill(home, { place, host, codex, auth, access }) {
  bringsNone(place.programs?.path ?? []);
  const write = (path, text, mode = 0o600) => {
    const file = join(home, path);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, text, { mode });
  };
  write(".codex/config.toml", settings(home, place, codex));
  rmSync(join(home, ".codex/auth.json"), { force: true });
  symlinkSync(auth, join(home, ".codex/auth.json"));
  write("bin/codex", guarded(place.folder, codex), 0o700);
  for (const profile of PROFILES) write(profile, REFUSES);
  write("host", host);
  write(ACCESS, access);
}

/** What the first program in the room says if something there would let a command out. */
export const isOpen = (home, what) => existsSync(join(home, `${what}-is-open`));

export const renew = (home, access) => put(home, ACCESS, access);

/** While the room runs. It goes from folder to folder and through no link, and what it writes has a
 * name that nobody can guess before it takes its place. */
export function put(home, path, text) {
  const folders = path.split("/"), name = folders.pop(), open = [];
  let fresh;
  try {
    let at = home;
    for (const folder of [null, ...folders]) {
      const next = folder === null ? at : `${at}/${folder}`;
      open.push(openSync(next, O_RDONLY | O_DIRECTORY | O_NOFOLLOW));
      at = `/proc/self/fd/${open.at(-1)}`;
    }
    fresh = `${at}/${randomUUID()}`;
    writeFileSync(fresh, text, { flag: O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, mode: 0o600 });
    renameSync(fresh, `${at}/${name}`);
  } catch {
    // It can hold an access that still works.
    if (fresh) rmSync(fresh, { force: true });
    throw new Unfit("The home folder in the room is not as it was.");
  } finally {
    for (const one of open) closeSync(one);
  }
}
