// Every exported function has to be in the README.
import { readFileSync, readdirSync } from "node:fs";

const readme = readFileSync("README.md", "utf8");
const missing = readdirSync("src").flatMap((file) => {
  const names = readFileSync(`src/${file}`, "utf8").matchAll(/export function (\w+)/g);
  return [...names].map(([, name]) => name).filter((name) => !readme.includes(`\`${name}(`));
});
for (const name of missing) console.error(`README.md does not mention ${name}.`);
process.exitCode = missing.length > 0 ? 1 : 0;
