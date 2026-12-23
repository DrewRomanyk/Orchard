// What has to survive this process: the notes of one run, and the folder that outlives all runs.
import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, rmSync, statSync, writeSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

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

/** The folder that Orchard gives this plugin for good. It holds the sign-in to T3 Code, and one
 * file for each project the plugin made there, so none is forgotten when a run's notes are gone. */
export class Lasting {
  constructor(folder = process.env.ORCHARD_PLUGIN_DATA) {
    this.folder = folder;
  }

  signIn() {
    if (!this.folder) return { why: "Orchard gave this plugin no folder of its own." };
    const file = join(this.folder, "sign-in.json");
    if (!existsSync(file)) return { why: "Orchard is not signed in to T3 Code yet." };
    if (!isPrivate(this.folder) || !isPrivate(file)) {
      return { why: "Others on this computer can read the sign-in to T3 Code." };
    }
    const said = parse(file), isText = (value) => typeof value === "string" && value !== "";
    if (isText(said?.token) && isText(said.installation)) return said;
    return { why: "The sign-in to T3 Code cannot be read." };
  }

  allow(signIn) {
    save(join(this.folder, "sign-in.json"), signIn);
  }

  #file(run) {
    return join(this.folder, "projects", `${hash(run)}.json`);
  }

  keep(run, project) {
    mkdirSync(join(this.folder, "projects"), { recursive: true, mode: 0o700 });
    save(this.#file(run), { run, ...project });
  }

  project(run) {
    const file = this.#file(run);
    if (!existsSync(file)) return null;
    const made = parse(file);
    if (made?.run !== run) throw new Unfit("The note about this run's project cannot be read.");
    return made;
  }

  /** Threads that the plugin closes in the project. It may delete the project with these only. */
  saw(run, threads) {
    const file = this.#file(run), made = existsSync(file) ? parse(file) : null;
    if (made?.run !== run) return;
    save(file, { ...made, closed: [...new Set([...made.closed ?? [], ...threads])] });
  }

  forget(run) {
    rmSync(this.#file(run), { force: true });
  }

  /** The projects whose run is settled, because Orchard threw its notes away. A file that cannot
   * be read says nothing, so its project stays. */
  orphans() {
    const folder = this.folder && join(this.folder, "projects");
    if (!folder || !existsSync(folder)) return [];
    return readdirSync(folder).filter((name) => name.endsWith(".json"))
      .map((name) => parse(join(folder, name)))
      .filter((made) => typeof made?.files === "string" && isGone(made.files, made.parent));
  }
}

function parse(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export const isPrivate = (path) => !(statSync(path).mode & 0o077);

/** Tells one folder from another one at the same place. */
export const identity = (folder) => statSync(folder).ino;

/** Thrown away, and not only out of sight. A disk that is not there, or data that was moved or
 * restored, leaves no parent, one that cannot be read, or another one. */
function isGone(path, parent) {
  try {
    const folder = dirname(path);
    return identity(folder) === parent && !readdirSync(folder).includes(basename(path));
  } catch {
    return false;
  }
}
