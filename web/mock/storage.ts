import type { Clearable, ClearStorage, Refusal, Storage, StorageUse } from "../src/api/types.ts";

type No = [error: Refusal["error"], message: string];

const GB = 1_000_000_000, MB = 1_000_000;

/** What takes room on the disk, with the rules and the words of `storage.rs`. Nothing here is a real file. */
export class Stored {
  isMeasuring = false;
  isClearing = false;
  couldNotMeasure = false;
  measured = true;
  isShort = false;
  disk: Storage["disk"] = { free: 212 * GB, whole: 500 * GB, reserve: 10 * GB };
  cleared: Storage["cleared"];
  /** What the Host finds out only while it clears: it stays. */
  readonly stays = new Set<string>();
  /** What the system does not remove at once. */
  readonly goesLater = new Set<string>();
  clearable: Clearable[] = [
    { is: "downloads", id: "prj-orchard", of: "Orchard", bytes: 2.4 * GB, version: 1 },
    { is: "copy", id: "0f3a", of: "/home/owner/code/website", bytes: 640 * MB, version: 1 },
    { is: "copy", id: "77c1", of: "/home/owner/code/guide", bytes: 38 * MB, version: 1 },
  ];
  /** Without what can be cleared, which is counted from the list. */
  others: StorageUse[] = [
    { is: "projects", bytes: 1.31 * GB },
    { is: "working", bytes: 3.6 * GB },
    { is: "record", bytes: 412 * MB },
    { is: "kept", bytes: 96 * MB },
    { is: "downloads", bytes: 0 },
    { is: "copies", bytes: 0 },
    { is: "before", bytes: 230 * MB },
    { is: "other", bytes: 14_000 },
  ];

  now(at: string): Storage {
    const of = (is: Clearable["is"]) => this.clearable.reduce((all, one) => all + (one.is === is ? one.bytes : 0), 0);
    const uses = this.others.map(({ is, bytes }) => ({ is, bytes: bytes + (is === "downloads" ? of("downloads") : is === "copies" ? of("copy") : 0) }));
    return {
      folder: "/home/owner/.local/share/orchard", isMeasuring: this.isMeasuring, isClearing: this.isClearing, couldNotMeasure: this.couldNotMeasure,
      ...(this.disk && { disk: this.disk }),
      ...(this.measured && { measured: { at, uses, isShort: this.isShort, clearable: this.clearable } }),
      ...(this.cleared && { cleared: this.cleared }),
    };
  }

  begin({ of }: ClearStorage): No | undefined {
    if (this.isClearing) return ["busy", "Orchard is still clearing up. Look at it again in a moment."];
    const same = of.every(({ is, id, version }) => this.clearable.some((one) => one.is === is && one.id === id && one.version === version));
    if (!of.length || !same) {
      // It adds up again, and the page has no list before that is done.
      this.measured = false;
      this.isMeasuring = true;
      return ["outdated", "What can be cleared has changed. Nothing was cleared. Look at it again."];
    }
    this.isClearing = true;
    this.#going = of.map(({ id }) => id);
    return undefined;
  }

  #going: string[] = [];

  /** Everything is added up. */
  measure(): void {
    this.measured = true;
    this.isMeasuring = false;
  }

  /** The Host is done a moment after the tap. */
  end(at: string): void {
    const gone = this.clearable.filter(({ id }) => this.#going.includes(id) && !this.stays.has(id));
    this.clearable = this.clearable.filter((one) => !gone.includes(one));
    const now = gone.filter(({ id }) => !this.goesLater.has(id));
    this.cleared = { at, gone: now.length, bytes: now.reduce((all, one) => all + one.bytes, 0), later: gone.length - now.length, stayed: this.#going.length - gone.length };
    this.isClearing = false;
    this.#going = [];
  }
}
