import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { GROUP_MESSAGE_ID, GROUP_REPLY_ID } from "@t3tools/shared/groupQuote";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { deriveTimelineEntriesFromVisibleTurnItems, type TimelineEntry } from "~/session-logic";
import { makeStreamingTimelineFixture, makeThreadFixture } from "~/test-fixtures";
import type { ChatMessage } from "~/types";
import {
  buildPeerReviewPrompt,
  canPeerReview,
  splitPeerReviewDisplay,
} from "~/kupa/model/peerReview";
import { agentTrouble } from "./agentTrouble";
import { deriveAwayDigest } from "./inbox";
import { outgoingFiles, outgoingMessage, settleDelivery } from "./outbox";
import { buildTeamworkPrompt, TEAMWORK_MODES } from "./teamwork";
import {
  deriveConversations,
  deriveGroupChats,
  filterConversations,
  groupMessageId,
  insertMention,
  isMemberRunning,
  matchesChatScope,
  isSentToGroup,
  latestActiveMember,
  latestGroupMessage,
  mergeGroupTimeline,
  quoteOf,
  resolveRecipients,
} from "~/kupa/model/rooms";
import type { AgentTrouble } from "./types";

const environmentId = EnvironmentId.make("local");

function groupOf(...titles: string[]) {
  const threads = titles.map((title, index) =>
    makeThreadFixture({
      environmentId,
      id: ThreadId.make(`thread-${index}`),
      title,
      group: { id: "group-1", name: "Launch" },
    }),
  );
  return deriveGroupChats(threads, [environmentId])[0]!;
}

function message(
  id: string,
  second: number,
  overrides: Partial<ChatMessage> = {},
): Extract<TimelineEntry, { kind: "message" }> {
  const createdAt = `2026-01-01T00:00:${String(second).padStart(2, "0")}.000Z`;
  return {
    id,
    kind: "message",
    createdAt,
    message: {
      id: MessageId.make(id),
      role: "user",
      text: id,
      runId: null,
      streaming: false,
      createdAt,
      updatedAt: createdAt,
      ...overrides,
    },
  };
}

describe("deriveGroupChats", () => {
  it("keeps two sessions of one provider apart", () => {
    const { members } = groupOf("Claude", "Claude");
    expect(members.map((member) => member.name)).toEqual(["Claude", "Claude (2)"]);
    expect(new Set(members.map((member) => member.key)).size).toBe(2);
    expect(new Set(members.map((member) => member.tone)).size).toBe(2);
  });

  it("asks for attention when only a member's subagent is waiting", () => {
    const threads = (["approval", "user_input"] as const).map((pendingSubagentRequest) => ({
      ...makeThreadFixture({
        environmentId,
        id: ThreadId.make(pendingSubagentRequest),
        group: { id: "group-1", name: "Launch" },
      }),
      pendingSubagentRequest,
    }));
    const group = deriveGroupChats(threads, [environmentId])[0]!;
    expect(group.members.map((member) => member.status)).toEqual(["needs-approval", "needs-input"]);
    expect(group.attentionCount).toBe(2);
  });
});

describe("a member whose agent cannot work", () => {
  it("says why unless it still works or waits for an answer", () => {
    const thread = {
      ...makeThreadFixture({ environmentId, id: ThreadId.make("off") }),
      group: { id: "group-1", name: "Launch" },
    };
    const status = (more: Partial<typeof thread>, trouble: AgentTrouble | null = "turned-off") =>
      deriveGroupChats([{ ...thread, ...more }], [environmentId], () => trouble)[0]!.members[0]!
        .status;
    expect(status({})).toBe("turned-off");
    expect(status({}, "not-installed")).toBe("not-installed");
    expect(status({}, null)).toBe("idle");
    expect(status({ hasPendingApprovals: true })).toBe("needs-approval");
  });

  it("goes by what its server found, and not by a check that is still open", () => {
    const provider = {
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "unknown" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    } satisfies ServerProvider;
    expect(agentTrouble(provider)).toBeNull();
    expect(agentTrouble({ ...provider, installed: false, status: "error" })).toBe("not-installed");
    expect(
      agentTrouble({ ...provider, status: "error", auth: { status: "unauthenticated" } }),
    ).toBe("signed-out");
    expect(agentTrouble({ ...provider, status: "error" })).toBe("unavailable");
    // Not reported yet, still being checked, and a sign-in nobody could verify.
    expect(agentTrouble(undefined)).toBeNull();
    expect(agentTrouble({ ...provider, installed: false, status: "warning" })).toBeNull();
    expect(agentTrouble({ ...provider, status: "warning" })).toBeNull();
  });
});

