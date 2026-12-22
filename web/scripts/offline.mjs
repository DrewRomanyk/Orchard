// Installs the packages without a network, from a store that was filled before. A check of Orchard
// gets a copy of the store that the owner prepared. A worker can only read pnpm's usual one.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../", import.meta.url));

/** The store that the owner prepared for a check, if there is one. */
export function prepared() {
  const store = process.env.XDG_CACHE_HOME && join(process.env.XDG_CACHE_HOME, "pnpm-store");
  return store && existsSync(store) ? store : undefined;
}

export function install() {
  // Without a name for the store, pnpm would look for one inside the project, because it can write
  // nowhere else, and find it empty.
  const own = prepared();
  const usual = join(homedir(), process.platform === "darwin" ? "Library/pnpm/store" : ".local/share/pnpm/store");
  const from = own
    ? ["--store-dir", own]
    // The first flag keeps pnpm from writing there. The second leaves out the look at release ages, which
    // needs data that a worker cannot read. The checks of the Host do look.
    : ["--store-dir", usual, "--frozen-store", "--trust-lockfile"];
  execFileSync("pnpm", ["install", "--offline", "--frozen-lockfile", ...from], {
    cwd: web,
    stdio: "inherit",
    // pnpm keeps its locks in /tmp otherwise, which is closed in a sandbox.
    env: { ...process.env, XDG_RUNTIME_DIR: tmpdir() },
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    install();
  } catch (error) {
    console.error(error.message);
    process.exit(error.status ?? 1);
  }
}
