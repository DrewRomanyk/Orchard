import type { Mock } from "./server.ts";
import type { Point, Task } from "../src/api/types.ts";

/** Each stands as another task of the story does. */
const LIKE = { asks: "t-aside", result: "t-late", design: "t-guide", works: "t-pays", waits: "t-logs", done: "t-index" };

type Line = [id: string, title: string, initiative: string | undefined, like: keyof typeof LIKE, waits?: (string | [on: string, until: Point])[], more?: Partial<Task>];

const INITIATIVES = [["i-book", "Book in under a minute"], ["i-renew", "Passes renew by themselves"], ["i-desk", "Nobody waits at the front desk"]] as const;

const LINES: Line[] = [
  ["k-home", "Remember the home gym", "i-book", "done"],
  ["k-hold", "Hold a place while someone pays", "i-book", "asks", ["k-home"]],
  ["k-list", "Waiting list for full classes", "i-book", "design"],
  ["k-hours", "Show free places for each hour in the calendar", "i-book", "result"],
  ["k-group", "Book for a group of friends", "i-book", "waits", ["k-hold"]],
  ["k-next", "Tell the next in line when a place is free", "i-book", "waits", ["k-list", ["k-zone", "flag_everyone"]]],
  ["k-course", "Book a whole course at once", "i-book", "waits", ["k-group", "k-hours", "k-hold"]],
  ["k-plan", "Pick a pass", "i-renew", "done"],
  ["k-renew", "Renew monthly passes automatically", "i-renew", "works", ["k-plan"]],
  ["k-remind", "Remind people before a pass ends", "i-renew", "waits", [["k-renew", "merged"]]],
  ["k-price", "Say the new price before it counts", "i-renew", "waits", ["k-remind"]],
  ["k-qr", "Check in with a QR code", "i-desk", "works"],
  ["k-door", "Open the door with the same code", "i-desk", "waits", ["k-qr"]],
  ["k-search", "Find a gym by city or postcode", undefined, "works"],
  ["k-zone", "Right time zone in confirmation emails", undefined, "done", [], { stage: "on_its_way" }],
];

/** The first project gets fifteen tasks instead of its own. Most of them wait for another one, also in another initiative. */
export function related(mock: Mock): void {
  const { world } = mock;
  const project = world.projects[0]!;
  const now = Date.now();
  const tasks = LINES.map(([id, title, initiativeId, like, waits = [], more], i): Task => {
    const base = mock.task(LIKE[like]);
    const copy = JSON.parse(JSON.stringify(base).replaceAll(`"${base.id}`, `"${id}`).replaceAll('"req-', `"${id}-req-`)) as Task;
    delete copy.initiativeId;
    const all = waits.map((one): [string, Point] => (typeof one === "string" ? [one, "done"] : one));
    const over = (on: string) => LINES.some(([other, , , like, , more]) => other === on && like === "done" && !more);
    copy.waits = all.filter(([on]) => !over(on)).map(([on, until]) => ({ on, until, says: `Build waits until “${LINES.find(([other]) => other === on)![1]}” is ${until === "merged" ? "merged" : "done"}.` }));
    if (copy.waits.length) copy.phaseDetails.forEach((phase) => { phase.status = "blocked"; });
    copy.followed = all.map(([on]) => on).filter(over);
    copy.waitedForBy = LINES.filter(([, , , , theirs = []]) => theirs.some((one) => (typeof one === "string" ? one : one[0]) === id) && !over(id)).map(([other]) => other);
    return { ...copy, projectId: project.id, title, updatedAt: new Date(now - i * 1_800_000).toISOString(), ...(initiativeId && { initiativeId }), ...more };
  });
  const like = world.initiatives[0]!;
  world.tasks = [...tasks, ...world.tasks.filter((task) => task.projectId !== project.id)];
  world.initiatives = INITIATIVES.map(([id, name]) => ({ ...like, id, name, projectId: project.id, tasks: tasks.filter((task) => task.initiativeId === id).map((task) => task.id) }));
  world.proposals = [];
}
