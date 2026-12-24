import type { HowToTry } from "../api/types.ts";
import { joinCommand, splitCommand } from "../ui/words.ts";

/** How a result is tried, as the owner types it. */
export interface Typed { line: string; opens: string; note: string }

export const typedOf = (how: HowToTry | undefined): Typed => ({ line: joinCommand(how?.command ?? []), opens: how?.opens ?? "/", note: how?.note ?? "" });
export const trimmed = ({ line, opens, note }: Typed): Typed => ({ line: joinCommand(splitCommand(line)), opens: opens.trim(), note: note.trim() });
export const howOf = ({ line, opens, note }: Typed): HowToTry => ({ command: splitCommand(line), opens, ...(note && { note }) });

const SHELL = "Write sh -c '…' around the whole command, as in the example.";

/**
 * Why a command that is typed cannot work, although Orchard would save it. Nothing but the words is
 * looked at, so what stands inside of one, as after `sh -c`, is left to whoever reads it.
 */
export function cannotWork(command: string[]): string | undefined {
  // The Host starts it with `env`, which takes every NAME=value before the program as a setting.
  const program = command.findIndex((word) => word !== "env" && !word.includes("="));
  const settings = program < 0 ? command : command.slice(0, program);
  if (settings.some((word) => word.startsWith("PORT="))) return "Orchard chooses the port. Leave PORT= out.";
  const sign = command.map((word) => /^(?:&&|\|\|?|;)$|^\S*(;)$/.exec(word)).find(Boolean);
  if (sign) return `Only a shell knows ${sign[1] ?? sign[0]} as a sign. ${SHELL}`;
  if (command.some((word) => /(?:^|[^&])&\s*$/.test(word))) return "With & at its end, the command does not stay in the foreground. Leave it out.";
  // One that follows `-c` is for a shell or something like it, and so is one with spaces.
  const asTyped = command.some((word, i) => /\$\{?PORT\b/.test(word) && !/\s/.test(word) && command[i - 1] !== "-c");
  return asTyped ? `Only a shell puts the port in place of $PORT. ${SHELL}` : undefined;
}

/** Why it cannot be saved. `had` says that something is saved already. */
export function missing({ line, opens, note }: Typed, had: boolean): string | undefined {
  const command = splitCommand(line);
  return !command.length ? had ? "Enter the command, or remove it below." : "Enter the command first."
    : command.some((word) => !word.trim()) ? "No argument can be empty."
    : cannotWork(command) ? "First change the command, above."
    : !/^\/(?!\/)[^\s\\]*$/.test(opens) ? "The address to open starts with one /, such as /needs, and has no spaces."
    : [...note].length > 200 ? "The line beside the link has at most 200 characters."
    : undefined;
}
