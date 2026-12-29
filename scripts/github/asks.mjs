// Asks GitHub as little as possible, because all agents on all computers together have 5,000 questions in an hour, and whoever merges needs some too.
//
// An answer that did not change costs none, if whoever asks says which one they know. How many are left stands in the header of each
// answer. Nobody may decide by `gh api rate_limit`: on 2026-12-29 it said 1 of 5,000 while GitHub refused everything after 5,000 of 5,000.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

/** So many questions of an hour stay for whoever merges, sets a label or reads a result. */
export const FLOOR = 500;
const HOUR = 3_600_000;

/**
 * How long until the next look, if nothing presses. `every` as long as the questions last until there are new ones, up to four times that
 * if they do not, and at the floor none before then. By `chance` not everybody comes back in the same moment.
 */
export function pauseOf(every, { left, of, reset }, now = Date.now(), chance = Math.random()) {
  if (left === undefined || reset <= now) return every;
  if (left <= FLOOR) return Math.max(every, reset - now) + Math.round(chance * 60_000);
  return Math.round(every * Math.min(4, Math.max(1, (reset - now) / HOUR / ((left - FLOOR) / (of - FLOOR)))));
}

/** What `gh api -i` printed: the status, the header and the text. */
export function readAnswer(said) {
  const [, head, body = ""] = /^(HTTP\/[^]*?)(?:\r?\n\r?\n([^]*))?$/.exec(said) ?? [undefined, ""], of = name => new RegExp(`^${name}: *(.*?)\\r?$`, "im").exec(head)?.[1], number = name => of(name) === undefined ? undefined : Number(of(name));
  const isCore = (of("x-ratelimit-resource") ?? "core") === "core";
  return { status: Number(/^HTTP\/\S+ (\d+)/.exec(head)?.[1]), tag: of("etag"), body, retryAfter: number("retry-after"),
    ...(isCore && number("x-ratelimit-remaining") !== undefined && { budget: { left: number("x-ratelimit-remaining"), of: number("x-ratelimit-limit"), reset: number("x-ratelimit-reset") * 1000 } }) };
}

/** `gh` runs GitHub's program with these words. In `folder` all scripts of this computer keep what they heard. */
export function askerOf(gh, folder) {
  const heard = new Map(), began = Date.now();
  let budget = {};
  mkdirSync(folder, { recursive: true });
  // What nobody asked for in a day is about a run that is long over.
  for (const name of readdirSync(folder)) if (began - (statSync(join(folder, name), { throwIfNoEntry: false })?.mtimeMs ?? began) > 24 * HOUR) rmSync(join(folder, name), { force: true });
  const fileOf = path => join(folder, `${createHash("sha256").update(path).digest("hex")}.json`);
  const known = (path) => {
    try {
      const its = JSON.parse(readFileSync(fileOf(path), "utf8"));
      return its.path === path ? its : undefined;
    } catch {
      return undefined;
    }
  };
  const send = (...args) => {
    let answer;
    try {
      answer = readAnswer(gh(["api", "-i", ...args]));
    } catch (error) {
      answer = readAnswer(String(error.stdout ?? ""));
      if (answer.status !== 304) throw Object.assign(error, { retryAfter: answer.retryAfter });
    } finally {
      if (answer?.budget) budget = answer.budget;
    }
    return answer;
  };
  const parsed = text => text.trim() === "" ? undefined : JSON.parse(text);
  return {
    budget: () => budget,
    /** What nobody else can answer: an order to GitHub. */
    send: (...args) => parsed(send(...args).body),
    /** With `isShared` it is enough what another script of this computer heard since this one last did. */
    get(path, { isShared = false } = {}) {
      const its = known(path);
      if (isShared && its && its.at > (heard.get(path) ?? began)) {
        heard.set(path, its.at);
        budget = its.budget ?? budget;
        return its.said;
      }
      const at = Date.now(), answer = send(path, ...(its ? ["-H", `If-None-Match: ${its.tag}`] : [])), said = answer.status === 304 ? its.said : parsed(answer.body), file = fileOf(path);
      heard.set(path, at);
      if (answer.tag ?? its?.tag) {
        // At once, because another script reads it at any moment.
        writeFileSync(`${file}.${process.pid}`, JSON.stringify({ path, at, tag: answer.tag ?? its.tag, budget, said }));
        renameSync(`${file}.${process.pid}`, file);
      }
      return said;
    },
  };
}

/**
 * Looks again and again with an asker, about each `every` milliseconds. One bad answer loses nothing, and neither does an hour in which
 * everybody together asked too much. `meanwhile` is called in every pause.
 */
export function patientOf(asker, { every, meanwhile = () => {} }) {
  /** A long pause in short ones. */
  const rest = async (time) => {
    for (let left = time; left > 0; left -= every) {
      meanwhile();
      await pause(Math.min(left, every));
    }
  };
  const isAtFloor = () => asker.budget().left <= FLOOR && asker.budget().reset > Date.now();
  const untilNext = async () => {
    const { left, reset } = asker.budget();
    if (isAtFloor()) console.log(`Only ${left} questions to GitHub are left for everybody in this hour, and those are for whoever merges. This asks again at ${new Date(reset).toTimeString().slice(0, 5)}.`);
    // By the clock, because a computer that slept can end a pause early or late.
    do await rest(pauseOf(every, asker.budget())); while (isAtFloor());
  };
  return {
    /** Until the next look. */
    untilNext,
    /** Until there are enough questions to begin something. */
    questions: async () => { if (isAtFloor()) await untilNext(); },
    /** GitHub does not always answer. `isLog` is for a log, which comes a moment after its job has ended. */
    async answered(question, isLog = false) {
      // It can take an hour until there are new questions.
      for (let tries = 4, minutes = 70; ;) {
        try {
          return question(asker);
        } catch (error) {
          const said = error.stderr ?? "", { left, reset } = asker.budget();
          if (/rate limit/i.test(said) && minutes > 0) {
            const wait = Math.max(60_000, (error.retryAfter ?? 0) * 1000, left === 0 ? reset - Date.now() : 0);
            minutes -= Math.ceil(wait / 60_000);
            await rest(wait);
            continue;
          }
          if (tries-- === 0 || /HTTP 4(0[014]|22)/.test(said) && !isLog) throw error;
          await pause(10_000);
        }
      }
    },
  };
}
