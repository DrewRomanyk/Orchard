/** As a browser's own, which several windows share. */
export function storage(): Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length"> & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return {
    all, getItem: (name) => all.get(name) ?? null, setItem: (name, value) => void all.set(name, value), removeItem: (name) => void all.delete(name),
    key: (i) => [...all.keys()][i] ?? null, get length() { return all.size; },
  };
}
