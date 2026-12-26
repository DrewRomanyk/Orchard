import { readFileSync } from "node:fs";
import type { Evidence, EvidenceFile } from "../src/api/types.ts";

const picture = (name: string) => readFileSync(new URL(`proof/${name}`, import.meta.url));
const TEXT = "text/plain; charset=utf-8";

type Kept = Omit<EvidenceFile, "id" | "size"> & { type: string; bytes: Buffer };
const file = (name: string, sort: EvidenceFile["sort"], type: string, bytes: Buffer | string, more: Pick<EvidenceFile, "width" | "height"> = {}): Kept =>
  ({ name, sort, type, bytes: Buffer.from(bytes), ...more });

const SIZE = { width: 1120, height: 700 };

/** What workers attached, by the number that the Host gave it. */
const FILES = {
  now: file(".orchard-proof/saves-now.webp", "picture", "image/webp", picture("saves-now.webp"), SIZE),
  before: file(".orchard-proof/saves-before.webp", "picture", "image/webp", picture("saves-before.webp"), SIZE),
  table: file(".orchard-proof/waits.csv", "table", TEXT, "Late by,Before,Now\n1 s,410,32\n10 s,380,30\n1 min,350,31\n1 h,120,29\n"),
  line: file(".orchard-proof/time.csv", "table", TEXT, "Saves,Before,Now\n10,2.1,1.9\n100,2.6,2.0\n1000,7.9,2.2\n5000,,2.6\n10000,61.5,3.1\n"),
  text: file("docs/report.md", "text", TEXT, "# What was tried\n\n- 100 late saves of a stopped worker\n- The same after a restart\n\nSee [the log](https://example.com/log).\n\n| Case | Refused |\n|---|---|\n| Late | 100 |\n| Repeated | 0 |\n"),
  data: file(".orchard-proof/cases.json", "data", TEXT, JSON.stringify([{ case: "Late save", refused: 100, word: "stopped" }, { case: "After a restart", refused: 100, word: "outdated" }])),
  page: file(".orchard-proof/report.html", "page", "", "<title>Report</title><style>body{font:16px system-ui;padding:2rem}</style><h1>100 of 100 late saves refused</h1><p id=by></p><script>document.getElementById('by').textContent = 'Drawn by the page'</script>"),
  video: file(".orchard-proof/late.webm", "video", "video/webm", picture("late.webm")),
} as const;
const NAMES = Object.keys(FILES) as (keyof typeof FILES)[];

export const evidenceFile = (id: number): Kept | undefined => FILES[NAMES[id - 1]!];

/** One of them as the Host names it. The address of a page is good until the Host starts again. */
export function shown(name: keyof typeof FILES): EvidenceFile {
  const { type: _, bytes, ...rest } = FILES[name];
  const id = NAMES.indexOf(name) + 1;
  return { id, size: bytes.length, ...rest, ...(rest.sort === "page" && { address: `/panels/evidence-${id}` }) };
}

export const pageAt = (address: string): string | undefined => {
  const kept = evidenceFile(Number(/^\/panels\/evidence-(\d+)$/.exec(address)?.[1]));
  return kept?.sort === "page" ? kept.bytes.toString() : undefined;
};

/** One claim for each way to show something, all for `commit`. */
export const everyWay = (commit: string): Evidence[] => ([
  { claim: "The refusal stands in the list of saves", file: shown("now"), before: shown("before"), point: "Given a stopped worker, when its save arrives late, then it is refused and nothing changes." },
  { claim: "How long a late save holds up the next one, in milliseconds", method: "Replayed the last save of a stopped worker 100 times.", observed: "About 30 ms, however late it is.", file: shown("table"), chart: { kind: "bar", x: "Late by", y: ["Before", "Now"], before: "Before" } },
  { claim: "How long a save takes, in milliseconds", method: "Measured each 50 times.", observed: "3.1 ms with 10,000 saves.", file: shown("line"), chart: { kind: "line", x: "Saves", y: ["Before", "Now"], before: "Before" } },
  { claim: "Everything that was tried", file: shown("text") },
  { claim: "Each case and the word of its refusal", file: shown("data") },
  { claim: "The whole report as a page", file: shown("page") },
  { claim: "A late save on its way", file: shown("video") },
] satisfies Partial<Evidence>[]).map((one) => ({ method: "", observed: "", ...one, commit, current: true }));