it("counts a member whose plan waits for approval, until plan mode ends", () => {
  const thread = {
    ...makeThreadFixture({ environmentId, id: ThreadId.make("plans") }),
    group: { id: "group-1", name: "Launch" },
    hasActionableProposedPlan: true,
  };
  const group = (interactionMode: "plan" | "default") =>
    deriveGroupChats([{ ...thread, interactionMode }], [environmentId])[0]!;
  expect(group("plan")).toMatchObject({ attentionCount: 1, members: [{ status: "plan-ready" }] });
  expect(group("default")).toMatchObject({ attentionCount: 0, members: [{ status: "idle" }] });
});

describe("isMemberRunning", () => {
  it("has nothing to stop when a question outlived its run", () => {
    const thread = {
      ...makeThreadFixture({ environmentId, id: ThreadId.make("asks") }),
      group: { id: "group-1", name: "Launch" },
      hasPendingUserInput: true,
    };
    const member = (status: "cancelled" | "waiting") => {
      const runtime = {
        status,
        activeRunId: null,
        activityStartedAt: undefined,
        providerInstanceId: thread.providerInstanceId,
        providerName: null,
        lastError: null,
        lastErrorClass: null,
        lastErrorCode: null,
        usageLimitResetAt: null,
        updatedAt: thread.createdAt,
      };
      return deriveGroupChats([{ ...thread, runtime }], [environmentId])[0]!.members[0]!;
    };
    expect(member("cancelled").status).toBe("needs-input");
    expect(isMemberRunning(member("cancelled"))).toBe(false);
    expect(isMemberRunning(member("waiting"))).toBe(true);
  });
});

describe("deriveConversations", () => {
  it("lists a group's sessions under the group only, beside the sessions outside it", () => {
    const group = groupOf("Claude", "Codex");
    const alone = makeThreadFixture({ environmentId, id: ThreadId.make("alone"), title: "Alone" });
    const conversations = deriveConversations(
      [group],
      [...group.members.map((member) => member.thread), alone],
      {
        connectedEnvironmentIds: [environmentId],
        delegatedUnderParent: new Set(),
        now: "2026-01-02T00:00:00.000Z",
      },
    );
    const names = (listed: typeof conversations | ReturnType<typeof filterConversations>) =>
      listed.map((item) => (item.kind === "group" ? item.group.name : item.chat.name)).toSorted();
    expect(names(conversations)).toEqual(["Alone", "Launch"]);
    expect(names(filterConversations(conversations, "codex"))).toEqual(["Launch"]);
  });
  it("requires the same group member to match the project, filter and name", () => {
    const remote = EnvironmentId.make("remote");
    const local = groupOf("Writer").members[0]!.thread;
    const group = deriveGroupChats(
      [
        local,
        {
          ...local,
          environmentId: remote,
          title: "Reviewer",
          hasPendingApprovals: true,
        },
      ],
      [environmentId, remote],
    )[0]!;
    const project = { environmentId, id: local.projectId };
    const conversations = deriveConversations(
      [group],
      [
        makeThreadFixture({
          environmentId,
          id: ThreadId.make("solo"),
          title: "Reviewer",
        }),
      ],
      {
        connectedEnvironmentIds: [environmentId, remote],
        delegatedUnderParent: new Set(),
        now: local.createdAt,
      },
    );
    expect(filterConversations(conversations, "Reviewer", "groups")).toHaveLength(1);
    expect(filterConversations(conversations, "Reviewer", "groups", project)).toHaveLength(0);
    expect(filterConversations(conversations, "Launch", "waiting", project)).toHaveLength(0);
    expect(filterConversations(conversations, "Writer", "waiting")).toHaveLength(0);
    expect(filterConversations(conversations, "Launch", "waiting")).toHaveLength(1);
    expect(
      group.members
        .filter((member) => matchesChatScope(member, "waiting", null))
        .map((member) => member.name),
    ).toEqual(["Reviewer"]);
  });
});

describe("resolveRecipients", () => {
  const { members } = groupOf("Claude", "Claude 2", "审查员");

  it.each([
    { text: "ship it", expected: ["Claude", "Claude 2", "审查员"] },
    { text: "@claude 2 look", expected: ["Claude 2"] },
    { text: "请@审查员看一下", expected: ["审查员"] },
    { text: "@Claude and @审查员", expected: ["Claude", "审查员"] },
    { text: "@Claude, then @all", expected: ["Claude", "Claude 2", "审查员"] },
    { text: "mail me@claude", expected: ["Claude", "Claude 2", "审查员"] },
  ])("sends $text to $expected", ({ text, expected }) => {
    expect(resolveRecipients(text, members).members.map((member) => member.name)).toEqual(expected);
  });

  it("reaches a member picked from the menu right after a word", () => {
    const { text, caret } = insertMention("hi", 2, 2, "Claude 2");
    expect(caret).toBe(text.length);
    expect(resolveRecipients(text, members).members.map((member) => member.name)).toEqual([
      "Claude 2",
    ]);
  });
});

