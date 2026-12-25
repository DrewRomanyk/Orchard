// What has to be on this computer. Each comes with its real path, because no path in a room may lead
// through a link.
import { accessSync, constants, existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The owner has to do something first. */
export class Missing extends Error {}

// Omnigent changes what it says from one version to the next, and Codex could change what keeps an
// agent in its sandbox. Another version belongs here only after journeys/real-omnigent.rs passed with it.
const OMNIGENT = "0.27.0";
export const CODEX = "0.180.0";
const TMUX = "/usr/bin/tmux";
export const LAUNCHER = realpathSync(fileURLToPath(new URL("./inside.sh", import.meta.url)));

export function find(name) {
  for (const folder of (process.env.PATH ?? "").split(":").filter((one) => one.startsWith("/"))) {
    const file = join(folder, name);
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return realpathSync(file);
    } catch {
      // Not here.
    }
  }
  throw new Missing(`${name} is not installed, or not in Orchard's PATH.`);
}

/** Its own folder, and that of the Python that it runs with if the system does not bring it. */
export function omnigent() {
  const folder = dirname(dirname(find("omnigent")));
  let python, versions;
  try {
    const lib = join(folder, "lib");
    versions = readdirSync(lib).flatMap((one) => readdirSync(join(lib, one, "site-packages")));
    python = /^home = (.+)$/m.exec(readFileSync(join(folder, "pyvenv.cfg"), "utf8"))[1].trim();
  } catch {
    throw new Missing("Omnigent is not installed in a Python environment of its own.");
  }
  if (!versions.includes(`omnigent-${OMNIGENT}.dist-info`)) {
    throw new Missing(`This trial works only with Omnigent ${OMNIGENT}.`);
  }
  const isTheSystems = ["/bin", "/usr"].some((one) => `${python}/`.startsWith(`${one}/`));
  return { folder, readable: isTheSystems ? [folder] : [folder, whole(python)] };
}

/** `uv` names its Python by a link right beside the real folder. Then the folder around both is
 * needed. A link to anywhere else would bring in more than that. */
function whole(bin) {
  const folder = dirname(bin), around = dirname(folder);
  const real = existsSync(folder) && realpathSync(folder);
  if (real === folder) return folder;
  if (real && dirname(real) === around && realpathSync(around) === around) return around;
  throw new Missing("The Python that Omnigent runs with lies behind a link.");
}

export function system() {
  if (process.platform !== "linux") throw new Missing("This trial works only on Linux.");
  if (!existsSync(TMUX)) throw new Missing(`Omnigent needs ${basename(TMUX)}. Install it as ${TMUX}.`);
}
