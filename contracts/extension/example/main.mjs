import { readFileSync } from "node:fs";

const { items } = JSON.parse(readFileSync(0, "utf8"));
const say = (line) => console.log(JSON.stringify(line));

for (const { name } of items) {
  const words = readFileSync(name, "utf8").split(/\s+/).filter(Boolean).length;
  say({ about: name, kind: "word_count", value: String(words) });
}
say({ done: true });
