// Asks GitHub as little as possible, because all agents on all computers together have 5,000 questions in an hour, and whoever merges needs some too.
//
// An answer that did not change costs none, if whoever asks says which one they know. How many are left stands in the header of each
// answer. Nobody may decide by `gh api rate_limit`: on 2026-12-29 it said 1 of 5,000 while GitHub refused everything after 5,000 of 5,000.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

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
  const [, head, body = ""] = /^(HTTP\/[^]*?)(?:\r?\n\r?\n([^]*))?$/.exec(said) ?? [undefined, ""], of = name => new RegExp(`^${name}: *(.*?)\\r?$`, "im").exec(head)?.[1], number = name => /^\d+$/.test(of(name) ?? "") ? Number(of(name)) : undefined;
  const isCore = (of("x-ratelimit-resource") ?? "core") === "core", budget = { left: number("x-ratelimit-remaining"), of: number("x-ratelimit-limit"), reset: number("x-ratelimit-reset") * 1000 };
  return { status: Number(/^HTTP\/\S+ (\d+)/.exec(head)?.[1]), tag: of("etag"), body, at: Date.parse(of("date")), retryAfter: number("retry-after"),
    ...(isCore && Object.values(budget).every(Number.isFinite) && { budget }) };
}

/** `gh` runs GitHub's program with these words. In `folder` all scripts of this computer keep what they heard, by the repository that `whose` names. */
export function askerOf(gh, folder, whose = "") {
  const heard = new Map(), began = Date.now();
  let budget = {};
  mkdirSync(folder, { recursive: true });
  // What nobody asked for in a day is about a run that is long over.
  for (const name of readdirSync(folder)) if (began - (statSync(join(folder, name), { throwIfNoEntry: false })?.mtimeMs ?? began) > 24 * HOUR) rmSync(join(folder, name), { force: true });
  const fileOf = path => join(folder, `${createHash("sha256").update(`${whose} ${path}`).digest("hex")}.json`);
  const known = (path) => {
    try {
      const its = JSON.parse(readFileSync(fileOf(path), "utf8"));
      return its.path === path && its.whose === whose ? its : undefined;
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
      // How long that hour still lasts goes by GitHub's own clock, because the one of this computer can be wrong.
      const now = Date.now();
      if (answer?.budget) budget = { ...answer.budget, reset: now + Math.min(HOUR, answer.budget.reset - (answer.at || now)) };
    }
    return answer;
  };
  const parsed = text => text.trim() === "" ? undefined : JSON.parse(text);
  return {
    budget: () => budget,
    /** What nobody else can answer: an order to GitHub. */
    send: (...args) => parsed(send(...args).body),
    /**
     * With `maxAge` it is enough what another script of this computer asked in the last so many milliseconds, if this one has not heard that yet.
     * That is for looking on. Whoever starts, stops or ends something by an answer asks GitHub anew.
     */
    get(path, { maxAge = 0 } = {}) {
      const its = known(path), age = Date.now() - its?.at;
      if (age >= 0 && age < maxAge && its.at > (heard.get(path) ?? 0)) {
        heard.set(path, its.at);
        budget = its.budget ?? budget;
        return its.said;
      }
      const at = Date.now(), answer = send(path, ...(its?.tag ? ["-H", `If-None-Match: ${its.tag}`] : [])), { said, tag } = answer.status === 304 ? its : { said: parsed(answer.body), tag: answer.tag }, file = fileOf(path);
      heard.set(path, at);
      // At once, because another script reads it at any moment.
      writeFileSync(`${file}.${process.pid}`, JSON.stringify({ path, whose, at, tag, budget, said }));
      renameSync(`${file}.${process.pid}`, file);
      return said;
    },
  };
}

/**
 * Looks again and again with an asker, about each `every` milliseconds. One bad answer loses nothing, and neither does an hour in which
 * everybody together asked too much. `meanwhile` is called in every pause.
 */
export function patientOf(asker, { every, meanwhile = () => {}, pause = ms => setTimeout(ms) }) {
  /** A long pause in short ones. */
  const rest = async (time) => {
    for (let left = time; left > 0; left -= every) {
      meanwhile();
      await pause(Math.min(left, every));
    }
  };
  let restedFor;
  const budget = () => asker.budget() === restedFor ? {} : asker.budget();
  const isAtFloor = () => budget().left <= FLOOR && budget().reset > Date.now();
  const untilNext = async () => {
    const { left, reset } = budget();
    if (isAtFloor()) console.log(`Only ${left} questions to GitHub are left for everybody in this hour, and those are for whoever merges. This asks again at ${new Date(reset).toTimeString().slice(0, 5)}.`);
    // By the clock, because a computer that slept can end a pause late. After an hour there are new ones for certain, also if somebody set the clock back.
    let rested = 0;
    do {
      const time = Math.min(HOUR + 60_000 - rested, pauseOf(every, budget()));
      await rest(time);
      rested += time;
    } while (isAtFloor() && rested < HOUR);
    if (rested >= HOUR) restedFor = asker.budget();
  };
  return {
    /** Until the next look. */
    untilNext,
    /** Until there are enough questions to begin something. */
    questions: async () => { if (isAtFloor()) await untilNext(); },
    /**
     * GitHub does not always answer, and then this asks the whole `question` again after a while. So all that somebody decides by has to be
     * in one, and what they begin with it too, because a pause can last an hour, and until then all of it can have changed. `isLog` is for a log, which comes a moment after its job has ended.
     */
    async answered(question, isLog = false) {
      // It can take an hour until there are new questions.
      for (let tries = 4, patience = HOUR + 600_000; ;) {
        try {
          return await question(asker);
        } catch (error) {
          const said = error.stderr ?? "", { left, reset } = asker.budget();
          // One inside of this one has asked often enough.
          if (error.isOver) throw error;
          if (/rate limit|HTTP 429/i.test(said) && patience > 0) {
            const wait = Math.min(HOUR, Math.max(60_000, (error.retryAfter ?? 0) * 1000, left === 0 ? reset - Date.now() : 0));
            console.log(`GitHub takes no more questions for now. This asks again at ${new Date(Date.now() + wait).toTimeString().slice(0, 5)}.`);
            patience -= wait;
            await rest(wait);
            continue;
          }
          if (tries-- === 0 || /HTTP 4(0[014]|22)/.test(said) && !isLog) throw Object.assign(error, { isOver: true });
          await pause(10_000);
        }
      }
    },
  };
}
