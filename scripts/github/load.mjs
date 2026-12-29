// Makes a computer busy while the tests of a loaded run play on it, for parts.mjs.
//
// A computer with time to spare hides faults: a test that reads a page before it is drawn, or a stop that comes behind a look. Those of
// GitHub are quiet, and whoever works beside agents has none. So one of both whole runs of `main` gets this. No limit of a test is longer
// for it. docs/decisions/005-join.md says how much load finds what, and what was measured.
import { spawn } from "node:child_process";

/** Programs that only count, beside the tests, and how many page tests play at once. With four processors a test gets half of one. */
export const LOAD = { busy: 4, pages: 4, threads: 3 };

/** What check.mjs gets, with the same words as in a quiet run for all else. */
export const envUnderLoad = { ORCHARD_PAGES_AT_ONCE: String(LOAD.pages), RUST_TEST_THREADS: String(LOAD.threads) };

/** Ends with whoever started it, also if that was killed. */
const COUNT = 'while kill -0 "$1" 2> /dev/null; do i=0; while [ $i -lt 200000 ]; do i=$((i + 1)); done; done';
/** Begins, and says how one ends it. */
export function makeLoad(busy = LOAD.busy) {
  const all = Array.from({ length: busy }, () => spawn("sh", ["-c", COUNT, "load", String(process.pid)], { stdio: "ignore" }));
  return () => Promise.all(all.map(one => new Promise((done) => {
    if (one.exitCode !== null || one.signalCode !== null) return done();
    one.on("close", done).kill("SIGKILL");
  })));
}
