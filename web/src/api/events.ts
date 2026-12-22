export interface ServerEvent {
  /** Absent for an ordinary message. */
  name?: string;
  id?: string;
  data: string;
}

/** Reads server-sent events from any split of the bytes. Comments and unknown fields are ignored. */
export function eventReader(): (chunk: string) => ServerEvent[] {
  let buffer = "";
  let id: string | undefined;
  let name: string | undefined;
  let data: string[] = [];
  return (chunk) => {
    buffer += chunk;
    const events: ServerEvent[] = [];
    // A lone CR at the end may be half of a CRLF, so it waits for the next chunk.
    for (let m; (m = /\r\n|\n|\r(?!$)/.exec(buffer)); ) {
      const line = buffer.slice(0, m.index);
      buffer = buffer.slice(m.index + m[0].length);
      if (line === "") {
        if (data.length) events.push({ ...(name ? { name } : {}), ...(id === undefined ? {} : { id }), data: data.join("\n") });
        id = undefined;
        name = undefined;
        data = [];
        continue;
      }
      const colon = line.indexOf(":");
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "data") data.push(value);
      else if (field === "event") name = value;
      else if (field === "id" && !value.includes("\0")) id = value;
    }
    return events;
  };
}
