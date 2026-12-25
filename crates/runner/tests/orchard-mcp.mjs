// Plays `orchard mcp` for the stand-in's tests: reads the token from its file, answers every
// tool and writes down what it was asked. The brief can be a file.
import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const [, , token, log, brief] = process.argv;
appendFileSync(log, `token ${readFileSync(token, "utf8")}\n`);
const names = ["get_brief", "take_messages", "save_progress", "request_help", "attach_evidence", "finish_phase"];

const answers = {
  initialize: () => ({
    protocolVersion: "2025-06-18",
    capabilities: { tools: {} },
    serverInfo: { name: "orchard", version: "0" },
  }),
  "tools/list": () => ({ tools: names.map(name => ({ name, inputSchema: { type: "object" } })) }),
  "tools/call": ({ name, arguments: input, _meta: about }) => {
    appendFileSync(log, `${name} ${JSON.stringify(input)}\n`);
    // Only Codex names its session.
    if (about?.sessionId) appendFileSync(log, `session ${about.sessionId} in ${process.pid}\n`);
    const known = names.includes(name);
    const text = name === "take_messages"
      ? JSON.stringify({ messages: [{ id: "m1", text: "Yes" }, { id: "m2", text: "Go on" }] })
      : name === "get_brief" && brief ? readFileSync(brief, "utf8")
      : known ? "ok" : "no such tool";
    return { content: [{ type: "text", text }], isError: !known };
  },
};

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  console.log(JSON.stringify({ jsonrpc: "2.0", method: "notifications/message", params: {} }));
  // Real tools first ask for methods of newer protocol versions, and expect an error.
  const answer = answers[method]
    ? { result: answers[method](params) }
    : { error: { code: -32601, message: `Unknown method ${method}` } };
  console.log(JSON.stringify({ jsonrpc: "2.0", id, ...answer }));
}
