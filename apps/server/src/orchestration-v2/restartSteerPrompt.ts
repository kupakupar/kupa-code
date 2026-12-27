import {
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2TurnItem,
  withMessageSenderNote,
} from "@t3tools/contracts";
import type { ProviderAdapterSessionRuntime } from "@t3tools/provider-core/server/ProviderAdapter";
import { projectComposerContextForProvider } from "@t3tools/shared/composerContextReferences";
import * as Effect from "effect/Effect";

import { isSlashCommandMessage } from "./ContextHandoffDelivery.ts";
import { withMessageReferences } from "./NotificationMailbox.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { isProviderCommand } from "./runOutput.ts";

export const restartSteerPrompt = Effect.fn("ProviderTurnStartService.restartSteerPrompt")(
  function* (input: {
    readonly attempt: OrchestrationV2RunAttempt;
    readonly attempts: ReadonlyArray<OrchestrationV2RunAttempt>;
    readonly providerMessage: OrchestrationV2ConversationMessage;
    readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
    readonly manualResume: boolean;
    readonly session: ProviderAdapterSessionRuntime;
  }) {
    const { attempt, providerMessage } = input;
    const store = yield* ProjectionStore.ProjectionStoreV2;
    // Read after the interrupt settles so late receipts from the previous turn are visible.
    const carriedSteers =
      attempt.reason === "steering_restart" &&
      input.session.supportsRestartSteerReceipts?.() === true &&
      !input.manualResume &&
      !isSlashCommandMessage(providerMessage) &&
      !isProviderCommand(providerMessage) &&
      input.attempts.some(
        (previous) =>
          previous.runId === attempt.runId &&
          previous.attemptOrdinal === attempt.attemptOrdinal - 1 &&
          previous.providerInstanceId === attempt.providerInstanceId &&
          previous.providerThreadId === attempt.providerThreadId,
      )
        ? (yield* store.getThreadRecords(providerMessage.threadId, ["turnItems"], {
            turnItemTypes: ["user_message"],
            turnItemStatuses: ["pending"],
            turnItemRunIds: [attempt.runId],
          })).turnItems
            .flatMap((item) =>
              item.type === "user_message" &&
              item.providerThreadId === attempt.providerThreadId &&
              item.messageId !== providerMessage.id &&
              !item.textOmitted &&
              !isSlashCommandMessage({ role: "user", text: item.text }) &&
              (item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer")
                ? [withMessageReferences(item, input.session, false)]
                : [],
            )
            .toSorted((a, b) => a.ordinal - b.ordinal)
        : [];
    // The same committed prompts reach a retry before acceptance. A later steering
    // restart uses a new prompt and must not send an already accepted batch again.
    const batchItems =
      !providerMessage.queuedPeer || !providerMessage.runId
        ? []
        : providerMessage.runId === attempt.runId
          ? input.turnItems
          : (yield* store.getThreadRecords(providerMessage.threadId, ["turnItems"], {
              turnItemTypes: ["user_message"],
              turnItemRunIds: [providerMessage.runId],
            })).turnItems;
    const peers = batchItems
      .flatMap((item) =>
        item.type === "user_message" &&
        item.inputIntent === "queued_turn" &&
        item.runId === providerMessage.runId &&
        item.nodeId === providerMessage.nodeId &&
        item.messageId !== providerMessage.id
          ? [withMessageReferences(item, input.session, false)]
          : [],
      )
      .toSorted((a, b) => a.ordinal - b.ordinal);
    const promptMessages = [...carriedSteers, providerMessage, ...peers];
    const promptText = promptMessages
      .map((part, index) => {
        const text = withMessageSenderNote(
          part,
          projectComposerContextForProvider({
            text: part.text,
            records: part.context?.records ?? [],
          }),
        );
        return part.createdBy === "user" && promptMessages[index - 1]?.createdBy === "agent"
          ? `User message:\n${text}`
          : text;
      })
      .join("\n\n");
    const promptAttachments = promptMessages.flatMap((part) => part.attachments);
    return {
      promptText,
      promptAttachments,
      carriedSteerMessageIds: carriedSteers.map((steer) => steer.messageId),
    };
  },
);