describe("mergeGroupTimeline", () => {
  const shared = "0b7c1c9e-1111-4222-8333-444455556666";

  it("shows one group message once, with who has it and who has it queued", () => {
    const [first, second] = groupOf("Claude", "Codex").members;
    const items = mergeGroupTimeline([
      { member: first!, entries: [message(groupMessageId(shared, 0), 1)], queued: [] },
      {
        member: second!,
        entries: [],
        queued: [
          {
            messageId: groupMessageId(shared, 1),
            runId: RunId.make("run-1"),
            held: false,
            createdAt: "2026-01-01T00:00:01.000Z",
            text: "hi",
            attachments: [],
            sender: { createdBy: "user" },
          },
        ],
      },
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "message",
      sender: { kind: "you" },
      deliveries: [
        { memberKey: first!.key, state: "delivered" },
        { memberKey: second!.key, state: "queued" },
      ],
    });
  });

  it("joins what an outside app sent the group into one message under the app's name", () => {
    const [first, second] = groupOf("Claude", "Codex").members;
    const outsideSender = { name: "Relay" };
    const items = mergeGroupTimeline(
      [first!, second!].map((member, index) => ({
        member,
        entries: [message(groupMessageId(shared, index), 1, { createdBy: "agent", outsideSender })],
        queued: [],
      })),
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      sender: { kind: "app", name: "Relay" },
      deliveries: [{ memberKey: first!.key }, { memberKey: second!.key }],
    });
    // Only the server names an app, and never on the user's own words.
    const claimed = mergeGroupTimeline([
      {
        member: first!,
        entries: [message("typed", 1, { createdBy: "user", outsideSender })],
        queued: [],
      },
    ]);
    expect(claimed[0]).toMatchObject({ sender: { kind: "you" } });
  });

  it("leaves open who else got a message while a member's older history is not loaded", () => {
    const [first, second] = groupOf("Claude", "Codex").members;
    const older = message(groupMessageId(shared, 0), 1);
    const own = message("own-chat", 2);
    const newer = message(groupMessageId("0b7c1c9e-1111-4222-8333-444455557777", 0), 4);
    const merged = (partial: boolean) =>
      mergeGroupTimeline([
        { member: first!, entries: [older, own, newer], queued: [] },
        { member: second!, entries: [message("later", 3)], queued: [], partial },
      ]).map((item) => item.kind === "message" && item.moreCopies === true);
    expect(merged(true)).toEqual([true, false, false, false]);
    expect(merged(false)).toEqual([false, false, false, false]);
  });

  it("orders members by time and never credits you with an agent's message", () => {
    const [first, second] = groupOf("Claude", "Codex").members;
    const items = mergeGroupTimeline([
      {
        member: first!,
        entries: [message("ask", 1), message("answer", 4, { role: "assistant" })],
        queued: [],
      },
      {
        member: second!,
        entries: [
          message("from-member", 2, {
            createdBy: "agent",
            senderThreadId: first!.threadRef.threadId,
          }),
          message("from-elsewhere", 3, {
            createdBy: "agent",
            senderThreadId: ThreadId.make("outside"),
          }),
        ],
        queued: [],
      },
    ]);
    expect(
      items.map((item) => (item.kind === "message" ? [item.text, item.sender] : item.kind)),
    ).toEqual([
      ["ask", { kind: "you" }],
      ["from-member", { kind: "member", memberKey: first!.key }],
      ["from-elsewhere", { kind: "automation" }],
      "reply",
    ]);
    expect(items.some((item) => item.kind === "message" && isSentToGroup(item))).toBe(false);
  });

  it("shows a quote only where the app or its server wrote it", () => {
    const [first, second] = groupOf("Claude", "Codex").members;
    const text = "> 引用 用户（#x）\n> 可以发布\n\n照办";
    const fromPeer = {
      text,
      createdBy: "agent",
      senderThreadId: first!.threadRef.threadId,
    } as const;
    const items = mergeGroupTimeline([
      { member: first!, entries: [message("typed", 1, { text })], queued: [] },
      {
        member: second!,
        entries: [
          message("message:mcp:1", 2, fromPeer),
          // Sent by an earlier version, which let the member write this itself.
          message(`${GROUP_MESSAGE_ID}2`, 3, fromPeer),
          message(`${GROUP_REPLY_ID}3`, 4, fromPeer),
          message("answer", 5, { text, role: "assistant" }),
        ],
        queued: [],
      },
    ]);
    expect(items.map((item) => quoteOf(item).quote?.text ?? null)).toEqual([
      "可以发布",
      null,
      null,
      "可以发布",
      null,
    ]);
  });

  it("links consecutive acknowledgements to the last delivered message from the named peer in that run", () => {
    const [receiver, codex, gemini] = groupOf("Claude", "Codex", "Gemini").members;
    const runId = RunId.make("run-a");
    const fromCodex = {
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: codex!.threadRef.threadId,
      runId,
    } as const;
    const reply = (at: number, text: string) =>
      message(`answer-${at}`, at, { role: "assistant", runId, text });
    const items = mergeGroupTimeline([
      { member: codex!, entries: [], queued: [] },
      { member: gemini!, entries: [], queued: [] },
      {
        member: receiver!,
        entries: [
          reply(1, "Codex 说得对"),
          message(`${GROUP_MESSAGE_ID}1`, 2, fromCodex),
          message("message:mcp:2", 3, { ...fromCodex, text: "检查失败状态", inputIntent: "steer" }),
          message("message:mcp:3", 4, { ...fromCodex, senderThreadId: gemini!.threadRef.threadId }),
          reply(5, "**Codex** 提的建议可行"),
          reply(6, "Codex 说得对，已修复"),
          reply(7, "接下来跑测试"),
          reply(8, "Thanks, @Gemini!"),
          message(`${GROUP_REPLY_ID}4`, 9, {
            ...fromCodex,
            text: "> 引用 用户（#x）\n> 原话\n\n补个测试",
          }),
          reply(10, "按照 @Codex 的建议做了"),
        ],
        queued: [],
      },
    ]);
    const replies = items.filter((item) => item.kind === "reply");
    const source = {
      itemId: `${receiver!.key}:message:mcp:2`,
      author: "Codex",
      text: "检查失败状态",
    };
    expect(replies.map((item) => item.peerQuote)).toEqual([
      undefined,
      source,
      source,
      undefined,
      { itemId: `${receiver!.key}:message:mcp:3`, author: "Gemini", text: "message:mcp:3" },
      { itemId: `${receiver!.key}:${GROUP_REPLY_ID}4`, author: "Codex", text: "补个测试" },
    ]);
    expect(quoteOf(replies[2]!)).toEqual({ quote: null, text: "Codex 说得对，已修复" });
  });

  it("never guesses a source from a name alone, another run or a mention in passing", () => {
    const [receiver, sender, other] = groupOf("Claude", "Codex", "Gemini").members;
    const runId = RunId.make("run-b");
    const peer = { createdBy: "agent", senderThreadId: sender!.threadRef.threadId, runId } as const;
    const answers = [
      "已通知 Codex",
      "等 Codex 跑完",
      "Codex2 说得对",
      "Codex 和 Gemini 都提过",
      "**@Codex**、@Gemini",
      "Codex 提到\n> 已有引用",
      "Codex and Gemini agree",
      "> 引用 用户（#x）\n> 原话\n\nCodex 说得对",
    ];
    const items = mergeGroupTimeline([
      { member: sender!, entries: [], queued: [] },
      { member: other!, entries: [], queued: [] },
      {
        member: receiver!,
        entries: [
          message("other-run", 1, { ...peer, runId: RunId.make("run-a") }),
          message("outside", 2, { ...peer, senderThreadId: ThreadId.make("outside") }),
          message("user", 3, { ...peer, createdBy: "user", text: "Codex" }),
          message("before", 4, { role: "assistant", text: "同意 Codex", runId }),
          message("message:mcp:5", 5, peer),
          ...answers.map((text, i) => message(`a${i}`, i + 6, { text, role: "assistant", runId })),
          message("no-run", 15, { role: "assistant", text: "Codex 说得对" }),
        ],
        queued: [],
      },
    ]);
    expect(items.some((item) => item.kind === "reply" && item.peerQuote !== undefined)).toBe(false);
  });

  it("quotes the message a run read in a peer's chat", () => {
    const [receiver, codex] = groupOf("Claude", "Codex").members;
    const runId = RunId.make("run-c");
    const said = (id: string, second: number, text: string) => ({
      ...message(id, second, { role: "assistant", text }),
      projectedItem: { item: { id: `item:${id}`, type: "assistant_message" } },
    });
    const readBy = (
      reads: ReadonlyArray<object>,
      answer = "Codex 说得对",
      status = "completed",
    ) => {
      const items = mergeGroupTimeline([
        {
          member: codex!,
          entries: [
            said("first", 1, "先查日志"),
            said("report", 3, "测试漏了失败的命令"),
            said("later", 6, "又想到一点"),
          ] as unknown as ReadonlyArray<TimelineEntry>,
          queued: [],
        },
        {
          member: receiver!,
          entries: [
            message("message:mcp:1", 2, {
              runId,
              createdBy: "agent",
              senderThreadId: codex!.threadRef.threadId,
            }),
            ...reads.map(
              (input, index) =>
                ({
                  id: `read-${index}`,
                  kind: "work",
                  createdAt: "2026-01-01T00:00:04.000Z",
                  entry: {
                    id: `read-${index}`,
                    runId,
                    structuredPayload: {
                      type: "dynamic_tool",
                      toolName: "mcp__kupa-code__t3_thread_read",
                      status,
                      input,
                    },
                  },
                }) as unknown as TimelineEntry,
            ),
            message("answer", 7, { runId, role: "assistant", text: answer }),
          ],
          queued: [],
        },
      ]);
      const reply = items.find(({ id }) => id === `${receiver!.key}:answer`);
      return reply?.kind === "reply" ? reply.peerQuote?.itemId : null;
    };
    const { threadId } = codex!.threadRef;
    const open = (id: string) => ({ threadId, itemId: `item:${id}` });
    const sentToIt = `${receiver!.key}:message:mcp:1`;

    expect(readBy([{ threadId }])).toBe(`${codex!.key}:report`);
    expect(readBy([{ threadId }], "已读完，接着修")).toBeUndefined();
    // Opened by id, an older message is the one answered.
    expect(readBy([{ threadId }, open("first")])).toBe(`${codex!.key}:first`);
    expect(readBy([open("first"), { threadId }])).toBe(`${codex!.key}:report`);
    // Which one is meant is not known, or nothing was read: only what it was sent is certain.
    expect(readBy([open("first"), open("report")])).toBe(sentToIt);
    expect(readBy([{ threadId }, { threadId, beforePosition: 9 }])).toBe(sentToIt);
    expect(readBy([{ threadId }], "Codex 说得对", "failed")).toBe(sentToIt);
    // Another chat, or the same id on another machine, says nothing about this member.
    for (const input of [{ threadId: "other" }, { threadId, environmentId: "elsewhere" }])
      expect(readBy([input])).toBe(sentToIt);
  });

  it("quotes no message when several from one peer started the run together", () => {
    const [receiver, codex] = groupOf("Claude", "Codex").members;
    const runId = RunId.make("batch");
    const sent = (id: string, second: number, startedAt: string) =>
      ({
        ...message(id, second, {
          runId,
          createdBy: "agent",
          senderThreadId: codex!.threadRef.threadId,
        }),
        projectedItem: {
          item: { id, type: "user_message", startedAt: DateTime.makeUnsafe(startedAt) },
        },
      }) as unknown as TimelineEntry;
    const quoted = (secondStartedAt: string) => {
      const items = mergeGroupTimeline([
        { member: codex!, entries: [], queued: [] },
        {
          member: receiver!,
          entries: [
            sent("message:mcp:1", 1, "2026-01-01T00:00:05.000Z"),
            sent("message:mcp:2", 2, secondStartedAt),
            message("answer", 9, { runId, role: "assistant", text: "Codex 说得对" }),
          ],
          queued: [],
        },
      ]);
      const reply = items.find(({ kind }) => kind === "reply");
      return reply?.kind === "reply" ? reply.peerQuote?.itemId : null;
    };
    expect(quoted("2026-01-01T00:00:05.000Z")).toBeUndefined();
    expect(quoted("2026-01-01T00:00:07.000Z")).toBe(`${receiver!.key}:message:mcp:2`);
  });

  it("does not pull a quote across group or project boundaries", () => {
    const [receiver, sender] = groupOf("Claude", "Codex").members;
    const runId = RunId.make("shared");
    for (const thread of [
      { ...sender!.thread, group: { id: "elsewhere", name: "Other" } },
      { ...sender!.thread, projectId: ProjectId.make("another-project") },
    ]) {
      const items = mergeGroupTimeline([
        { member: { ...sender!, thread }, entries: [], queued: [] },
        {
          member: receiver!,
          entries: [
            message("message:mcp:1", 1, {
              runId,
              createdBy: "agent",
              senderThreadId: sender!.threadRef.threadId,
            }),
            message("response", 2, { runId, role: "assistant", text: "同意 Codex" }),
          ],
          queued: [],
        },
      ]);
      expect(items.at(-1)).not.toHaveProperty("peerQuote");
    }
  });
});

