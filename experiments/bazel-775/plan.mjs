import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
const { whatToCheck, reachesProgram } = await import(pathToFileURL(process.cwd() + "/scripts/what-to-check.mjs"));
const { packages } = JSON.parse(execFileSync("cargo", ["metadata", "--locked", "--no-deps", "--format-version", "1"]));
const uses = Object.fromEntries(packages.map(p => [p.name, p.dependencies.filter(d => d.path).map(d => d.name)]));
const types = "crates/host/src/types.rs", generated = "web/src/api/generated.ts", steps = "web/src/talk/steps.ts";
for (const [scenario, files] of Object.entries({
  clean: ["Cargo.lock"], unchanged: [], rustOnly: [types], contract: [types, generated], web: [steps],
  migration: ["crates/store/src/lib.rs", "crates/store/src/schema.sql"], both: [steps, types, generated],
  delete: ["contracts/waits/cases.json"],
})) {
  const need = whatToCheck(files, uses);
  const libs = ["core", "store", "host"].filter(name =>
    reachesProgram(need, { crate: "orchard-" + name, kind: "lib", target: "orchard_" + name }));
  console.log(scenario, [...libs, ...(need.web ? ["talk"] : [])].join(","), need.browser.length);
}
