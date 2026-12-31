// A name stays readable while a group planned by an earlier main can still be running.
import { kindOf } from "../divide.mjs";
import { GROUP } from "../places.mjs";

export function layout(division) {
  switch (division) {
    case "ordinary": return { kindOf };
    case "group": return { kindOf, counts: GROUP };
    case "pages-10": return {
      kindOf: name => name === "Contracts" ? "small" : kindOf(name),
      counts: { ...GROUP, pages: 10 },
    };
    default: throw new Error("Unknown division of the check.");
  }
}
