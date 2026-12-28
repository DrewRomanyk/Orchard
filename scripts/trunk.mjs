// The branch that every change merges into. All scripts read its name here. GitHub starts no workflow by a name from a file, so
// check.yml has it once more, and checks.test.mjs compares both.
export const TRUNK = "next";
/** The same as GitHub had it when somebody last asked. */
export const ORIGINS = `origin/${TRUNK}`;
