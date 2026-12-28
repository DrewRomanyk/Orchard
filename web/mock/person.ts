import type * as T from "../src/api/types.ts";

type At = { level: T.KeptAt; id?: string; projectId?: string };
type Row = At & { number: number; action: T.KeptAction; at: string; by: string };

const TITLES: Record<T.KeptAction, string> = {
  start: "Start an agent", accept: "Accept a result", push: "Push a commit", open: "Open a pull request", answer: "Answer on a pull request",
  merge: "Merge a pull request", flag: "Open a flag for more people", outside: "Change anything else outside Orchard",
};
const ACTIONS = Object.keys(TITLES) as T.KeptAction[];
const LEVELS: T.KeptAt[] = ["space", "project", "initiative"];

/** What always needs a person, as `needs_person.rs` in the store says it. Nothing here goes on by itself, so nothing ever waits only for that. */
export class Person {
  #rows: Row[] = [];
  #number = 0;

  shown({ level, id, projectId }: At): T.NeedsPerson[] {
    const isHere = (row: Row) => row.level === level && row.id === id;
    const isAbove = (row: Row) => LEVELS.indexOf(row.level) < LEVELS.indexOf(level) && (row.level === "space" || row.id === projectId);
    return ACTIONS.map((action) => {
      const rows = this.#rows.filter((row) => row.action === action);
      const [here, above] = [rows.find(isHere), LEVELS.flatMap((of) => rows.filter((row) => row.level === of && isAbove(row)))[0]];
      return {
        action, title: TITLES[action],
        ...(here && { here: { number: here.number, by: here.by, at: here.at } }),
        ...(above && { above: { action, says: `${TITLES[action]}: this always needs a person.`, level: above.level, ...(above.id !== undefined && { id: above.id }) } }),
      };
    });
  }

  keep(at: At, { action }: T.AlwaysNeedsPerson, by: string): void {
    if (this.#rows.some((row) => row.action === action && row.level === at.level && row.id === at.id)) return;
    this.#rows.push({ ...at, action, number: ++this.#number, at: new Date().toISOString(), by });
  }

  /** False if the page is an old one. */
  end(at: At, { number }: T.NeedsNoPerson): boolean {
    const left = this.#rows.filter((row) => !(row.number === number && row.level === at.level && row.id === at.id));
    const ended = left.length < this.#rows.length;
    this.#rows = left;
    return ended;
  }
}
