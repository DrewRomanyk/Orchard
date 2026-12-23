import { readFileSync } from "node:fs";

// desk.json stands for the incident desk. A real connector asks its tool with the token instead.
const desk = JSON.parse(readFileSync(new URL("desk.json", import.meta.url), "utf8"));
const { token, items } = JSON.parse(readFileSync(0, "utf8"));
const say = (line) => console.log(JSON.stringify(line));

if (!token) {
  console.error("The incident desk needs a token.");
  process.exit(1);
}
for (const { name, link } of items) {
  const { secret, ...found } = desk[link.split("/").at(-1)] ?? { gone: true };
  say({ about: name, ...(secret ? { unknown: "You may not open this incident." } : found) });
}
say({ done: true });
