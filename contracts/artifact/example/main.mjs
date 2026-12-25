// One question on standard input, one JSON line for each answer, and `done` at the end.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";

const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
const asked = JSON.parse(readFileSync(0, "utf8"));

/** The version is what the file says without the parts that people write and that a test writes. The order of its fields does not count. */
function read(path) {
  const all = JSON.parse(readFileSync(path, "utf8"));
  const { remarks = [], test, last, ...own } = all;
  const version = createHash("sha256").update(JSON.stringify(Object.entries(own).sort())).digest("hex").slice(0, 12);
  return { all, own, remarks, test, last, version };
}

function look(id) {
  let file;
  try {
    file = read(id);
  } catch (error) {
    // A file that is gone says so for sure. One that nobody can read is only unknown.
    if (error.code === "ENOENT") return { id, gone: "The file is not there any more." };
    return { id, unknown: "The file cannot be read as JSON." };
  }
  const { own, test, remarks, version } = file;
  return {
    id,
    reading: {
      title: own.title,
      version,
      fields: { state: own.on ? "on" : "off", percent: own.percent, owner: own.owner ?? null, test: test?.about === version ? test.says : null },
      entries: remarks.map(({ id, by, text, about }) => ({ id, type: "remark", by, text, ...(about && { about }) })),
      data: { history: own.history ?? [] },
    },
  };
}

function act({ artifact, input, operation }) {
  const file = read(artifact.id);
  if (file.last === operation) return { did: { says: "It was changed before.", version: file.version } };
  if (file.version !== artifact.version) return { refused: "The switch was changed since." };
  const next = `${artifact.id}.${operation}`;
  writeFileSync(next, JSON.stringify({ ...file.all, percent: input.percent, last: operation }, null, 2) + "\n");
  renameSync(next, artifact.id);
  return { did: { says: `${input.percent} % of the people get it now.`, version: read(artifact.id).version } };
}

switch (asked.question) {
  case "find": {
    if (!asked.text.endsWith(".switch.json")) say({ not_mine: "The name of a switch ends with .switch.json." });
    else {
      try {
        const id = realpathSync(asked.text);
        say({ found: { id, title: read(id).own.title } });
      } catch {
        say({ failed: "There is no such file, or it is no JSON." });
      }
    }
    break;
  }
  case "look":
    for (const { id } of asked.artifacts) say(look(id));
    break;
  case "act":
    say(act(asked));
    break;
  case "did_it": {
    const { last, version } = read(asked.artifact.id);
    if (last === asked.operation) say({ did: { says: "The file has this change.", version } });
    else if (version === asked.artifact.version) say({ did_not: "The file is as it was before." });
    else say({ unsure: "Somebody changed the file since." });
    break;
  }
  case "moment":
    say({ proposals: [{ action: "set_percent", input: { percent: 10 }, why: "The work is accepted, so a few people can get it." }] });
    break;
}
say({ done: true });
