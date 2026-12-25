import type { Plugin } from "vite";
import { Mock } from "./server.ts";

/** Answers /api inside the development server. It adds nothing to the page. */
export function mock(): Plugin {
  return {
    name: "orchard-mock",
    apply: "serve",
    configureServer(server) {
      const host = new Mock({ live: true });
      host.proposes();
      host.artifacts.fill();
      server.middlewares.use((req, res, next) => {
        const panel = req.url?.startsWith("/panels/") ? host.artifacts.panel(req.url) : undefined;
        if (panel) return void res.writeHead(200, panel.headers).end(panel.body);
        if (!req.url?.startsWith("/api")) return next();
        host.handle(req, res).catch(next);
      });
      server.httpServer?.once("listening", () =>
        setTimeout(() => server.config.logger.info(`\n  Sign in with the code ${host.code}, or open the page with #code=${host.code}\n`), 100));
    },
  };
}
