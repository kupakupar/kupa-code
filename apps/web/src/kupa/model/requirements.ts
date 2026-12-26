import type {
  EnvironmentId,
  KupaRequirement,
  KupaRequirementDelivery,
  ProjectId,
} from "@t3tools/contracts";

import type { GroupChat, GroupChatMember, GroupMemberKey } from "./types";

/** Where a group's requirements are kept: one list for each project its members work in. */
export interface RequirementScope {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}

/**
 * Read from the members' real runs, never set by hand, except `accepted`: finished work only
 * counts as done once the user says so.
 */
export type RequirementStage =
  | "queued"
  | "working"
  | "waiting"
  | "unfinished"
  | "ready"
  | "accepted"
  /** Done as far as it can be read, but a server that may hold more of it did not answer. */
  | "unknown";

export interface RequirementPart {
  readonly memberKey: GroupMemberKey;
  readonly status: KupaRequirementDelivery["status"];
  readonly fileCount: number;
  /** The newest of them, from every run the work took, relative to the member's folder. */
  readonly files: ReadonlyArray<string>;
}

/** A group message the user tracks until its result is accepted. */
export interface Requirement {
  /** The group message's id. */
  readonly id: string;
  readonly title: string;
  readonly stage: RequirementStage;
  readonly createdAt: string;
  readonly parts: ReadonlyArray<RequirementPart>;
  readonly copies: ReadonlyArray<RequirementScope & { readonly revision: string }>;
  /** Whether every list was read, so that a change reaches all copies. */
  readonly complete: boolean;
}

/** One project's list, or null while it cannot be read, which is not the same as an empty one. */
export interface RequirementList {
  readonly scope: RequirementScope;
  readonly requirements: ReadonlyArray<KupaRequirement> | null;
  /** False when `requirements` is cached/stale (offline, failed refresh, or still waiting). */
  readonly fresh?: boolean;
}

const TITLE_CHARS = 160;

/** One line without control characters, which is what the server keeps. */
export const requirementTitle = (text: string) =>
  text
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim()
    .slice(0, TITLE_CHARS)
    .trim();

export function requirementScopes(
  members: ReadonlyArray<GroupChatMember>,
): ReadonlyArray<RequirementScope> {
  const scopes = new Map<string, RequirementScope>();
  for (const { threadRef, thread } of members) {
    const { environmentId } = threadRef;
    scopes.set(`${environmentId}:${thread.projectId}`, {
      environmentId,
      projectId: thread.projectId,
    });
  }
  return [...scopes.values()];
}

function stageOf(
  accepted: boolean,
  deliveries: ReadonlyArray<Pick<KupaRequirementDelivery, "status" | "held">>,
): RequirementStage {
  if (accepted) return "accepted";
  const some = (...statuses: ReadonlyArray<KupaRequirementDelivery["status"]>) =>
    deliveries.some(({ status }) => statuses.includes(status));
  // A held message also waits on the user: it runs only once they press Continue.
  if (some("waiting") || deliveries.some(({ held }) => held)) return "waiting";
  if (some("preparing", "starting", "running")) return "working";
  if (some("queued", null)) {
    return deliveries.every(({ status }) => status === "queued" || status === null)
      ? "queued"
      : "working";
  }
  return some("failed", "interrupted", "cancelled") ? "unfinished" : "ready";
}

/** Each project's list as one, newest first. A message sent across projects is one requirement. */
export function mergeRequirements(
  group: Pick<GroupChat, "members">,
  lists: ReadonlyArray<RequirementList>,
  expectedScopes?: ReadonlyArray<RequirementScope>,
): ReadonlyArray<Requirement> {
  const isFreshScope = ({ requirements, fresh }: RequirementList) =>
    requirements !== null && fresh !== false;
  const complete =
    expectedScopes !== undefined
      ? expectedScopes.length > 0 &&
        expectedScopes.every((expected) =>
          lists.some(
            (entry) =>
              isFreshScope(entry) &&
              entry.scope.environmentId === expected.environmentId &&
              entry.scope.projectId === expected.projectId,
          ),
        )
      : lists.length > 0 && lists.every(isFreshScope);
  const byId = new Map<string, Array<{ scope: RequirementScope; requirement: KupaRequirement }>>();
  for (const { scope, requirements } of lists) {
    for (const requirement of requirements ?? []) {
      byId.set(requirement.id, [...(byId.get(requirement.id) ?? []), { scope, requirement }]);
    }
  }
  return [...byId.entries()]
    .map(([id, copies]): Requirement => {
      const { title, createdAt } = copies[0]!.requirement;
      const deliveries = copies.flatMap(({ scope: { environmentId }, requirement }) =>
        requirement.deliveries.map((delivery) => ({ ...delivery, environmentId })),
      );
      const stage = stageOf(
        copies.every(({ requirement }) => requirement.status === "accepted"),
        deliveries,
      );
      return {
        id,
        title,
        createdAt,
        complete,
        stage: !complete && (stage === "accepted" || stage === "ready") ? "unknown" : stage,
        parts: deliveries.flatMap(({ environmentId, threadId, status, fileCount, files }) => {
          const member = group.members.find(
            ({ threadRef }) =>
              threadRef.environmentId === environmentId && threadRef.threadId === threadId,
          );
          return member === undefined ? [] : [{ memberKey: member.key, status, fileCount, files }];
        }),
        copies: copies.map(({ scope, requirement }) => ({
          ...scope,
          revision: requirement.revision,
        })),
      };
    })
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
}
