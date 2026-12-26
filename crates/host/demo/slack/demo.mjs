// Stands before the kind's own program in the demo. The Slack that it asks is the small one of the kind's tests, in this
// same program, with one conversation of Ridgeline. What the owner does there stays in a file of the demo.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { Slack, TOKEN } from "./stand-in.mjs";

// Not beside this one: a new file of a kind would ask for the owner's yes again.
const file = new URL("../../slack.json", import.meta.url);
/** When the first message was written, which is a part of its link. The demo chose it when it began. */
const ROOT = readFileSync(new URL("../../slack-began", import.meta.url), "utf8").trim();
const PEOPLE = { U0KIM: "You", U0ANA: "Mira Sand", U0BO: "Jo Brandt" };

const slack = new Slack({ team: "T0RIDGE", host: "ridgeline.slack.com", root: ROOT, person: true });
for (const [id, name] of Object.entries(PEOPLE)) Object.assign(slack.people[id], { real_name: name, profile: { real_name: name, display_name: name } });
Object.assign(slack.channel, { id: "C0BOOKING", name: "booking" });
const stamp = (minutes = 0) => `${Math.floor(Date.now() / 1000) - minutes * 60}.${String(slack.messages.length).padStart(6, "0")}`;

function begin() {
  slack.messages[0] = { type: "message", user: "U0BO", text: "Nine places stayed empty this week, and four people told me that they simply forgot. Can the app remind them?", ts: ROOT };
  const say = (user, text, minutes) => Object.assign(slack.write(user, text, { parent_user_id: "U0BO" }), { ts: stamp(minutes) });
  say("U0ANA", "The evening before would do. In the morning it is too late to give the place to somebody else.", 190);
  say("U0KIM", "I make a task of it. One message, and it says how to cancel.", 170);
  say("U0BO", "And please not after eight. Some of them have small children.", 25);
}

const now = () => JSON.stringify(slack.messages);
let before;
try {
  before = readFileSync(file, "utf8");
  slack.messages = JSON.parse(before);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  begin();
}
const write = slack.write.bind(slack);
slack.write = (...said) => Object.assign(write(...said), { ts: stamp() });
slack["chat.getPermalink"] = ({ message_ts: ts }) => ({ ok: true, channel: slack.channel.id, permalink: `https://${slack.host}/archives/${slack.channel.id}/p${ts.replace(".", "")}` });
const at = await slack.listen();
slack.server.unref();
process.env.ORCHARD_OUTSIDE = at;
process.env.ORCHARD_TOKEN = TOKEN;
process.on("exit", () => {
  if (now() === before) return;
  const next = new URL(`${file}.${process.pid}`);
  writeFileSync(next, now());
  renameSync(next, file);
});
await import("./main.mjs");