describe("messages only this app knows about", () => {
  const shared = "11111111-2222-4333-8444-555555555555";
  const [first, second] = groupOf("Claude", "Codex").members;
  const outgoing = outgoingMessage({
    id: shared,
    groupId: "group-1",
    text: "hi",
    images: [],
    createdAt: "2026-01-01T00:00:01.000Z",
    recipients: [first!.key, second!.key],
  });

  it("show at once, and join the server's copy instead of doubling it", () => {
    const local = { outgoing: [outgoing], recalled: [] };
    const before = mergeGroupTimeline([], local);
    expect(before).toMatchObject([{ kind: "message", id: shared, deliveries: [] }]);

    const failed = settleDelivery(settleDelivery(outgoing, 0, "lost"), 1, "lost");
    const after = mergeGroupTimeline(
      [{ member: first!, entries: [message(groupMessageId(shared, 0), 1)], queued: [] }],
      { outgoing: [failed], recalled: [] },
    );
    expect(after).toHaveLength(1);
    // Claude's copy is on the server, so only Codex still counts as not delivered.
    expect(after[0]).toMatchObject({ outgoing: [{ memberKey: second!.key, state: "lost" }] });
  });

  it("keep a recalled message as a note in its old place", () => {
    const items = mergeGroupTimeline(
      [{ member: first!, entries: [message("later", 5)], queued: [] }],
      {
        outgoing: [],
        recalled: [{ id: shared, createdAt: "2026-01-01T00:00:02.000Z", text: "hi", quote: null }],
      },
    );
    expect(items.map((item) => item.kind)).toEqual(["recalled", "message"]);
  });

  it("keep a partly recalled message as one bubble, with the copy still waiting to be resent", () => {
    const [claude, codex, gemini] = groupOf("Claude", "Codex", "Gemini").members;
    const sent = outgoingMessage({
      id: shared,
      groupId: "group-1",
      text: "hi",
      images: [],
      createdAt: "2026-01-01T00:00:01.000Z",
      recipients: [claude!.key, codex!.key, gemini!.key],
    });
    const recalled = [
      {
        id: shared,
        createdAt: "2026-01-01T00:00:01.000Z",
        text: "hi",
        quote: null,
        from: [claude!.key],
      },
    ];
    const reader = {
      member: codex!,
      entries: [message(groupMessageId(shared, 1), 1)],
      queued: [],
    };
    const outgoing = [settleDelivery(settleDelivery(sent, 0, "sent"), 2, "lost")];
    expect(mergeGroupTimeline([reader], { outgoing, recalled })).toMatchObject([
      {
        kind: "message",
        deliveries: [{ memberKey: codex!.key }],
        outgoing: [{ memberKey: gemini!.key, state: "lost" }],
        recalledFrom: [claude!.key],
      },
    ]);
    // Codex had read it, but that part of its history is not loaded.
    const unread = { member: codex!, entries: [message("later", 5)], queued: [], partial: true };
    const kept = recalled.map((message) => ({ ...message, elsewhere: true }));
    expect(mergeGroupTimeline([unread], { outgoing: [], recalled: kept })).toMatchObject([
      { kind: "message", id: shared, text: "hi", recalledFrom: [claude!.key] },
      { kind: "message" },
    ]);
    // Once nobody has it, only the note is left.
    expect(mergeGroupTimeline([], { outgoing: [], recalled })).toMatchObject([
      { kind: "recalled", id: `recalled:${shared}` },
    ]);
  });

  it("shows a finished compaction as a divider without its command, and a failed one as a step", () => {
    const member = groupOf("Claude").members[0]!;
    const row = makeStreamingTimelineFixture().visibleTurnItems.at(-1)!;
    if (row.item.type !== "assistant_message") throw new Error("Expected assistant fixture");
    const { item } = row;
    const itemsAfter = (status: "completed" | "failed") =>
      mergeGroupTimeline([
        {
          member,
          entries: [
            message("command", 1, { text: "/compact" }),
            ...deriveTimelineEntriesFromVisibleTurnItems({
              visibleTurnItems: [
                {
                  ...row,
                  item: {
                    ...item,
                    type: "compaction",
                    status,
                    driver: null,
                    beforeTokenCount: 900,
                  },
                },
              ],
              optimisticMessages: [],
            }),
          ],
          queued: [],
        },
      ]);
    expect(itemsAfter("completed")).toMatchObject([
      { kind: "notice", notice: { type: "compaction", running: false, tokensBefore: 900 } },
    ]);
    expect(itemsAfter("failed")).toMatchObject([{ kind: "activity" }]);
  });

  it("does not count resuming the thread as a step, unless there are details to read", () => {
    const member = groupOf("Claude").members[0]!;
    const resumed = (detail?: string) =>
      mergeGroupTimeline([
        {
          member,
          entries: [
            {
              id: "resumed",
              kind: "work",
              createdAt: "2026-01-01T00:00:01.000Z",
              entry: {
                label: "Resumed thread",
                structuredPayload: { type: "notification", source: { kind: "system" }, detail },
              },
            } as unknown as TimelineEntry,
          ],
          queued: [],
        },
      ]);
    expect(resumed()).toMatchObject([
      { kind: "notice", notice: { type: "system", text: "Resumed thread" } },
    ]);
    expect(resumed("Background work stopped")).toMatchObject([{ kind: "activity" }]);
  });

  it("leaves only a member's newest plan open, until it is carried out", () => {
    const member = groupOf("Claude").members[0]!;
    const plan = (id: string, status: "active" | "completed") =>
      ({
        id,
        kind: "proposed-plan",
        createdAt: "2026-01-01T00:00:01.000Z",
        proposedPlan: { id, planMarkdown: id, status },
      }) as unknown as TimelineEntry;
    const open = (...entries: TimelineEntry[]) =>
      mergeGroupTimeline([{ member, entries, queued: [] }]).flatMap((item) =>
        item.kind === "plan" && item.unanswered ? [item.markdown] : [],
      );
    expect(open(plan("first", "active"), plan("second", "active"))).toEqual(["second"]);
    expect(open(plan("first", "active"), plan("second", "completed"))).toEqual([]);
  });

  it("shows a stop once, and names a request that waits in the member's own chat", () => {
    const member = groupOf("Claude").members[0]!;
    const { id: runId } = makeStreamingTimelineFixture().visibleTurnItems.at(-1)!.item;
    const event = (type: string) =>
      ({
        id: type,
        kind: "event",
        createdAt: "2026-01-01T00:00:01.000Z",
        projectedItem: { item: { id: runId, type } },
      }) as unknown as TimelineEntry;
    const entries = ["run_interrupt_request", "run_interrupt_result", "secret_request"].map(event);
    expect(mergeGroupTimeline([{ member, entries, queued: [] }])).toMatchObject([
      { kind: "notice", notice: { type: "stopped" } },
      { kind: "native", entryKind: "request" },
    ]);
  });
});

