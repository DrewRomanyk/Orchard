// The branch that every change merges into. All scripts read its name here. GitHub starts no workflow by a name from a file, so
// check.yml has it once more, and checks.test.mjs compares both. before-job.sh has it too, because it stands alone on each computer.
export const TRUNK = "main";
/**
 * The same as GitHub had it when somebody last asked, by its whole name. Git takes a tag or a branch that is called `origin/main` before the
 * short one, and a fetch brings such a tag along by itself. Whoever pushed one could so say what `main` is.
 */
export const ORIGINS = `refs/remotes/origin/${TRUNK}`;
