// GitHub counts a Mac among the same places as Linux. The two matrices overlap only after the build ends.
export const PLACES = 45, MACS = 5, SINGLES = 4, WHOLES = 2, EACH = 3;
export const GROUPS = 2;
export const isGroup = run => run.path === ".github/workflows/queue.yml" && run.event === "merge_group" && run.status !== "completed";
// Size one group for an empty queue. When two overlap, GitHub schedules their jobs within the same limit.
export const LINUX = PLACES - MACS - SINGLES - WHOLES * EACH;
// Leave room for lint, the service, small steps and the build. Rust and Host start after the build.
const rust = Math.floor(LINUX * 0.4), host = Math.floor(LINUX / 6);
export const GROUP = { rust, host, pages: LINUX - 4 - rust - host };
