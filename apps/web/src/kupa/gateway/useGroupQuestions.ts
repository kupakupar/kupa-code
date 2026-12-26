import { useAtomValue } from "@effect/atom-react";
import { userInputDraftKey } from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useState } from "react";

import { usePendingUserInputDraft } from "~/components/chat/usePendingThreadRequests";
import { useSubmitUserInput, useUserInputSubmissions } from "~/components/chat/useSubmitUserInput";
import {
  usePendingUserInputAnswers,
  usePendingUserInputQuestionIndex,
} from "~/questionAttachments";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { environmentThreadDetails, environmentThreadShells } from "~/state/threads";
import type { GroupChatMember, GroupMemberKey } from "../model/types";
import {
  parseThreadKey,
  type PendingUserInputDraftAnswer,
  threadKey,
  type ThreadPendingUserInput,
  type ThreadUserInputQuestion,
} from "./upstream";

/** A question some member's thread waits on. The thread and the request say where answers go. */
export interface GroupQuestion {
  readonly key: string;
  readonly member: GroupChatMember;
  readonly threadRef: ScopedThreadRef;
  /** The member's subagent that asks, or null when it is the member itself. */
  readonly subagent: string | null;
  readonly request: ThreadPendingUserInput;
}

const groupQuestionsAtom = Atom.family((keys: string) =>
  Atom.make((get) =>
    (JSON.parse(keys) as GroupMemberKey[]).flatMap((memberKey) => {
      const own = parseThreadKey(memberKey);
      const asking = [
        { threadRef: own, subagent: null },
        ...get(environmentThreadShells.childThreadInputsAtom(own)).flatMap((child) =>
          child.hasPendingUserInput
            ? [
                {
                  threadRef: { environmentId: child.environmentId, threadId: child.id },
                  subagent: child.title,
                },
              ]
            : [],
        ),
      ];
      return asking.flatMap(({ threadRef, subagent }) =>
        (get(environmentThreadDetails.pendingRequestsAtom(threadRef))?.userInputs ?? []).map(
          (request) => ({ memberKey, threadRef, subagent, request }),
        ),
      );
    }),
  ).pipe(Atom.setIdleTTL(0), Atom.withLabel("web-group-questions")),
);

/** Every open question in the group, the one that has waited longest first. */
export function useGroupQuestions(
  members: ReadonlyArray<GroupChatMember>,
): ReadonlyArray<GroupQuestion> {
  const questions = useAtomValue(
    groupQuestionsAtom(JSON.stringify(members.map(({ threadRef }) => threadKey(threadRef)))),
  );
  const byKey = new Map(members.map((member) => [threadKey(member.threadRef), member]));
  return questions
    .flatMap(({ memberKey, threadRef, subagent, request }): GroupQuestion[] => {
      const member = byKey.get(memberKey);
      if (member === undefined) return [];
      const { environmentId, threadId } = threadRef;
      const key = userInputDraftKey(environmentId, threadId, request.requestId);
      return [{ key, member, threadRef, subagent, request }];
    })
    .toSorted((left, right) => left.request.createdAt.localeCompare(right.request.createdAt));
}

/**
 * One question's answers. They are the drafts its own chat shows, so the two never disagree, and
 * nothing reaches the member before `submit`.
 */
export function useQuestionAnswers({ key, threadRef, request }: GroupQuestion) {
  const { environmentId, threadId } = threadRef;
  const environment = useEnvironment(environmentId);
  const { activePendingDraftAnswers: drafts, activePendingResolvedAnswers: answers } =
    usePendingUserInputDraft({
      environmentId,
      activeThreadId: threadId,
      activePendingUserInput: request,
      supportsQuestionAttachments: (environment?.serverConfig ?? null) !== null,
    });
  const step = usePendingUserInputQuestionIndex((state) => state[key] ?? 0);
  const submission = useUserInputSubmissions((state) => state[key]);
  const permitted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { submit, cancel } = useSubmitUserInput();
  const [error, setError] = useState<string | null>(null);
  const editable =
    permitted && submission === undefined && request.responseCapability !== "not_resumable";
  return {
    drafts,
    step: Math.min(step, request.questions.length - 1),
    submission,
    permitted,
    editable,
    /** Every question that needs an answer has one. */
    complete: answers !== null,
    error,
    goTo: (index: number) => usePendingUserInputQuestionIndex.setState({ [key]: index }),
    edit: (
      question: ThreadUserInputQuestion,
      change: (draft: PendingUserInputDraftAnswer | undefined) => PendingUserInputDraftAnswer,
    ) => {
      if (!editable) return;
      setError(null);
      usePendingUserInputAnswers.setState((existing) => {
        const stored = existing[key] ?? {};
        // A suggested answer is shown but not stored until it is changed.
        const draft = Object.hasOwn(stored, question.id)
          ? stored[question.id]
          : question.initialAnswer === undefined
            ? undefined
            : { customAnswer: question.initialAnswer };
        return { ...existing, [key]: { ...stored, [question.id]: change(draft) } };
      });
    },
    submit: async () => {
      if (!editable || answers === null) return;
      setError(null);
      setError(
        await submit(
          { environmentId, threadId },
          { request, answers, draftTarget: threadRef, savedModel: undefined },
        ),
      );
    },
    dismiss: async () => {
      if (!editable) return;
      setError(null);
      setError(await cancel({ environmentId, threadId }, request.requestId));
    },
  };
}
