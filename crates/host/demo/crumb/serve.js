import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

const pages = {
  "/": ["index.html", "text/html"],
  "/src/bread.js": ["src/bread.js", "text/javascript"],
};
createServer(async ({ url }, answer) => {
  const [file, type] = pages[url] ?? [];
  if (!file) return answer.writeHead(404).end();
  answer.writeHead(200, { "content-type": `${type}; charset=utf-8` }).end(await readFile(new URL(file, import.meta.url)));
}).listen(process.env.PORT, "127.0.0.1");
