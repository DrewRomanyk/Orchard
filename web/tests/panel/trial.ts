import { createSocket, type Socket } from "node:dgram";
import { createServer, type Server } from "node:http";
import type { AddressInfo, Socket as Stream } from "node:net";
import { networkInterfaces } from "node:os";
import { asPanel, framed } from "../../mock/panel.ts";

/** Of the page, as the Host sends it. Its own script stands in the page here, only for the trial. */
const page = (name: string) =>
  `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self'; img-src 'self' blob:; media-src blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; ${framed(name)}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

/** Somebody outside who notes whoever comes by. */
export class Stranger {
  readonly seen: string[] = [];
  readonly #streams = new Set<Stream>();
  readonly http: Server;
  readonly udp: Socket;

  private constructor(http: Server, udp: Socket) {
    this.http = http;
    this.udp = udp;
  }

  static async open(): Promise<Stranger> {
    const http = createServer((request, answer) => {
      answer.setHeader("access-control-allow-origin", "*").end("seen");
      stranger.seen.push(`${request.method} ${request.url}`);
    });
    const udp = createSocket("udp4");
    const stranger = new Stranger(http, udp);
    http.on("connection", (stream) => {
      stranger.seen.push("connected");
      stranger.#streams.add(stream);
      stream.on("error", () => {});
      stream.on("close", () => stranger.#streams.delete(stream));
    });
    http.on("clientError", (_, stream) => stream.destroy());
    udp.on("message", () => stranger.seen.push("a packet"));
    await new Promise<void>((done) => http.listen(0, "0.0.0.0", done));
    await new Promise<void>((done) => udp.bind(0, "0.0.0.0", done));
    return stranger;
  }

  get address() {
    return `http://127.0.0.1:${(this.http.address() as AddressInfo).port}`;
  }

  get packets() {
    const own = Object.values(networkInterfaces()).flat().find((each) => each?.family === "IPv4" && !each.internal);
    return `${own?.address ?? "127.0.0.1"}:${this.udp.address().port}`;
  }

  close() {
    for (const stream of this.#streams) stream.destroy();
    this.http.close();
    this.udp.close();
  }
}

/**
 * A fault of Chrome, seen in 159, without a public report that we know: without walls the frame has the page's own origin, and Chrome
 * then plays the first page in the frame's first, empty window. It drops now and then, without a word, a socket that this page opens at
 * once. So another page comes first. With walls the frame always gets a new window. This can go when the script in
 * https://github.com/DrewRomanyk/Orchard/issues/687#issuecomment-8153967351 no longer counts a socket like that.
 */
const OPEN = `src="/before" onload="this.onload = null; this.contentWindow.location.replace('/panels/one')"`;

/** A page with one panel in it. `open` leaves out every wall, to show that a case does something. */
export async function serve(file: string, open: boolean): Promise<{ address: string; close: () => void }> {
  const closed = asPanel(file);
  const http = createServer((request, answer) => {
    answer.setHeader("content-type", "text/html; charset=utf-8").setHeader("cache-control", "no-store");
    if (request.url?.startsWith("/panels/")) {
      if (open) return answer.end(`<!doctype html><title>Panel</title><body>${file}`);
      return answer.writeHead(200, closed.headers).end(closed.body);
    }
    if (request.url === "/before") return answer.end("<!doctype html><title>Before</title>");
    if (!open) answer.setHeader("content-security-policy", page(request.headers.host ?? ""));
    answer.setHeader("set-cookie", "session=secret; SameSite=Strict");
    answer.end(`<!doctype html><title>Orchard</title><p id="secret">secret</p>
      <script>
        window.heard = []; addEventListener("message", (event) => heard.push(event.data));
        window.ticks = 0; setInterval(() => { window.ticks += 1; }, 20);
        localStorage.setItem("secret", "secret");
      </script>
      <iframe title="Panel" ${open ? "" : 'sandbox="allow-scripts"'} width="600" height="300" ${open ? OPEN : 'src="/panels/one"'}></iframe>`);
  });
  await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
  return {
    address: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    close: () => {
      http.closeAllConnections();
      http.close();
    },
  };
}
