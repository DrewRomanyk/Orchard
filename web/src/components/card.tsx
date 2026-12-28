import { cva } from "class-variance-authority";

/**
 * For a card whose parts decide themselves whether they say anything. It goes away while nothing in it can be seen: headings
 * and boxes alone are nothing, however deep. One with the focus stays in the page, or the owner's next key would go nowhere.
 */
export const goesIfEmpty = "not-has-[:not(h2,div,section,:empty)]:not-focus-within:hidden not-has-[:not(h2,div,section,:empty)]:absolute not-has-[:not(h2,div,section,:empty)]:border-0";

/** The classes of a card, for whatever element it is. Only one that waits for the owner has the edge that says so. */
export const cardVariants = cva("grid grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border bg-background p-4 font-sans text-base sm:px-4.5", {
  variants: { tone: { needs: "border-needs", calm: "border-border" } },
  defaultVariants: { tone: "calm" },
});
