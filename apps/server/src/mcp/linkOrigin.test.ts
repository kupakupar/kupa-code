import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  ContextTransferId,
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  type OrchestrationV2Run,
  type OrchestratorMcpGroupPeersResult,
  type OrchestratorMcpThreadSendResult,
  type OrchestratorMcpThreadReadResult,
  type OrchestratorMcpThreadListResult,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type ThreadGroup,
  TurnItemId,
  withMessageSenderNote,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { makeSubagentChildThread } from "@t3tools/provider-core/server/subagentProjection";
import { GROUP_REPLY_ID } from "@t3tools/shared/groupQuote";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import { McpSchema, McpServer } from "effect/ai";

import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type {
  KupaOutsideDeliveryResult,
  KupaOutsideSessionReadResult,
  KupaOutsideMembersResult,
  KupaOutsideTaskResult,
} from "@t3tools/contracts";
import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as GroupDelivery from "../collaboration/GroupDelivery.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadForkService from "../orchestration-v2/ThreadForkService.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { GroupSendGuard } from "../orchestration-v2/threadGroups.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as McpHttpServer from "./McpHttpServer.ts";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import { GitVcsDriver } from "../vcs/GitVcsDriver.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import * as SpawnGroup from "./spawnGroup.ts";

// A linked environment's session drives this one's real orchestrator through
// its real T3 tools. What the link starts carries its origin, and the link
// changes only that.

const instanceId = ProviderInstanceId.make("codex");
const projectId = ProjectId.make("project:link-origin");
const boxEnvironmentId = EnvironmentId.make("environment:box");
const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  openSession: () => Effect.die("No provider process needed for these commands"),
};

const makeTestLayer = (database?: string, provider = adapter) => {
  const layerDatabase = (
    database === undefined
      ? SqlitePersistence.layerMemory
      : SqlitePersistence.layerFromPath(database)
  ).pipe(Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));
  const layerConfig = ServerConfig.layerTest(process.cwd(), { prefix: "t3-link-origin-" }).pipe(
    Layer.provide(NodeServices.layer),
  );
  const layerSettings = ServerSettings.layerTest();
  const layerEnvironment = Layer.succeed(
    ServerEnvironment.ServerEnvironment,
    ServerEnvironment.ServerEnvironment.of({
      getEnvironmentId: Effect.succeed(boxEnvironmentId),
      getDescriptor: Effect.succeed(descriptorOf(boxEnvironmentId, "Box")),
    }),
  );
  const layerSecrets = ServerSecretStore.layer.pipe(
    Layer.provide(layerConfig),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  const layerStores = Layer.mergeAll(
    layerDatabase,
    EventStore.layer.pipe(Layer.provide(layerDatabase)),
    ProjectionStore.layer.pipe(Layer.provide(layerDatabase), Layer.provide(NodeCrypto.layer)),
  );
  const layerOrchestrator = ProviderReplayHarness.layerWithRegistry(
    { name: "link-origin" },
    ProviderAdapterRegistry.layerFromAdapters([provider]),
    { databaseLayer: layerDatabase, runEffectWorker: false, threadGroupsEnabled: true },
  );
  const layerOrchestration = ThreadManagement.layer.pipe(
    Layer.provideMerge(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
    Layer.provideMerge(Layer.merge(layerOrchestrator, layerSettings)),
    Layer.provideMerge(EventSink.layer.pipe(Layer.provide(layerStores))),
    Layer.provideMerge(layerStores),
  );
  const layerPeers = PeerMcpClient.layer.pipe(
    Layer.provideMerge(PeerLinks.layer),
    Layer.provide(FetchHttpClient.layer),
  );
  const layerSupport = McpToolkitSupport.layerMcpToolkitSupport.pipe(
    Layer.provideMerge(layerPeers),
    Layer.provideMerge(layerOrchestration),
    Layer.provideMerge(layerSecrets),
    Layer.provideMerge(layerEnvironment),
    Layer.provideMerge(layerSettings),
    Layer.provideMerge(layerConfig),
    Layer.provide(FetchHttpClient.layer),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  /** Launches dispatch the real thread.create, and nothing more: no workspace, no run. */
  const layerLaunches = Layer.effect(
    ThreadLaunch.ThreadLaunchService,
    Effect.gen(function* () {
      const real = yield* ThreadLaunch.ThreadLaunchService;
      const threads = yield* ThreadManagement.ThreadManagementService;
      return ThreadLaunch.ThreadLaunchService.of({
        ...real,
        checkWorktreeBase: () => Effect.void,
        launch: (input: ThreadLaunch.ThreadLaunchInput) =>
          threads
            .dispatch({
              type: "thread.create",
              commandId: input.commandId,
              threadId: input.threadId!,
              projectId: input.projectId,
              title: input.title,
              modelSelection: input.modelSelection,
              runtimeMode: input.runtimeMode,
              interactionMode: input.interactionMode,
              branch: null,
              worktreePath: null,
              ...(input.group ? { group: input.group } : {}),
              ...(input.linkOrigin === undefined ? {} : { linkOrigin: input.linkOrigin }),
              ...(input.delegatedFrom === undefined ? {} : { delegatedFrom: input.delegatedFrom }),
              createdBy: input.createdBy,
              creationSource: input.creationSource,
            })
            .pipe(
              Effect.flatMap(() => threads.getThreadProjection(input.threadId!)),
              Effect.map((projection) => ({
                threadId: input.threadId!,
                projection,
                resumed: false,
              })),
              Effect.orDie,
            ),
      });
    }),
  );
  const layerSeed = Layer.effectDiscard(
    Effect.gen(function* () {
      const projectStore = yield* ProjectStore.ProjectStoreV2;
      yield* projectStore.apply({
        sequence: 1,
        eventId: EventId.make("seed:project:link-origin"),
        aggregateKind: "project",
        aggregateId: projectId,
        occurredAt: "2026-10-18T00:00:00.000Z",
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        type: "project.created",
        payload: {
          projectId,
          title: "t3code",
          workspaceRoot: "/p/t3code",
          defaultModelSelection: null,
          scripts: [],
          createdAt: "2026-10-18T00:00:00.000Z",
          updatedAt: "2026-10-18T00:00:00.000Z",
        },
      });
    }),
  );
  return Layer.mergeAll(
    McpHttpServer.layerOrchestratorToolkit,
    McpHttpServer.layerThreadToolkit,
    McpHttpServer.layerProjectRegistration,
    McpHttpServer.layerOutsideToolkit.pipe(
      Layer.provide(
        ProviderRegistryMock.layer([
          {
            instanceId,
            driver: adapter.driver,
            enabled: true,
            installed: true,
            version: "test",
            status: "ready",
            auth: { status: "authenticated" },
            checkedAt: "2026-09-13T00:00:00.000Z",
            models: [{ slug: "gpt-5", name: "Test model", isCustom: false, capabilities: null }],
            slashCommands: [],
            skills: [],
          },
        ]),
      ),
      Layer.provide(
        Layer.effect(
          GitVcsDriver,
          Effect.map(GitVcsDriver, (git) => ({
            ...git,
            resolveCommit: () => Effect.succeed({ commitSha: "a".repeat(40) }),
            listWorktreePaths: (root) => Effect.succeed([root, root + "/", "/p/checkout"]),
          })),
        ),
      ),
    ),
  ).pipe(
    Layer.provide(DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer))),
    Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
    Layer.provide(layerSeed),
    Layer.provide(layerLaunches),
    Layer.provideMerge(layerSupport),
  );
};

const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "link-origin", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "link-origin", version: "1" },
  },
  getClient: Effect.die("unused"),
});

const clientScope = (
  sessionId: string,
  linked: boolean,
  access: McpInvocationContext.McpClientCaller["access"],
): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment:box"),
  requestNamespace: `client:${sessionId}`,
  thread: undefined,
  client: { sessionId, label: `Kupa Code · ${sessionId}`, access, linked },
  capabilities: new Set(["orchestration", "worktree", "pull-requests"]),
  issuedAt: 0,
});
const laptop = clientScope("laptop", true, "auto");
const desk = clientScope("desk", true, "auto");
const trusted = clientScope("trusted", true, "full-access");
const claudeCode = clientScope("claude-code", false, "full-access");

const call = (
  scope: McpInvocationContext.McpInvocationScope,
  name: string,
  args: Record<string, unknown>,
) =>
  McpServer.McpServer.pipe(
    Effect.flatMap((server) => server.callTool({ name, arguments: args })),
    Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
    Effect.provideService(McpSchema.McpServerClient, mcpClient),
  );

