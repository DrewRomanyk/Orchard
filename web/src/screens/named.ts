// A short name for a project or an initiative out of the owner's words. It is a guess that they can change, so no model is asked.

/** How somebody begins to ask for something. It says nothing about the thing. */
const ASKING = /^(?:(?:hi|hey|hello|ok|okay|please|pls|so|well|now|just|then|also|i|we|you|me|us|my|our|it|let's|lets|let|i'd|i'll|i'm|we'd|can|could|would|should|will|shall|want|wants|wanted|need|needs|like|love|am|are|is|be|going|gonna|wanna|think|thinking|about|to|have|get|give|make|making|build|building|create|creating|write|writing|develop|set|up|start|starting|begin|add|do|try|help|with|a|an|the|some|new|project|repo|repository|for|of|that|which|called|named)(?![\p{L}\p{N}'’/-])[\s,:]*)+/iu;
/** What comes after these explains the thing. */
const EXPLAINS = /[.,;:!?()\n\r"“”]|\s[-–—]\s|\s(?:that|which|who|where|when|while|because|so|if|but|and|or|using|with|in order|to|it|i|we|you|should|must|can|will|is|are)(?=\s|$)/iu;
/** A goal is a sentence, and what is or can be belongs to it. */
const AFTER_GOAL = /[.,;:!?()\n\r"“”]|\s[-–—]\s|\s(?:that|which|who|where|when|while|because|so|if|but|and|or|using|with|in order)(?=\s|$)/iu;
/** These say nothing about the thing, so what comes after them has to: an app to track my plants. */
const GENERAL = /^(?:(?:a|an|the|my|our|small|little|simple|web|yes|yeah|no|sure|thanks|great|good|app|application|website|site|page|tool|program|script|service|thing|something|anything|nothing|everything|somebody|someone|anybody|anyone|people|everybody|everyone|it|this|that|these|those|they|them|there|here|one|turn|do|make|into|task|tasks|project|idea)(?:\s+|$))+$/iu;
/** Who does it, before what is done. */
const WHO = /^(?:it|this|they|people|one|somebody|someone|anybody|anyone|everybody|everyone)\s+(?=\S)/iu;
/** Words that no name ends with. */
const HANGS = /\s+(?:is|are|can|will|a|an|the|for|of|in|on|at|from|by|my|our|your|their|his|her|its|some|new)$/iu;
/** A name that somebody wrote themselves: called “Rook”. */
const CALLED = /(?:^|\s)(?:[Cc]alled|[Nn]amed)\s+["“'‘]?([\p{L}\p{N}][\p{L}\p{N}._-]*(?:\s+[\p{Lu}\p{N}][\p{L}\p{N}._-]*){0,3})/u;

const MOST_WORDS = 5;
const MOST = 40;

export const UNNAMED = "New project";
/** Words that are all "yes, do it" name nothing. The owner sees it and can change it. */
export const UNNAMED_INITIATIVE = "New initiative";

/** Empty if the words say nothing that could be a name. `goal` says that they tell what will be so, and not what to make. */
export function guess(words: string, goal = false): string {
  const text = words.trim();
  const called = CALLED.exec(text)?.[1]?.replace(/[._-]+$/, "");
  if (called) return short(called);
  let left = text;
  while (left) {
    const thing = left.replace(ASKING, "");
    const end = (goal ? AFTER_GOAL : EXPLAINS).exec(thing);
    const head = thing.slice(0, end?.index).trim();
    if (head && !GENERAL.test(head)) return short(head);
    left = end ? thing.slice(end.index + end[0].length).trim().replace(WHO, "") : "";
  }
  return "";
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
