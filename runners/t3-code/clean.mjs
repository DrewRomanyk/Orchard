// What T3 Code and its agents say is foreign. Here it is checked and shortened, and nowhere else.
const BLANK = "\\u0000-\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f"
  + "\\u3000\\ufeff";
const NOT_BLANK = new RegExp(`[^${BLANK}]`), EDGES = new RegExp(`^[${BLANK}]+|[${BLANK}]+$`, "g");
export const LONGEST = 4000;

/** Whole characters, never half of one. */
export const letters = (text) => (typeof text === "string" ? [...text.toWellFormed()] : []);

export const isBlank = (text) => !NOT_BLANK.test(text);

/** At most so many characters, and null if nothing can be seen. */
export function cut(text, most = LONGEST) {
  const short = letters(text).slice(0, most).join("");
  return isBlank(short) ? null : short;
}

/** A name in one line, as the contract wants it, or null. */
export function label(text, most = 200) {
  const line = letters(text).slice(0, 4 * most).join("").replace(/[\u0000-\u001f]+/g, " ");
  const short = letters(line.replace(EDGES, "")).slice(0, most).join("").replace(EDGES, "");
  return short || null;
}

// The shape of each answer that the plugin relies on. More fields are fine.
const text = (value) => typeof value === "string";
const flag = (value) => typeof value === "boolean";
const count = (value) => Number.isSafeInteger(value) && value >= 0;
// An ID goes on as it is or not at all. A shorter one would name something else.
const id = (value) => text(value) && label(value) === value;
const any = () => true;
const maybe = (fits) => (value) => value === undefined || value === null || fits(value);
const list = (fits) => (value) => Array.isArray(value) && value.every(fits);
const shape = (fields) => (value) => value !== null && typeof value === "object"
  && Object.entries(fields).every(([name, fits]) => fits(value[name]));

// Without this field nobody knows if there is another page.
const nextCursor = (value) => value === null || count(value);
// Whether something still works hangs on these words, so a new one is no answer.
export const OPEN = ["preparing", "queued", "starting", "running", "waiting"];
const ENDED = ["completed", "failed", "interrupted", "cancelled", "rolled_back"];
const status = (value) => OPEN.includes(value) || ENDED.includes(value);
const project = shape({ id, title: text, workspaceRoot: text });
const FORMS = {
  orchestrator_capabilities: shape({
    providers: list(shape({
      providerInstanceId: text, constraints: maybe(list(text)),
      models: maybe(list(shape({
        id: text, options: maybe(list(shape({ id: text, values: maybe(list(any)) }))),
      }))),
    })),
  }),
  t3_project_list: shape({ projects: list(project), nextCursor }),
  t3_project_read: project,
  t3_project_create: shape({ id }),
  t3_thread_list: shape({
    threads: list(shape({ threadId: id, projectId: id, latestRunId: maybe(text) })), nextCursor,
  }),
  t3_thread_launch: shape({ threadId: id }),
  t3_thread_read: shape({
    thread: shape({
      threadId: id, projectId: id, archived: flag, pendingRequestCount: maybe(count),
      pendingQuestionRequestIds: maybe(list(text)),
      pendingBackgroundTasks: maybe(list(shape({ kind: text }))),
    }),
    recentRuns: list(shape({
      runId: id, ordinal: count, status, completedAt: maybe(text),
    })),
    items: list(shape({
      position: count, type: text, itemId: text, runId: maybe(text), status: maybe(text),
      title: maybe(text), text: maybe(text), commandInput: maybe(text),
    })),
  }),
  t3_pending_request: shape({
    questions: maybe(list(shape({
      id: text, question: text,
      options: maybe(list(shape({ label: text, description: maybe(text) }))),
    }))),
  }),
};

export const isKnown = (tool, answer) => FORMS[tool]?.(answer) ?? true;
