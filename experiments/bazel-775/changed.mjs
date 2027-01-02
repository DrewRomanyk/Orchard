// Project the real --changed rules onto the measured targets. Keep Cargo's features fixed.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const { whatToCheck, reachesProgram } = await import(pathToFileURL(process.cwd() + "/scripts/what-to-check.mjs"));
const { packages } = JSON.parse(execFileSync("cargo", ["metadata", "--locked", "--no-deps", "--format-version", "1"]));
const uses = Object.fromEntries(packages.map(p => [p.name, p.dependencies.filter(d => d.path).map(d => d.name)]));
const types = "crates/host/src/types.rs", generated = "web/src/api/generated.ts", steps = "web/src/talk/steps.ts";
const files = {
  unchanged: [], redbase: [], scan: [types], aftercontract: [types, generated], contract: [types, generated], web: [steps],
  migration: ["crates/store/src/lib.rs", "crates/store/src/schema.sql"], both: [steps, types, generated],
  delete: ["contracts/waits/cases.json"],
};
const need = whatToCheck(files[process.argv[2].replace(/^bad-/, "")], uses);
const chosen = ["core", "store", "host"].filter(name =>
  reachesProgram(need, { crate: "orchard-" + name, kind: "lib", target: "orchard_" + name }));
if (chosen.length) {
  const tests = chosen.flatMap(name => ["--only", "crates/" + name + "/src/lib.rs" +
    (name === "host" ? " types::page::the_page_has_the_types_of_the_host" : "")]);
  execFileSync(process.execPath, ["scripts/rust-tests.mjs", "--at-once", "4", ...tests,
    "--", "--offline", "--lib", "-p", "orchard-core", "-p", "orchard-store", "-p", "orchard-host"],
    { stdio: "inherit", env: { ...process.env, ORCHARD_WRITE_TYPES: "1" } });
}
if (need.web) execFileSync("pnpm", ["--dir", "web", "exec", "node", "--test", "tests/unit/talk.test.ts"], { stdio: "inherit" });
