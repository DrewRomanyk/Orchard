import { eventReader } from "./events.ts";
import type { Command, LogLine, Refusal, Session } from "./types.ts";

/** The path of a read, with the type of its answer. */
export type Read<T> = string & { readonly answer?: T };

export interface Loaded<T> {
  value?: T;
  refusal?: Refusal;
}

export type Outcome<T> =
  | { kind: "done"; value: T }
  | { kind: "refused"; refusal: Refusal }
  /** The Host did not answer, so nobody can say yet whether it acted. */
  | { kind: "unknown" }
  /** Not sent: the same tap is already on its way, or Orchard is offline. */
  | { kind: "ignored" };

export type Phase =
  | { kind: "opening" }
  | { kind: "unreachable" }
  | { kind: "signed_out"; ended: boolean }
  | { kind: "signed_in"; owner: string };

export interface Status {
  phase: Phase;
  /** False while the event stream is down. Actions are off and are never kept for later. */
  online: boolean;
  /** When the Host last answered. */
  heardAt?: Date;
}

interface Entry {
  users: number;
  loading: boolean;
  /** Something changed while loading, so the answer may already be old. */
  again: boolean;
  /** Goes up when answers on their way must not be shown any more. */
  round: number;
  loaded: Loaded<unknown>;
}

interface Options {
  fetch?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
  newId?: () => string;
  now?: () => Date;
}

const NOTHING: Loaded<never> = {};
const isLog = (path: string) => path.endsWith("/log");

/**
 * The only connection to the Host and the only place that holds what it said. Everything on
 * screen comes from here, and all of it is dropped when the session ends.
 */
export class Host {
  #fetch: typeof fetch;
  #wait: (ms: number) => Promise<void>;
  #newId: () => string;
  #now: () => Date;

  #status: Status = { phase: { kind: "opening" }, online: false };
  #csrf: string | undefined;
  #entries = new Map<string, Entry>();
  #listeners = new Set<() => void>();
  #drafts = new Map<string, unknown>();
  /** Changes on their way, by address. */
  #busy = new Set<string>();
  /** Taps whose result is unknown. Repeating one sends the same ID. */
  #unsure = new Map<string, { body: string; requestId: string }>();
  /** Aborted when the session ends. Its identity also tells old answers from new ones. */
  #life = new AbortController();
  #stream: AbortController | undefined;

