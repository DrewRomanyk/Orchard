// GitHub counts a Mac among the same places as Linux. The two matrices overlap only after the build ends.
export const PLACES = 56, MACS = 5, SINGLES = 16, WHOLES = 2;
export const ALONE = 4, BEHIND = 6, EACH = ALONE + BEHIND;
export const slots = count => Array.from({ length: count }, (_, i) => String(i + 1));
// Peak of a quick check on 2026-12-28.
export const OF_A_CHECK = 11;
export const GROUPS = 2;
export const isGroup = run => run.path === ".github/workflows/queue.yml" && run.event === "merge_group" && run.status !== "completed";
// Size one group for an empty queue. When two overlap, GitHub schedules their jobs within the same limit.
export const LINUX = 30;
// One each for lint, the service, plugins and small steps. Rust and Host start after the build.
const rust = Math.floor(LINUX * 0.4), host = Math.floor(LINUX / 6);
export const GROUP = { rust, host, pages: LINUX - 4 - rust - host };
