/** Rows that are drawn together once they come near the screen. */
export interface Chunk { id: number; keys: string[] }

/**
 * Cuts a list into chunks that keep their rows while it grows at both ends. Else a chunk would be drawn anew with each older
 * row, and what the owner opened in it would close.
 */
export function chunked(before: Chunk[], keys: string[], each: number): Chunk[] {
  const known = new Map(before.flatMap((chunk) => chunk.keys.map((key) => [key, chunk.id] as const)));
  const first = keys.findIndex((key) => known.has(key));
  if (first === -1) return cut(keys, 0, each);
  const older = keys.slice(0, first);
  // From the end, so that the next older ones have room in front.
  const head = older.length % each;
  const front = [...(head ? [older.slice(0, head)] : []), ...cut(older.slice(head), 0, each).map((chunk) => chunk.keys)];
  const out: Chunk[] = [];
  let id = known.get(keys[first]!)!;
  for (const [i, all] of front.entries()) out.push({ id: id - front.length + i, keys: all });
  let now: Chunk = { id, keys: [] };
  out.push(now);
  for (const key of keys.slice(first)) {
    const own = known.get(key);
    if (own !== undefined && own > id || own === undefined && now.keys.length >= each && !later(known, id)) {
      id = own ?? id + 1;
      out.push(now = { id, keys: [] });
    }
    now.keys.push(key);
  }
  return out;
}

const later = (known: Map<string, number>, id: number) => [...known.values()].some((other) => other > id);

const cut = (keys: string[], from: number, each: number): Chunk[] =>
  Array.from({ length: Math.ceil(keys.length / each) }, (_, i) => ({ id: from + i, keys: keys.slice(i * each, (i + 1) * each) }));
