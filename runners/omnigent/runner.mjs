// Runs one Codex for Orchard, in sight of a shared Omnigent. It speaks the runner contract, format 1.
//
// Orchard builds a closed room for each run and starts Omnigent's host in it. This program only says
// what belongs in there, and talks to the shared server from outside.
import { join } from "node:path";
import { createInterface } from "node:readline";

import * as codex from "./codex.mjs";
import { hash, Lasting } from "./lasting.mjs";
import { LAUNCHER, Missing, omnigent, system } from "./programs.mjs";
import manifest from "./runner.json" with { type: "json" };
import { access, Away, place, SignedOut, who } from "./server.mjs";

const ABOUT = "A trial. It runs in a closed room with two of your sign-ins. The agent and the server can "
  + "read Codex's, also the part that renews it. The agent can also act as you in the shared Omnigent: "
  + "see your sessions there, and start programs on your computers that are connected to it. That access "
  + "lasts an hour, is renewed during a run, and can outlive it by an hour. What the agent reads goes to "
  + "OpenAI. The whole history of a run stays in Omnigent, with commands and what they print. Its admins "
  + "can read it, and whoever runs that server can start programs in the room. Omnigent goes on with a "
  + "run by itself after a lost connection.";
const NOT_YET = "This version only shows its account and its closed room. It cannot start an agent yet.";

class Runner {
  constructor() {
    this.lasting = new Lasting();
  }

  async reply(ask) {
    if (ask.call === "describe") return await this.describe();
    if (ask.call === "room") return this.room(ask);
    if (ask.call === "prepare" || ask.call === "go") return { is: "refused", why: NOT_YET };
    if (ask.call === "look") return { is: "unseen", why: NOT_YET };
    if (ask.call === "stop") return { left: "unknown", because: "other", why: NOT_YET };
    throw new Error(`Orchard never sends ${ask.call} here.`);
  }

  async describe() {
    const { why, ...account } = this.account();
    const ready = why ? { is: "no", why } : await this.ready();
    return { format: 1, name: "Omnigent", version: manifest.version, accounts: [{ ...account, ready }] };
  }

  /** Whoever is signed in, here and there, is part of the ID, so a change is a new account. */
  account() {
    const to = this.lasting.signIn(), its = tried(() => codex.signIn());
    const version = tried(() => codex.program().version).value ?? null;
    const isKnown = to.server && its.value;
    return {
      why: tried(system).why ?? tried(omnigent).why ?? tried(() => codex.program()).why ?? to.why
        ?? its.why ?? its.value.why,
      id: `omnigent-${hash(to.server ?? null, to.user ?? null, its.value?.who ?? null)}`,
      name: to.server ? `Codex in Omnigent at ${place(to.server)}` : "Codex in Omnigent",
      version, pays: isKnown ? "chatgpt_plan" : "unknown", reach: "orchard_only", about: ABOUT,
      can: {
        ownTools: "yes", cleanSetup: "yes", ownerSetup: "no", sandbox: "yes", model: "yes",
        effort: "yes", seesSent: "no", confirmStop: "yes", goesOn: "yes",
      },
      calls: ["room"],
    };
  }

  /** The server says itself who this is. */
  async ready() {
    const signIn = this.lasting.signIn();
    try {
      const user = await who(signIn.server, await access(signIn));
      if (user !== signIn.user) return { is: "no", why: "Omnigent knows Orchard's sign-in as somebody else." };
      return { is: "no", why: NOT_YET };
    } catch (error) {
      if (error instanceof SignedOut) return { is: "no", why: error.message };
      if (error instanceof Away) return { is: "unknown", why: error.message };
      throw error;
    }
  }

  /** Also if something else keeps it from starting, so that the owner can read it before. */
  room(ask) {
    if (ask.account !== this.account().id) return { is: "refused", why: "There is no such account now." };
    const { server, why } = this.lasting.signIn();
    if (why) return { is: "refused", why };
    const found = tried(() => ({ its: omnigent(), codex: codex.program().folder, auth: codex.signIn().file }));
    if (found.why) return { is: "refused", why: found.why };
    const { its, codex: folder, auth } = found.value;
    return {
      is: "room", program: LAUNCHER, args: [its.folder, join(folder, "bin"), server],
      readable: [LAUNCHER, ...its.readable, folder, auth],
      // Never auth.openai.com. Codex renews its sign-in there and could not keep the new one.
      servers: [...new Set([place(server), "chatgpt.com:443"])],
    };
  }
}

function tried(find) {
  try {
    return { value: find() };
  } catch (error) {
    if (error instanceof Missing) return { why: error.message };
    throw error;
  }
}

// One process answers one call.
const line = await new Promise((done) => createInterface({ input: process.stdin }).once("line", done));
const ask = JSON.parse(line);
const reply = await new Runner().reply(ask);
await new Promise((done) => process.stdout.write(`${JSON.stringify({ call: ask.call, ...reply })}\n`, done));
// An idle connection would keep the process.
process.exit();
