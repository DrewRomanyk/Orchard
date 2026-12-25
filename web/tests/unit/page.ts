import { fileURLToPath } from "node:url";
import { createServer, type Plugin } from "vite";

/** Loads parts of the page as the build would, so tests can draw them without a browser. It prepares no packages for
 * one, because that goes on in the background and fails loudly if the tests are over first. */
export const pageLoader = (...plugins: Plugin[]) => createServer({
  plugins,
  root: fileURLToPath(new URL("../../", import.meta.url)), configFile: false, appType: "custom", logLevel: "error",
  esbuild: { jsx: "automatic" }, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false },
});
