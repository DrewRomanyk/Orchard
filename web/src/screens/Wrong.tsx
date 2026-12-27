import type { ReactNode } from "react";
import { Failed } from "../components/icons.tsx";

/** What failed, inside a line. The sign and the words say the same as the color. */
export const Wrong = ({ children }: { children: ReactNode }) => <span className="text-destructive"><Failed className="mr-1 inline size-3.5 align-[-.15em]" />{children}</span>;
