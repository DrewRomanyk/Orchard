import { createServer, request, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

export interface Sent { path: string; body: Record<string, unknown> }

/** Belong to one connection, so each side has its own. */
const HOPS = ["connection", "keep-alive", "transfer-encoding"];

/** Stands between the page and the real Host and passes everything on as it is, until a test breaks the connection. */
export class Proxy {
  /** False drops every connection, as if the Host had stopped. */
  up = true;
  /** Holds every change for this long before the Host gets it, in milliseconds. */
  slow = 0;
  /** Drops the connection after the Host made the change, so the answer never arrives. With the end of a path only there,
   *  because the page also says by itself what the owner has seen, and without that answer it sends nothing more for a while. */
  loseAnswers: boolean | string = false;
  /** Whether a test ended the page's session, so that the Host refuses it with a reason. */
  ended = false;
  readonly #sent: Sent[] = [];
  readonly #sessions = new Map<string, OutgoingHttpHeaders>();
  readonly #streams = new Set<ServerResponse>();
  readonly #server = createServer((req, res) => void this.#answer(req, res).catch(() => res.destroy()));
  readonly #port: number;
  /** What the Host calls itself, and what the page calls it. */
  readonly #host: string;
  #name = "";

  /** In front of the Host on this port. */
  constructor(port: number) {
    this.#port = port;
    this.#host = `orchard.localhost:${port}`;
  }

  /** Returns the address for the page. */
  async listen(): Promise<string> {
    await new Promise<void>((done) => this.#server.listen(0, "127.0.0.1", done));
    this.#name = `orchard.localhost:${(this.#server.address() as AddressInfo).port}`;
    return `http://${this.#name}/`;
  }

  /** What the page asked the Host to change, without the sign-in. */
  sent = (): Sent[] => this.#sent;

  /** The Host is gone, also for what is on its way. It is back once `up` is true. */
  stop(): void {
    this.up = false;
    this.#server.closeAllConnections();
  }

  dropStreams(): void {
    for (const stream of this.#streams) stream.destroy();
  }

  /** What the Host itself says at this address, as a page that signed in through here. It passes by all that a test breaks or slows down. */
  async ask<T>(path: string): Promise<T> {
    const headers = [...this.#sessions.values()].at(-1);
    if (!headers) throw new Error("No page has signed in yet");
    const answer = await new Promise<IncomingMessage>((done, failed) => {
      request({ host: "127.0.0.1", port: this.#port, path, headers }, done).on("error", failed).end();
    });
    const said = (await buffer(answer)).toString();
    if (answer.statusCode !== 200) throw new Error(`The Host answered ${answer.statusCode}: ${said}`);
    return JSON.parse(said) as T;
  }

  /** Signs every page out that signed in through here. The Host does it, as if the owner had done it in another tab. */
  async endSessions(): Promise<void> {
    this.ended = true;
    for (const headers of this.#sessions.values()) {
      const status = await new Promise((done, failed) => {
        request({ host: "127.0.0.1", port: this.#port, method: "DELETE", path: "/api/session", headers }, (answer) => done(answer.resume().statusCode)).on("error", failed).end();
      });
      if (status !== 204) throw new Error(`The Host ended no session and answered ${status}`);
    }
    this.#sessions.clear();
  }

  async close(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise((done) => this.#server.close(done));
  }

  async #answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.up) return void req.socket.destroy();
    const { pathname: path } = new URL(req.url!, "http://orchard");
    const body = await buffer(req);
    const change = req.method !== "GET" && path.startsWith("/api/") && path !== "/api/session";
    if (change) {
      this.#sent.push({ path, body: JSON.parse(body.toString()) });
      await sleep(this.slow);
    }
    const headers = this.#forHost(req);
    const { cookie, "x-orchard-page-key": key } = req.headers;
    if (cookie && key) this.#sessions.set(`${key}`, { host: this.#host, origin: `http://${this.#host}`, "sec-fetch-site": "same-origin", cookie, "x-orchard-page-key": key });

    const answer = await new Promise<IncomingMessage>((done, failed) => {
      const asked = request({ host: "127.0.0.1", port: this.#port, method: req.method, path: req.url, headers }, done).on("error", failed);
      // The Host makes a change that it got, also for a page that has left.
      if (!change) res.on("close", () => asked.destroy());
      asked.end(body);
    });
    const signOut = req.method === "DELETE" && path === "/api/session" && this.loseAnswers === path;
    if ((change || signOut) && this.loseAnswers !== false && (this.loseAnswers === true || path.endsWith(this.loseAnswers))) {
      await buffer(answer);
      return void res.destroy();
    }
    // When a connection breaks that it used before, Chrome sends the change again by itself. Then `sent` would show taps that nobody made.
    res.writeHead(answer.statusCode!, [...withoutHops(answer.rawHeaders).flat(), "connection", "close"]);
    res.flushHeaders();
    if (path === "/api/events") {
      this.#streams.add(res);
      res.on("close", () => this.#streams.delete(res));
    }
    answer.on("error", () => res.destroy()).pipe(res);
  }

  /** The Host compares both names with its own port. Another name than this one's stays, so the Host refuses it. */
  #forHost(req: IncomingMessage): string[] {
    return withoutHops(req.rawHeaders).flatMap(([name, value]) => {
      const whose = { host: "", origin: "http://" }[name.toLowerCase()];
      return [name, whose !== undefined && value === whose + this.#name ? whose + this.#host : value];
    });
  }
}

function withoutHops(raw: string[]): [string, string][] {
  const pairs = raw.flatMap((name, i): [string, string][] => (i % 2 ? [] : [[name, raw[i + 1]!]]));
  return pairs.filter(([name]) => !HOPS.includes(name.toLowerCase()));
}
