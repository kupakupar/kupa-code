import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { useChildThreadInputs } from "~/state/entities";
import { childThreadApprovalsAtom, environmentThreadDetails } from "~/state/threads";
import type { GroupChatMember } from "../model/types";
import { threadKey } from "./upstream";

/** A request only the thread that asked can answer. */
export interface LinkedRequest {
  readonly key: string;
  readonly threadRef: ScopedThreadRef;
  readonly name: string;
  readonly kind: "question" | "approval";
}

/**
 * The approvals the member and its subagents wait on, and a link to the thread that asked for
 * whatever has not loaded. Questions that have are `useGroupQuestions`.
 */
export function useMemberRequests(
  member: GroupChatMember,
  /** The threads whose questions the group already shows. */
  questions: ReadonlyArray<ScopedThreadRef>,
) {
  const { threadRef, name, thread, status } = member;
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(threadRef));
  const childApprovals = useAtomValue(childThreadApprovalsAtom(threadRef));
  const children = useChildThreadInputs(threadRef);
  const own = requests?.approvals ?? [];
  const childName = (title: string) => `${name} · ${title}`;
  const approvals = [
    ...own.map((approval) => ({ thread: threadRef, title: name, approval })),
    ...childApprovals.map((entry) => ({ ...entry, title: childName(entry.title) })),
  ];

  const loadedChildren = new Set(
    [...childApprovals.map((entry) => entry.thread), ...questions].map(threadKey),
  );
  const fromChildren = children.flatMap((child): LinkedRequest[] => {
    const ref = { environmentId: child.environmentId, threadId: child.id };
    const key = threadKey(ref);
    if (loadedChildren.has(key)) return [];
    const kind = child.hasPendingApprovals ? "approval" : "question";
    return [{ key, threadRef: ref, name: childName(child.title), kind }];
  });
  const questionShown = questions.some((ref) => threadKey(ref) === member.key);
  const hasQuestion = thread.hasPendingUserInput && !questionShown;
  const approvalNotLoaded = thread.hasPendingApprovals && own.length === 0;
  // The status can arrive before the request behind it.
  const onlyStatus =
    approvals.length + fromChildren.length + questions.length === 0 &&
    !hasQuestion &&
    !approvalNotLoaded;
  const ownLink = (kind: LinkedRequest["kind"]): LinkedRequest => ({
    key: `${member.key}:${kind}`,
    threadRef,
    name,
    kind,
  });
  return {
    approvals,
    links: [
      ...(approvalNotLoaded || (onlyStatus && status === "needs-approval")
        ? [ownLink("approval")]
        : []),
      ...(hasQuestion || (onlyStatus && status === "needs-input") ? [ownLink("question")] : []),
      ...fromChildren,
    ],
  };
}