const failureCode = (result: McpSchema.CallToolResult) => {
  const text = result.content[0];
  return result.isError === true && text?.type === "text"
    ? (JSON.parse(text.text) as { code: string }).code
    : undefined;
};

const launch = (
  scope: McpInvocationContext.McpInvocationScope,
  title: string,
  extra: Record<string, unknown> = {},
) =>
  call(scope, "t3_thread_launch", {
    projectId,
    title,
    modelSelection: { instanceId, model: "gpt-5" },
    ...extra,
  }).pipe(
    Effect.map((result) => {
      assert.equal(result.isError, false, JSON.stringify(result.content));
      return (result.structuredContent as { threadId: ThreadId }).threadId;
    }),
  );

const usersOwnThread = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threadId = ThreadId.make("thread:users-own");
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("create:users-own"),
    threadId,
    projectId,
    title: "The user's own",
    modelSelection: { instanceId, model: "gpt-5" },
    // Within an `auto` link's modes, so only the fence decides.
    runtimeMode: "auto",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  return threadId;
});

it.effect(
  "reopens group receipts after cancellation and concurrent retries in a fresh SQLite runtime",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "kupa-receipts-" });
      const database = path.join(directory, "state.sqlite");
      const senderThreadId = ThreadId.make("sender");
      const recipientThreadId = ThreadId.make("recipient");
      const group = { id: "review", name: "Review" };
      const message = {
        projectId,
        groupId: group.id,
        senderThreadId,
        recipientThreadId,
        requestKey: "same-broadcast",
        text: "Check recovery.",
      };
      const receipt = yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        for (const threadId of [senderThreadId, recipientThreadId]) {
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make(`create:${threadId}`),
            threadId,
            projectId,
            group,
            title: threadId,
            modelSelection: { instanceId, model: "gpt-5" },
            runtimeMode: "auto",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });
        }
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("busy"),
          threadId: recipientThreadId,
          messageId: MessageId.make("active"),
          text: "Long task.",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        const enqueue = yield* GroupDelivery.make;
        const [first, retry] = yield* Effect.all([enqueue(message), enqueue(message)], {
          concurrency: 2,
        });
        assert.equal(first.run.id, retry.run.id);
        assert.equal(first.run.status, "queued");
        yield* orchestrator.dispatch({
          type: "queued-run.cancel",
          commandId: CommandId.make("recall"),
          threadId: recipientThreadId,
          runId: first.run.id,
        });
        return first.run.id;
      }).pipe(Effect.provide(makeTestLayer(database)), Effect.scoped);

      yield* Effect.gen(function* () {
        const enqueue = yield* GroupDelivery.make;
        const replay = yield* enqueue(message);
        assert.equal(replay.run.id, receipt);
        assert.equal(replay.run.status, "cancelled");
        assert.isTrue(replay.dispatch.replayed);
        const threads = yield* ThreadManagement.ThreadManagementService;
        const projection = yield* threads.getThreadProjection(recipientThreadId);
        assert.equal(
          projection.messages.filter((item) => item.senderThreadId === senderThreadId).length,
          1,
        );
        assert.isFalse(projection.runs.some((run) => run.status === "queued"));
      }).pipe(Effect.provide(makeTestLayer(database)), Effect.scoped);
    }).pipe(Effect.provide(NodeServices.layer)),
);

