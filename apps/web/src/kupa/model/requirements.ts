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
  | "accepted";

export interface RequirementPart {
  readonly memberKey: GroupMemberKey;
  readonly status: KupaRequirementDelivery["status"];
  readonly fileCount: number;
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
  deliveries: ReadonlyArray<Pick<KupaRequirementDelivery, "status">>,
): RequirementStage {
  if (accepted) return "accepted";
  const some = (...statuses: ReadonlyArray<KupaRequirementDelivery["status"]>) =>
    deliveries.some(({ status }) => statuses.includes(status));
  if (some("waiting")) return "waiting";
  if (some("preparing", "starting", "running")) return "working";
  if (some("queued", null)) return "queued";
  return some("failed", "interrupted") ? "unfinished" : "ready";
}

/** Each project's list as one, newest first. A message sent across projects is one requirement. */
export function mergeRequirements(
  group: Pick<GroupChat, "members">,
  lists: ReadonlyArray<{
    readonly scope: RequirementScope;
    readonly requirements: ReadonlyArray<KupaRequirement>;
  }>,
): ReadonlyArray<Requirement> {
  const byId = new Map<string, Array<{ scope: RequirementScope; requirement: KupaRequirement }>>();
  for (const { scope, requirements } of lists) {
    for (const requirement of requirements) {
      byId.set(requirement.id, [...(byId.get(requirement.id) ?? []), { scope, requirement }]);
    }
  }
  return [...byId.entries()]
    .map(([id, copies]): Requirement => {
      const { title, createdAt } = copies[0]!.requirement;
      const deliveries = copies.flatMap(({ requirement }) => requirement.deliveries);
      return {
        id,
        title,
        createdAt,
        stage: stageOf(
          copies.every(({ requirement }) => requirement.status === "accepted"),
          deliveries,
        ),
        parts: deliveries.flatMap(({ threadId, status, fileCount }) => {
          const member = group.members.find(({ threadRef }) => threadRef.threadId === threadId);
          return member === undefined ? [] : [{ memberKey: member.key, status, fileCount }];
        }),
        copies: copies.map(({ scope, requirement }) => ({
          ...scope,
          revision: requirement.revision,
        })),
      };
    })
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
}
