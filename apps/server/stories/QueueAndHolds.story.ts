import { assert, describe, it } from "@effect/vitest";
import {
  ChatAttachmentId,
  ChatFileAttachment,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  ProviderInstanceId,
  ScheduledTaskId,
} from "@t3tools/contracts";

import { Provider, Story, Thread } from "../testkit/story/Story.ts";

const codexModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
const altModel = { instanceId: ProviderInstanceId.make("codex_alt"), model: "gpt-5.5" };
const claudeModel = { instanceId: ProviderInstanceId.make("claude"), model: "claude-sonnet-4-6" };

describe("Spec: Queue and Holds", () => {
  it.effect(
    "starts consecutive peer messages together without crossing a user or model boundary",
    () => {
      const story = Story.make({ name: "queue-peer-batch", defaultModel: codexModel });
      const group = { id: "review", name: "Review" };
      const a = Thread.ref("peer-a");
      const b = Thread.ref("peer-b");
      const t = Thread.ref("recipient");
      const notes = ChatFileAttachment.make({
        type: "file",
        id: ChatAttachmentId.make("review-file-12345678-1234-1234-1234-123456789abc"),
        name: "review.txt",
        mimeType: "text/plain",
        sizeBytes: 10,
      });
      const peer = (senderThreadId: typeof a) =>
        ({
          createdBy: "agent",
          creationSource: "mcp",
          senderThreadId,
          explicitQueue: true,
        }) as const;
      return story(
        Story.when(
          Thread.create(a, { group }),
          Thread.create(b, { group }),
          Thread.create(t, { group }),
        ),
        Story.when(Thread.send(t, "busy")),
        Story.turnStarts(t, "busy"),
        Story.when(
          Thread.queue(t, "first review", peer(a)),
          Thread.queue(t, "recalled", peer(a)),
          Thread.queue(t, "draft", peer(b)),
          Thread.queue(t, "user instruction"),
          Thread.queue(t, "third review", peer(a)),
          Thread.queue(t, "pinned", { ...peer(b), modelSelection: codexModel }),
        ),
        Story.when(Thread.cancelQueued(t, 1)),
        Story.when(Thread.editQueued(t, 1, { text: "second review", attachments: [notes] })),
        Story.emit(Provider.turnCompleted(t)),
        Story.turnStarts(t, /peer-a[\s\S]*first review[\s\S]*peer-b[\s\S]*second review$/),
        Story.projection(t, (p) => {
          const active = p.runs.find((run) => run.status === "running")!;
          const prompts = p.turnItems.filter(
            (item) => item.runId === active.id && item.type === "user_message",
          );
          const messages = p.messages.filter((m) => m.runId === active.id && m.role === "user");
          assert.lengthOf(messages, 2);
          assert.deepEqual(
            prompts.map((item) => item.type === "user_message" && item.attachments),
            [[], [notes]],
          );
          assert.sameMembers(
            messages.map((m) => m.senderThreadId),
            [a, b],
          );
          assert.deepEqual(
            prompts.map((item) => item.type === "user_message" && item.messageId),
            [
              messages.find((m) => m.senderThreadId === a)!.id,
              messages.find((m) => m.senderThreadId === b)!.id,
            ],
          );
        }),
        Story.emit(Provider.turnCompleted(t)),
        Story.turnStarts(t, "user instruction"),
        Story.emit(Provider.turnCompleted(t)),
        Story.turnStarts(t, /third review$/),
        Story.emit(Provider.turnCompleted(t)),
        Story.turnStarts(t, /pinned$/),
        Story.emit(Provider.turnCompleted(t)),
      );
    },
  );

  it.effect.each([true, false])(
    "resumes the entire peer batch only when not delivered (accepted = %s)",
    (accepted) => {
      const story = Story.make({
        name: "peer-resume",
        providers: { codex: { supportsResumeTurn: true } },
      });
      const group = { id: "resume", name: "Resume" };
      const senderThreadId = Thread.ref("author");
      const t = Thread.ref("waiting");
      const peer = { createdBy: "agent", creationSource: "mcp", senderThreadId } as const;
      const both = /one finding[\s\S]*another finding$/;
      return story(
        Story.when(Thread.create(senderThreadId, { group }), Thread.create(t, { group })),
        Story.when(Thread.send(t, "busy")),
        Story.turnStarts(t, "busy"),
        Story.when(Thread.queue(t, "one finding", peer), Thread.queue(t, "another finding", peer)),
        Story.emit(Provider.turnCompleted(t)),
        Story.turnStarts(t, both),
        Story.emit(Provider.turnInterrupted(t, accepted ? {} : { promptDropped: true })),
        Story.when(Thread.continue(t)),
        accepted
          ? [
              Story.call(Provider.resumeTurn, { threadId: t }),
              Story.succeed(Provider.resumeTurn),
              Story.emit(Provider.turnRunning(t)),
            ]
          : Story.turnStarts(t, both),
        Story.emit(Provider.turnCompleted(t)),
        Story.runs(t, ["completed", "interrupted", "cancelled", "completed"]),
      );
    },
  );

  it.effect(
    "recovers a bounded peer batch without draining past an uncertain network failure",
    () => {
      const story = Story.make({ name: "batch-recovery", continueThreadsAfterServerUpdate: true });
      const group = { id: "build", name: "Build" };
      const senderThreadId = Thread.ref("builder");
      const t = Thread.ref("tester");
      const queue = (text: string) =>
        Thread.queue(t, text, { createdBy: "agent", creationSource: "mcp", senderThreadId });
      return story(
        Story.when(Thread.create(t, { group }), Thread.create(senderThreadId, { group })),
        Story.when(Thread.send(t, "busy")),
        Story.turnStarts(t),
        Story.when(queue("first"), queue("second"), queue("x".repeat(16_000))),
        Story.emit(Provider.turnCompleted(t)),
        Story.turnStarts(t, /first[\s\S]*second$/),
        Story.reconcile("startup"),
        Story.turnStarts(t, /^(?![\s\S]*(first|second))/),
        Story.emit(Provider.turnFailed(t, { message: "ECONNRESET after upstream 502" })),
        Story.advance("1 minute"),
        Story.resumeQueuedRuns(),
        Story.runs(t, ["completed", "cancelled", "cancelled", "queued:held", "failed"]),
      );
    },
  );

  it.effect("leaves the seventh peer message queued across a usage limit", () => {
    const story = Story.make({
      name: "peer-limit",
      defaultModel: claudeModel,
      providers: { claude: { driver: "claude", supportsResumeTurn: true } },
    });
    const group = { id: "quota", name: "Quota" };
    const senderThreadId = Thread.ref("reviewer");
    const t = Thread.ref("worker");
    const queue = (text: string) =>
      Thread.queue(t, text, { createdBy: "agent", creationSource: "mcp", senderThreadId });
    return story(
      Story.when(Thread.create(t, { group }), Thread.create(senderThreadId, { group })),
      Story.when(Thread.send(t, "busy")),
      Story.turnStarts(t),
      Story.when(
        queue("first"),
        queue("second"),
        queue("third"),
        queue("fourth"),
        queue("fifth"),
        queue("sixth"),
        queue("seventh"),
      ),
      Story.emit(Provider.turnCompleted(t)),
      Story.turnStarts(t, /first[\s\S]*second[\s\S]*third[\s\S]*fourth[\s\S]*fifth[\s\S]*sixth$/),
      Story.emit(
        Provider.turnFailed(t, { message: "Usage limit", class: "usage_limit", resetInMs: 60_000 }),
      ),
      Story.resumeQueuedRuns(),
      Story.runs(t, [
        "completed",
        "failed",
        "cancelled",
        "cancelled",
        "cancelled",
        "cancelled",
        "cancelled",
        "queued",
      ]),
      Story.advance("2 minutes"),
      Story.resumeQueuedRuns(),
      Story.when(Thread.continue(t)),
      Story.call(Provider.resumeTurn, { threadId: t }),
      Story.succeed(Provider.resumeTurn),
      Story.emit(Provider.turnRunning(t)),
      Story.emit(Provider.turnCompleted(t)),
      Story.turnStarts(t, /^(?![\s\S]*first)[\s\S]*seventh$/),
      Story.emit(Provider.turnCompleted(t)),
    );
  });

  it.effect("keeps peer prompts together when the provider refuses a turn before delivery", () => {
    const story = Story.make({ name: "peer-start-failure" });
    const group = { id: "recover", name: "Recover" };
    const senderThreadId = Thread.ref("reviewer");
    const t = Thread.ref("worker");
    const peer = { createdBy: "agent", creationSource: "mcp", senderThreadId } as const;
    return story(
      Story.when(Thread.create(t, { group }), Thread.create(senderThreadId, { group })),
      Story.when(Thread.send(t, "active")),
      Story.turnStarts(t),
      Story.when(Thread.queue(t, "alpha", peer), Thread.queue(t, "beta", peer)),
      Story.emit(Provider.turnCompleted(t)),
      Story.call(Provider.startTurn, { threadId: t, text: /alpha[\s\S]*beta$/ }),
      Story.fail(Provider.startTurn, Provider.startError("502", { refusedBeforePrompt: true })),
      Story.advance("1 minute"),
      Story.runs(t, ["completed", "failed", "cancelled"]),
      Story.projection(t, (p) => {
        const failed = p.runs.find((run) => run.status === "failed")!;
        assert.sameMembers(
          p.messages.filter((m) => m.runId === failed.id && m.role === "user").map((m) => m.text),
          ["alpha", "beta"],
        );
      }),
    );
  });

  it.effect.each(["provider_error", "usage_limit"] as const)(
    "holds a queued message after a %s failure until resumed or reset passes",
    (failureClass) => {
      const story = Story.make({ name: `queue-hold-${failureClass}` });
      const t1 = Thread.ref(`queue-hold-${failureClass}`);
      return story(
        Story.runningTurn(t1, "active"),
        Story.when(Thread.queue(t1, "queued")),
        Story.emit(
          Provider.turnFailed(t1, {
            message: "Provider failed",
            class: failureClass,
            code: "provider_failed",
            ...(failureClass === "usage_limit" ? { resetInMs: 60 * 60_000 } : {}),
          }),
        ),
        ...(failureClass === "provider_error"
          ? [
              Story.runs(t1, ["failed", "queued:held"]),
              Story.when(Thread.resumeQueue(t1)),
              Story.turnStarts(t1, "queued"),
              Story.emit(Provider.turnCompleted(t1)),
              Story.runs(t1, ["failed", "completed"]),
            ]
          : [
              Story.resumeQueuedRuns(),
              Story.runs(t1, ["failed", "queued"]),
              Story.projection(t1, (p) => {
                assert.isFalse(p.turnItems.some((item) => item.runId === p.runs[1]?.id));
              }),
              Story.when(Thread.resumeQueue(t1)),
              Story.rejected("OrchestratorDispatchError", /Continue the limited thread/),
              Story.runs(t1, ["failed", "queued"]),
            ]),
      );
    },
  );

  it.effect("releases held agent messages once a later run completes, not the user's", () => {
    const story = Story.make({ name: "queue-release-held-agent" });
    const t1 = Thread.ref("held-agent");
    return story(
      Story.runningTurn(t1, "active"),
      Story.when(
        Thread.queue(t1, "agent-issue", { createdBy: "agent", creationSource: "server" }),
        Thread.queue(t1, "user-follow-up"),
      ),
      Story.emit(Provider.turnFailed(t1, { message: "transient 502" })),
      Story.runs(t1, ["failed", "queued:held", "queued:held"]),

      // A new turn completing releases the held agent message while leaving the user's held.
      Story.when(Thread.send(t1, "tick", { createdBy: "agent", creationSource: "server" })),
      Story.turnStarts(t1, "tick"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "agent-issue"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["failed", "queued:held", "completed", "completed"]),
    );
  });

  it.effect.each(["the reset passes", "the user resumes"] as const)(
    "holds a limited provider's queue through another provider's turn until %s",
    (release) => {
      const story = Story.make({
        name: `queue-limit-switch-${release}`,
        defaultModel: codexModel,
        providers: {
          codex: { driver: "codex" },
          codex_alt: { driver: "codex" },
        },
      });
      const t1 = Thread.ref(`limit-switch-${release}`);
      return story(
        Story.when(Thread.create(t1, { modelSelection: codexModel })),
        Story.when(Thread.send(t1, "limited")),
        Story.turnStarts(t1, "limited"),
        Story.when(Thread.queue(t1, "queued-codex", { modelSelection: codexModel })),
        Story.emit(
          Provider.turnFailed(t1, {
            message: "Usage limit reached",
            class: "usage_limit",
            code: "usage_limit",
            resetInMs: 60 * 60_000,
          }),
        ),

        // A turn on another provider unloads codex and completes while codex remains limited.
        Story.when(Thread.send(t1, "alt-turn", { modelSelection: altModel })),
        Story.call(story.providers.codex.unloadThread, { threadId: t1 }),
        Story.succeed(story.providers.codex.unloadThread),
        Story.call(story.providers.codex_alt.startTurn, { threadId: t1, text: /alt-turn/ }),
        Story.succeed(story.providers.codex_alt.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.resumeQueuedRuns(),
        Story.runs(t1, ["failed", "queued", "completed"]),

        ...(release === "the reset passes"
          ? [Story.advance("61 minutes"), Story.resumeQueuedRuns()]
          : [
              Story.when(Thread.resumeQueue(t1)),
              Story.call(story.providers.codex_alt.unloadThread, { threadId: t1 }),
              Story.succeed(story.providers.codex_alt.unloadThread),
            ]),
        Story.call(story.providers.codex.startTurn, { threadId: t1, text: /queued-codex/ }),
        Story.succeed(story.providers.codex.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["failed", "completed", "completed"]),
      );
    },
  );

  it.effect(
    "starts queued agent and scheduled deliveries on a model selection set while they waited",
    () => {
      const picked = { ...codexModel, model: "gpt-5.5" };
      const story = Story.make({
        name: "queue-later-model-pick",
        defaultModel: codexModel,
        providers: {
          codex: { driver: "codex" },
          codex_alt: { driver: "codex" },
        },
      });
      const t1 = Thread.ref("later-pick-agent");
      const t2 = Thread.ref("later-pick-scheduled");
      return story(
        // Agent message with no explicit model inherits the selection picked while waiting.
        Story.runningTurn(t1, "active"),
        Story.when(Thread.queue(t1, "agent msg", { createdBy: "agent", creationSource: "mcp" })),
        Story.when(Thread.setModel(t1, picked)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.call(story.providers.codex.applyModelSelection, { threadId: t1 }),
        Story.succeed(story.providers.codex.applyModelSelection),
        Story.call(story.providers.codex.startTurn, { threadId: t1, text: /agent msg/ }),
        Story.succeed(story.providers.codex.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.emit(Provider.turnCompleted(t1)),
        Story.projection(t1, (p) => {
          assert.deepEqual(p.runs[1]?.modelSelection, picked);
          assert.deepEqual(p.thread.modelSelection, picked);
        }),

        // Scheduled task delivery follows a provider/model change made while the queue was held.
        Story.runningTurn(t2, "busy"),
        Story.when(
          Thread.queue(t2, "scheduled prompt", {
            scheduledTaskId: ScheduledTaskId.make("task:later-pick"),
          }),
        ),
        Story.when(Thread.stop(t2)),
        Story.call(story.providers.codex.interruptTurn, { threadId: t2 }),
        Story.succeed(story.providers.codex.interruptTurn),
        Story.emit(Provider.turnInterrupted(t2)),
        Story.when(Thread.setModel(t2, altModel)),
        Story.when(Thread.resumeQueue(t2)),
        Story.call(story.providers.codex.unloadThread, { threadId: t2 }),
        Story.succeed(story.providers.codex.unloadThread),
        Story.call(story.providers.codex_alt.startTurn, {
          threadId: t2,
          text: /scheduled prompt/,
        }),
        Story.succeed(story.providers.codex_alt.startTurn),
        Story.emit(Provider.turnRunning(t2)),
        Story.emit(Provider.turnCompleted(t2)),
        Story.projection(t2, (p) => {
          assert.deepEqual(p.runs[1]?.modelSelection, altModel);
          assert.equal(p.thread.providerInstanceId, altModel.instanceId);
        }),
      );
    },
  );

  it.effect("places held queued messages after a continuation that started first", () => {
    const story = Story.make({ name: "queue-continuation-order" });
    const t1 = Thread.ref("continuation-order");
    return story(
      Story.runningTurn(t1, "active"),
      Story.when(Thread.queue(t1, "first-queued"), Thread.queue(t1, "second-queued")),
      Story.when(Thread.stop(t1)),
      Story.call(Provider.interruptTurn, { threadId: t1 }),
      Story.succeed(Provider.interruptTurn),
      Story.emit(Provider.turnInterrupted(t1)),
      Story.runs(t1, ["interrupted", "queued:held", "queued:held"]),

      Story.when(Thread.send(t1, "continue")),
      Story.turnStarts(t1, "continue"),
      Story.when(Thread.resumeQueue(t1)),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "first-queued"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "second-queued"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.projection(t1, (p) => {
        const texts = p.runs.map(
          (run) => p.messages.find((msg) => msg.id === run.userMessageId)?.text,
        );
        assert.deepEqual(texts, ["active", "continue", "first-queued", "second-queued"]);
        const ordinals = p.runs.map((run) => run.ordinal);
        assert.deepEqual(
          ordinals,
          ordinals.toSorted((a, b) => a - b),
        );
      }),
    );
  });

  it.effect(
    "rejects moving a queued message ahead of a wake notification and starts wakes behind a failure",
    () => {
      const story = Story.make({ name: "queue-wake-ordering" });
      const t1 = Thread.ref("wake-ordering");
      return story(
        Story.runningTurn(t1, "active"),
        Story.when(
          Thread.queue(t1, "provider-wake", {
            createdBy: "agent",
            creationSource: "provider",
            notification: {
              source: { kind: "background_task" },
              outcome: "updated",
              summary: "Background activity updated",
            },
          }),
          Thread.queue(t1, "queued-user"),
        ),
        // Wake notifications stay ahead of user-queued messages.
        Story.when(Thread.reorderQueued(t1, 1, 0)),
        Story.rejected("OrchestratorDispatchError", /cannot be reordered ahead/),

        // When the active run fails, the provider wake still starts while the user's message is held.
        Story.emit(Provider.turnFailed(t1, { message: "HTTP 502" })),
        Story.turnStarts(t1, "provider-wake"),
        Story.emit(Provider.turnCompleted(t1)),
        Story.runs(t1, ["failed", "completed", "queued:held"]),
      );
    },
  );

  it.effect("edits, re-targets provider/model, and removes queued runs", () => {
    const story = Story.make({
      name: "queue-edit-remove",
      defaultModel: claudeModel,
      providers: {
        claude: { driver: "claudeAgent" },
        codex: { driver: "codex" },
        codex_alt: { driver: "codex" },
      },
    });
    const t1 = Thread.ref("queue-edit");
    const editedSelection = {
      ...altModel,
      options: [
        { id: "reasoningEffort", value: "medium" },
        { id: "fastMode", value: true },
      ],
    };
    return story(
      Story.when(Thread.create(t1, { modelSelection: claudeModel })),
      Story.when(Thread.send(t1, "active")),
      Story.call(story.providers.claude.startTurn, { threadId: t1, text: "active" }),
      Story.succeed(story.providers.claude.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      Story.when(
        Thread.queue(t1, "original", { modelSelection: codexModel }),
        Thread.queue(t1, "to-remove", { modelSelection: codexModel }),
      ),

      Story.when(
        Thread.editQueued(t1, 0, {
          text:
            "x".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS - 100) +
            "[Assistant quote](t3-citation://v1/a/b/c?text=ok&start=0&end=2&prefix=&suffix=)",
        }),
      ),
      Story.rejected("OrchestratorCommandRejectedError", /after expanding quotes/),
      Story.projection(t1, (p) => {
        assert.equal(p.messages.find((m) => m.id === p.runs[1]!.userMessageId)?.text, "original");
      }),
      Story.when(
        Thread.editQueued(t1, 0, {
          text: "edited prompt",
          modelSelection: editedSelection,
        }),
      ),
      Story.when(Thread.cancelQueued(t1, 1)),
      Story.projection(t1, (p) => {
        const edited = p.runs[1]!;
        const cancelled = p.runs[2]!;
        assert.deepEqual(edited.modelSelection, editedSelection);
        assert.equal(cancelled.status, "cancelled");
        assert.isFalse(
          p.visibleTurnItems.some(
            (row) => row.item.type === "user_message" && row.item.runId === cancelled.id,
          ),
        );
      }),

      Story.emit(Provider.turnCompleted(t1)),
      Story.call(story.providers.claude.unloadThread, { threadId: t1 }),
      Story.succeed(story.providers.claude.unloadThread),
      Story.call(story.providers.codex_alt.startTurn, {
        threadId: t1,
        text: /edited prompt/,
      }),
      Story.succeed(story.providers.codex_alt.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["completed", "completed", "cancelled"]),
    );
  });
});
