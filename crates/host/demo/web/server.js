import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { book, freePlaces } from "./src/bookings.js";
import { thisWeek } from "./src/timetable.js";

const TYPES = { html: "text/html", js: "text/javascript", css: "text/css" };
const MEMBER = "m-204";

/** Some members were quicker, so the page has something to show. */
const bookings = [["harbor-intro", 7], ["harbor-lead", 8], ["harbor-yoga", 3]]
  .flatMap(([classId, places]) => Array.from({ length: places }, (_, n) => ({ classId, member: `m-${n}` })));

const classes = () => thisWeek(new Date()).map((one) => ({
  ...one, free: freePlaces(one, bookings), isBooked: bookings.some(({ classId, member }) => classId === one.id && member === MEMBER),
}));

const answers = {
  "GET /api/classes": () => classes(),
  "POST /api/bookings": ({ classId }) => book(bookings, thisWeek(new Date()).find(({ id }) => id === classId), MEMBER),
};

createServer(async (request, response) => {
  const send = (status, type, body) => response.writeHead(status, { "content-type": `${type}; charset=utf-8` }).end(body);
  const path = new URL(request.url, "http://localhost").pathname;
  const answer = answers[`${request.method} ${path}`];
  try {
    if (answer) {
      const sent = Buffer.concat(await request.toArray()).toString();
      return send(200, "application/json", JSON.stringify(answer(sent && JSON.parse(sent))));
    }
    const file = path === "/" ? "index.html" : path.slice(1);
    if (!/^(index\.html|src\/[a-z-]+\.(js|css))$/.test(file)) return send(404, "text/plain", "There is no such page.");
    return send(200, TYPES[file.split(".").at(-1)], await readFile(new URL(file, import.meta.url)));
  } catch (error) {
    return send(422, "application/json", JSON.stringify({ message: error.message }));
  }
}).listen(process.env.PORT, "127.0.0.1");
