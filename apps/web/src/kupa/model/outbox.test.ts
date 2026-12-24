import { describe, expect, it } from "vite-plus/test";

import {
  outgoingCommandId,
  outgoingMessage,
  restoreOutgoing,
  retryUndelivered,
  settleDelivery,
} from "./outbox";

const sent = outgoingMessage({
  id: "0ca31581-177a-43f1-84ac-de9ad26b4719",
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

  it("does not claim that a send cut off by closing the app arrived", () => {
    expect(states(restoreOutgoing(settleDelivery(sent, 0, "sent")))).toEqual([
      "sent",
      "lost",
      "lost",
    ]);
  });
});
