// A short name for a project or an initiative out of the owner's words. It is a guess that they can change, so no model is asked.

/** How somebody begins to ask for something. It says nothing about the thing. */
const ASKING = /^(?:(?:hi|hey|hello|ok|okay|please|pls|so|well|now|just|then|also|i|we|you|me|us|my|our|it|let's|lets|let|i'd|i'll|i'm|we'd|can|could|would|should|will|shall|want|wants|wanted|need|needs|like|love|am|are|is|be|going|gonna|wanna|think|thinking|about|to|have|get|give|make|making|build|building|create|creating|write|writing|develop|set|up|start|starting|begin|add|do|try|help|with|a|an|the|some|new|project|repo|repository|for|of|that|which|called|named)(?![\p{L}\p{N}'’/-])[\s,:]*)+/iu;
/** What comes after these explains the thing. */
const EXPLAINS = /[.,;:!?()\n\r"“”]|\s[-–—]\s|\s(?:that|which|who|where|when|while|because|so|if|but|and|or|using|with|in order|to|it|i|we|you|should|must|can|will|is|are)(?=\s|$)/iu;
/** Words that no name ends with. */
const HANGS = /\s+(?:a|an|the|for|of|in|on|at|from|by|my|our|your|their|his|her|its|some|new)$/iu;
/** A name that somebody wrote themselves: called “Rook”. */
const CALLED = /(?:^|\s)(?:[Cc]alled|[Nn]amed)\s+["“'‘]?([\p{L}\p{N}][\p{L}\p{N}._-]*(?:\s+[\p{Lu}\p{N}][\p{L}\p{N}._-]*){0,3})/u;

const MOST_WORDS = 5;
const MOST = 40;

export const UNNAMED = "New project";

export const guessName = (words: string): string => guess(words) || UNNAMED;

/** Empty if the words say nothing that could be a name. */
export function guess(words: string): string {
  const text = words.trim();
  const called = CALLED.exec(text)?.[1]?.replace(/[._-]+$/, "");
  if (called) return short(called);
  const thing = text.replace(ASKING, "");
  const end = EXPLAINS.exec(thing)?.index ?? thing.length;
  return short(thing.slice(0, end));
}

function short(text: string): string {
  const all = text.trim().split(/\s+/).filter(Boolean);
  let name = "";
  for (const word of all.slice(0, MOST_WORDS)) {
    const next = name ? `${name} ${word}` : word;
    if (name && [...next].length > MOST) break;
    name = next;
  }
  name = [...name].slice(0, MOST).join("");
  while (HANGS.test(name)) name = name.replace(HANGS, "");
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : "";
}
