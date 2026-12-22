import { fileURLToPath } from "node:url";
import { createServer } from "vite";

/** Loads parts of the page as the build would, so tests can draw them without a browser. */
export const pageLoader = () => createServer({
  root: fileURLToPath(new URL("../../", import.meta.url)), configFile: false, appType: "custom", logLevel: "error",
  esbuild: { jsx: "automatic" }, server: { middlewareMode: true, ws: false },
});
