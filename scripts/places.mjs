/** The variable of the repository that says how many jobs GitHub plays at once for everybody here. */
export const VARIABLE = "PLACES";
/**
 * That number, from the words of the variable. It is no line in the code, because GitHub changes it by itself: 20 for a person, up to 60 for
 * an organization, and a new one began with 6 and got one more about every 11 minutes (2026-12-29). Without a number it is 20.
 *
 * IT ONLY SAYS HOW MANY JOBS ASK AT ONCE. Nothing that says whether something passed may read it, because everybody who may write here can set it.
 */
export const placesOf = said => /^\d{1,9}$/.test(String(said ?? "").trim()) ? Math.min(60, Math.max(6, Number(said))) : 20;

/** So many a check had at once at most on 2026-12-28, when it found all that it wanted. */
export const OF_A_CHECK = 11;
/** How many jobs the whole of `main` has at once in each of its two matrices: what one check leaves, or as few as there can be. */
export const ofAMatrix = places => Math.max(1, Math.floor((places - OF_A_CHECK) / 2));
/** How many tries of single tests may run at once, see try.mjs. */
export const triesOf = places => Math.max(1, Math.floor(places / 5));