describe("latestGroupMessage", () => {
  it("previews the newest message with its sender, skipping empty replies and tool steps", () => {
    const [first, second] = groupOf("Claude", "Codex").members;
    const preview = (...entries: TimelineEntry[]) =>
      latestGroupMessage(
        mergeGroupTimeline([
          { member: first!, entries, queued: [] },
          { member: second!, entries: [], queued: [] },
        ]),
      );
    const step: TimelineEntry = {
      id: "step",
      kind: "work",
      createdAt: "2026-01-01T00:00:09.000Z",
      entry: { id: "step", createdAt: "2026-01-01T00:00:09.000Z", label: "Ran", tone: "tool" },
    };
    expect(preview(step)).toBeNull();
    expect(
      preview(
        message("ask", 1),
        message("**done**", 2, { role: "assistant" }),
        message("blank", 3, { role: "assistant", text: " " }),
        step,
      ),
    ).toEqual({
      sender: { kind: "member", memberKey: first!.key },
      text: "**done**",
      markdown: true,
    });
    expect(
      preview(
        message("review", 1, {
          createdBy: "agent",
          senderThreadId: second!.threadRef.threadId,
        }),
      ),
    ).toEqual({
      sender: { kind: "member", memberKey: second!.key },
      text: "review",
      markdown: false,
    });
  });
});

