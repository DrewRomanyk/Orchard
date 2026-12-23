import { existsSync, readFileSync } from "node:fs";

// Each item is the folder of one service.
const { items } = JSON.parse(readFileSync(0, "utf8"));
for (const { name } of items) {
  const value = existsSync(`${name}/RUNBOOK.md`) ? "pass" : "fail";
  console.log(JSON.stringify({ about: name, kind: "check_changed", value }));
}
console.log(JSON.stringify({ done: true }));