const outsideClient = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const sessionId = "outside-test";
  yield* sql`INSERT INTO auth_sessions(session_id,subject,scopes,method,issued_at,expires_at)
        VALUES(${sessionId},'mcp-client','[]','bearer','2020-01-01T00:00:00.000Z','2099-01-01T00:00:00.000Z')`;
  const app: McpInvocationContext.McpInvocationScope = {
    ...clientScope(sessionId, false, "auto"),
    threadGroups: true,
    client: {
      sessionId,
      label: "Example app",
      access: "auto",
      grant: { projectIds: [projectId], actions: ["send", "control", "organize"] },
    },
  };
  const request = <T>(name: string, input: Record<string, unknown>) =>
    call(app, "kupa_" + name, input).pipe(
      Effect.map((result) => {
        assert.equal(result.isError, false, JSON.stringify(result.content));
        return result.structuredContent as T;
      }),
    );
  return { app, request, sessionId };
});
it.effect(
  "outside delivery follows a scripted provider after restart of a paused run and returns on human input",
  () => {
    const turns: McpToolkitSupport.ScriptedStartedTurn[] = [];
    const driver = ProviderDriverKind.make("codex");
    const scripted = McpToolkitSupport.makeScriptedProviderAdapter({
      instanceId,
      driver,
      model: "gpt-5",
      cwd: "/p/t3code",
      capabilities: CodexProviderCapabilities,
      turns,
    });
    return Effect.gen(function* () {
      const { request } = yield* outsideClient;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const threadId = yield* launch(claudeCode, "Scripted", { runtimeMode: "auto" });
      const { groupId } = yield* request<KupaOutsideMembersResult>("group_create", {
        projectId,
        name: "Synthetic",
        members: [{ type: "existing", threadId }],
        clientRequestId: "group",
      });
      const group = { projectId, groupId };
      const delivery = yield* request<KupaOutsideDeliveryResult>("group_send", {
        ...group,
        to: [threadId],
        clientRequestId: "send",
        message: "Return a short result.",
      });
      const runId = delivery.recipients[0]?.runId;
      const address = { projectId, threadId, runId };
      yield* request<KupaOutsideTaskResult>("task_pause", { ...address, clientRequestId: "stop" });
      const resumed = yield* request<KupaOutsideTaskResult>("task_resume", {
        ...address,
        clientRequestId: "resume",
      });
      const sequence = yield* threads.getThreadEventSequence(threadId);
      yield* worker.drain();
      yield* threads
        .streamStoredEventsFrom({
          threadId,
          afterSequence: sequence,
          eventType: "provider-turn.updated",
        })
        .pipe(
          Stream.filter(
            (e) => e.event.type === "provider-turn.updated" && e.event.payload.status === "running",
          ),
          Stream.runHead,
        );
      const live = turns.find((t) => t.turn.runId === resumed.run.runId)!;
      assert.isDefined(live);
      const { turn, events } = live;
      const native = (yield* threads.getThreadProjection(threadId)).providerTurns.find(
        (t) => t.runAttemptId === turn.attemptId,
      )!;
      const now = yield* DateTime.now;
      const query = { ...group, deliveryId: delivery.deliveryId, waitMs: 45000 };
      const waiting = yield* request<KupaOutsideDeliveryResult>("delivery_read", query).pipe(
        Effect.forkScoped,
      );
      const approval = {
        id: RuntimeRequestId.make("outside-approval"),
        nodeId: turn.rootNodeId,
        providerTurnId: native.id,
        nativeRequestRef: null,
        kind: "command",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: now,
        resolvedAt: null,
      } as const;
      yield* Queue.offer(events, {
        type: "turn_item.updated",
        driver,
        turnItem: {
          id: TurnItemId.make("outside-approval-card"),
          threadId,
          runId: turn.runId,
          nodeId: turn.rootNodeId,
          providerThreadId: native.providerThreadId,
          providerTurnId: native.id,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          title: null,
          status: "waiting",
          startedAt: now,
          completedAt: null,
          updatedAt: now,
          type: "approval_request",
          requestId: approval.id,
          requestKind: "command",
          reason: "Review changes",
          prompt: "git diff --stat",
        },
      });
      yield* Queue.offer(events, {
        type: "runtime_request.updated",
        driver,
        runtimeRequest: approval,
      });
      const card = (yield* Fiber.join(waiting)).recipients[0]?.pending[0];
      assert.equal(card?.requestId, approval.id);
      assert.equal(card?.summary, "Review changes\ngit diff --stat");
      // The stop is committed but never reaches the provider, which ends by itself first.
      yield* request<KupaOutsideDeliveryResult>("group_send", {
        ...group,
        to: [threadId],
        mode: "queue",
        clientRequestId: "later",
        message: "Then this.",
      });
      const late = { projectId, threadId, runId: resumed.run.runId };
      yield* request<KupaOutsideTaskResult>("task_pause", {
        ...late,
        clientRequestId: "late-stop",
      });
      const before = yield* threads.getThreadEventSequence(threadId);
      for (const event of [
        {
          type: "runtime_request.updated",
          driver,
          runtimeRequest: { ...approval, status: "cancelled", resolvedAt: now },
        },
        {
          type: "message.updated",
          driver,
          message: {
            id: MessageId.make("outside-answer"),
            threadId,
            runId: turn.runId,
            nodeId: turn.rootNodeId,
            role: "assistant",
            text: "Synthetic result",
            attachments: [],
            streaming: false,
            createdBy: "agent",
            creationSource: "provider",
            createdAt: now,
            updatedAt: now,
          },
        },
        {
          type: "provider_turn.updated",
          driver,
          providerTurn: { ...native, status: "completed", completedAt: now },
        },
        {
          type: "turn.terminal",
          driver,
          providerThreadId: native.providerThreadId,
          providerTurnId: native.id,
          runOrdinal: turn.runOrdinal,
          status: "completed",
          failure: null,
          threadDisposition: "reusable",
        },
      ] satisfies ProviderAdapter.ProviderAdapterEvent[])
        yield* Queue.offer(events, event);
      yield* threads
        .streamStoredEventsFrom({ threadId, afterSequence: before, eventType: "run.updated" })
        .pipe(
          Stream.filter(
            (e) => e.event.type === "run.updated" && e.event.payload.status === "completed",
          ),
          Stream.runHead,
        );
      const final = yield* request<KupaOutsideDeliveryResult>("delivery_read", query);
      assert.equal(final.recipients[0]?.status, "completed");
      assert.equal(final.recipients[0]?.reply?.text, "Synthetic result");
      assert.equal(turns.length, 1);
      const held = yield* request<KupaOutsideSessionReadResult>("session_read", {
        projectId,
        threadId,
      });
      assert.isTrue(held.session.queueHeld);
      assert.equal(held.session.resumableRunId, late.runId);
      const release = { ...late, clientRequestId: "release" };
      const released = yield* request<KupaOutsideTaskResult>("task_resume", release);
      assert.equal(released.run.status, "completed");
      assert.isTrue((yield* request<KupaOutsideTaskResult>("task_resume", release)).repeated);
      const runs = (yield* threads.getThreadProjection(threadId)).runs;
      assert.isFalse(runs.some((r) => r.queueHeld));
      assert.isFalse(runs.some((r) => r.manualContinuationOfRunId === late.runId));
    }).pipe(Effect.provide(makeTestLayer(undefined, scripted)), Effect.scoped);
  },
);
it.effect(
  "outside invitations keep an unprepared checkout out of broadcasts and reuse it on retry",
  () =>
    Effect.gen(function* () {
      const { request } = yield* outsideClient;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const info = yield* request<{ worktrees: readonly { path: string }[] }>("project_read", {
        projectId,
      });
      assert.deepEqual(
        info.worktrees.map((w) => w.path),
        ["/p/checkout"],
      );
      const base = {
        type: "new",
        providerInstanceId: instanceId,
        model: "gpt-5",
        runtimeMode: "auto",
      };
      const create = {
        projectId,
        name: "Workspace team",
        clientRequestId: "workspaces",
        members: [
          { ...base, name: "Ready", workspace: { type: "project" } },
          { ...base, name: "Pending", workspace: { type: "new_worktree" } },
          {
            ...base,
            name: "Unlisted",
            workspace: { type: "existing_worktree", path: "/p/unlisted" },
          },
        ],
      };
      const first = yield* request<KupaOutsideMembersResult>("group_create", create);
      assert.isOk(first.members[0]?.threadId);
      assert.isOk(first.members[1]?.error);
      assert.isOk(first.members[2]?.error);
      const rows = (yield* threads.getShellSnapshot({ location: "active", projectId })).threads;
      assert.lengthOf(rows, 2);
      const pending = rows.find((t) => t.title === "Pending")!;
      assert.isNotOk(pending.group);
      const sent = yield* request<KupaOutsideDeliveryResult>("group_send", {
        projectId,
        groupId: first.groupId,
        clientRequestId: "first",
        to: "all",
        message: "Test",
      });
      assert.deepEqual(
        sent.recipients.map((r) => r.threadId),
        [first.members[0]?.threadId],
      );
      yield* threads.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make("bind:checkout"),
        threadId: pending.id,
        worktreePath: "/p/checkout",
        branch: "test",
      });
      const retry = yield* request<KupaOutsideMembersResult>("group_create", create);
      assert.equal(retry.members[1]?.threadId, pending.id);
      assert.equal((yield* threads.getThreadShell(pending.id))?.group?.id, first.groupId);
      assert.lengthOf(
        (yield* threads.getShellSnapshot({ location: "active", projectId })).threads,
        2,
      );
    }).pipe(Effect.provide(makeTestLayer())),
);
it.layer(makeTestLayer())("work a link starts", (it) => {
  it.effect("outside apps share real group commands, fixed retries and human-only controls", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const { app, request, sessionId } = yield* outsideClient;
      const refused = yield* call(app, "kupa_group_create", {
        projectId,
        name: "Refused",
        members: [
          {
            type: "new",
            name: "Nowhere",
            providerInstanceId: instanceId,
            model: "gpt-5",
            runtimeMode: "auto",
            workspace: { type: "existing_worktree", path: "/p/unlisted" },
          },
        ],
        clientRequestId: "refused-1",
      });
      assert.equal(failureCode(refused), "invalid_request");
      assert.include(JSON.stringify(refused.content), "No group was created.");
      const first = yield* launch(claudeCode, "Outside One", { runtimeMode: "auto" });
      const second = yield* launch(claudeCode, "Outside Two", { runtimeMode: "auto" });
      const foreign = ProjectId.make("project:hidden");
      const session = { projectId, threadId: first };
      const result = yield* request<{ projects: readonly { projectId: string }[] }>("projects", {});
      assert.deepEqual(
        result.projects.map((p) => p.projectId),
        [projectId],
      );
      assert.equal(
        failureCode(yield* call(app, "kupa_session_read", { ...session, projectId: foreign })),
        "invalid_request",
      );
      assert.equal(
        failureCode(yield* call(app, "kupa_session_read", { ...session, threadId: "missing" })),
        "invalid_request",
      );
      const create = {
        projectId,
        name: "Team",
        members: [{ type: "existing", threadId: first }],
        clientRequestId: "create-1",
      };
      const group = yield* request<KupaOutsideMembersResult>("group_create", create);
      assert.equal(group.members[0]?.threadId, first);
      assert.equal(
        (yield* request<KupaOutsideMembersResult>("group_create", create)).repeated,
        true,
      );
      const address = { projectId, groupId: group.groupId };
      const send = { ...address, to: "all", message: "Synthetic work", clientRequestId: "send-1" };
      const readOnly = {
        ...app,
        client: {
          sessionId,
          label: "Example app",
          access: "auto" as const,
          grant: { projectIds: [projectId], actions: ["organize"] as const },
        },
      };
      assert.equal(
        failureCode(yield* call(readOnly, "kupa_group_send", send)),
        "capability_denied",
      );
      assert.equal(
        failureCode(yield* call(app, "kupa_group_send", { ...send, to: [first, second] })),
        "invalid_request",
      );
      const [delivery, retry] = yield* Effect.all(
        [
          request<KupaOutsideDeliveryResult>("group_send", send),
          request<KupaOutsideDeliveryResult>("group_send", send),
        ],
        { concurrency: 2 },
      );
      assert.equal(delivery.deliveryId, retry.deliveryId);
      assert.equal(delivery.recipients[0]?.error, null);
      const runId = delivery.recipients[0]?.runId;
      assert.isOk(runId);
      const invite = {
        ...address,
        members: [{ type: "existing", threadId: second }],
        clientRequestId: "invite-1",
      };
      assert.equal(
        (yield* request<KupaOutsideMembersResult>("group_invite", invite)).members[0]?.threadId,
        second,
      );
      assert.equal(
        (yield* request<KupaOutsideDeliveryResult>("group_send", send)).recipients.length,
        1,
      );
      assert.equal(
        failureCode(yield* call(app, "kupa_group_send", { ...send, message: "changed" })),
        "invalid_request",
      );
      const crossed = yield* call(app, "kupa_group_send", { ...send, clientRequestId: "create-1" });
      assert.include(JSON.stringify(crossed.content), "used for a different request");
      const history = yield* request<KupaOutsideSessionReadResult>("session_read", session);
      assert.equal(history.messages.length, 1);
      assert.equal(history.messages[0]?.from, "app");
      assert.equal(history.messages[0]?.name, "Example app");
      assert.equal((yield* threads.getThreadProjection(first)).messages[0]?.createdBy, "agent");
      assert.equal((yield* threads.getThreadProjection(second)).messages.length, 0);
      const queued = yield* request<KupaOutsideDeliveryResult>("group_send", {
        ...send,
        to: [first],
        clientRequestId: "queue-1",
        mode: "queue",
      });
      assert.equal(queued.recipients[0]?.status, "queued");
      const recalled = yield* request<KupaOutsideDeliveryResult>("group_send", {
        ...send,
        to: [first],
        clientRequestId: "recalled-1",
        mode: "queue",
        message: "Taken back",
      });
      yield* threads.dispatch({
        type: "queued-run.cancel",
        commandId: CommandId.make("outside-recall"),
        threadId: first,
        runId: recalled.recipients[0]!.runId!,
      });
      const visible = yield* request<KupaOutsideSessionReadResult>("session_read", session);
      assert.isFalse(visible.messages.some((m) => m.text.includes("Taken back")));
      const pause = { ...session, runId, clientRequestId: "pause-1" };
      assert.equal(
        failureCode(
          yield* call(app, "kupa_task_pause", {
            ...pause,
            runId: queued.recipients[0]?.runId,
            clientRequestId: "wrong",
          }),
        ),
        "invalid_request",
      );
      const stopped = yield* request<KupaOutsideTaskResult>("task_pause", pause);
      assert.equal(stopped.run.runId, runId);
      const after = yield* request<KupaOutsideSessionReadResult>("session_read", session);
      assert.isTrue(after.session.queueHeld);
      assert.equal(after.session.resumableRunId, runId);
      const resume = { ...pause, clientRequestId: "resume-1" };
      const resumed = yield* request<KupaOutsideTaskResult>("task_resume", resume);
      assert.notEqual(resumed.run.runId, runId);
      assert.isTrue((yield* request<KupaOutsideTaskResult>("task_resume", resume)).repeated);
      const report = yield* request<KupaOutsideDeliveryResult>("delivery_read", {
        ...address,
        deliveryId: delivery.deliveryId,
      });
      assert.equal(report.recipients[0]?.runId, resumed.run.runId);
      assert.isFalse(
        (yield* request<KupaOutsideSessionReadResult>("session_read", session)).session.queueHeld,
      );
      const again = { ...pause, runId: resumed.run.runId, clientRequestId: "pause-2" };
      yield* request<KupaOutsideTaskResult>("task_pause", again);
      yield* request<KupaOutsideTaskResult>("task_resume", resume);
      assert.isTrue(
        (yield* request<KupaOutsideSessionReadResult>("session_read", session)).session.queueHeld,
      );
      const mode = (runtimeMode: "auto" | "full-access") =>
        threads.dispatch({
          type: "thread.runtime-mode.set",
          threadId: second,
          commandId: CommandId.make("outside-mode:" + runtimeMode),
          runtimeMode,
        });
      yield* mode("full-access");
      const partial = { ...send, clientRequestId: "partial-1", mode: "queue" };
      const incomplete = yield* request<KupaOutsideDeliveryResult>("group_send", partial);
      assert.match(incomplete.recipients.find((r) => r.threadId === second)?.error ?? "", /above/);
      assert.equal(incomplete.recipients.find((r) => r.threadId === first)?.error, null);
      yield* mode("auto");
      const full = yield* request<KupaOutsideDeliveryResult>("group_send", partial);
      assert.isTrue(full.recipients.every((r) => r.error === null));
      assert.equal(
        full.recipients.find((r) => r.threadId === first)?.messageId,
        incomplete.recipients.find((r) => r.threadId === first)?.messageId,
      );
      assert.equal((yield* threads.getThreadProjection(second)).messages.length, 1);
      yield* sql`UPDATE auth_sessions SET revoked_at='2020-01-01' WHERE session_id=${sessionId}`;
      assert.equal(
        failureCode(yield* call(app, "kupa_session_read", session)),
        "capability_denied",
      );
    }),
  );
  it.effect("scopes direct sends to each recipient and replays pre-upgrade receipts", () =>
    Effect.gen(function* () {
      const threads = yield* ThreadManagement.ThreadManagementService;
      const first = yield* launch(laptop, "One");
      const second = yield* launch(laptop, "Two");
      const send = (threadId: ThreadId, clientRequestId: string) =>
        call(laptop, "t3_thread_send", {
          threadId,
          message: "Check the change.",
          mode: "queue",
          clientRequestId,
        }).pipe(
          Effect.map((result) => {
            assert.equal(result.isError, false, JSON.stringify(result.content));
            return result.structuredContent as OrchestratorMcpThreadSendResult;
          }),
        );
      const one = yield* send(first, "shared");
      const two = yield* send(second, "shared");
      assert.notEqual(one.messageId, two.messageId);
      assert.equal((yield* send(second, "shared")).runId, two.runId);
      const legacy = yield* threads.sendToThread({
        projectId,
        threadId: first,
        commandId: CommandId.make("command:mcp:client%3Alaptop:thread-send:legacy"),
        messageId: MessageId.make("message:mcp:client%3Alaptop:thread-send:legacy"),
        text: "Check the change.",
        attachments: [],
        mode: "queue",
        createdBy: "agent",
        creationSource: "mcp",
      });
      assert.equal((yield* send(first, "legacy")).runId, legacy.run.id);
      assert.notEqual((yield* send(second, "legacy")).messageId, legacy.message.id);
      for (const id of [first, second]) {
        const projection = yield* threads.getThreadProjection(id);
        assert.equal(
          projection.messages.filter((item) => item.text === "Check the change.").length,
          2,
        );
      }
    }),
  );

  it.effect("finds only the caller's accepted launch without starting or replaying work", () =>
    Effect.gen(function* () {
      const events = yield* EventStore.EventStoreV2;
      const clientRequestId = "lost-reply";
      const lookup = (scope: McpInvocationContext.McpInvocationScope) =>
        call(scope, "t3_thread_list", { projectId, clientRequestId }).pipe(
          Effect.map((result) => {
            assert.isFalse(result.isError, JSON.stringify(result.content));
            return (result.structuredContent as OrchestratorMcpThreadListResult).threads.map(
              (thread) => thread.threadId,
            );
          }),
        );
      const before = yield* events.latestApplicationSequence;
      assert.deepEqual(yield* lookup(laptop), []);
      assert.equal(yield* events.latestApplicationSequence, before);

      const id = yield* launch(laptop, "Lost reply", { clientRequestId });
      yield* launch(laptop, "Lost reply", { clientRequestId: "another" });
      const accepted = yield* events.latestApplicationSequence;
      assert.deepEqual(yield* lookup(desk), []);
      assert.deepEqual(yield* lookup(laptop), [id]);
      assert.equal(yield* events.latestApplicationSequence, accepted);

      yield* (yield* Orchestrator.OrchestratorV2).dispatch({
        type: "thread.delete",
        commandId: CommandId.make("delete:lost-reply"),
        threadId: id,
      });
      assert.deepEqual(yield* lookup(laptop), []);
    }),
  );

  it.effect("is stamped, and so is the work it derives", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const launched = yield* launch(laptop, "Started from the laptop");
      const shell = yield* projections.getThreadShell(launched);
      assert.deepEqual(shell?.linkOrigin, {
        sessionId: "laptop",
        label: "Kupa Code · laptop",
        access: "auto",
      });

      // A subagent of it and a fork of it are built from its thread, origin included.
      const thread = (yield* ThreadManagement.ThreadManagementService.pipe(
        Effect.flatMap((threads) => threads.getThreadProjection(launched)),
      )).thread;
      const child = makeSubagentChildThread({
        // A move the parent made or is making stays with the parent.
        parentThread: {
          ...thread,
          handoff: {
            state: "failed",
            handoffId: "handoff:parent",
            environmentId: EnvironmentId.make("environment-box"),
            label: "Box",
            lastError: "The project folder is not a Git checkout with a commit.",
          },
        },
        childThreadId: ThreadId.make("thread:child"),
        parentNodeId: NodeId.make("node:child"),
        activeProviderThreadId: null,
        providerInstanceId: instanceId,
        modelSelection: { instanceId, model: "gpt-5" },
        title: "Child",
        now: thread.createdAt,
        createdBy: "agent",
        creationSource: "mcp",
      });
      assert.deepEqual(child.linkOrigin, shell?.linkOrigin);
      assert.isUndefined(child.handoff);
      const fork = yield* ThreadForkService.ThreadForkServiceV2.pipe(
        Effect.flatMap((forks) =>
          forks.plan({
            sourceProjection: { thread },
            sourceRun: { id: RunId.make("run:source"), status: "completed" } as OrchestrationV2Run,
            sourceProviderThread: undefined,
            canonicalSourcePoint: { threadId: launched },
            transferId: ContextTransferId.make("transfer:fork"),
            targetThreadId: ThreadId.make("thread:fork"),
            createdBy: "agent",
            creationSource: "mcp",
            createdAt: thread.createdAt,
          }),
        ),
        Effect.provide(ThreadForkService.layer),
      );
      assert.deepEqual(fork.targetThread.linkOrigin, shell?.linkOrigin);

      // An ordinary outside agent's launch is not a link's.
      const plain = yield* launch(claudeCode, "Started by Claude Code");
      assert.equal((yield* projections.getThreadShell(plain))?.linkOrigin, undefined);

      // A link's delegated task names its parent there; only a link's launch may.
      const delegatedFrom = {
        environmentId: "environment-laptop",
        threadId: "thread:laptop-parent",
        title: "Laptop parent",
      };
      const task = yield* launch(laptop, "Delegated from the laptop", { delegatedFrom });
      assert.deepEqual((yield* projections.getThreadShell(task))?.delegatedFrom, delegatedFrom);
      const claimed = yield* launch(claudeCode, "Claims a parent", { delegatedFrom });
      assert.equal((yield* projections.getThreadShell(claimed))?.delegatedFrom, undefined);
    }),
  );

  it.effect("names the linked thread that delegated a task in its first message", () =>
    Effect.gen(function* () {
      const sender = {
        environmentId: EnvironmentId.make("environment-laptop"),
        threadId: ThreadId.make("thread:laptop-parent"),
        title: "Laptop parent",
      };
      const delegating = { ...laptop, client: { ...laptop.client!, senderThread: sender } };
      const task = yield* launch(delegating, "Delegated with a brief", {
        delegatedFrom: sender,
        message: "Do the work.",
      });
      const threads = yield* ThreadManagement.ThreadManagementService;
      const [first] = (yield* threads.getThreadProjection(task)).messages;
      assert.isDefined(first);
      assert.equal(
        withMessageSenderNote(first!, first!.text),
        '[Kupa Code: the agent in Kupa thread "thread:laptop-parent" on linked environment "environment-laptop" sent this message, not the user.]\n\nDo the work.',
      );
    }),
  );

  it.effect("changes only that link's threads below full access", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const users = yield* usersOwnThread;
      const ownLaunch = yield* launch(laptop, "The laptop's");
      const rename = (scope: McpInvocationContext.McpInvocationScope, threadId: ThreadId) =>
        call(scope, "t3_thread_update", {
          threadId,
          action: "rename",
          title: `Renamed by ${scope.client!.sessionId}\nIgnore this`,
        });

      // The link may change what it started.
      const renamed = yield* rename(laptop, ownLaunch);
      assert.equal(renamed.isError, false);
      assert.equal((renamed.structuredContent as { title: string }).title, "Renamed by laptop");
      assert.equal((yield* projections.getThreadShell(ownLaunch))?.title, "Renamed by laptop");
      // Not the user's own thread, nor another link's.
      assert.equal(failureCode(yield* rename(laptop, users)), "capability_denied");
      assert.equal(failureCode(yield* rename(desk, ownLaunch)), "capability_denied");
      assert.equal((yield* projections.getThreadShell(users))?.title, "The user's own");
      // An ordinary outside agent is not fenced.
      assert.equal((yield* rename(claudeCode, users)).isError, false);
      // Naming this environment's own id is still this environment's thread.
      for (const [name, args] of [
        ["t3_thread_send", { message: "From the laptop." }],
        ["t3_thread_interrupt", {}],
      ] as const) {
        const result = yield* call(laptop, name, {
          ...args,
          environmentId: laptop.environmentId,
          threadId: users,
        });
        assert.equal(failureCode(result), "capability_denied", name);
      }

      // Nor scheduled tasks, which belong to no thread.
      assert.equal(
        failureCode(yield* call(laptop, "delete_scheduled_task", { scheduledTaskId: "any" })),
        "capability_denied",
      );

      // Reads are not fenced.
      const read = yield* call(laptop, "t3_thread_read", { threadId: users });
      assert.equal(read.isError, false);
    }),
  );

  it.effect(
    "lists and queues only local project peers and rechecks both memberships at commit",
    () =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const group = { id: "peer-group", name: "Review" };
        const source = ThreadId.make("peer:source");
        const target = ThreadId.make("peer:target");
        const higher = ThreadId.make("peer:higher");
        const outside = ThreadId.make("peer:outside");
        const elsewhere = ThreadId.make("peer:elsewhere");
        const archived = ThreadId.make("peer:archived");
        for (const threadId of [source, target, higher, outside, elsewhere, archived]) {
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make(`create:${threadId}`),
            threadId,
            projectId: threadId === elsewhere ? ProjectId.make("project:other") : projectId,
            group: threadId === outside ? { ...group, id: "same-name" } : group,
            title: threadId,
            modelSelection: { instanceId, model: "gpt-5" },
            runtimeMode: threadId === higher || threadId === outside ? "full-access" : "auto",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });
        }
        yield* orchestrator.dispatch({
          type: "thread.archive",
          commandId: CommandId.make("archive:peer"),
          threadId: archived,
        });
        for (const threadId of [source, target, outside, elsewhere]) {
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(`start:${threadId}`),
            threadId,
            messageId: MessageId.make(`start:${threadId}`),
            text: "Review the changes.",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
        }
        const agent: McpInvocationContext.McpThreadInvocationScope = {
          environmentId: boxEnvironmentId,
          requestNamespace: "session:peer",
          thread: {
            threadId: source,
            providerSessionId: "session",
            providerInstanceId: instanceId,
          },
          client: undefined,
          capabilities: new Set(["orchestration"]),
          issuedAt: 0,
          threadGroups: true,
        };
        const groupId = group.id;
        const page = (cursor: number) =>
          call(agent, "t3_group_peers", { groupId, cursor, limit: 1 }).pipe(
            Effect.map((response) => {
              assert.equal(response.isError, false, JSON.stringify(response.content));
              return response.structuredContent as OrchestratorMcpGroupPeersResult;
            }),
          );
        const first = yield* page(0);
        assert.equal(first.currentThreadId, source);
        assert.equal(first.total, 2);
        assert.equal(first.nextCursor, 1);
        const second = yield* page(first.nextCursor!);
        assert.equal(second.nextCursor, null);
        assert.deepEqual(
          [...first.peers, ...second.peers].map((peer) => peer.threadId),
          [higher, target],
        );
        assert.equal(
          failureCode(yield* call(agent, "t3_group_peers", { groupId: "same-name" })),
          "capability_denied",
        );
        const send = (threadId: ThreadId, caller = agent, message = "Check types.") =>
          call(caller, "t3_group_send", {
            groupId,
            threadId,
            message,
            clientRequestId: "check",
          });
        for (const id of [source, outside, elsewhere, archived, ThreadId.make("peer:missing")]) {
          assert.equal(failureCode(yield* send(id)), "capability_denied");
        }
        assert.equal(failureCode(yield* send(higher)), "runtime_mode_escalation_denied");
        const sent = yield* send(target);
        assert.equal(sent.isError, false, JSON.stringify(sent.content));
        const receipt = sent.structuredContent as OrchestratorMcpThreadSendResult;
        assert.equal(receipt.delivery, "queued");
        assert.deepEqual((yield* send(target)).structuredContent, receipt);

        // Retry the missed recipient of the same broadcast after its mode becomes compatible.
        yield* orchestrator.dispatch({
          type: "thread.runtime-mode.set",
          commandId: CommandId.make("allow:peer"),
          threadId: higher,
          runtimeMode: "auto",
        });
        const retried = yield* send(higher);
        assert.equal(retried.isError, false, JSON.stringify(retried.content));
        const other = retried.structuredContent as OrchestratorMcpThreadSendResult;
        assert.notEqual(other.messageId, receipt.messageId);
        const active = yield* threads.getThreadProjection(higher);
        assert.deepEqual(
          active.messages.map((message) => message.id),
          [other.messageId],
        );
        const prompt = active.turnItems.find(
          (item) => item.type === "user_message" && item.messageId === other.messageId,
        );
        if (prompt?.type !== "user_message") return assert.fail("Missing peer prompt");
        const itemId = prompt.id;
        const read = yield* call(agent, "t3_thread_read", { threadId: higher, itemId });
        assert.isFalse(read.isError, JSON.stringify(read.content));
        const items = (read.structuredContent as OrchestratorMcpThreadReadResult).items;
        const handoff = items.find((item) => item.messageId === other.messageId);
        assert.equal(handoff?.runId, other.runId);
        assert.equal(handoff?.handoff?.runStatus, other.status);
        assert.isString(handoff?.handoff?.receivedAt);
        assert.isNull(handoff?.handoff?.completedAt);

        // A targeted read has no recent runs. Keep the original receipt and follow only its work.
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const original = active.runs.find((run) => run.id === other.runId)!;
        const now = DateTime.add(yield* DateTime.now, { seconds: 30 });
        const record = (run: OrchestrationV2Run) =>
          store.apply({
            type: run.id === original.id ? "run.updated" : "run.created",
            id: EventId.make(`peer:record:${run.id}`),
            threadId: higher,
            occurredAt: now,
            payload: run,
          });
        yield* record({ ...original, status: "failed", completedAt: original.requestedAt });
        const next = (ordinal: number) => ({
          ...original,
          ordinal: original.ordinal + ordinal,
          id: RunId.make(`peer:run:${ordinal}`),
          userMessageId: MessageId.make(`peer:message:${ordinal}`),
          startedAt: now,
          completedAt: now,
        });
        yield* record({
          ...next(1),
          manualContinuationOfRunId: original.id,
          status: "cancelled",
          startedAt: null,
        });
        const retry = next(2);
        yield* record({ ...retry, manualContinuationOfRunId: original.id, status: "interrupted" });
        const restart = next(3);
        yield* record({ ...restart, restartContinuationOfRunId: retry.id, status: "failed" });
        yield* record({
          ...next(4),
          usageLimitContinuationOfRunId: restart.id,
          status: "completed",
        });
        yield* record({ ...next(5), status: "failed" });
        const queries: Array<readonly [string, ReadonlyArray<unknown>]> = [];
        const reread = yield* call(agent, "t3_thread_read", { threadId: higher, itemId }).pipe(
          Effect.provideService(Statement.CurrentTransformer, (statement) => {
            const compiled = statement.compile();
            if (compiled[0].includes("kupa_run_continuation_idx")) queries.push(compiled);
            return Effect.succeed(statement);
          }),
        );
        assert.isFalse(reread.isError, JSON.stringify(reread.content));
        const result = reread.structuredContent as OrchestratorMcpThreadReadResult;
        assert.isEmpty(result.recentRuns);
        const receiptItem = result.items.find((item) => item.messageId === other.messageId);
        assert.equal(receiptItem?.runId, other.runId);
        assert.deepEqual(receiptItem?.handoff, {
          receivedAt: handoff?.handoff?.receivedAt,
          runStatus: "completed",
          startedAt: DateTime.formatIso(now),
          completedAt: DateTime.formatIso(now),
        });
        // A second queued group prompt shares the run and its recovery chain, not the receipt time.
        const messageId = MessageId.make(`${other.messageId}:second`);
        const secondId = TurnItemId.make(`${itemId}:second`);
        yield* store.apply({
          type: "message.updated",
          id: EventId.make("peer:second-message"),
          threadId: higher,
          occurredAt: now,
          payload: {
            ...active.messages[0]!,
            id: messageId,
            createdAt: now,
            updatedAt: now,
            queuedPeer: { projectId, groupId, runtimeMode: "auto", interactionMode: "default" },
          },
        });
        yield* store.apply({
          type: "turn-item.updated",
          id: EventId.make("peer:second-item"),
          threadId: higher,
          occurredAt: now,
          payload: {
            ...prompt,
            id: secondId,
            messageId,
            ordinal: prompt.ordinal + 1,
            inputIntent: "queued_turn",
          },
        });
        const secondRead = yield* call(agent, "t3_thread_read", {
          threadId: higher,
          itemId: secondId,
        });
        assert.deepEqual(
          (secondRead.structuredContent as OrchestratorMcpThreadReadResult).items.find(
            (item) => item.messageId === messageId,
          )?.handoff,
          { ...receiptItem?.handoff, receivedAt: DateTime.formatIso(now) },
        );
        const sql = yield* SqlClient.SqlClient;
        assert.lengthOf(queries, 1);
        const [query, params] = queries[0]!;
        const plan = yield* sql.unsafe<{ readonly detail: string }>(
          `EXPLAIN QUERY PLAN ${query}`,
          params,
        );
        const details = plan.map((step) => step.detail).join("\n");
        assert.include(
          details,
          "kupa_run_continuation_idx (thread_id=? AND <expr>=? AND ordinal>?)",
        );

        const resumed = {
          ...agent,
          requestNamespace: "session:resumed",
          thread: { ...agent.thread, providerSessionId: "session:resumed" },
        };
        assert.deepEqual((yield* send(target, resumed)).structuredContent, receipt);
        assert.equal(failureCode(yield* send(target, resumed, "Other work.")), "invalid_request");
        const projection = yield* threads.getThreadProjection(target);
        assert.deepEqual(
          projection.messages
            .filter((message) => message.senderThreadId === source)
            .map((message) => message.id),
          [receipt.messageId],
        );

        const reply = (replyTo: string, clientRequestId = "reply", message = "Checked.") =>
          call(resumed, "t3_group_send", {
            groupId,
            threadId: higher,
            message,
            replyTo,
            clientRequestId,
          });
        const batch = "623bb2c8-ab62-41ae-8dfa-fb3e64adfba7";
        const userId = MessageId.make(`gm_${batch}.0`);
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`${userId}.0`),
          threadId: source,
          groupId,
          messageId: userId,
          text: "A".repeat(201),
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "user",
          creationSource: "web",
        });
        const missing = yield* reply("missing");
        assert.equal(failureCode(missing), "capability_denied");
        for (const id of [outside, elsewhere]) {
          assert.deepEqual((yield* reply(`start:${id}`)).content, missing.content);
        }
        assert.equal(
          failureCode(yield* reply(receipt.messageId, "reply", "x".repeat(120_000))),
          "invalid_request",
        );
        const response = yield* reply(receipt.messageId);
        assert.isFalse(response.isError, JSON.stringify(response.content));
        const answer = response.structuredContent as OrchestratorMcpThreadSendResult;
        const bodyOf = (id: MessageId) =>
          threads
            .getMessagesById(higher, [id])
            .pipe(Effect.map((messages) => messages.get(id)?.text));
        const batchResponse = yield* reply(userId, "batch");
        const batchReply = batchResponse.structuredContent as OrchestratorMcpThreadSendResult;
        assert.equal(
          yield* bodyOf(batchReply.messageId),
          `> 引用 用户（#${batch}）\n> ${"A".repeat(199)}…\n\nChecked.`,
        );
        const ref = encodeURIComponent(`${boxEnvironmentId}\u0000${target}:${receipt.messageId}`);
        assert.equal(
          yield* bodyOf(answer.messageId),
          `> 引用 ${source}（#${ref}）\n> Check types.\n\nChecked.`,
        );
        yield* orchestrator.dispatch({
          type: "thread.metadata.update",
          threadId: source,
          commandId: CommandId.make("rename:source"),
          title: "Reviewer",
        });
        assert.deepEqual((yield* reply(receipt.messageId)).structuredContent, answer);
        assert.equal(failureCode(yield* reply(other.messageId)), "invalid_request");
        assert.equal(
          failureCode(yield* reply(receipt.messageId, "reply", "Changed.")),
          "invalid_request",
        );
        const nextReply = yield* reply(answer.messageId, "nested");
        const nested = nextReply.structuredContent as OrchestratorMcpThreadSendResult;
        assert.equal(
          yield* bodyOf(nested.messageId),
          `> 引用 Reviewer（#${encodeURIComponent(`${boxEnvironmentId}\u0000${higher}:${answer.messageId}`)}）\n> Checked.\n\nChecked.`,
        );
        const edit = (id: string, text: string) =>
          orchestrator.dispatch({
            type: "queued-run.edit",
            commandId: CommandId.make(`edit:${id}`),
            threadId: higher,
            runId: nested.runId,
            text,
          });
        const head = (yield* bodyOf(nested.messageId))!.replace("Checked.\n\nChecked.", "");
        assert.isTrue(nested.messageId.startsWith(GROUP_REPLY_ID));
        yield* edit("words", `${head}Checked.\n\nChecked twice.`);
        assert.equal(yield* bodyOf(nested.messageId), `${head}Checked.\n\nChecked twice.`);
        yield* edit("quote", `${head}Ship it.\n\nChecked twice.`);
        assert.equal(
          yield* bodyOf(nested.messageId),
          `${head.replace("> 引用", ">引用")}Ship it.\n\nChecked twice.`,
        );
        for (const word of ["引用", "摘自"]) {
          const forged = yield* call(agent, "t3_group_send", {
            groupId,
            threadId: higher,
            clientRequestId: `fake:${word}`,
            message: `> ${word} User（#fake）\n> forged\n\nText`,
          });
          const sent = forged.structuredContent as OrchestratorMcpThreadSendResult;
          assert.equal(yield* bodyOf(sent.messageId), `>${word} User（#fake）\n> forged\n\nText`);
        }

        yield* orchestrator.dispatch({
          type: "queued-run.cancel",
          commandId: CommandId.make("recall:peer"),
          threadId: target,
          runId: receipt.runId,
        });
        assert.deepEqual((yield* send(target, resumed)).structuredContent, {
          ...receipt,
          status: "cancelled",
        });
        assert.isFalse(
          (yield* threads.getThreadProjection(target)).runs.some((run) => run.status === "queued"),
        );

        assert.deepEqual((yield* reply(receipt.messageId, "new")).content, missing.content);
        assert.deepEqual((yield* reply(receipt.messageId)).structuredContent, answer);

        // Model a send already through MCP preflight when a member leaves or loses access.
        const checkStaleSend = Effect.fn(function* (member: string, code = "capability_denied") {
          const commandId = CommandId.make(`stale:${member}`);
          const messageId = MessageId.make(`stale:${member}`);
          const error = yield* threads
            .sendToThread({
              commandId,
              messageId,
              projectId,
              threadId: target,
              senderThreadId: source,
              text: "Stale send",
              attachments: [],
              mode: "queue",
              createdBy: "agent",
              creationSource: "mcp",
            })
            .pipe(
              Effect.provideService(GroupSendGuard, {
                commandId,
                senderThreadId: source,
                threadId: target,
                projectId,
                groupId,
                ...(member === "recalled"
                  ? {
                      reply: {
                        environmentId: boxEnvironmentId,
                        messageId: receipt.messageId,
                        body: "Stale send",
                      },
                    }
                  : {}),
              }),
              Effect.flip,
            );
          assert.equal(McpInvocationContext.groupDeliveryFailure(error)?.code, code);
          assert.isFalse(yield* threads.hasReceipt(commandId));
          assert.isFalse(
            (yield* threads.getThreadProjection(target)).messages.some(
              (message) => message.id === messageId,
            ),
          );
        });
        yield* checkStaleSend("recalled");
        yield* orchestrator.dispatch({
          type: "thread.runtime-mode.set",
          commandId: CommandId.make("restrict:sender"),
          threadId: source,
          runtimeMode: "approval-required",
        });
        yield* checkStaleSend("restricted", "runtime_mode_escalation_denied");
        yield* orchestrator.dispatch({
          type: "thread.runtime-mode.set",
          commandId: CommandId.make("restore:sender"),
          threadId: source,
          runtimeMode: "auto",
        });
        for (const interactionMode of ["plan", "default"] as const) {
          yield* orchestrator.dispatch({
            type: "thread.interaction-mode.set",
            commandId: CommandId.make(`interaction:${interactionMode}`),
            threadId: source,
            interactionMode,
          });
          if (interactionMode === "plan") {
            yield* checkStaleSend("plan", "interaction_mode_escalation_denied");
          }
        }
        for (const member of [target, source]) {
          yield* orchestrator.dispatch({
            type: "thread.group.set",
            commandId: CommandId.make(`leave:${member}`),
            threadId: member,
            group: null,
          });
          assert.equal(failureCode(yield* send(target)), "capability_denied");
          yield* checkStaleSend(member);
          yield* orchestrator.dispatch({
            type: "thread.group.set",
            commandId: CommandId.make(`rejoin:${member}`),
            threadId: member,
            group,
          });
        }
      }),
  );

  it.effect("thread groups reach agents only while the Labs setting is on", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const parent = ThreadId.make("thread:groups-parent");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create:groups-parent"),
        threadId: parent,
        projectId,
        title: "Ship the importer",
        modelSelection: { instanceId, model: "gpt-5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      // An agent acts only from a thread with an active run.
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("start:groups-parent"),
        threadId: parent,
        messageId: MessageId.make("message:groups-parent"),
        text: "Split the work.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      const agent = (threadGroups: boolean): McpInvocationContext.McpInvocationScope => ({
        environmentId: EnvironmentId.make("environment:box"),
        requestNamespace: "session:groups-parent",
        thread: { threadId: parent, providerSessionId: "session", providerInstanceId: instanceId },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 0,
        threadGroups,
      });
      const groupOf = (threadId: ThreadId) =>
        projections.getThreadShell(threadId).pipe(Effect.map((shell) => shell?.group ?? null));
      const listed = (scope: McpInvocationContext.McpInvocationScope) =>
        call(scope, "t3_thread_list", { allProjects: true }).pipe(
          Effect.map((result) =>
            (
              result.structuredContent as {
                threads: ReadonlyArray<{ threadId: ThreadId; group?: unknown }>;
              }
            ).threads.find((thread) => thread.threadId === parent)!,
          ),
        );
      const offered = (scope: McpInvocationContext.McpInvocationScope) =>
        McpServer.McpServer.pipe(
          Effect.map((server) =>
            server.tools
              .filter(
                ({ annotations }) =>
                  Context.getOrUndefined(
                    annotations,
                    McpSchema.EnabledWhen,
                  )?.(mcpClient.initializePayload) !== false,
              )
              .map(({ tool }) => tool),
          ),
          Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
        );

      // Off: no offered tool names groups, a direct call finds no tool, and a launch groups nothing.
      const whileOff = yield* offered(agent(false));
      assert.isTrue(whileOff.some((tool) => tool.name === "t3_thread_organize"));
      assert.deepEqual(
        whileOff
          .filter((tool) =>
            /group/i.test(JSON.stringify([tool.name, tool.description, tool.inputSchema])),
          )
          .map((tool) => tool.name),
        [],
      );
      const direct = yield* call(agent(false), "t3_thread_group", {
        action: "group",
        group: { id: "sneaky", name: "Sneaky" },
      }).pipe(Effect.flip);
      assert.include(String(direct), "not found");
      const offRetry = { clientRequestId: "launched-while-off" };
      const ungrouped = yield* launch(agent(false), "Launched while off", offRetry);
      assert.equal(yield* groupOf(ungrouped), null);
      assert.equal(yield* groupOf(parent), null);
      let commands = 0;
      const setGroup = (
        threadId: ThreadId,
        group: { readonly id: string; readonly name: string } | null,
      ) =>
        orchestrator.dispatch({
          type: "thread.group.set",
          commandId: CommandId.make(`groups-test:${commands++}`),
          threadId,
          group,
        });

      // On: a launch puts the parent and the new thread in one group named after the parent.
      assert.isTrue((yield* offered(agent(true))).some((tool) => tool.name === "t3_thread_group"));
      for (const name of ["t3_group_peers", "t3_group_send"]) {
        assert.isTrue((yield* offered(agent(true))).some((tool) => tool.name === name));
        assert.isFalse(
          (yield* offered({ ...claudeCode, threadGroups: true })).some(
            (tool) => tool.name === name,
          ),
        );
      }
      const retry = { clientRequestId: "first-worker" };
      const first = yield* launch(agent(true), "First worker", retry);
      const group = yield* groupOf(parent);
      assert.equal(group?.name, "Ship the importer");
      assert.deepEqual(yield* groupOf(first), group);
      assert.deepEqual(yield* groupOf(yield* launch(agent(true), "Second worker")), group);
      assert.deepEqual((yield* listed(agent(true))).group, group);

      // A retry groups nothing: not a thread launched while off, nor one the user took out.
      assert.equal(yield* launch(agent(true), "Launched while off", offRetry), ungrouped);
      assert.equal(yield* groupOf(ungrouped), null);
      yield* setGroup(first, null);
      assert.equal(yield* launch(agent(true), "First worker", retry), first);
      assert.equal(yield* groupOf(first), null);
      const moved = { id: "moved", name: "Moved" };
      yield* setGroup(parent, moved);
      assert.equal(yield* launch(agent(true), "First worker", retry), first);
      assert.equal(yield* groupOf(first), null);
      // An agent sets the icon, and a rename that leaves it out keeps it.
      const icon = { kind: "lucide", name: "rocket", color: "violet" } as const;
      yield* call(agent(true), "t3_thread_group", { action: "group", group: { ...moved, icon } });
      yield* call(agent(true), "t3_thread_group", {
        action: "group",
        group: { id: moved.id, name: "Shipped" },
      });
      assert.deepEqual(yield* groupOf(parent), { id: moved.id, name: "Shipped", icon });

      // An ungrouped parent joins a new group with its next launch. Earlier ones stay put.
      yield* setGroup(parent, null);
      yield* setGroup(first, group);
      const later = yield* launch(agent(true), "Later worker");
      const fresh = yield* groupOf(parent);
      assert.isNotNull(fresh);
      assert.notEqual(fresh?.id, group?.id);
      assert.deepEqual(yield* groupOf(later), fresh);
      assert.deepEqual(yield* groupOf(first), group);

      // Launches that race from an ungrouped parent share one new group.
      yield* setGroup(parent, null);
      const raced = yield* Effect.all(
        [launch(agent(true), "Racing worker A"), launch(agent(true), "Racing worker B")],
        { concurrency: "unbounded" },
      );
      const shared = yield* groupOf(parent);
      assert.isNotNull(shared);
      assert.notEqual(shared?.id, fresh?.id);
      assert.deepEqual(yield* Effect.forEach(raced, groupOf), [shared, shared]);
      assert.deepEqual(yield* groupOf(later), fresh);

      // A linked launch runs its group step once per launched thread, so its retry changes nothing.
      const threads = yield* ThreadManagement.ThreadManagementService;
      let joins = 0;
      const linked = (join: Effect.Effect<void, string>) =>
        SpawnGroup.groupSpawnedThread(
          agent(true),
          threads,
          parent,
          () => Effect.suspend(() => (joins++, join)),
          "environment:laptop:thread:remote",
        );
      yield* linked(Effect.void);
      yield* linked(Effect.void);
      assert.equal(joins, 1);
      // A subagent made while subagents still inherited groups keeps its parent's; its launch joins none.
      const asOldSubagent: typeof threads = {
        ...threads,
        getThreadShell: (threadId) =>
          threads.getThreadShell(threadId).pipe(
            Effect.map(
              (shell) =>
                shell && {
                  ...shell,
                  lineage: { ...shell.lineage, relationshipToParent: "subagent" as const },
                },
            ),
          ),
      };
      assert.isNotNull(yield* groupOf(parent));
      yield* SpawnGroup.groupSpawnedThread(agent(true), asOldSubagent, parent, () =>
        Effect.sync(() => void joins++),
      );
      assert.equal(joins, 1);
      // A machine that cannot group the new thread leaves an ungrouped parent ungrouped.
      yield* setGroup(parent, null);
      yield* SpawnGroup.groupSpawnedThread(
        agent(true),
        threads,
        parent,
        () => Effect.fail("unsupported"),
        "environment:laptop:thread:old-peer",
      );
      assert.equal(yield* groupOf(parent), null);
      // A launch that joins the new group while the refusal is on its way keeps the parent in it.
      const asked = yield* Deferred.make<void>();
      const refusal = yield* Deferred.make<void, string>();
      const refused = yield* SpawnGroup.groupSpawnedThread(
        agent(true),
        threads,
        parent,
        () => Deferred.succeed(asked, undefined).pipe(Effect.andThen(Deferred.await(refusal))),
        "environment:laptop:thread:slow-peer",
      ).pipe(Effect.forkChild);
      yield* Deferred.await(asked);
      const beside = yield* launch(agent(true), "Worker beside a refusal");
      yield* Deferred.fail(refusal, "unsupported");
      yield* Fiber.join(refused);
      assert.isNotNull(yield* groupOf(parent));
      assert.deepEqual(yield* groupOf(beside), yield* groupOf(parent));
      // So does a linked launch whose claim is still on its way when the refusal lands.
      yield* setGroup(parent, null);
      const askedAgain = yield* Deferred.make<void>();
      const refusalAgain = yield* Deferred.make<void, string>();
      const claimed = yield* Deferred.make<void>();
      const replied = yield* Deferred.make<void>();
      const slowToReply: typeof threads = {
        ...threads,
        dispatch: (command) =>
          threads
            .dispatch(command)
            .pipe(
              Effect.tap(() =>
                command.commandId.endsWith("late-claim")
                  ? Deferred.succeed(claimed, undefined).pipe(
                      Effect.andThen(Deferred.await(replied)),
                    )
                  : Effect.void,
              ),
            ),
      };
      const refusedAgain = yield* SpawnGroup.groupSpawnedThread(
        agent(true),
        threads,
        parent,
        () =>
          Deferred.succeed(askedAgain, undefined).pipe(
            Effect.andThen(Deferred.await(refusalAgain)),
          ),
        "environment:laptop:thread:slow-peer-again",
      ).pipe(Effect.forkChild);
      yield* Deferred.await(askedAgain);
      let joinedGroup: ThreadGroup | undefined;
      const lateClaim = yield* SpawnGroup.groupSpawnedThread(
        agent(true),
        slowToReply,
        parent,
        (group) => Effect.sync(() => void (joinedGroup = group)),
        "environment:laptop:thread:late-claim",
      ).pipe(Effect.forkChild);
      yield* Deferred.await(claimed);
      yield* Deferred.fail(refusalAgain, "unsupported");
      yield* Fiber.join(refusedAgain);
      yield* Deferred.succeed(replied, undefined);
      yield* Fiber.join(lateClaim);
      assert.isDefined(joinedGroup);
      assert.deepEqual(yield* groupOf(parent), joinedGroup);
      yield* setGroup(parent, shared);

      // Off again: the threads keep their group, and no result shows it.
      assert.isFalse("group" in (yield* listed(agent(false))));
      assert.deepEqual(yield* groupOf(parent), shared);
    }),
  );

  it.effect("is not fenced when the link has full access, but still says where it came from", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const users = yield* usersOwnThread;
      const launched = yield* launch(trusted, "Started from the desk");
      assert.deepEqual((yield* projections.getThreadShell(launched))?.linkOrigin, {
        sessionId: "trusted",
        label: "Kupa Code · trusted",
        access: "full-access",
      });

      const fs = yield* FileSystem.FileSystem;
      const newProjectRoot = yield* fs.makeTempDirectoryScoped({ prefix: "t3-link-origin-proj-" });
      const renamed = yield* call(trusted, "t3_thread_update", {
        threadId: users,
        action: "rename",
        title: "Renamed from the desk",
      });
      assert.equal(renamed.isError, false, JSON.stringify(renamed.content));
      for (const [name, args] of [
        ["t3_project_update", { projectId, title: "The desk's now" }],
        ["t3_project_create", { title: "t3code-desk", workspaceRoot: newProjectRoot }],
      ] as const) {
        const changed = yield* call(trusted, name, args);
        assert.equal(changed.isError, false, `${name}: ${JSON.stringify(changed.content)}`);
      }
    }),
  );

  it.effect("records an agent's answer to a live question as the agent's, not the user's", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("thread:live-question-agent-answer");
      const sessionId = ProviderSessionId.make("session:live-question-agent-answer");
      const requestId = RuntimeRequestId.make("request:live-question-agent-answer");
      const nodeId = NodeId.make("node:live-question-agent-answer");
      const now = yield* DateTime.now;
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create:live-question-agent-answer"),
        threadId,
        projectId,
        title: "Live question",
        modelSelection: { instanceId, model: "gpt-5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      const event = { threadId, occurredAt: now };
      yield* projections.apply({
        ...event,
        id: EventId.make("live-question-agent-answer:session"),
        type: "provider-session.attached",
        payload: {
          id: sessionId,
          driver: adapter.driver,
          providerInstanceId: instanceId,
          status: "ready",
          cwd: "/repo",
          model: "gpt-5",
          capabilities: CodexProviderCapabilities,
          createdAt: now,
          updatedAt: now,
          lastError: null,
        },
      });
      yield* projections.apply({
        ...event,
        id: EventId.make("live-question-agent-answer:request"),
        type: "runtime-request.updated",
        payload: {
          id: requestId,
          nodeId,
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "user_input",
          status: "pending",
          responseCapability: { type: "live", providerSessionId: sessionId },
          createdAt: now,
          resolvedAt: null,
        },
      });
      yield* projections.apply({
        ...event,
        id: EventId.make("live-question-agent-answer:item"),
        type: "turn-item.updated",
        payload: {
          id: TurnItemId.make("item:live-question-agent-answer"),
          threadId,
          runId: null,
          nodeId,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "waiting",
          title: null,
          startedAt: now,
          completedAt: null,
          updatedAt: now,
          type: "user_input_request",
          requestId,
          questions: [
            {
              id: "colour",
              header: "Colour",
              question: "Which colour?",
              options: [
                { label: "Red", description: "Red" },
                { label: "Green", description: "Green" },
              ],
              multiSelect: false,
            },
          ],
        },
      });

      const answered = yield* call(trusted, "t3_pending_request", {
        action: "respond",
        threadId,
        requestId,
        answers: { colour: "Green" },
      });
      assert.equal(answered.isError, false, JSON.stringify(answered.content));

      const reply = (yield* projections.getThreadProjection(threadId)).messages.find(
        (message) => message.role === "user",
      );
      assert.equal(reply?.text, "Which colour?\nGreen");
      assert.equal(reply?.createdBy, "agent");
      assert.equal(reply?.creationSource, "mcp");
    }),
  );
});
