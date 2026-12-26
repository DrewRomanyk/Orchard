// Which file of Rust belongs to which program of tests, and what cargo calls the tests in it.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

/** `mod name;` with the attributes above it. Those with a body stand in the same file. */
const MOD = /^[ \t]*((?:#\[[^\n]*\][^\n]*\n[ \t]*)*)(?:pub(?:\([^)]*\))? )?mod (\w+);/gm;

/** Each file that a program or library is made of, by its path from `root`, with its module such as `orchard::brief`. */
export function filesOf(root, start) {
  const files = new Map();
  const add = (path, module, folder) => {
    const name = relative(root, path);
    if (files.has(name) || !existsSync(path)) return;
    files.set(name, module);
    for (const [, above, child] of readFileSync(path, "utf8").matchAll(MOD)) {
      const given = /#\[path = "([^"]+)"\]/.exec(above)?.[1];
      const places = given ? [join(dirname(path), given)] : [join(folder, child + ".rs"), join(folder, child, "mod.rs")];
      const found = places.find(place => existsSync(place));
      if (!found) continue;
      // Only a crate's first file and `mod.rs` have their modules beside them.
      const own = given || basename(found) === "mod.rs" ? dirname(found) : join(folder, child);
      add(found, module ? `${module}::${child}` : child, own);
    }
  };
  add(start, "", dirname(start));
  return files;
}

/** The programs of a crate that a changed file is part of, each with its module there. */
export const partOf = (root, packages, file) => packages.flatMap(({ name, targets }) => targets.flatMap((target) => {
  const module = filesOf(root, target.src_path).get(file);
  return module === undefined ? [] : [{ crate: name, kind: target.kind[0], target: target.name, module }];
}));

export const TEST = /^\s*#\[(tokio::)?test\b/m;

/** Which tests a changed file is part of. Without `module` those are all of the program. None if it is also in a library. */
export function testsWith(root, packages, file) {
  const text = name => readFileSync(join(root, name), "utf8");
  if (partOf(root, packages, file).some(one => one.kind !== "test")) return [];
  return packages.flatMap(({ name: crate, targets }) => targets.filter(one => one.kind[0] === "test").flatMap(({ name: target, src_path }) => {
    const files = filesOf(root, src_path);
    if (!files.has(file)) return [];
    const [start] = files.keys();
    if (file === start || TEST.test(text(start))) return [{ crate, target, module: "" }];
    // A program of several journeys. One needs a part if it names it, or a part that does.
    const needs = new Set([file]);
    for (const one of needs) {
      const name = files.get(one).split("::").at(-1);
      const uses = new RegExp(`\\b(crate|super|mod)\\b[^;]*\\b${name}\\b`);
      for (const other of files.keys()) if (other !== start && uses.test(text(other))) needs.add(other);
    }
    return [...needs].filter(one => TEST.test(text(one))).map(one => ({ crate, target, module: files.get(one) }));
  }));
}
