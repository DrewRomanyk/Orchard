/** As a browser's own, which several windows share. Nothing goes in that `fits` refuses. */
export function storage(fits: (name: string, value: string) => boolean = () => true): Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length"> & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return {
    all, getItem: (name) => all.get(name) ?? null, removeItem: (name) => void all.delete(name),
    setItem: (name, value) => { if (!fits(name, value)) throw new DOMException("full", "QuotaExceededError"); all.set(name, value); },
    key: (i) => [...all.keys()][i] ?? null, get length() { return all.size; },
  };
}
