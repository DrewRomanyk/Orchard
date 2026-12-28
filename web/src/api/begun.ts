/**
 * What the owner chose and wrote for the questions of workers, for when this tab is loaded again. It belongs to
 * the tab and goes with it, and nobody else can read it at another port.
 */
export interface Begun {
  read(): string | undefined;
  /** Without a text there is nothing left to keep. Says whether the next page will find it. */
  write(text: string | undefined): boolean;
}

const KEY = "orchard.answers";

/** A browser can refuse to store anything. The words then last as long as the page. */
export const inTab: Begun = {
  read: () => {
    try {
      return sessionStorage.getItem(KEY) ?? undefined;
    } catch {
      return undefined;
    }
  },
  write: (text) => {
    try {
      if (text === undefined) sessionStorage.removeItem(KEY);
      else sessionStorage.setItem(KEY, text);
      return true;
    } catch {
      return false;
    }
  },
};
