import type { ThreadToolOverrides } from "@t3tools/contracts";

export type ToolKind = keyof ThreadToolOverrides;

export interface ToolSwitch {
  readonly name: string;
  readonly detail: string;
  /** What the thread gets when it has no switch of its own. */
  readonly inSettings: boolean;
  readonly on: boolean;
}

/** Skill names match whatever their case, as they do on the server. MCP names have only one case. */
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function isOn(
  overrides: ThreadToolOverrides,
  kind: ToolKind,
  name: string,
  inSettings: boolean,
): boolean {
  const own = Object.entries(overrides[kind] ?? {}).findLast(([key]) => sameName(key, name));
  return own === undefined ? inSettings : own[1];
}

/** Going back to what the settings say drops the switch, so the thread follows them again. */
export function switchTool(
  overrides: ThreadToolOverrides,
  kind: ToolKind,
  { name, inSettings }: Pick<ToolSwitch, "name" | "inSettings">,
  on: boolean,
): ThreadToolOverrides {
  const others = Object.entries(overrides[kind] ?? {}).filter(([key]) => !sameName(key, name));
  return {
    ...overrides,
    [kind]: Object.fromEntries(on === inSettings ? others : [...others, [name, on]]),
  };
}
