import type { UploadChatImageAttachment } from "@t3tools/contracts";

import { groupMessageId } from "./rooms";
import type { GroupMemberKey } from "./types";

/**
 * One recipient's copy of a message on its way out.
 * - `lost`: no answer came back, so the server may already have it.
 * - `refused`: the server said no, so it certainly does not.
 */
export type OutgoingState = "sending" | "sent" | "lost" | "refused";

export interface OutgoingDelivery {
  readonly memberKey: GroupMemberKey;
  /** The recipient's place in the send, which its message id is made from. */
  readonly index: number;
  /** Counts refusals. A server answers a repeated command id with its first answer. */
  readonly attempt: number;
  readonly state: OutgoingState;
  readonly error: string | null;
}

export interface OutgoingMessage {
  readonly id: string;
  readonly groupId: string;
  readonly text: string;
  readonly images: ReadonlyArray<UploadChatImageAttachment>;
  readonly createdAt: string;
  readonly deliveries: ReadonlyArray<OutgoingDelivery>;
}

export function outgoingMessage(input: {
  readonly id: string;
  readonly groupId: string;
  readonly text: string;
  readonly images: ReadonlyArray<UploadChatImageAttachment>;
  readonly createdAt: string;
  readonly recipients: ReadonlyArray<GroupMemberKey>;
}): OutgoingMessage {
  const { recipients, ...message } = input;
  return {
    ...message,
    deliveries: recipients.map((memberKey, index) => ({
      memberKey,
      index,
      attempt: 0,
      state: "sending",
      error: null,
    })),
  };
}

/**
 * A lost send is repeated under the same id, which the server answers without delivering twice. A
 * refused one needs a new id, or the server would repeat the refusal forever.
 */
export function outgoingCommandId(message: OutgoingMessage, delivery: OutgoingDelivery): string {
  return `${groupMessageId(message.id, delivery.index)}.${delivery.attempt}`;
}

export const isUndelivered = ({ state }: OutgoingDelivery) =>
  state === "lost" || state === "refused";

const mapDeliveries = (
  message: OutgoingMessage,
  change: (delivery: OutgoingDelivery) => OutgoingDelivery,
): OutgoingMessage => ({ ...message, deliveries: message.deliveries.map(change) });

export function settleDelivery(
  message: OutgoingMessage,
  index: number,
  state: Exclude<OutgoingState, "sending">,
  error: string | null = null,
): OutgoingMessage {
  return mapDeliveries(message, (delivery) =>
    delivery.index === index ? { ...delivery, state, error } : delivery,
  );
}

/** Puts every undelivered copy back on its way and leaves the delivered ones alone. */
export function retryUndelivered(message: OutgoingMessage): OutgoingMessage {
  return mapDeliveries(message, (delivery) =>
    isUndelivered(delivery)
      ? {
          ...delivery,
          attempt: delivery.attempt + (delivery.state === "refused" ? 1 : 0),
          state: "sending",
          error: null,
        }
      : delivery,
  );
}

/** A send the app was closed on has no known outcome, so it comes back as lost, never as sent. */
export function restoreOutgoing(message: OutgoingMessage): OutgoingMessage {
  return mapDeliveries(message, (delivery) =>
    delivery.state === "sending" ? { ...delivery, state: "lost" } : delivery,
  );
}
