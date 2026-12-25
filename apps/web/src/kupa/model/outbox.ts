import {
  ChatAttachmentId,
  type ChatFileAttachment,
  type EnvironmentId,
  type UploadChatImageAttachment,
} from "@t3tools/contracts";

import type { MessageNote } from "./notes";
import { withUncheckedQuote } from "./quote";
import { groupMessageId } from "./rooms";
import type { GroupMemberKey, StagedFile, WhileWorking } from "./types";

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
  /** This member's server does not hold the quoted message, so its copy must not ask to look it up. */
  readonly uncheckedQuote?: boolean;
}

export interface OutgoingMessage {
  readonly id: string;
  readonly groupId: string;
  readonly text: string;
  readonly images: ReadonlyArray<UploadChatImageAttachment>;
  /** Absent on messages kept by versions that only sent images. */
  readonly files?: ReadonlyArray<StagedFile>;
  readonly notes?: ReadonlyArray<MessageNote>;
  readonly createdAt: string;
  readonly deliveries: ReadonlyArray<OutgoingDelivery>;
  /** Absent on messages kept by versions that always steered. */
  readonly whileWorking?: WhileWorking;
  /** Its images were too large to keep when the app closed, so sending it again would lack them. */
  readonly imagesLost?: boolean;
}

export function outgoingMessage(input: {
  readonly id: string;
  readonly groupId: string;
  readonly text: string;
  readonly images: ReadonlyArray<UploadChatImageAttachment>;
  readonly files?: ReadonlyArray<StagedFile>;
  readonly notes?: ReadonlyArray<MessageNote>;
  readonly createdAt: string;
  readonly recipients: ReadonlyArray<GroupMemberKey>;
  readonly uncheckedQuoteFor?: ReadonlyArray<GroupMemberKey>;
  readonly whileWorking?: WhileWorking;
}): OutgoingMessage {
  const { recipients, uncheckedQuoteFor = [], ...message } = input;
  return {
    ...message,
    deliveries: recipients.map((memberKey, index) => ({
      memberKey,
      index,
      attempt: 0,
      state: "sending",
      error: null,
      ...(uncheckedQuoteFor.includes(memberKey) ? { uncheckedQuote: true } : {}),
    })),
  };
}

/** The message's files as one environment holds them. Without one, it holds the first upload's. */
export function outgoingFiles(
  { files = [] }: Pick<OutgoingMessage, "files">,
  environmentId?: EnvironmentId,
): ReadonlyArray<ChatFileAttachment> {
  return files.flatMap(({ name, mimeType, sizeBytes, ids }) => {
    const id = environmentId === undefined ? Object.values(ids)[0] : ids[environmentId];
    return id === undefined
      ? []
      : [{ type: "file" as const, id: ChatAttachmentId.make(id), name, mimeType, sizeBytes }];
  });
}

export function outgoingText(message: OutgoingMessage, delivery: OutgoingDelivery): string {
  return delivery.uncheckedQuote === true ? withUncheckedQuote(message.text) : message.text;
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
  if (message.imagesLost === true) return message;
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

const imageChars = (images: OutgoingMessage["images"]) =>
  images.reduce((total, image) => total + image.dataUrl.length, 0);

/**
 * What to keep of the messages not every member has. One whose images do not fit stays without
 * them and says so: dropping it would lose the text and the fact that it never arrived.
 */
export function storableOutgoing(
  messages: ReadonlyArray<OutgoingMessage>,
  maxImageChars: number,
): ReadonlyArray<OutgoingMessage> {
  return messages.flatMap((message) => {
    if (message.deliveries.every(({ state }) => state === "sent")) return [];
    return imageChars(message.images) <= maxImageChars
      ? [message]
      : [{ ...message, images: [], imagesLost: true }];
  });
}

/** A send the app was closed on has no known outcome, so it comes back as lost, never as sent. */
export function restoreOutgoing(message: OutgoingMessage): OutgoingMessage {
  return mapDeliveries(message, (delivery) =>
    delivery.state === "sending" ? { ...delivery, state: "lost" } : delivery,
  );
}
