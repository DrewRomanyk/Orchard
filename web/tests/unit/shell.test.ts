// Guards nothing
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { inShell } from "../../src/ui/words.ts";

test("a shell reads the words of a command as they are", () => {
  const words = ["orchard", "--reader", "/Users/drew/Library/Application Support/x", "it's", "$HOME `id` \"a\" \\ *", "", "~", "ä;b&c|d", "'"];
  const read = execFileSync("/bin/sh", ["-c", `printf '%s\\0' ${inShell(words)}`], { encoding: "utf8" });
  assert.deepEqual(read.split("\0").slice(0, -1), words);
  assert.equal(inShell(["/usr/bin/orchard", "mcp", "--reader", "/a/e1"]), "/usr/bin/orchard mcp --reader /a/e1");
});
