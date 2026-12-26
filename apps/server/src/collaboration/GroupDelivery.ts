import {
  CommandId,
  MessageId,
  OrchestratorMcpPrompt,
  type ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { GROUP_MESSAGE_ID, GROUP_REPLY_ID, withQuote } from "@t3tools/shared/groupQuote";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import {
  GroupDeliveryRefused,
  type GroupReply,
  GroupSendGuard,
} from "../orchestration-v2/threadGroups.ts";
import * as UserGroupDelivery from "./UserGroupDelivery.ts";

const encodeDeliveryKey = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

interface GroupMessage {
  readonly projectId: ProjectId;
  readonly groupId: string;
  readonly senderThreadId: ThreadId;
  readonly recipientThreadId: ThreadId;
  readonly requestKey: string;
  readonly text: string;
  readonly reply?: GroupReply;
}

const validPrompt = Schema.is(OrchestratorMcpPrompt);

class GroupReplyTooLong extends Schema.TaggedError<GroupReplyTooLong>()("GroupReplyTooLong", {}) {
  override get message(): string {
    return "The reply including its quote is too long. Shorten the message and try again.";
  }
}

export const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const digest = yield* Digest.Digest;
  const sql = yield* SqlClient.SqlClient;
  const store = yield* ProjectionStore.ProjectionStoreV2;

  return Effect.fn("GroupDelivery.enqueue")(function* (message: GroupMessage) {
    const {
      projectId,
      groupId,
      senderThreadId,
      recipientThreadId: threadId,
      requestKey,
      text: body,
      reply,
    } = message;
    // A broadcast has one durable receipt per recipient. Reopening a CLI changes its session id.
    const key = encodeDeliveryKey([projectId, groupId, senderThreadId, threadId, requestKey]);
    const id = yield* digest
      .digestHex(Digest.sha256, new TextEncoder().encode(key))
      .pipe(Effect.orDie);
    const commandId = CommandId.make(`command:group:v1:${id}`);
    // The command key stays stable. Bind the receipt's message id to the caller's input,
    // never to the mutable title, excerpt or the batch id shared by several deliveries.
    const messageKey =
      reply === undefined
        ? id
        : yield* digest
            .digestHex(
              Digest.sha256,
              new TextEncoder().encode(encodeDeliveryKey([id, reply.messageId, body])),
            )
            .pipe(Effect.orDie);
    let text = withQuote(null, body);
    if (reply && !(yield* threads.hasReceipt(commandId))) {
      const quoted = yield* UserGroupDelivery.groupReplyText(
        sql,
        store,
        projectId,
        groupId,
        reply,
        body,
      ).pipe(Effect.mapError((cause) => new GroupDeliveryRefused({ reason: "quote", cause })));
      if (quoted === undefined) return yield* new GroupDeliveryRefused({ reason: "quote" });
      if (!validPrompt(quoted)) return yield* new GroupReplyTooLong();
      text = quoted;
    }
    const result = yield* threads
      .sendToThread({
        projectId,
        threadId,
        senderThreadId,
        commandId,
        messageId: MessageId.make(`${reply ? GROUP_REPLY_ID : GROUP_MESSAGE_ID}${messageKey}`),
        text,
        attachments: [],
        mode: "queue",
        createdBy: "agent",
        creationSource: "mcp",
      })
      .pipe(
        Effect.provideService(GroupSendGuard, {
          commandId,
          senderThreadId,
          threadId,
          projectId,
          groupId,
          ...(reply ? { reply: { ...reply, body } } : {}),
        }),
      );
    if (result.dispatch.replayed && !reply) {
      // A pending message may have been edited after delivery. Compare the original event.
      const original = result.dispatch.storedEvents.find(
        ({ event }) => event.type === "message.updated" && event.payload.id === result.message.id,
      )?.event;
      if (
        (original?.type === "message.updated" ? original.payload.text : result.message.text) !==
        text
      ) {
        return yield* new GroupDeliveryRefused({ reason: "conflict" });
      }
    }
    return result;
  });
});
