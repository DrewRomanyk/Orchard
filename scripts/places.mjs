/**
 * How many jobs GitHub plays at once for everybody here. 20 was so for the repository of a person. The organization that it
 * belongs to since 2026-12-29 gets 6, Linux and Mac together, and nobody can say yet for how long.
 * WHAT THE WHOLE OF `main` AND THE TRIES TAKE OF THEM COMES FROM THIS LINE, so another number changes nothing else.
 */
export const PLACES = 6;

/** So many a check had at once at most on 2026-12-28, when it found all that it wanted. */
export const OF_A_CHECK = 11;
/** How many jobs the whole of `main` has at once in each of its two matrices: what one check leaves, or as few as there can be. */
export const OF_A_MATRIX = Math.max(1, Math.floor((PLACES - OF_A_CHECK) / 2));
/** How many tries of single tests may run at once, see try.mjs. */
export const TRIES = Math.max(1, Math.floor(PLACES / 5));