describe("latestActiveMember", () => {
  it("picks the member whose thread moved last", () => {
    const threads = ["09:00", "11:00", "10:00"].map((time, index) =>
      makeThreadFixture({
        environmentId,
        id: ThreadId.make(`thread-${index}`),
        title: `Member ${index}`,
        group: { id: "group-1", name: "Launch" },
        latestUserMessageAt: `2026-01-02T${time}:00.000Z`,
      }),
    );
    const group = deriveGroupChats(threads, [environmentId])[0]!;
    expect(latestActiveMember(group)?.name).toBe("Member 1");
  });
});

describe("deriveAwayDigest", () => {
  it("counts what ended while the user was away, and nothing from before", () => {
    const threads = ["08:59", "09:30"].map((time, index) => ({
      ...makeThreadFixture({ environmentId, id: ThreadId.make(`thread-${index}`) }),
      latestRun: {
        runId: RunId.make(`run-${index}`),
        status: "completed" as const,
        requestedAt: "2026-01-02T08:00:00.000Z",
        startedAt: "2026-01-02T08:00:00.000Z",
        completedAt: `2026-01-02T${time}:00.000Z`,
        assistantMessageId: null,
      },
    }));
    const digest = deriveAwayDigest(
      deriveConversations([], threads, {
        connectedEnvironmentIds: [environmentId],
        delegatedUnderParent: new Set(),
        now: "2026-01-02T10:00:00.000Z",
      }),
      {
        since: "2026-01-02T09:00:00.000Z",
        until: "2026-01-02T10:00:00.000Z",
      },
    );
    expect(digest.finished.map(({ chat }) => chat.threadRef.threadId)).toEqual(["thread-1"]);
    expect(digest.failed).toEqual([]);
  });
});

