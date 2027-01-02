import { share, secondsOfRust } from "../../scripts/divide.mjs";

export function rustCopies(all, times, part, isDemo, secondsOf = one => secondsOfRust(one.is)) {
  const copies = all.flatMap(test => Array.from({ length: times }, (_, copy) => ({ ...test, copy })));
  return share(copies, part, { keyOf: one => one.key + "#" + one.copy, alone: isDemo, secondsOf });
}

// #756 changed one Host test on two projects. Keep each project intact within each pair of plays.
export function hostCopies(all, times, part) {
  if (part.of !== 5 || times !== 10 || all.length !== 2 ||
      new Set(all.map(i => i.test.project)).size !== 2 ||
      !all.every(i => i.test.file === "web/tests/host/requests.spec.ts" && i.test.line === 125))
    throw new Error("Host repeat inventory changed");
  return times / part.of;
}
