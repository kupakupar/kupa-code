import type { KupaThreadRule } from "@t3tools/contracts";

/** `source` is the folder the user keeps, when the agent works on a copy of it. */
export type RuleGroupKind = "global" | "source" | "project";

export interface RuleFile {
  /** Relative to the group's folder, with forward slashes. */
  readonly name: string;
  readonly path: string;
  readonly status: KupaThreadRule["status"];
  /** `unreadable` is not the same as missing: something is there or may be. */
  readonly presence: "present" | "deleted" | "unreadable";
  readonly modifiedAt: string | null;
}

export interface RuleGroup {
  readonly kind: RuleGroupKind;
  readonly folder: string;
  readonly files: ReadonlyArray<RuleFile>;
  /** Names the agent looks for here that do not exist. */
  readonly missing: ReadonlyArray<string>;
}

const KINDS: ReadonlyArray<RuleGroupKind> = ["project", "global", "source"];

const kindOf = ({ scope, origin }: KupaThreadRule): RuleGroupKind =>
  scope === "project" ? "project" : origin === "source" ? "source" : "global";

const folderOf = (path: string) => path.slice(0, Math.max(0, path.search(/[/\\][^/\\]*$/)));

/** The files by where they come from, the ones closest to the work first. */
export function ruleGroups(files: ReadonlyArray<KupaThreadRule>): ReadonlyArray<RuleGroup> {
  return KINDS.flatMap((kind) => {
    const own = files.filter((file) => kindOf(file) === kind);
    if (own.length === 0) return [];
    // Every agent looks for a file right in the folder, so the shortest parent is the folder.
    const folder = own
      .map(({ path }) => folderOf(path))
      .reduce((shortest, next) => (next.length < shortest.length ? next : shortest));
    const nameOf = (path: string) => path.slice(folder.length + 1).replaceAll("\\", "/");
    // A file the session loaded and that is gone since still counts: it may be in effect.
    const isGone = ({ exists, status }: KupaThreadRule) =>
      exists === false && status !== "pendingRestart";
    return {
      kind,
      folder,
      files: own
        .filter((file) => !isGone(file))
        .map(({ path, status, exists, modifiedAt }) => ({
          name: nameOf(path),
          path,
          status,
          presence: exists === null ? "unreadable" : exists ? "present" : "deleted",
          modifiedAt,
        })),
      missing: own.filter(isGone).map(({ path }) => nameOf(path)),
    };
  });
}
