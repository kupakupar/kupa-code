import { describe, expect, it } from "vite-plus/test";

import {
  outgoingCommandId,
  outgoingMessage,
  restoreOutgoing,
  retryUndelivered,
  settleDelivery,
  storableOutgoing,
} from "./outbox";

const sent = outgoingMessage({
  id: "11111111-2222-4333-8444-555555555555",
  groupId: "group-1",
  text: "hi",
  images: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  recipients: ["claude", "codex", "gemini"],
});
const states = (message: typeof sent) => message.deliveries.map(({ state }) => state);
const ids = (message: typeof sent) =>
  message.deliveries.map((delivery) => outgoingCommandId(message, delivery));

describe("sending again", () => {
  it("repeats a lost copy under its id, a refused one under a new id, and no delivered one", () => {
    const ended = settleDelivery(
      settleDelivery(settleDelivery(sent, 0, "sent"), 1, "lost", "offline"),
      2,
      "refused",
      "archived",
    );
    const again = retryUndelivered(ended);
    expect(states(again)).toEqual(["sent", "sending", "sending"]);
    expect(ids(again)[1]).toBe(ids(sent)[1]);
    expect(ids(again)[2]).not.toBe(ids(sent)[2]);
  });

  it("keeps an undelivered message whose images do not fit, and never resends it without them", () => {
    const image = {
      type: "image" as const,
      name: "a.png",
      mimeType: "image/png",
      sizeBytes: 9,
      dataUrl: "x".repeat(20),
    };
    const failed = settleDelivery({ ...sent, images: [image] }, 0, "lost");
    const [stored] = storableOutgoing([failed], 10);
    expect(stored).toMatchObject({ text: "hi", images: [], imagesLost: true });
    expect(states(retryUndelivered(stored!))).toEqual(states(stored!));
    expect(storableOutgoing([failed], 20)).toEqual([failed]);
  });

  it("does not claim that a send cut off by closing the app arrived", () => {
    expect(states(restoreOutgoing(settleDelivery(sent, 0, "sent")))).toEqual([
      "sent",
      "lost",
      "lost",
    ]);
  });
});
