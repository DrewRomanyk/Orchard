import { useEffect, useMemo, useRef, useState, type RefObject } from "react";

/** What a part of code can be. `theme.css` has a color for each, and `Inert` draws it. */
export const KINDS = ["plain", "comment", "keyword", "string", "value", "name"] as const;

/** The parts of one line from its beginning: the length of each and the place of its kind in `KINDS`. They hold none of the text. */
export type Parts = readonly number[];

export type Language = "rust" | "typescript" | "tsx" | "css" | "json" | "markdown";
export interface Asked { language: Language; lines: string[] }
export interface Answer { parts: Parts[]; end?: "whole" | "failed" }

const ENDINGS: Record<string, Language> = {
  rs: "rust", ts: "typescript", mts: "typescript", cts: "typescript", css: "css", json: "json", md: "markdown",
  // JavaScript can have elements in it whatever its file is called.
  tsx: "tsx", jsx: "tsx", js: "tsx", mjs: "tsx", cjs: "tsx",
};

export function languageOf(path: string): Language | undefined {
  const ending = /\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
  return Object.hasOwn(ENDINGS, ending) ? ENDINGS[ending] : undefined;
}

/** The code is a stranger's and can hold up what reads it for as long as it likes. So that is a worker, and one that says nothing for this long is stopped. */
const PATIENCE = 10_000;
let worker: Worker | undefined;
let last: Promise<void> = Promise.resolve();

/** One change after the other. Whatever goes wrong, its lines stay as they are. */
function ask(asked: Asked, got: (answer: Answer) => void, wanted: () => boolean): void {
  last = last.then(() => new Promise<void>((done) => {
    if (!wanted()) return done();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (stop: boolean) => {
      clearTimeout(timer);
      if (stop) worker?.terminate(), worker = undefined;
      done();
    };
    const wait = () => { clearTimeout(timer); timer = setTimeout(() => end(true), PATIENCE); };
    try {
      worker ??= new Worker(new URL("./code.worker.ts", import.meta.url), { type: "module" });
    } catch { return done(); }
    worker.onerror = (event) => { event.preventDefault(); end(true); };
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      got(data);
      // Nobody looks at it any more, and the rest of a long one would hold up the next.
      // What failed to load stays so in this worker, and another one can try again.
      if (data.end) end(data.end === "failed");
      else if (!wanted()) end(true);
      else wait();
    };
    wait();
    worker.postMessage(asked);
  }));
}

/**
 * The colors of a change in the file at `path`: for each of its lines the parts, once they are there. `text` has the lines with their
 * signs, as in a patch. Nothing is loaded before `box` is near the screen, so not for a file that is folded away.
 */
export function useColors(path: string, text: string): { box: RefObject<HTMLDivElement | null>; parts: readonly Parts[] } {
  const box = useRef<HTMLDivElement>(null);
  const language = languageOf(path);
  const about = useMemo(() => ({ language, text }), [language, text]);
  const [found, find] = useState<{ about: object; parts: readonly Parts[] }>({ about, parts: [] });
  const whole = useRef<object>(undefined);
  useEffect(() => {
    const { language, text } = about;
    if (!language || !box.current || whole.current === about) return;
    let gone = false;
    // A page that was hidden meanwhile asks again from the first line, so what came before counts for nothing.
    let parts: readonly Parts[] = [];
    const sight = new IntersectionObserver((seen) => {
      if (!seen.some((one) => one.isIntersecting)) return;
      sight.disconnect();
      ask({ language, lines: text.split("\n") }, ({ parts: more, end }) => {
        if (gone) return;
        parts = [...parts, ...more];
        if (end === "whole") whole.current = about;
        find({ about, parts });
      }, () => !gone);
    }, { rootMargin: "400px" });
    sight.observe(box.current);
    return () => { gone = true; sight.disconnect(); };
  }, [about]);
  return { box, parts: found.about === about ? found.parts : [] };
}
