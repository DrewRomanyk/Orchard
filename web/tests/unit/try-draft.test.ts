// Guards tap: what the owner takes over is what was shown
import assert from "node:assert/strict";
import test from "node:test";
import { cannotWork, howOf, missing, trimmed, typedOf } from "../../src/screens/tryDraft.ts";
import { splitCommand } from "../../src/ui/words.ts";

/** What people type, and what the page says about it. Without words it can be saved. */
const TYPED: [line: string, says: RegExp | undefined][] = [
  ["sh -c 'npm ci && exec node_modules/.bin/vite --host 127.0.0.1 --port $PORT'", undefined],
  [`sh -c "vite --port \${PORT}"`, undefined],
  ["npm start", undefined],
  ["node server.js", undefined],
  ["npm exec -c 'vite --port $PORT'", undefined],
  ["ksh -c 'vite --port $PORT'", undefined],
  ["mise exec -- sh -c 'vite --port $PORT'", undefined],
  ["sh -c serve:$PORT", undefined],
  ["serve --title 'A & B'", undefined],
  ["serve /?a=1&b=2", undefined],
  ["NODE_ENV=test npm start", undefined],
  ["env NODE_ENV=test node server.js", undefined],
  ["serve PORT=3000", undefined],
  ["serve $PORTS", undefined],
  ["vite --port $PORT", /^Only a shell puts the port in place of \$PORT\. Write sh -c/],
  ["vite --port=${PORT}", /^Only a shell puts the port/],
  ["$PORT", /^Only a shell puts the port/],
  ["bash serve.sh $PORT", /^Only a shell puts the port/],
  ["PORT=3000 npm start", /^Orchard chooses the port\. Leave PORT= out\.$/],
  ["PORT=$PORT npm start", /^Orchard chooses the port\./],
  ["A=1 PORT=3000 npm start", /^Orchard chooses the port\./],
  ["env PORT=3000 npm start", /^Orchard chooses the port\./],
  ["npm ci && npm start", /^Only a shell knows && as a sign\. Write sh -c/],
  ["cd web && npm start", /^Only a shell knows && /],
  ["sh -c 'npm ci' && npm start", /^Only a shell knows && /],
  ["npm ci || true", /^Only a shell knows \|\| /],
  ["npm start | cat", /^Only a shell knows \| /],
  ["npm ci ; npm start", /^Only a shell knows ; /],
  ["npm ci; npm start", /^Only a shell knows ; /],
  ["npm start &", /^With & at its end, the command does not stay in the foreground\./],
  ["npm start&", /^With & at its end/],
  ["sh -c 'vite --port $PORT &'", /^With & at its end/],
];

test("a command that cannot work is not saved without a word", () => {
  for (const [line, says] of TYPED) {
    const said = cannotWork(splitCommand(line));
    if (says) assert.match(said ?? "", says, line);
    else assert.equal(said, undefined, line);
    assert.equal(missing({ line, opens: "/", note: "" }, false), says && "First change the command, above.", line);
  }
});

test("what is typed becomes what is sent, and what is saved looks like it", () => {
  const how = { command: ["sh", "-c", "vite --port $PORT"], opens: "/needs", note: "Sample data." };
  assert.deepEqual(howOf(typedOf(how)), how);
  assert.deepEqual(howOf(trimmed({ line: `  sh  -c "vite --port $PORT" `, opens: " /needs ", note: " Sample data. " })), how);
  assert.deepEqual(howOf(trimmed({ line: "npm start", opens: "/", note: "  " })), { command: ["npm", "start"], opens: "/" });
  assert.deepEqual(typedOf(undefined), { line: "", opens: "/", note: "" });
  assert.equal(missing(typedOf(undefined), false), "Enter the command first.");
  assert.equal(missing(typedOf(undefined), true), "Enter the command, or remove it below.");
  assert.equal(missing({ line: "npm ''", opens: "/", note: "" }, false), "No argument can be empty.");
});
