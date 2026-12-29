import { stripVTControlCharacters } from "node:util";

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
