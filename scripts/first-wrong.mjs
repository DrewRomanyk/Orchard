// What somebody has to read first in the output of a check that failed, in the words of the tools that this
// repository uses. The output itself can have thousands of lines.

/** Lines that only say how far a tool is. */
const PROGRESS = /^\s*(Compiling|Checking|Fresh|Dirty|Downloaded|Downloading|Updating|Locking|Blocking|Finished|Running|Doc-tests|Installed|Resolved|Using) |^test .+ \.\.\. (ok|ignored.*)$|^\.+$/;

/** The first pattern that fits any line counts. `more` takes what the tool says in the lines below. */
const SIGNS = [
  // A Rust test, with what it said last. Before the next one, because a test can show what git said.
  [/^thread '.*' .*panicked at /, /^(.+)$/],
  // rustc and clippy, with the place. What cargo adds in the end is only that something was wrong.
  [/^error(\[E\d+\])?: (?!could not compile|aborting|test failed)/, /^\s*--> (\S+)/],
  [/^---- (.+) stdout ----$/],
  [/^\S+\(\d+,\d+\): error TS\d+: /],
  [/^Diff in /],
  // Playwright, node --test and unittest.
  [/^\s+\d+\) \[.+\] › /, /^\s+(\S*Error: .+)$/],
  [/^✖ (?!failing tests)/, /^\s+(\S*Error\b.+)$/],
  // What node writes where nobody watches. The reason stands in the same line or in the next.
  [/^\s*not ok \d+ - /, /^\s+(?:error: '(.+)'|(?!---|duration_ms|type|location|failureType|exitCode|signal|error)(\S.*))$/],
  [/^(FAIL|ERROR): /, /^(\w*(?:Error|Exception)\b.*)$/],
  [/^\w*(Error|Exception)\b.*: /],
  [/^It ended with /],
];

export function firstWrong(said) {
  const lines = said.replaceAll(/\x1b\[[\d;]*m/g, "").split("\n");
  for (const [sign, more] of SIGNS) {
    const at = lines.findIndex(line => sign.test(line));
    if (at < 0) continue;
    const below = more && lines.slice(at + 1, at + 40).map(line => more.exec(line)?.slice(1).find(Boolean)).find(Boolean);
    return { at, line: [lines[at].trim(), below?.trim()].filter(Boolean).join("  ") };
  }
  const at = lines.findLastIndex(line => line.trim());
  return { at, line: lines[at]?.trim() ?? "It said nothing." };
}

/** Without progress, and only as much as one reads. `isCut` says that something is missing. */
export function brief(said, most = 120) {
  const { line } = firstWrong(said);
  const lines = said.trimEnd().split("\n").filter(line => !PROGRESS.test(line));
  if (lines.length <= most) return { line, text: lines.join("\n"), isCut: false };
  // From a little before what is wrong, because a tool can say there what it is about.
  const at = Math.max(0, Math.min(firstWrong(lines.join("\n")).at - 5, lines.length - most));
  return { line, text: lines.slice(at, at + most).join("\n"), isCut: true };
}
