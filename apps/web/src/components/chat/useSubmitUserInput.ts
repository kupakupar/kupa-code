import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  onThreadRequestsResolved,
  pruneResolvedUserInputDrafts,
  questionAnswerModel,
  type ThreadPendingUserInput,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import type {
  EnvironmentId,
  ModelSelection,
  RuntimeRequestId,
  ScopedThreadRef,
  ThreadId,
  UserInputAttachments,
} from "@t3tools/contracts";
import { msg, useMessages } from "gt-react";
import { create } from "zustand";

import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import {
  getUploadedAttachments,
  refreshExpiredAttachmentUploads,
} from "../../lib/attachmentUploadQueue";
import { answerContextRecords, projectPendingUserInputAnswer } from "../../pendingUserInput";
import {
  questionAttachmentDraftId,
  usePendingUserInputAnswers,
  useQuestionAttachmentPreparation,
} from "../../questionAttachments";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { composerDraftContentChanged } from "./composerSend.logic";
import { notifyIfDraftWorkPending } from "./pendingDraftWork";

/**
 * Answers on their way, by `userInputDraftKey`. A question can be open in its own chat and in a
 * group at once, and the server takes one answer, so both read whether it has been given here.
 * An accepted answer stays until the thread reports the request closed.
 */
export const useUserInputSubmissions = create<Record<string, "sending" | "sent">>(() => ({}));

onThreadRequestsResolved(({ environmentId, threadId, pendingRequestIds }) =>
  useUserInputSubmissions.setState(
    (existing) =>
      pruneResolvedUserInputDrafts(existing, environmentId, threadId, pendingRequestIds),
    true,
  ),
);

/** Without an `error`, a refusal was already explained elsewhere or the connection went away. */
type Outcome = { readonly accepted: true } | { readonly accepted: false; readonly error?: string };

/** Runs `send` unless the request already has an answer on its way. Resolves to an error message. */
async function sendOnce(key: string, send: () => Promise<Outcome>): Promise<string | null> {
  if (useUserInputSubmissions.getState()[key] !== undefined) return null;
  useUserInputSubmissions.setState({ [key]: "sending" });
  let accepted = false;
  try {
    const outcome = await send();
    accepted = outcome.accepted;
    return outcome.accepted ? null : (outcome.error ?? null);
  } finally {
    useUserInputSubmissions.setState((existing) => {
      if (existing[key] === undefined) return existing;
      if (accepted) return { ...existing, [key]: "sent" };
      const { [key]: _, ...rest } = existing;
      return rest;
    }, true);
  }
}

interface UserInputTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

/** Sends or dismisses a question's answers. Both resolve to an error message, or null. */
export function useSubmitUserInput() {
  const m = useMessages();
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput, { reportFailure: false });

  const outcomeOf = (
    result: Awaited<ReturnType<typeof respond>> | Awaited<ReturnType<typeof dismiss>>,
    fallback: () => string,
  ): Outcome => {
    if (result._tag !== "Failure") return { accepted: true };
    if (isAtomCommandInterrupted(result)) return { accepted: false };
    const error = thrownErrorMessage(squashAtomCommandFailure(result), m) ?? fallback();
    return { accepted: false, error };
  };

  const submit = (
    { environmentId, threadId }: UserInputTarget,
    {
      request,
      answers,
      draftTarget,
      savedModel,
    }: {
      readonly request: ThreadPendingUserInput;
      readonly answers: Record<string, unknown>;
      readonly draftTarget: ScopedThreadRef | DraftId;
      readonly savedModel: ModelSelection | undefined;
    },
  ): Promise<string | null> => {
    const { requestId } = request;
    const answerKey = userInputDraftKey(environmentId, threadId, requestId);
    const draftBeforePreparation = usePendingUserInputAnswers.getState()[answerKey];
    const changed = () => ({
      accepted: false as const,
      error: m(msg("Answer changed while preparing attachments. Review it and send again.")),
    });
    return sendOnce(answerKey, async () => {
      const attachmentsByQuestionId = new Map<string, UserInputAttachments[string]>();
      const providerAnswers = { ...answers };
      const threadDraft = useComposerDraftStore.getState().getComposerDraft(draftTarget);
      const pick =
        typeof draftTarget !== "string" &&
        threadDraft?.modelSelectionExplicit &&
        threadDraft.activeProvider
          ? threadDraft.modelSelectionByProvider[threadDraft.activeProvider]
          : undefined;
      const questionDrafts = request.questions.map((question) => {
        const target = questionAttachmentDraftId(environmentId, threadId, requestId, question.id);
        const draft = useComposerDraftStore.getState().getComposerDraft(target);
        return { question, target, draft };
      });
      const preparing = (target: DraftId) =>
        (useQuestionAttachmentPreparation.getState().counts[target] ?? 0) > 0;
      const uploading = () => ({
        accepted: false as const,
        error: m(msg("Wait for attachments to finish uploading, or remove failed uploads.")),
      });
      for (const { question, target, draft } of questionDrafts) {
        if (preparing(target)) return uploading();
        // A skipped optional question has no entry and must not gain an undefined one.
        if (Object.hasOwn(answers, question.id)) {
          providerAnswers[question.id] = projectPendingUserInputAnswer(
            answers[question.id],
            answerContextRecords(draft, threadDraft),
          );
        }
        const attachments = draft ? [...draft.images, ...draft.files] : [];
        if (attachments.length === 0) continue;
        await refreshExpiredAttachmentUploads({
          environmentId,
          images: attachments,
          draftTarget: target,
        });
        const current = useComposerDraftStore.getState().getComposerDraft(target);
        if (composerDraftContentChanged(draft, current)) return changed();
        const uploaded = getUploadedAttachments({ environmentId, images: attachments });
        if (!uploaded) return uploading();
        attachmentsByQuestionId.set(question.id, uploaded as UserInputAttachments[string]);
      }
      if (
        usePendingUserInputAnswers.getState()[answerKey] !== draftBeforePreparation ||
        questionDrafts.some(
          ({ target, draft }) =>
            preparing(target) ||
            composerDraftContentChanged(
              draft,
              useComposerDraftStore.getState().getComposerDraft(target),
            ),
        )
      ) {
        return changed();
      }
      if (questionDrafts.some(({ target }) => notifyIfDraftWorkPending(target, m))) {
        return { accepted: false };
      }
      const result = await respond({
        environmentId,
        input: {
          threadId,
          requestId,
          answers: providerAnswers,
          ...questionAnswerModel(request, savedModel, pick),
          ...(attachmentsByQuestionId.size > 0
            ? { attachmentsByQuestionId: Object.fromEntries(attachmentsByQuestionId) }
            : {}),
        },
      });
      return outcomeOf(result, () => m(msg("Failed to submit user input.")));
    });
  };

  const cancel = (
    { environmentId, threadId }: UserInputTarget,
    requestId: RuntimeRequestId,
  ): Promise<string | null> =>
    sendOnce(userInputDraftKey(environmentId, threadId, requestId), async () => {
      const result = await dismiss({ environmentId, input: { threadId, requestId } });
      return outcomeOf(result, () => m(msg("Failed to dismiss the question.")));
    });

  return { submit, cancel };
}
