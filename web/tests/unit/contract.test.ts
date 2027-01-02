// Guards nothing
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";

test("only a successful export of these inputs and these exact bytes can be reused", t => {
  const root = mkdtempSync(join(tmpdir(), "page-contract-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = (file: string) => join(root, file);
  const contract = "web/scripts/contract.ts", output = path("web/src/api/generated.ts");
  const types = "crates/host/src/types/rollouts.rs", limit = "crates/store/src/threads/limit.rs";
  for (const file of [contract, "Cargo.toml", "Cargo.lock", "mise.toml", "crates/page", "crates/host/src/types.rs",
    "crates/host/src/types", limit, "contracts/worker-tools/finish_phase.schema.json", "contracts/artifact/answer.schema.json"]) {
    cpSync(new URL("../../../" + file, import.meta.url), path(file), { recursive: true });
  }
  mkdirSync(path("web/src/api"), { recursive: true });
  writeFileSync(path("cargo"), `#!/bin/sh
set -eu
echo run >> calls
if [ -f broken ]; then echo "partial" > "$ORCHARD_TYPES_OUTPUT"; exit 1; fi
if [ -f silent ]; then exit 0; fi
cat ${types} ${limit} > "$ORCHARD_TYPES_OUTPUT"
`, { mode: 0o755 });
  const run = (ok = true) => {
    const { status, stderr } = spawnSync(process.execPath, [contract], {
      cwd: root, encoding: "utf8", env: { ...process.env, PATH: root + delimiter + process.env.PATH },
    });
    if (ok) assert.equal(status, 0, stderr);
    else {
      assert.notEqual(status, 0);
      assert.match(stderr, /Could not generate/);
      assert(!existsSync(output));
    }
  };
  const read = () => readFileSync(output, "utf8");
  writeFileSync(path(types), "first");
  writeFileSync(path(limit), "one");
  run();
  assert.equal(read(), "firstone");
  const before = statSync(output).mtimeMs;
  run();
  assert.equal(statSync(output).mtimeMs, before);
  assert.equal(readFileSync(path("calls"), "utf8"), "run\n");

  writeFileSync(path(types), "other");
  utimesSync(path(types), 1, 1);
  run();
  assert.equal(read(), "otherone");
  writeFileSync(path(limit), "two");
  run();
  assert.equal(read(), "othertwo");
  writeFileSync(output, "stale");
  run();
  assert.equal(read(), "othertwo");
  rmSync(output);
  run();
  assert.equal(read(), "othertwo");

  for (const failure of ["broken", "silent"]) {
    writeFileSync(output, "stale");
    writeFileSync(path(failure), "");
    run(false);
    rmSync(path(failure));
    run();
  }
  rmSync(path(limit));
  run(false);
});
