import type { OfferedModel } from "../api/types.ts";

/** What people call a model. The tool's own name for it stands there only if it has no other, or if two are called the same. */
export const called = ({ name, title }: OfferedModel, among: OfferedModel[]): string =>
  title === undefined ? name : among.some((one) => one.name !== name && one.title === title) ? `${title} (${name})` : title;
