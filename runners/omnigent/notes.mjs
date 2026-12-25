// What has to survive this process: the notes of one run, and the plugin's own folder, which outlives
// all runs. Orchard names that one in ORCHARD_PLUGIN_DATA.
//
// The marked part is a copy. A repair in one has to reach the other, and scripts/check-repo.mjs
// fails if they differ.
import {
  closeSync, existsSync, fsyncSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync,
  writeSync,
} from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// The same as ../t3-code/notes.mjs, from here
/** These notes say nothing about this run, so nothing may be done because of them. */
export class Unfit extends Error {}
export class Busy extends Error {}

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

/** The system frees the lock when its process ends, and no sooner. Node has no other lock that
 * does this. The database stays empty. */
export async function alone(files, patience, act) {
  let lock;
  try {
    lock = new DatabaseSync(join(files, "lock"), { timeout: patience });
    lock.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    if (lock?.isOpen) lock.close();
    if (error.errcode === 5) throw new Busy();
    throw new Unfit("The folder for the notes about this run cannot be used.");
  }
  try {
    return await act();
  } finally {
    lock.close();
  }
}

export class Notes {
  constructor(ask) {
    this.run = ask.run;
    this.file = join(ask.files, "notes.json");
  }

  exist() {
    return existsSync(this.file);
  }

  read() {
    if (!this.exist()) throw new Unfit("There are no notes about this run.");
    let notes;
    try {
      notes = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      throw new Unfit("The notes about this run cannot be read.");
    }
    if (notes?.run !== this.run) throw new Unfit("These notes belong to another run.");
    return notes;
  }

  /** Changes the notes in the hand and on the disk. */
  add(notes, more) {
    save(this.file, Object.assign(notes, more, { run: this.run }));
  }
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
    this.accesses = join(folder, "access.json");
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

  /** Also what a call left that died while it wrote. */
  forget() {
    const folder = dirname(this.accesses);
    for (const one of readdirSync(folder)) {
      if (one.startsWith(basename(this.accesses))) rmSync(join(folder, one), { force: true });
    }
    rmSync(this.file);
  }

  /** The access that the server gave last, so that not every call asks for a new one. */
  access({ refresh }) {
    try {
      const last = JSON.parse(readFileSync(this.accesses, "utf8"));
      return last.of === hash(refresh) && isText(last.token) ? last : null;
    } catch {
      return null;
    }
  }

  /** Calls for two runs can do this at the same moment, so each writes under a name of its own. */
  keep({ refresh }, { token, until }) {
    const fresh = `${this.accesses}.${randomUUID()}`;
    try {
      save(fresh, { of: hash(refresh), token, until });
      renameSync(fresh, this.accesses);
    } catch (error) {
      for (const one of [fresh, `${fresh}.new`]) rmSync(one, { force: true });
      throw error;
    }
  }

  drop() {
    rmSync(this.accesses, { force: true });
  }
}
