import type { Account } from "../api/types.ts";

// Orchard's own signs, not those of the companies. The name always stands beside them.
const SIGNS: Partial<Record<Account["kind"], string>> = {
  claude: "M8 2v12M2 8h12M3.8 3.8l8.4 8.4M12.2 3.8l-8.4 8.4",
  codex: "M8 2.2 13 5v6l-5 2.8L3 11V5zM8 5.4v5.2M5.8 6.6v2.8M10.2 6.6v2.8",
  antigravity: "M2.8 12.5 8 3l5.2 9.5M5.6 9.4h4.8",
};

export const ToolSign = ({ kind }: { kind: Account["kind"] | undefined }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-4 shrink-0 text-muted-foreground">
    <path d={(kind && SIGNS[kind]) ?? "M8 3a5 5 0 1 0 0 10A5 5 0 0 0 8 3z"} />
  </svg>
);
