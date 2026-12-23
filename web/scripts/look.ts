import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { transformWithEsbuild, type Plugin } from "vite";

const source = fileURLToPath(new URL("../src/ui/look.ts", import.meta.url));

/**
 * Makes `/look.js`, which `index.html` runs before the browser draws anything. Without it the page shows
 * the system's look until the large script has run. The Host's policy refuses a script inside the page.
 */
export function look(): Plugin {
  const script = async () => {
    const code = `${await readFile(source, "utf8")}\nwear(knownLook(parse(kept())));`;
    return (await transformWithEsbuild(code, source, { format: "iife", minify: true, sourcemap: false, target: "es2022" })).code;
  };
  return {
    name: "orchard-look",
    configureServer(server) {
      server.middlewares.use("/look.js", (_, res, next) => {
        script().then((code) => res.setHeader("content-type", "text/javascript").end(code), next);
      });
    },
    async generateBundle() {
      this.emitFile({ type: "asset", fileName: "look.js", source: await script() });
    },
  };
}
