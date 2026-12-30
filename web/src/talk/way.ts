import type { Cannot } from "../api/types.ts";

/** What happens with the owner's words while an agent works. */
export type Way = "queue" | keyof Cannot;

/**
 * What the button does without another choice. Where that cannot be done the words wait: nobody stops an agent because
 * something else did not work.
 */
export const usualWay = (sends: Way, can: (way: Way) => boolean): Way => (can(sends) ? sends : "queue");

/** What the longer key does. */
export const otherWay = (sends: Way): Way => (sends === "steer" ? "interrupt" : "steer");
