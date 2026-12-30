import { fileURLToPath } from "node:url";

/** The variable of the repository that says how many jobs GitHub plays at once for everybody here. */
export const VARIABLE = "PLACES";
/**
 * That number, from the words of the variable. It is no line in the code, because GitHub changes it by itself: 20 for a person, up to 60 for
 * an organization, and a new one began with 6 and got one more about every 11 minutes (2026-12-29). Without a number it is 20.
 *
 * IT ONLY SAYS HOW MANY JOBS ASK AT ONCE, and into how many parts a check goes. Nothing that says whether something passed may read it, because everybody who may write here can set it.
 */
export const placesOf = said => /^\d{1,9}$/.test(String(said ?? "").trim()) ? Math.min(60, Math.max(6, Number(said))) : 20;

/** From so many on a check in more parts ends sooner, also beside two others, see partsOf in github/parts.mjs. With fewer its parts only wait for each other. */
export const MANY = 12;
/** From so many on it goes into still more. It would end sooner with 20 too, but then hardly a try found room beside it. */
export const MOST = 40;
/** Which division of github/parts.mjs a check takes. */
export const divisionOf = places => places >= MOST ? "most" : places >= MANY ? "many" : "few";
/** So many a check can have at once: the parts into which github/parts.mjs divides its tests, the one with systemd, and three short ones. */
export const ofACheck = places => ({ few: 14, many: 18, most: 23 })[divisionOf(places)];
/** So many can one have that was planned with another number of places. */
export const WIDEST = ofACheck(MOST);
/** How many jobs the whole of `main` has at once in each of its two matrices: what is left if a check has enough to be quick, or as few as there can be. */
export const ofAMatrix = places => Math.max(1, Math.floor((places - MANY) / 2));
/** How many tries of single tests may run at once, see try.mjs. Four also where there are few places, because one only begins where no check wants them, and goes for a check that waits. */
export const triesOf = places => Math.max(4, Math.floor(places / 4));
/** The names of these places, which try.yml takes for its groups. */
export const eachOf = many => Array.from({ length: many }, (_, at) => String(at + 1));

// try.yml asks this before anything else, with the Node that the computer has. GitHub takes any word for a place, so without this there could be more tries at once.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { PLACE = "", PLACES } = process.env, most = triesOf(placesOf(PLACES));
  if (!eachOf(most).includes(PLACE)) {
    // Without the word itself, because the runner takes `##[…]` for an order in the middle of a line too.
    console.log(`There are ${most} places for tries, and what was asked for is none of them. If somebody set a lower number of places meanwhile, start it again.`);
    process.exitCode = 2;
  }
}