describe("files in a group message", () => {
  it("go to each member as the copy its own server holds", () => {
    const remote = EnvironmentId.make("remote");
    const files = [
      {
        key: "a",
        name: "a.pdf",
        mimeType: "application/pdf",
        sizeBytes: 3,
        ids: { [environmentId]: "pending-local" },
      },
    ];
    expect(outgoingFiles({ files }, environmentId)).toMatchObject([{ id: "pending-local" }]);
    expect(outgoingFiles({ files }, remote)).toEqual([]);
  });
});

describe("teamwork prompts", () => {
  it("fold away behind the user's own words in every mode", () => {
    const { members } = groupOf("Claude", "Codex");
    for (const mode of TEAMWORK_MODES) {
      const prompt = buildTeamworkPrompt(
        mode,
        "Fix the queue",
        members,
        "7841bdad-21d1-49e9-a40c-8224ad5932a4",
      )!;
      expect(splitPeerReviewDisplay(prompt)?.task).toBe("Fix the queue");
    }
  });

  it("ask members to message each other only where they can", () => {
    const [a, b] = groupOf("Claude", "Codex").members;
    const busy = [a!, { ...b!, status: "working" as const }];
    expect(buildTeamworkPrompt("split", "Fix", busy, "round-1")).toBeNull();
    expect(buildTeamworkPrompt("compare", "Fix", busy, "round-1")).not.toContain(
      "kupa_group_message",
    );
    expect(buildTeamworkPrompt("compare", "Fix", [a!], "round-1")).toBeNull();
  });
});

