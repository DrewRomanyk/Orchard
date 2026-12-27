/** In cents. */
export const DAY_PASS = { adult: 1900, child: 1200 };

export function dayPassPrice(adults, children) {
  return adults * DAY_PASS.adult + children * DAY_PASS.child;
}
