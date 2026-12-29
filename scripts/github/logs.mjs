import { stripVTControlCharacters } from "node:util";
import { TEST } from "../what-ran.mjs";

/** Without what could steer the terminal of whoever reads it. */
export const plain = text => stripVTControlCharacters(text).replaceAll(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, "");

/**
 * The log of a job, as plain text. `ask` runs `gh` with these words.
 *
 * Somewhere from 2.97 to 2.100 `gh` began to refuse a text with colours, and most of our logs have some. Only since then does it know the
 * switch for it, and an older one stops at a word that it does not know. So it gets the switch only once it asks for it by its name.
 */
export function logOf(ask, job) {
  const words = ["api", `repos/{owner}/{repo}/actions/jobs/${job}/logs`], more = "--allow-escape-sequences";
  let log;
  try {
    log = ask(words);
  } catch (error) {
    if (!String(error.stderr).includes(more)) throw error;
    log = ask([...words, more]);
  }
  return plain(log);
}

/** The lines that a whole run of `main` at this commit left for its tests, see `testsIn` in what-ran.mjs, or nothing if nobody can read them. Whoever writes a status can name any run in it, also one of another commit. */
export function testsOf(gh, status, commit) {
  try {
    const id = /\/actions\/runs\/(\d+)$/.exec(status.target_url)[1];
    const all = JSON.parse(gh("api", `repos/{owner}/{repo}/actions/runs/${id}/jobs?filter=all&per_page=100`)).jobs.filter(one => ["Check", "Result"].includes(one.name) && one.head_sha === commit);
    // A run that was started again keeps its address. The job that wrote this status ran at that time, and another one says something else.
    const wrote = Date.parse(status.created_at), jobs = all.length === 1 ? all : all.filter(one => Date.parse(one.started_at) <= wrote && !(Date.parse(one.completed_at) < wrote));
    if (jobs.length !== 1) return undefined;
    const [job] = jobs;
    const tests = logOf(words => gh(...words), job.id).split("\n").flatMap(line => /^\S+ (.*?)\r?$/.exec(line)?.[1].startsWith(TEST) ? [line.trimEnd().slice(line.indexOf(TEST) + TEST.length)] : []);
    return tests.length > 0 ? tests : undefined;
  } catch {
    return undefined;
  }
}
