// An experiment for a fixed Linux toolchain, lockfiles and slice, with one private success record.
import { createHash } from "node:crypto";
import { existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const record = process.env.CARGO_TARGET_DIR + "/passed.json";
const last = existsSync(record) ? JSON.parse(readFileSync(record)) : {};
function key(...paths) {
  const hash = createHash("sha256");
  for (const path of paths.flat().sort()) hash.update(JSON.stringify(path)).update(readFileSync(path));
  return hash.digest("hex");
}
const common = ["Cargo.lock", "Cargo.toml", ...globSync("crates/*/Cargo.toml"), "mise.toml"];
const core = [...common, ...globSync("crates/core/src/**/*.rs")];
const store = [...core, ...globSync("crates/store/src/**/*.{rs,sql}")];
const host = globSync("crates/host/src/**/*.{rs,sql}");
const api = "web/src/api/generated.ts";
const next = {
  core: key(core, "scripts/check.mjs", "contracts/artifact/news.json",
    ["waits", "initiative", "rollout", "change"].map(name => "contracts/" + name + "/cases.json")),
  store: key(store),
  scan: key(store, host),
  gen: key(store, host.filter(p => p.includes("/types/") || /\/(types|export)\.rs$/.test(p)),
    "crates/host/build.rs", "contracts/worker-tools/finish_phase.schema.json", "contracts/artifact/answer.schema.json"),
};
const args = [];
if (last.core !== next.core) args.push("--only", "crates/core/src/lib.rs");
if (last.store !== next.store) args.push("--only", "crates/store/src/lib.rs");
else if (last.scan !== next.scan) args.push("--only", "crates/store/src/lib.rs review_requests::repair::tests::every_use_of_a_repair_names_its_authority");
if (last.gen !== next.gen || !existsSync(api) || last.output !== key(api))
  args.push("--only", "crates/host/src/export.rs types::page::the_page_has_the_types_of_the_host");
if (args.length) {
  console.log(args);
  execFileSync(process.execPath, ["scripts/rust-tests.mjs", "--at-once", "4", ...args,
    "--", "--offline", "--lib", "-p", "orchard-core", "-p", "orchard-store", "-p", "orchard-host"],
    { stdio: "inherit", env: { ...process.env, ORCHARD_WRITE_TYPES: "1" } });
}
next.output = key(api);
next.talk = key(api, "web/package.json", "web/pnpm-lock.yaml", "web/tests/unit/talk.test.ts",
  ["steps", "chunks", "data"].map(name => "web/src/talk/" + name + ".ts"));
if (last.talk !== next.talk)
  execFileSync("pnpm", ["--dir", "web", "exec", "node", "--test", "tests/unit/talk.test.ts"], { stdio: "inherit" });
writeFileSync(record, JSON.stringify(next));
