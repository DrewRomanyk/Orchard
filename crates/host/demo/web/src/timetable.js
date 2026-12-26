/** Every class happens once a week. `day` is 0 on Sundays. */
export const CLASSES = [
  { id: "harbor-intro", gym: "Harbor Street", title: "First time on the wall", day: 1, at: "18:00", minutes: 90, places: 10 },
  { id: "harbor-lead", gym: "Harbor Street", title: "Lead climbing", day: 2, at: "19:00", minutes: 120, places: 8 },
  { id: "harbor-yoga", gym: "Harbor Street", title: "Yoga for climbers", day: 4, at: "07:30", minutes: 60, places: 14 },
  { id: "harbor-kids", gym: "Harbor Street", title: "Kids, 8 to 12", day: 6, at: "10:00", minutes: 90, places: 12 },
  { id: "quay-intro", gym: "North Quay", title: "First time on the wall", day: 3, at: "18:30", minutes: 90, places: 10 },
  { id: "quay-boulder", gym: "North Quay", title: "Bouldering technique", day: 5, at: "17:00", minutes: 75, places: 12 },
  { id: "mill-intro", gym: "Mill Road", title: "First time on the wall", day: 0, at: "11:00", minutes: 90, places: 10 },
  { id: "mill-strength", gym: "Mill Road", title: "Strength for climbers", day: 2, at: "18:00", minutes: 60, places: 16 },
];

/** Such as "Harbor Street", each once and in the order in which they opened. */
export const GYMS = [...new Set(CLASSES.map(({ gym }) => gym))];

/** When a class is next, counted from `now`. */
export function nextTime({ day, at }, now) {
  const [hours, minutes] = at.split(":").map(Number);
  const next = new Date(now);
  next.setHours(hours, minutes, 0, 0);
  next.setDate(next.getDate() + ((day - next.getDay() + 7) % 7));
  if (next <= now) next.setDate(next.getDate() + 7);
  return next;
}

/** All classes of the coming seven days, the next one first. */
export function thisWeek(now) {
  return CLASSES.map((one) => ({ ...one, starts: nextTime(one, now) })).sort((a, b) => a.starts - b.starts);
}
