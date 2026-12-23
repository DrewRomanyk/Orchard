/** Narrows a list to one of several things, or to none. It is the browser's own list, which phones show well. */
export function Choice<T extends string>({ label, all, options, value, onChange }: {
  label: string;
  /** What it says while nothing is chosen. */
  all: string;
  options: [value: T, name: string][];
  value: T | undefined;
  onChange: (value: T | undefined) => void;
}) {
  return (
    <select aria-label={label} value={value ?? ""} onChange={(event) => onChange(options.find(([one]) => one === event.target.value)?.[0])}
      className="min-h-8.5 w-auto max-w-full min-w-0 cursor-pointer rounded-md border border-input bg-background px-2.5 py-1 font-sans text-base font-semibold text-foreground sm:max-w-64 touch:min-h-11">
      <option value="">{all}</option>
      {options.map(([one, name]) => <option key={one} value={one}>{name}</option>)}
    </select>
  );
}

/** A word from the address, if it is one that `options` knows. */
export const known = <T extends string>(options: Record<T, unknown>, word: string | null): T | undefined =>
  word !== null && Object.hasOwn(options, word) ? word as T : undefined;