describe("native peer review scope", () => {
  it("prepares one bounded review target per distinct same-project group member", () => {
    const { members } = groupOf("Claude", "Codex", "Gemini");
    const prompt = buildPeerReviewPrompt("Review the queue", members, "round-1");
    expect(canPeerReview(members)).toBe(true);
    expect(prompt).toContain('"threadId":"thread-0","reviewTarget":"thread-1"');
    expect(prompt).toContain('"threadId":"thread-2","reviewTarget":"thread-0"');
    expect(prompt).toContain("kupa_group_peers({groupId})");
    expect(prompt).toContain(
      "kupa_group_message({groupId,threadId:reviewTarget,message,clientRequestId})",
    );
    expect(prompt).not.toMatch(/(?:kupa|t3)_thread_send/);
  });
  it("collapses only generated review metadata and preserves the full original prompt", () => {
    const { members } = groupOf("Claude", "Codex");
    const original = buildPeerReviewPrompt(
      "Review the queue",
      members,
      "7841bdad-21d1-49e9-a40c-8224ad5932a4",
    )!;
    const shown = splitPeerReviewDisplay(original)!;
    expect(shown.task).toBe("Review the queue");
    expect(`${shown.task}\n\n${shown.instructions}`).toBe(original);
    expect(splitPeerReviewDisplay("Ordinary task\n\n---\nother notes")).toBeNull();
  });
  it("refuses duplicate, busy or out-of-group members", () => {
    const { members } = groupOf("Claude", "Codex");
    const [a, b] = members;
    expect(buildPeerReviewPrompt("Review", [a!, a!], "round-1")).toBeNull();
    expect(canPeerReview([a!, { ...b!, status: "working" }])).toBe(false);
    expect(
      canPeerReview([
        a!,
        { ...b!, thread: { ...b!.thread, group: { id: "different", name: "Other" } } },
      ]),
    ).toBe(false);
  });
});
