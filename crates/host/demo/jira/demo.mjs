// Stands before the kind's own program in the demo. The Jira that it asks is the small one of the kind's tests, in this
// same program, with one ticket of Ridgeline. What the owner does there stays in a file of the demo.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { Jira } from "./stand-in.mjs";

// Not beside this one: a new file of a kind would ask for the owner's yes again.
const file = new URL("../../jira.json", import.meta.url);
const HOST = "ridgeline.atlassian.net";
const [WHO, TOKEN] = ["you@ridgeline.example", "nobody-checks-this"];

function ridgeline() {
  const jira = new Jira({ base: HOST, says: `Basic ${Buffer.from(`${WHO}:${TOKEN}`).toString("base64")}` });
  for (const [id, name] of Object.entries({ kim: "You", ana: "Mira Sand", bo: "Jo Brandt", bo2: "Sam Ortiz", kimb: "Noor Haddad" })) jira.people[id].displayName = name;
  jira.states = { 1: ["To do", "to_do"], 2: ["In progress", "in_progress"], 3: ["In review", "in_progress"], 4: ["Done", "done"], 5: ["Will not do", "done"] };
  jira.steps = { 1: [["11", "Start", 2]], 2: [["21", "Ask for a review", 3], ["22", "Put back", 1]], 3: [["31", "Finish", 4], ["32", "Work on it again", 2]], 4: [["41", "Open again", 1]], 5: [] };
  const { ticket, people } = jira;
  Object.assign(ticket, { id: "10142", key: "WEB-142" });
  Object.assign(ticket.fields, {
    summary: "Members call the desk to move a booking", project: { id: "10000", key: "WEB", name: "Web" }, status: jira.state(1), reporter: people.ana, creator: people.ana,
    description: jira.words("About six calls a day at Harbor Street alone. Most people want the same class on another day, often in another gym."),
    priority: { id: "2", name: "High" }, created: ago(9 * 24 * 60), updated: ago(9 * 24 * 60),
  });
  const at = (minutes, does) => {
    jira.time = () => ago(minutes);
    does();
  };
  at(8 * 24 * 60, () => jira.write("bo", "I counted last week: 41 calls, and 29 of them were about moving."));
  at(2 * 24 * 60, () => jira.change("ana", "assignee", "assignee", people.kim, null, "You"));
  at(26 * 60, () => jira.move("kim", 2));
  at(3 * 60, () => jira.write("ana", "Please do not let anybody lose their place while they look for another day. That happened to me on the phone."));
  return jira;
}
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString().replace("Z", "+0000");

const jira = ridgeline();
const now = () => JSON.stringify(jira.ticket);
let before;
try {
  before = readFileSync(file, "utf8");
  jira.ticket = JSON.parse(before);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
jira.time = () => ago(0);
const at = await jira.listen();
jira.server.unref();
process.env.ORCHARD_OUTSIDE = at;
process.env.ORCHARD_TOKEN = `${TOKEN},${HOST},${WHO}`;
process.on("exit", () => {
  if (now() === before) return;
  const next = new URL(`${file}.${process.pid}`);
  writeFileSync(next, now());
  renameSync(next, file);
});
await import("./main.mjs");
