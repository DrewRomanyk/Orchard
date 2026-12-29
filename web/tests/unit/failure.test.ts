// Guards nothing
import assert from "node:assert/strict";
import { test } from "node:test";
import { firstFailure } from "../../src/ui/failure.ts";

test("the first line that says what failed is found in what the usual programs print", () => {
  const around = (line: string) => `> npm test\n✔ opens (1.2ms)\n1 passed, 0 failed\n${line}\n✔ closes (0.8ms)\n✖ a later one\n`;
  for (const line of [
    "✖ keeps the day (3.1ms)", "  ✖ keeps the day (3.1ms)", " × src/day.test.ts > keeps the day", "not ok 4 - keeps the day", "FAIL src/day.test.ts", "--- FAIL: TestDay (0.00s)",
    "FAILED tests/test_day.py::test_day", "test day::keeps ... FAILED", "thread 'day::keeps' (812) panicked at src/day.rs:4:5:", "error[E0308]: mismatched types", "error: could not compile `day`",
    "TypeError: day is not a function", "src/day.ts(4,5): error TS2322: Type", "src/day.ts:4:5 - error TS2322: Type", "  1) [desktop] › day.spec.ts:4:1 › keeps the day",
  ]) assert.equal(around(line).slice(firstFailure(around(line))).split("\n")[0], line);
});

test("what passed, was skipped or only talks of failures is not taken for one", () => {
  for (const line of ["✔ says what failed (1ms)", "ok 3 - an error: is shown", "not ok 4 - later # TODO", "not ok 5 - later # SKIP no network", "0 failed", "ℹ fail 0", "test errors::are_said ... ok", "Errors are listed below", ""]) {
    assert.equal(firstFailure(`${line}\n`), undefined, line);
  }
});
