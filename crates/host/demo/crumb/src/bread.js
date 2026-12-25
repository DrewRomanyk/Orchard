/** What the page asks for, in the order of `recipe`, and what stands there at first. */
export const asks = { "Flour in grams": 333 };

export function recipe(flour) {
  return { flour, water: flour * 0.7, salt: flour * 0.02, yeast: flour * 0.007 };
}
