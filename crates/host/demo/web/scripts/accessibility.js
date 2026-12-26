// Every field needs a name that a screen reader can say: a label around it, a label for it, or aria-label.
import { readFileSync } from "node:fs";

const page = readFileSync("index.html", "utf8");
const inLabels = [...page.matchAll(/<label[^>]*>[\s\S]*?<\/label>/g)].map(([text]) => text).join("\n");
const fields = [...page.matchAll(/<(input|select|textarea)\b[^>]*>/g)];
const nameless = fields.filter(([field]) => {
  const id = /\bid="([^"]+)"/.exec(field)?.[1];
  return !/\baria-label(ledby)?="/.test(field) && !inLabels.includes(field) && !(id && page.includes(`for="${id}"`));
});
for (const [field, kind] of nameless) console.error(`index.html: this ${kind} has no name for a screen reader: ${field}`);
if (nameless.length) console.error(`${nameless.length} of ${fields.length} fields failed.`);
else console.log(`${fields.length} fields, and each has a name.`);
process.exitCode = nameless.length ? 1 : 0;
