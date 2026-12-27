// When a snoozed thread comes back. The Host only gets the moment, so what "tomorrow" is follows the clock of this device.

export interface Later { name: string; at: Date }

const MORNING = 9;

/** The usual times, the next one first. */
export function laterFrom(now: Date): Later[] {
  const day = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, MORNING);
  // Three hours on, at the next full hour. In the evening that would be tomorrow.
  const soon = new Date(now);
  soon.setMinutes(now.getMinutes() + 3 * 60 + 59, 0, 0);
  soon.setMinutes(0);
  // The next Monday that is not tomorrow.
  const monday = day(((8 - now.getDay()) % 7) + (now.getDay() === 0 ? 7 : 0) || 7);
  return [
    ...(soon.toDateString() === now.toDateString() ? [{ name: "Later today", at: soon }] : []),
    { name: "Tomorrow morning", at: day(1) },
    { name: "Next week", at: monday },
  ];
}

/** What stands in a field for a day and a time, which knows no time zone. */
export const typedAs = (at: Date): string => new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** The Host takes a moment from now until a year on. */
const DAYS = 366;

/** Why this cannot be the time, or the moment that it means. */
export function chosenTime(typed: string, now: Date): Date | string {
  const at = new Date(typed);
  if (Number.isNaN(at.getTime())) return "Choose a day and a time.";
  if (at <= now) return "This time is over already.";
  return at.getTime() > now.getTime() + DAYS * 24 * 60 * 60 * 1000 ? "That is more than a year from now." : at;
}
