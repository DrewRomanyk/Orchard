// What outlives all runs: the plugin's own folder, which Orchard names in ORCHARD_PLUGIN_DATA.
//
// The marked part is a copy. A repair in one has to reach the other, and scripts/check-repo.mjs
// fails if they differ.
import {
  closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";

// The same as ../t3-code/notes.mjs, from here
export const hash = (...parts) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);

/** It is on the disk before the next step, also if the power fails. */
export function save(file, value) {
  const fresh = file + ".new";
  rmSync(fresh, { force: true }); // One that is there keeps its own rights.
  const open = openSync(fresh, "wx", 0o600);
  writeSync(open, JSON.stringify(value));
  fsyncSync(open);
  closeSync(open);
  renameSync(fresh, file);
  const folder = openSync(dirname(file), "r");
  fsyncSync(folder);
  closeSync(folder);
}
// to here

const isPrivate = (path) => !(statSync(path).mode & 0o077);
const isText = (value) => typeof value === "string" && value !== "";

export class Lasting {
  constructor(folder = process.env.ORCHARD_PLUGIN_DATA) {
    if (!folder || !isPrivate(folder)) {
      throw new Error("ORCHARD_PLUGIN_DATA has to name the plugin's folder, closed to others.");
    }
    this.file = join(folder, "sign-in.json");
  }

  /** Which server the owner signed in to, as whom, and what gets a new access for an hour. */
  signIn() {
    if (!existsSync(this.file)) return { why: "Orchard is not signed in to an Omnigent yet." };
    if (!isPrivate(this.file)) {
      return { why: "Others on this computer can read the sign-in to Omnigent." };
    }
    try {
      const { server, user, refresh } = JSON.parse(readFileSync(this.file, "utf8"));
      if ([server, user, refresh].every(isText)) return { server, user, refresh };
    } catch {
      // It is broken, and then it says nothing.
    }
    return { why: "The sign-in to Omnigent cannot be read." };
  }

  allow(signIn) {
    save(this.file, signIn);
  }

  forget() {
    rmSync(this.file);
  }
}
