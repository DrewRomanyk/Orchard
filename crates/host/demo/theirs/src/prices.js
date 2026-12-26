/** Beside each class, for people who are no members. */
export function price(cents) {
  return `€${Math.round(cents / 100)}`;
}
