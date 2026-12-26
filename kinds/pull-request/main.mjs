// One question on standard input, one JSON line for each answer, and `done` at the end.
import { readFileSync } from "node:fs";
import { act, didIt, propose } from "./act.mjs";
import { create } from "./create.mjs";
import { graphql, signedIn, signIn } from "./github.mjs";
import { look } from "./look.mjs";

// Half of a character, such as from a text that was cut, is no JSON for others.
const say = (line) => process.stdout.write(JSON.stringify(line, (_, value) => (typeof value === "string" ? value.toWellFormed() : value)) + "\n");
const asked = JSON.parse(readFileSync(0, "utf8"));

async function find(text) {
  const [, name, owner, repository, number] = text.match(/^(?:https:\/\/)?([a-z0-9][a-z0-9.-]*)\/([^/\s]+)\/([^/\s]+)\/pull\/(\d{1,9})(?:[/?#]|$)/i) ?? [];
  if (!name) return { not_mine: "This is no link to a pull request." };
  const host = name.toLowerCase();
  if (!signedIn(host)) return { not_mine: signIn(host) };
  try {
    const found = await graphql(
      host,
      "query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { id title url } } }",
      { owner, name: repository, number: Number(number) },
    );
    const { id, title, url } = found.repository.pullRequest ?? {};
    if (!id) return { failed: "The repository has no such pull request." };
    // GitHub's own link has the names of now, and the text can have those from before a renaming.
    const [, ownerNow, nameNow] = new URL(url).pathname.split("/");
    return { found: { id: `${host}/${id}`, title, link: url, place: `${host}/${ownerNow}/${nameNow}` } };
  } catch (error) {
    return { failed: error.message };
  }
}

const place = ({ id }) => [id.slice(0, id.indexOf("/")), id.slice(id.indexOf("/") + 1)];

switch (asked.question) {
  case "find":
    say(await find(asked.text));
    break;
  case "look":
    // One after the other, as GitHub wants it.
    for (const artifact of asked.artifacts) {
      // Orchard takes 4 MiB for all of them together.
      try {
        say({ id: artifact.id, reading: await look(...place(artifact), 4_000_000 / asked.artifacts.length, artifact.follow) });
      } catch (error) {
        // Never `gone`: to GitHub a deleted repository and one that this account may not see are the same.
        const { message, notBefore } = error;
        say({ id: artifact.id, unknown: message, ...(notBefore && { notBefore }) });
      }
    }
    break;
  case "act":
    say(await act(...place(asked.artifact), asked));
    break;
  case "did_it":
    say(await didIt(...place(asked.artifact), asked));
    break;
  case "create":
    say(await create(asked));
    break;
  case "moment":
    say({ proposals: await propose(...place(asked.artifact), asked) });
    break;
}
say({ done: true });
