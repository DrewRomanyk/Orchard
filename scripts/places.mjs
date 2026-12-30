// GitHub counts a Mac among the same places as Linux. The two matrices overlap only after the build ends.
export const PLACES = 45, MACS = 5, SINGLES = 4, WHOLES = 2, EACH = 3;
export const GROUPS = 1;
export const LINUX = Math.floor((PLACES - MACS - SINGLES - WHOLES * EACH) / GROUPS);
// One each for lint, the service, plugins and small steps. Rust and Host start after the build.
const rust = Math.floor(LINUX * 0.4), host = Math.floor(LINUX / 6);
export const GROUP = { rust, host, pages: LINUX - 4 - rust - host };
