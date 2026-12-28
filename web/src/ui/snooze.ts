// When a snoozed thread comes back. The Host only gets the moment, so what "tomorrow" is follows the clock of this device.

export interface Later { name: string; at: Date }

/** The hour at which a day begins. */
export const MORNING = 9;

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

/** The Host takes a moment from now until 366 days on. A day less leaves room for the hour of summer time, so every time of the last day is one. */
export const lastDay = (now: Date): Date => new Date(now.getFullYear(), now.getMonth(), now.getDate() + 364);

/** The times of a day to choose from, in minutes after midnight. */
export const TIMES = Array.from({ length: 48 }, (_, i) => i * 30);

/** That time on that day, by the clock of this device. */
export const timeOn = (day: Date, minutes: number): Date => new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minutes / 60), minutes % 60);
