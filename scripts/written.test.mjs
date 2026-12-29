// Guards nothing: a throwaway branch that never goes to main. It writes the page's types and samples from the Host and says them.
import { spawnSync, execFileSync } from "node:child_process";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
test("writes what the page has from the Host", () => {
  for (const [name, tests] of [["ORCHARD_WRITE_TYPES", ["--lib", "types"]], ["ORCHARD_WRITE_SAMPLES", ["--test", "contract"]]]) {
    const { status, stdout, stderr } = spawnSync("cargo", ["test", "--locked", "-p", "orchard-host", ...tests], { encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, [name]: "1" } });
    console.log(`WROTE ${name} ${status}\n${stdout.slice(-3000)}\n${status ? stderr.slice(-3000) : ""}`);
  }
  execFileSync("git", ["add", "-A", "web/src/api"]);
  const all = gzipSync(execFileSync("git", ["diff", "--cached", "--binary"], { maxBuffer: 1 << 28 })).toString("base64");
  for (const [n, part] of (all.match(/.{1,900}/g) ?? []).entries()) console.log(`PATCH ${n} ${part}`);
  console.log("PATCH END");
});
