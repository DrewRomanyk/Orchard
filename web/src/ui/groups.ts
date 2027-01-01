import { href } from "./route.ts";

/** The settings of a project, one group at a time. A group's key stands in its address, so none may get another one. */
export const GROUPS = { general: "General", lead: "Lead", work: "Work", workflow: "Workflow", person: "Always needs a person", connections: "Connections" } as const;
export type SettingsGroup = keyof typeof GROUPS;

export const isGroup = (key: string): key is SettingsGroup => Object.hasOwn(GROUPS, key);

/** The settings of a project at one group, and `at` one setting in it. The first group has the address from before there were groups. */
export const toSettings = (project: string, group: SettingsGroup = "general", at?: string): string =>
  href(["projects", project, "settings", ...(group === "general" ? [] : [group])], { at });
