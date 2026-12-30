// Guards the store lint and limit journeys on the reviewed change.
import test from "node:test";
import { execFileSync } from "node:child_process";

test("store clippy and limit journeys", () => {
  execFileSync("cargo", ["clippy", "--locked", "-p", "orchard-store", "--all-targets", "--all-features", "--", "-D", "warnings"], { stdio: "inherit" });
  execFileSync("cargo", ["test", "--locked", "-p", "orchard-store", "--all-features", "--test", "at-a-limit"], { stdio: "inherit" });
});
