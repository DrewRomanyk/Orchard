/** What went wrong with one tap, and the places that could show it, nearest first. */
export interface Trouble {
  text: string;
  places: string[];
  /** The owner is still where they tapped, so the message may take the focus. */
  focus: boolean;
  /** What a repeat of that tap is known by, see `Then.at`. */
  at: string;
}

/** Always there, for when the nearer places have gone. */
export const FRAME = "frame";

/**
 * Shows a refusal beside the thing it is about. That thing may leave the page while the state is
 * loaded again, and then the next place that is still there takes the message over.
 */
export class Troubles {
  #trouble: Trouble | undefined;
  #places = new Map<string, number>();
  #listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** The message, if this is the place that shows it. */
  at(place: string): Trouble | undefined {
    const first = this.#trouble?.places.find((p) => this.#places.has(p)) ?? FRAME;
    return first === place ? this.#trouble : undefined;
  }

  set(trouble: Trouble | undefined): void {
    if (!trouble && !this.#trouble) return;
    this.#trouble = trouble;
    this.#tell();
  }

  /** Something else says it better now. What went wrong with any other tap stays. */
  drop(at: string): void {
    if (this.#trouble?.at === at) this.set(undefined);
  }

  add(place: string): () => void {
    this.#places.set(place, (this.#places.get(place) ?? 0) + 1);
    this.#tell();
    return () => {
      const left = this.#places.get(place)! - 1;
      if (left) this.#places.set(place, left);
      else this.#places.delete(place);
      this.#tell();
    };
  }

  #tell(): void {
    for (const listener of this.#listeners) listener();
  }
}
