/**
 * How many jobs GitHub plays at once for everybody here, by the plan of whom the repository belongs to: 60 with Team, 20 with Free.
 * ALL THAT DIVIDES THESE PLACES COMES FROM THIS LINE, so another plan changes nothing else.
 */
export const PLACES = 60;

/** Into how many jobs a kind of tests is divided at most, with so many for all kinds. A check that sees another one wait takes fewer for its pages. */
const dividedFor = all => ({ all, rust: Math.ceil(all / 2), host: Math.floor(all / 5), pages: Math.ceil(all / 2), whileOthersWait: Math.floor(all * 0.3) });
/** A check of a pull request goes first everywhere. All of `main` gets fewer, because each job spends three minutes before its first test. */
export const DIVIDED_FOR = { check: dividedFor(Math.max(10, Math.floor(PLACES / 4))), main: dividedFor(10) };
/** What a check can have at once: these, and the parts of divide.mjs that nobody divides and that need no build before them, or run beside those that do. */
export const UNDIVIDED = ["service", "lint", "plugins", "small"], OF_A_CHECK = DIVIDED_FOR.check.all + UNDIVIDED.length;

/** Each commit of `main` is played by two runs, a quiet one and one under load, see main.yml and loaded.yml. Two commits have theirs at the same time. */
export const RUNS_OF_MAIN = 4;
/** How many jobs one of these runs has at once in each of its two matrices, so that all of them together leave room for a check. */
export const OF_A_MATRIX = Math.max(1, Math.floor((PLACES - OF_A_CHECK) / RUNS_OF_MAIN / 2));

/** How many tries of single tests may run at once, see try.mjs. */
export const TRIES = Math.floor(PLACES / 5);
/** What tries leave free for a check that comes. With few places that would leave nothing for a try beside a check, so there it makes room once somebody waits. */
export const KEPT_FREE = Math.max(0, Math.min(OF_A_CHECK, PLACES - 2 * OF_A_CHECK));
