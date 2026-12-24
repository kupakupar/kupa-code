import { CommandId, MessageId, type ProjectId, ThreadId } from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { GroupSendGuard } from "../orchestration-v2/threadGroups.ts";

const encodeDeliveryKey = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

interface GroupMessage {
  readonly projectId: ProjectId;
  readonly groupId: string;
  readonly senderThreadId: ThreadId;
  readonly recipientThreadId: ThreadId;
  readonly requestKey: string;
  readonly text: string;
}

class GroupMessageConflict extends Schema.TaggedError<GroupMessageConflict>()(
  "GroupMessageConflict",
  { threadId: ThreadId },
) {
  override get message(): string {
    return "This group request already delivered different text. Use a new clientRequestId.";
  }
}

export const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const digest = yield* Digest.Digest;

  return Effect.fn("GroupDelivery.enqueue")(function* (message: GroupMessage) {
    const {
      projectId,
      groupId,
      senderThreadId,
      recipientThreadId: threadId,
      requestKey,
      text,
    } = message;
    // A broadcast has one durable receipt per recipient. Reopening a CLI changes its session id.
    const key = encodeDeliveryKey([projectId, groupId, senderThreadId, threadId, requestKey]);
    const id = yield* digest
      .digestHex(Digest.sha256, new TextEncoder().encode(key))
      .pipe(Effect.orDie);
    const commandId = CommandId.make(`command:group:v1:${id}`);
    const result = yield* threads
      .sendToThread({
        projectId,
        threadId,
        senderThreadId,
        commandId,
        messageId: MessageId.make(`message:group:v1:${id}`),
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
        }),
      );
    if (result.dispatch.replayed) {
      // A pending message may have been edited after delivery. Compare the original event.
      const original = result.dispatch.storedEvents.find(
        ({ event }) => event.type === "message.updated" && event.payload.id === result.message.id,
      )?.event;
      if (
        (original?.type === "message.updated" ? original.payload.text : result.message.text) !==
        text
      ) {
        return yield* new GroupMessageConflict({ threadId });
      }
    }
    return result;
  });
});