  constructor(options: Options = {}) {
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#wait = options.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
    this.#newId = options.newId ?? (() => crypto.randomUUID());
    this.#now = options.now ?? (() => new Date());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  status = (): Status => this.#status;

  peek<T>(path: Read<T> | undefined): Loaded<T> {
    return ((path !== undefined && this.#entries.get(path)?.loaded) || NOTHING) as Loaded<T>;
  }

  /** Keeps a path loaded for as long as something shows it. */
  watch(path: string): () => void {
    const entry = this.#entry(path);
    entry.users++;
    void this.#load(path, entry);
    return () => void entry.users--;
  }

  /** Text the owner is still writing. It survives reloads and refusals, but not the session. */
  draft<T>(key: string): T | undefined {
    return this.#drafts.get(key) as T | undefined;
  }

  setDraft(key: string, value: unknown): void {
    if (value === undefined) this.#drafts.delete(key);
    else this.#drafts.set(key, value);
    this.#tell();
  }

  hasDrafts(): boolean {
    return this.#drafts.size > 0;
  }

  /** Finds out who is signed in, and signs in with a code if there is one. */
  async open(code?: string): Promise<Outcome<Session>> {
    for (let tries = 0; ; tries++) {
      try {
        const answer = await this.#ask("GET", "/api/session");
        if (answer.ok) {
          const session = (await answer.json()) as Session;
          if (session.signedIn) {
            this.#enter(session);
            return { kind: "done", value: session };
          }
        } else if (answer.status !== 401) {
          throw new Error("No session answer");
        }
        this.#set({ phase: { kind: "signed_out", ended: false }, online: true });
        return code ? await this.signIn(code) : { kind: "ignored" };
      } catch {
        this.#set({ phase: { kind: "unreachable" }, online: false });
        await this.#wait(pause(tries));
      }
    }
  }

  async signIn(code: string): Promise<Outcome<Session>> {
    if (this.#busy.has("sign-in")) return { kind: "ignored" };
    this.#busy.add("sign-in");
    try {
      const answer = await this.#ask("POST", "/api/session", { code });
      if (!answer.ok) return { kind: "refused", refusal: await refusalOf(answer) };
      const session = (await answer.json()) as Session;
      if (!session.signedIn) {
        return { kind: "refused", refusal: { error: "signed_out", message: "That code did not work." } };
      }
      this.#enter(session);
      return { kind: "done", value: session };
    } catch {
      return { kind: "unknown" };
    } finally {
      this.#busy.delete("sign-in");
    }
  }

  async signOut(): Promise<Outcome<undefined>> {
    if (!this.#status.online) return { kind: "ignored" };
    try {
      const answer = await this.#ask("DELETE", "/api/session");
      if (!answer.ok && answer.status !== 401) return { kind: "refused", refusal: await refusalOf(answer) };
    } catch {
      this.#lost();
      return { kind: "unknown" };
    }
    this.#end(false);
    return { kind: "done", value: undefined };
  }

  /**
   * Sends one change. A second tap while the first is on its way is ignored. `shows` is the read
   * that has the same shape as the answer, so the screen can use the answer at once.
   */
  async change<T, B extends Command>(
    path: string,
    body: Omit<B, "requestId">,
    shows?: Read<T>,
  ): Promise<Outcome<T>> {
    if (!this.#status.online || this.#busy.has(path)) return { kind: "ignored" };
    const life = this.#life;
    const text = JSON.stringify(body);
    const unsure = this.#unsure.get(path);
    const requestId = unsure?.body === text ? unsure.requestId : this.#newId();
    this.#busy.add(path);
    this.#tell();
    try {
      const answer = await this.#ask("POST", path, { ...body, requestId });
      if (!answer.ok) {
        const refusal = await refusalOf(answer);
        if (life !== this.#life) return { kind: "ignored" };
        this.#unsure.delete(path);
        if (refusal.error === "signed_out") this.#end(true);
        else this.#reload(true);
        return { kind: "refused", refusal };
      }
      const value = (await answer.json()) as T;
      if (life !== this.#life) return { kind: "ignored" };
      this.#unsure.delete(path);
      this.#reload(true);
      if (shows !== undefined) this.#entry(shows).loaded = { value };
      return { kind: "done", value };
    } catch {
      if (life !== this.#life) return { kind: "ignored" };
      this.#unsure.set(path, { body: text, requestId });
      this.#lost();
      return { kind: "unknown" };
    } finally {
      if (life === this.#life) this.#busy.delete(path);
      this.#tell();
    }
  }

  /** The owner moved on, so the next tap at this address is a new one. */
  forget(path: string): void {
    this.#unsure.delete(path);
  }

  isBusy(path: string): boolean {
    return this.#busy.has(path);
  }

  #ask(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET" && this.#csrf !== undefined) headers["x-orchard-csrf"] = this.#csrf;
    return this.#fetch(path, {
      method,
      headers,
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      signal: signal ?? this.#life.signal,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  #entry(path: string): Entry {
    let entry = this.#entries.get(path);
    if (!entry) {
      entry = { users: 0, loading: false, again: false, round: 0, loaded: NOTHING };
      this.#entries.set(path, entry);
    }
    return entry;
  }

  async #load(path: string, entry: Entry): Promise<void> {
    if (entry.loading) {
      entry.again = true;
      return;
    }
    const life = this.#life;
    entry.loading = true;
    try {
      do {
        entry.again = false;
        const round = entry.round;
        const next = await this.#read(path, entry.loaded);
        if (life !== this.#life) return;
        if (next === "signed_out") return this.#end(true);
        if (next && round === entry.round) {
          entry.loaded = next;
          this.#tell();
        }
      } while (entry.again && entry.users > 0);
    } catch {
      if (life === this.#life) this.#lost();
    } finally {
      entry.loading = false;
    }
  }

  async #read(path: string, before: Loaded<unknown>): Promise<Loaded<unknown> | "signed_out"> {
    const lines = isLog(path) ? ((before.value as LogLine[] | undefined) ?? []) : undefined;
    const answer = await this.#ask("GET", lines ? `${path}?after=${lines.at(-1)?.n ?? 0}` : path);
    if (!answer.ok) {
      const refusal = await refusalOf(answer);
      return refusal.error === "signed_out" ? "signed_out" : { refusal };
    }
    const value: unknown = await answer.json();
    if (!lines) return { value };
    const added = value as LogLine[];
    return added.length || !before.value ? { value: [...lines, ...added] } : before;
  }

  /** Loads everything on screen again. After a change, answers already on their way are too old. */
  #reload(discard: boolean): void {
    for (const [path, entry] of this.#entries) {
      if (discard && !isLog(path)) entry.round++;
      if (entry.users > 0) void this.#load(path, entry);
      else if (!entry.loading) this.#entries.delete(path);
    }
  }

  #enter(session: Session): void {
    this.#csrf = session.csrf;
    this.#set({ phase: { kind: "signed_in", owner: session.owner ?? "You" }, online: false });
    void this.#listen(this.#life);
  }

  /** Follows the event stream for as long as this session lasts. */
  async #listen(life: AbortController): Promise<void> {
    let cursor: string | undefined;
    for (let failures = 0; life === this.#life; ) {
      const stream = new AbortController();
      const stop = () => stream.abort();
      life.signal.addEventListener("abort", stop);
      this.#stream = stream;
      let opened = false;
      try {
        const headers: Record<string, string> = { accept: "text/event-stream" };
        if (cursor !== undefined) headers["last-event-id"] = cursor;
        const answer = await this.#fetch("/api/events", {
          headers,
          cache: "no-store",
          credentials: "same-origin",
          redirect: "error",
          signal: stream.signal,
        });
        if (life !== this.#life) return;
        if (!answer.ok || !answer.body) {
          if ((await refusalOf(answer)).error === "signed_out") return this.#end(true);
          cursor = undefined; // The Host may no longer know it. Starting over loads everything.
          throw new Error("No event stream");
        }
        opened = true;
        failures = 0;
        this.#set({ ...this.#status, online: true });
        this.#reload(false);
        const read = eventReader();
        const reader = answer.body.pipeThrough(new TextDecoderStream()).getReader();
        for (let part; !(part = await reader.read()).done; ) {
          if (life !== this.#life) return;
          const events = read(part.value);
          for (const event of events) if (event.id !== undefined) cursor = event.id;
          this.#heard();
          if (events.length) this.#reload(false);
        }
      } catch {
        // Handled below: every way of losing the stream is the same.
      } finally {
        life.signal.removeEventListener("abort", stop);
      }
      if (life !== this.#life) return;
      // A Host may close a healthy stream, so only a failed attempt or a dropped one means offline.
      if (!opened || stream.signal.aborted) this.#set({ ...this.#status, online: false });
      await this.#wait(opened ? 250 : pause(failures++));
    }
  }

  /** A request got no answer. Trust nothing until the stream is back. */
  #lost(): void {
    if (this.#status.phase.kind !== "signed_in" || !this.#status.online) return;
    this.#set({ ...this.#status, online: false });
    this.#stream?.abort();
  }

  #heard(): void {
    this.#status = { ...this.#status, heardAt: this.#now() };
  }

  #end(ended: boolean): void {
    const life = this.#life;
    this.#life = new AbortController();
    this.#csrf = undefined;
    this.#stream = undefined;
    this.#entries.clear();
    this.#drafts.clear();
    this.#busy.clear();
    this.#unsure.clear();
    life.abort();
    this.#set({ phase: { kind: "signed_out", ended }, online: true });
  }

  #set(status: Status): void {
    this.#status = status.online ? { ...status, heardAt: this.#now() } : status;
    this.#tell();
  }

  #tell(): void {
    for (const listener of this.#listeners) listener();
  }
}

function pause(failures: number): number {
  return Math.min(5000, 500 * 2 ** failures);
}

async function refusalOf(answer: Response): Promise<Refusal> {
  try {
    const body = (await answer.json()) as Partial<Refusal>;
    if (typeof body.message === "string" && typeof body.error === "string") return body as Refusal;
  } catch {
    // Not the Host's own words. Say what is known.
  }
  if (answer.status === 401) return { error: "signed_out", message: "You are signed out." };
  if (answer.status >= 500) throw new Error("No clear answer"); // Something in between failed.
  return { error: "failed", message: `Orchard refused this without a reason (${answer.status}).` };
}
