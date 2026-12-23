import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Scanner } from "@tailwindcss/oxide";
import { compile } from "tailwindcss";
import type { Plugin } from "vite";

/**
 * Writes the classes that the files in `folders` name, wherever a style sheet imports `theme.css`.
 *
 * Tailwind's own plugin for Vite does the same, but brings in `lightningcss` (MPL-2.0). It can take
 * this one's place when that is permissive or no longer needed.
 */
export function tailwind(folders: string[]): Plugin {
  return {
    name: "orchard-tailwind",
    enforce: "pre",
    async transform(code, id) {
      if (!id.endsWith(".css") || !code.includes("theme.css")) return;
      const compiler = await compile(code, {
        base: dirname(id),
        from: id,
        loadStylesheet: async (name, base) => {
          const path = name.startsWith("tailwindcss/") ? fileURLToPath(import.meta.resolve(name)) : resolve(base, name);
          this.addWatchFile(path);
          return { path, base: dirname(path), content: await readFile(path, "utf8") };
        },
      });
      const scanner = new Scanner({ sources: folders.map((base) => ({ base, pattern: "**/*.{ts,tsx}", negated: false })) });
      const css = compiler.build(scanner.scan());
      for (const file of scanner.files) this.addWatchFile(file);
      return { code: css, map: null };
    },
  };
}
