import { cva } from "class-variance-authority";

/** The classes of a card, for whatever element it is. Only one that waits for the owner has the edge that says so. */
export const cardVariants = cva("grid grid-cols-[minmax(0,1fr)] gap-3 rounded-lg border bg-background p-4 font-sans text-base sm:px-4.5", {
  variants: { tone: { needs: "border-needs-mark", calm: "border-border" } },
  defaultVariants: { tone: "calm" },
});
