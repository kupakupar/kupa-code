import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "~/test-fixtures";
import { activeCommandQuery, addressTo, writtenCommand } from "./commands";
import { deriveGroupChats, resolveRecipients } from "./rooms";

const environmentId = EnvironmentId.make("local");
const { members } = deriveGroupChats(
  ["Codex", "Claude", "Claude 2"].map((title, index) =>
    makeThreadFixture({
      environmentId,
      id: ThreadId.make(`thread-${index}`),
      title,
      group: { id: "group-1", name: "Launch" },
    }),
  ),
  [environmentId],
)[0]!;

const typing = (text: string) => activeCommandQuery(text, text.length, members);

describe("activeCommandQuery", () => {
  it("offers commands only where an agent would run one", () => {
    expect(typing("/comp")).toEqual({ kind: "command", start: 0, query: "comp" });
    expect(typing("@Claude 2 @codex /")).toEqual({ kind: "command", start: 17, query: "" });
    expect(typing("、goal")).toMatchObject({ kind: "command", query: "goal" });
    expect(typing("看看 /src")).toBeNull();
    expect(typing("/src/app.ts")).toBeNull();
    expect(typing("/goal ship it")).toBeNull();
  });

  it("offers skills anywhere, but not for an amount of money", () => {
    expect(typing("先看，$rev")).toEqual({ kind: "skill", start: 3, query: "rev" });
    expect(typing("@Codex ￥")).toMatchObject({ kind: "skill", start: 7, query: "" });
    expect(typing("$20")).toBeNull();
  });
});

describe("writtenCommand", () => {
  it("leaves out the mentions in front, which would make the command plain text", () => {
    expect(writtenCommand("@Codex /goal @Claude ships it", members)).toEqual({
      name: "goal",
      text: "/goal @Claude ships it",
    });
    expect(writtenCommand("@Codex /src/app.ts is broken", members)).toBeNull();
    expect(writtenCommand("@Nobody /compact", members)).toBeNull();
  });
});

describe("addressTo", () => {
  it("sends a command that is written again to the members who had it", () => {
    const some = members.slice(1);
    const text = addressTo(some, members, "/compact");
    expect(resolveRecipients(text, members).members).toEqual(some);
    expect(writtenCommand(text, members)?.text).toBe("/compact");
    expect(addressTo(members, members, "/compact")).toBe("/compact");
  });
});
