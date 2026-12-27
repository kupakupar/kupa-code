import {
  CommandId,
  MessageId,
  OrchestratorMcpFailure,
  ProviderRequestKind,
  ThreadId,
  type KupaOutsideAction,
  type KupaOutsideProjectsResult,
  type KupaOutsideProjectReadInput,
  type KupaOutsideProjectReadResult,
  type KupaOutsideSessionReadInput,
  type KupaOutsideSessionReadResult,
  type KupaOutsideSession,
  type KupaOutsideGroupReadInput,
  type KupaOutsideGroupReadResult,
  type KupaOutsideGroupCreateInput,
  type KupaOutsideGroupInviteInput,
  type KupaOutsideMembersResult,
  type KupaOutsideNewMember,
  type KupaOutsideDeliveryReadInput,
  type KupaOutsideDeliveryResult,
  type KupaOutsideGroupSendInput,
  type KupaOutsidePendingCard,
  type KupaOutsideTaskInput,
  type KupaOutsideTaskResult,
  type ProjectId,
  type RunId,
  type OrchestrationV2ThreadShell as Shell,
  type OrchestrationV2Run,
  type ThreadGroup,
} from "@t3tools/contracts";
import {
  deriveResumableRunId,
  canResumeThread,
} from "@t3tools/shared/orchestrationV2ManualContinuation";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { KupaRequirements } from "./KupaRequirements.ts";
import { denied, unavailable, make as makeRequests } from "./OutsideRequests.ts";
import { WorktreeSetupTracker } from "../project/WorktreeSetupTracker.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import {
  ThreadLaunchService,
  type ThreadLaunchWorkspaceStrategy,
} from "../orchestration-v2/ThreadLaunchService.ts";
import { canShareGroup } from "../orchestration-v2/threadGroups.ts";
import {
  DispatchModeLimit,
  exceededDispatchModeLimit,
} from "../orchestration-v2/DispatchModeLimit.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { GitVcsDriver } from "../vcs/GitVcsDriver.ts";
import {
  clientModeCeiling,
  type McpClientCaller as Client,
  McpInvocationContext,
} from "../mcp/McpInvocationContext.ts";
import {
  providerOptionDescriptors,
  refuseAgentModePick,
  resolveRuntimeMode,
} from "../mcp/delegatedTaskModes.ts";
import {
  withWorkspaceModels,
  requireAdvertisedModel,
  validateModelOptions,
} from "../mcp/OrchestratorMcpService.ts";

const isApproval = Schema.is(ProviderRequestKind);
const excerpt = (text: string) => ({ text: text.slice(0, 4096), truncated: text.length > 4096 });
const runState = (run: OrchestrationV2Run) => ({
  runId: run.id,
  status: run.status,
  requestedAt: DateTime.formatIso(run.requestedAt),
  completedAt: run.completedAt === null ? null : DateTime.formatIso(run.completedAt),
});
const reachable = (client: Client, shell: Shell) =>
  client.access !== "read-only" &&
  exceededDispatchModeLimit(clientModeCeiling(client), shell) === undefined;
const visible = (
  shell: Pick<
    Shell,
    "projectId" | "deletedAt" | "archivedAt" | "lineage" | "delegatedFrom" | "workflowRun"
  >,
  projectId: ProjectId,
) =>
  shell.projectId === projectId &&
  shell.deletedAt === null &&
  shell.archivedAt === null &&
  canShareGroup(shell);
const aboveLimit = new OrchestratorMcpFailure({
  code: "capability_denied",
  message: "This member runs above this application's approved mode.",
});
const notNow = new OrchestratorMcpFailure({
  code: "invalid_request",
  message: "That run cannot be changed now. Read the session for its run and resumableRunId.",
});
const isFailure = Schema.is(OrchestratorMcpFailure);
const reportFailure = (error: unknown) =>
  isFailure(error)
    ? Effect.void
    : Effect.logWarning("Outside operation failed", {
        category:
          typeof error === "object" &&
          error !== null &&
          "_tag" in error &&
          typeof error._tag === "string"
            ? error._tag
            : "unknown",
      });
const failed = (error: unknown) =>
  isFailure(error)
    ? error
    : new OrchestratorMcpFailure({
        code: "orchestration_error",
        message: "Operation incomplete. Check status and retry with the same clientRequestId.",
      });
const receiptId = (batch: string, index: number) => MessageId.make("gm_" + batch + "." + index);
const actor = { createdBy: "agent", creationSource: "mcp" } as const;

export const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const projects = yield* ProjectService;
  const threads = yield* ThreadManagementService;
  const setups = yield* WorktreeSetupTracker;
  const launch = yield* ThreadLaunchService;
  const git = yield* GitVcsDriver;
  const registry = yield* ProviderRegistry;
  const sql = yield* SqlClient.SqlClient;
  const requirements = yield* KupaRequirements;
  const requests = yield* makeRequests;

  const active = Effect.fn("Outside.active")(function* (client: Client) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const [row] =
      yield* sql`SELECT 1 FROM auth_sessions WHERE session_id=${client.sessionId} AND revoked_at IS NULL AND expires_at > ${now}`;
    if (!row) return yield* denied;
  });
  const authorize = Effect.fn("Outside.authorize")(function* (
    projectId?: ProjectId,
    action?: KupaOutsideAction,
  ) {
    const { client, thread, threadGroups, capabilities } = yield* McpInvocationContext;
    if (!client || client.linked || thread || !threadGroups || !capabilities.has("orchestration"))
      return yield* denied;
    if (projectId && client.grant && !client.grant.projectIds.includes(projectId))
      return yield* unavailable;
    if (
      action &&
      (client.access === "read-only" || (client.grant && !client.grant.actions.includes(action)))
    )
      return yield* denied;
    yield* active(client);
    return client;
  });
  const project = Effect.fn("Outside.project")(function* (id: ProjectId) {
    const result = yield* projects.getShell(id);
    if (Option.isNone(result)) return yield* unavailable;
    return result.value;
  });
  const shells = Effect.fn("Outside.shells")(function* (projectId: ProjectId, groupId?: string) {
    const snapshot = yield* threads.getShellSnapshot({
      location: "active",
      projectId,
      ...(groupId ? { groupId } : {}),
    });
    const result = snapshot.threads.filter(
      (s) => visible(s, projectId) && (!groupId || s.group?.id === groupId),
    );
    if (groupId && !result.length) return yield* unavailable;
    return result;
  });
  const one = Effect.fn("Outside.one")(function* (projectId: ProjectId, id: ThreadId) {
    const shell = yield* threads.getThreadShell(id);
    if (!shell || !visible(shell, projectId)) return yield* unavailable;
    return shell;
  });
  const paths = (root: string) =>
    git.listWorktreePaths(root).pipe(
      Effect.map((paths) => paths.filter((p) => path.relative(root, p) !== "")),
      Effect.orElseSucceed((): readonly string[] => []),
    );
  const list = Effect.fn("Outside.list")(
    function* () {
      const client = yield* authorize();
      const rows = yield* projects.listShells(
        client.grant ? { projectIds: client.grant.projectIds } : undefined,
      );
      return {
        app: {
          name: client.label,
          access: client.access,
          actions: client.grant?.actions ?? null,
          expiresAt: client.expiresAt ? DateTime.formatIso(client.expiresAt) : null,
        },
        projects: rows
          .filter((p) => !client.grant || client.grant.projectIds.includes(p.id))
          .map((p) => ({ projectId: p.id, name: p.title, workspaceRoot: p.workspaceRoot })),
      } satisfies KupaOutsideProjectsResult;
    },
    Effect.tapError(reportFailure),
    Effect.mapError(failed),
  );

  const readProject = Effect.fn("Outside.readProject")(
    function* ({ projectId }: KupaOutsideProjectReadInput) {
      yield* authorize(projectId);
      const { title, workspaceRoot } = yield* project(projectId);
      const all = yield* shells(projectId);
      const groups = new Map<string, KupaOutsideProjectReadResult["groups"][number]>();
      const sessions: Array<KupaOutsideProjectReadResult["sessions"][number]> = [];
      for (const s of all) {
        const updatedAt = DateTime.formatIso(s.updatedAt);
        if (!s.group) {
          sessions.push({ threadId: s.id, name: s.title, updatedAt });
          continue;
        }
        const { id: groupId, name } = s.group;
        const old = groups.get(groupId);
        groups.set(groupId, {
          groupId,
          name,
          members: (old?.members ?? 0) + 1,
          working: (old?.working ?? 0) + (s.activeRunId ? 1 : 0),
          updatedAt: old && old.updatedAt > updatedAt ? old.updatedAt : updatedAt,
        });
      }
      const providers = withWorkspaceModels(yield* registry.getProviders, workspaceRoot);
      return {
        projectId,
        name: title,
        groups: [...groups.values()],
        sessions: sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        worktrees: (yield* paths(workspaceRoot)).map((path) => ({
          path,
          branch: all.find((s) => s.worktreePath === path)?.branch ?? null,
        })),
        agents: providers
          .filter((p) => p.enabled)
          .map((p) => ({
            providerInstanceId: p.instanceId,
            name: p.displayName ?? p.driver,
            models: p.models.map((m) => m.slug),
          })),
      } satisfies KupaOutsideProjectReadResult;
    },
    Effect.tapError(reportFailure),
    Effect.mapError(failed),
  );

  const cards = Effect.fn("Outside.cards")(function* (threadId: ThreadId) {
    const { runtimeRequests } = yield* threads.getThreadRecords(threadId, ["runtimeRequests"], {
      runtimeRequestStatuses: ["pending"],
    });
    if (!runtimeRequests.length) return [];
    const { turnItems } = yield* threads.getThreadRecords(threadId, ["turnItems"], {
      turnItemRequestIds: runtimeRequests.map((r) => r.id),
      turnItemTypes: ["approval_request", "user_input_request"],
    });
    const result: KupaOutsidePendingCard[] = [];
    for (const r of runtimeRequests) {
      if (r.kind !== "user_input" && !isApproval(r.kind)) continue;
      const item = turnItems.find((i) => "requestId" in i && i.requestId === r.id);
      const text =
        item?.type === "user_input_request"
          ? item.questions.map((q) => q.question).join("\n")
          : item?.type === "approval_request"
            ? [item.reason, item.prompt].filter(Boolean).join("\n") || undefined
            : undefined;
      result.push({
        requestId: r.id,
        kind: r.kind === "user_input" ? "question" : r.kind,
        summary: excerpt(text ?? r.kind).text,
        createdAt: DateTime.formatIso(r.createdAt),
      });
    }
    return result;
  });

  // Page over public conversation rows only. Tool events and reasoning are separate projections.
  // What the person took back or rolled back is gone from the app, so it is gone here too.
  const messages = Effect.fn("Outside.messages")(function* (
    shell: Shell,
    limit: number,
    before = 0,
    assistantOnly = false,
    runId?: RunId,
  ) {
    const rows = yield* sql<{
      id: MessageId;
    }>`SELECT message_id AS id FROM orchestration_v2_projection_messages m WHERE thread_id=${shell.id}
 AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs r WHERE r.run_id=m.run_id AND r.thread_id=m.thread_id
 AND (r.status='rolled_back' OR (r.status='cancelled' AND json_extract(r.payload_json,'$.startedAt') IS NULL)))
 AND role IN ('assistant','user') ${assistantOnly ? sql`AND role='assistant'` : sql``}
 ${runId ? sql`AND run_id=${runId}` : sql``}
 AND json_extract(payload_json,'$.notification') IS NULL AND json_extract(payload_json,'$.idleCompaction') IS NULL
 AND json_extract(payload_json,'$.delegatedCompletion') IS NULL AND json_extract(payload_json,'$.workflowScript') IS NOT 1
 ORDER BY created_at DESC,message_id DESC LIMIT ${limit + 1} OFFSET ${before}`;
    const page = rows.slice(0, limit);
    const map = yield* threads.getMessagesById(
      shell.id,
      page.map((r) => r.id),
    );
    return {
      earlier: rows.length > limit ? before + limit : null,
      items: page.reverse().flatMap(({ id }) => {
        const m = map.get(id);
        return m && m.threadId === shell.id ? [m] : [];
      }),
    };
  });

  const work = Effect.fn("Outside.work")(function* (s: Shell) {
    const { runs, thread, runtimeRequests } = yield* threads.getThreadRecords(
      s.id,
      ["runs", "runtimeRequests"],
      {
        runStatuses: ["queued", "starting", "running", "waiting", "preparing"],
        includeLatestRun: true,
        includeLatestExecutedRun: true,
        runtimeRequestStatuses: ["pending"],
      },
    );
    if (!visible(thread, s.projectId) || thread.group?.id !== s.group?.id)
      return yield* unavailable;
    const latest = latestExecutedRun(runs);
    const run =
      runs.find((r) => r.id === s.activeRunId) ??
      runs.find((r) => r.id === s.latestRunId) ??
      latest;
    const queueHeld = runs.some((r) => r.status === "queued" && r.queueHeld);
    let next: { readonly runId: RunId; readonly continues: boolean } | null = null;
    if (!s.activeRunId && latest) {
      const candidate =
        latest.status === "interrupted" || latest.status === "failed"
          ? deriveResumableRunId(
              yield* threads.getThreadRecords(
                s.id,
                [
                  "runs",
                  "providerThreads",
                  "providerSessions",
                  "attempts",
                  "providerTurns",
                  "turnItems",
                ],
                { turnItemTypes: ["error"], turnItemRunIds: [latest.id] },
              ),
              s,
            )
          : null;
      // A run that ended before its pause landed leaves only the queue to release, as in the app.
      if (canResumeThread({ runtimeRequests }, candidate, queueHeld))
        next = { runId: candidate ?? latest.id, continues: candidate !== null };
    }
    return {
      run,
      next,
      queueHeld,
      queued: runs.filter((r) => r.status === "queued").length,
    };
  });

  const state = Effect.fn("Outside.state")(function* (client: Client, root: string, s: Shell) {
    const { run, next, queueHeld, queued } = yield* work(s);
    const [last] = (yield* messages(s, 1, 0, true)).items;
    return {
      threadId: s.id,
      name: s.title,
      groupId: s.group?.id ?? null,
      providerInstanceId: s.modelSelection.instanceId,
      model: s.modelSelection.model,
      runtimeMode: s.runtimeMode,
      reachable: reachable(client, s),
      workspace: { path: s.worktreePath ?? root, branch: s.branch, worktree: !!s.worktreePath },
      run: run ? runState(run) : null,
      queued,
      queueHeld,
      resumableRunId: next?.runId ?? null,
      pending: yield* cards(s.id),
      latest: last
        ? {
            messageId: last.id,
            ...excerpt(last.text),
            updatedAt: DateTime.formatIso(last.updatedAt),
          }
        : null,
    } satisfies KupaOutsideSession;
  });
  const readSession = Effect.fn("Outside.readSession")(
    function* ({ projectId, threadId, limit = 10, before }: KupaOutsideSessionReadInput) {
      const client = yield* authorize(projectId);
      const root = yield* project(projectId);
      const s = yield* one(projectId, threadId);
      const page = yield* messages(s, limit, before);
      return {
        session: yield* state(client, root.workspaceRoot, s),
        earlier: page.earlier,
        messages: page.items.map((m) => ({
          messageId: m.id,
          runId: m.runId,
          from:
            m.role === "assistant"
              ? "session"
              : m.outsideSender
                ? "app"
                : m.senderThreadId
                  ? "member"
                  : m.createdBy === "user"
                    ? "person"
                    : "automatic",
          name: m.role === "assistant" ? s.title : (m.outsideSender?.name ?? null),
          ...excerpt(m.text),
          createdAt: DateTime.formatIso(m.createdAt),
        })),
      } satisfies KupaOutsideSessionReadResult;
    },
    Effect.tapError(reportFailure),
    Effect.mapError(failed),
  );
  const readGroup = Effect.fn("Outside.readGroup")(
    function* ({ projectId, groupId }: KupaOutsideGroupReadInput) {
      const client = yield* authorize(projectId);
      const root = yield* project(projectId);
      const all = yield* shells(projectId, groupId);
      const group = all[0]?.group;
      if (!group) return yield* unavailable;
      return {
        projectId,
        groupId,
        name: group.name,
        members: yield* Effect.forEach(all, (s) => state(client, root.workspaceRoot, s)),
      } satisfies KupaOutsideGroupReadResult;
    },
    Effect.tapError(reportFailure),
    Effect.mapError(failed),
  );

  const add = Effect.fn("Outside.add")(function* (
    client: Client,
    projectId: ProjectId,
    root: string,
    group: ThreadGroup,
    member: KupaOutsideNewMember,
    threadId: ThreadId,
    commandId: CommandId,
    alreadyAccepted: boolean,
  ) {
    const limits = clientModeCeiling(client);
    const separate = member.type === "new" && member.workspace.type === "new_worktree";
    if (alreadyAccepted) {
      const current = yield* one(projectId, threadId);
      if (current.group?.id !== group.id || (separate && !current.worktreePath))
        return yield* unavailable;
      return current;
    }
    // A fresh checkout must be bound before the member can receive a group broadcast.
    const launchId = separate ? CommandId.make(commandId + ":launch") : commandId;
    if (separate && (yield* requests.accepted(launchId))) {
      const current = yield* one(projectId, threadId);
      if (current.group?.id === group.id && (yield* requests.accepted(commandId))) return current;
      if (current.group || current.latestRunId || !reachable(client, current))
        return yield* unavailable;
    }
    if (member.type === "new") {
      const { workspace, providerInstanceId: instanceId, model } = member;
      let workspaceStrategy: ThreadLaunchWorkspaceStrategy = { type: "root" };
      if (workspace.type === "existing_worktree") {
        if (!(yield* paths(root)).includes(workspace.path)) return yield* unavailable;
        workspaceStrategy = { type: "existing_worktree", worktreePath: workspace.path };
      } else if (workspace.type === "new_worktree") {
        const baseRef = workspace.baseRef ?? "HEAD";
        if (baseRef.startsWith("-")) return yield* unavailable;
        workspaceStrategy = { type: "worktree", baseRef };
        yield* launch.checkWorktreeBase({ projectId, workspaceStrategy });
        yield* git.resolveCommit({ cwd: root, revision: baseRef });
      }
      const provider = withWorkspaceModels(
        yield* registry.getProviders,
        workspace.type === "existing_worktree" ? workspace.path : root,
      ).find((p) => p.instanceId === instanceId && p.enabled);
      if (!provider) return yield* unavailable;
      yield* refuseAgentModePick({
        callerRuntimeMode: limits.runtimeMode,
        picked: member.options,
        descriptors: providerOptionDescriptors(provider),
        held: undefined,
      });
      yield* requireAdvertisedModel(provider, model);
      const options = yield* validateModelOptions(provider, model, member.options);
      const modelSelection = { instanceId, model, ...(options ? { options } : {}) };
      const runtimeMode = yield* resolveRuntimeMode(limits.runtimeMode, member.runtimeMode, {
        modelSelection,
        supportedRuntimeModes: provider.supportedRuntimeModes,
      });
      yield* active(client);
      yield* launch.launch({
        threadId,
        commandId: launchId,
        projectId,
        ...(separate ? {} : { group }),
        title: member.name,
        titleRenamed: true,
        modelSelection,
        runtimeMode,
        interactionMode: limits.interactionMode,
        workspaceStrategy,
        ...actor,
      });
      if (workspace.type === "new_worktree") {
        yield* setups.awaitWorkspaceRelease(threadId);
        if (yield* setups.workspaceFailure(threadId)) return yield* unavailable;
      }
    }
    if (member.type === "existing" || separate) {
      const s = yield* one(projectId, threadId);
      if (!reachable(client, s)) return yield* aboveLimit;
      if (separate && !s.worktreePath) return yield* unavailable;
      if (s.group?.id === group.id && (yield* requests.accepted(commandId))) return s;
      if (s.group || (separate && s.latestRunId)) return yield* unavailable;
      yield* active(client);
      yield* threads.dispatch({
        type: "thread.group.set",
        threadId,
        commandId,
        expectedGroup: null,
        group,
      });
    }
    const memberShell = yield* one(projectId, threadId);
    if (memberShell.group?.id !== group.id || (separate && !memberShell.worktreePath))
      return yield* unavailable;
    return memberShell;
  });

  const organize = Effect.fn("Outside.organize")(
    function* (input: KupaOutsideGroupCreateInput | KupaOutsideGroupInviteInput) {
      const { projectId, members } = input;
      const client = yield* authorize(projectId, "organize");
      const root = yield* project(projectId);
      const id = yield* requests.requestId(client.sessionId, input.clientRequestId);
      const inviting = "groupId" in input;
      const group = inviting
        ? (yield* shells(projectId, input.groupId))[0]?.group
        : { id, name: input.name };
      if (!group) return yield* unavailable;
      const ids = members.map((member, i) =>
        member.type === "existing" ? member.threadId : ThreadId.make("outside-" + id + "-" + i),
      );
      if (new Set(ids).size !== ids.length) return yield* unavailable;
      // Check every existing target before the first write, including on a partial retry.
      const titles = new Map<ThreadId, string>();
      for (const member of members) {
        if (member.type !== "existing") continue;
        const s = yield* one(projectId, member.threadId);
        titles.set(member.threadId, s.title);
        if (s.group && s.group.id !== group.id) return yield* unavailable;
        if (!reachable(client, s)) return yield* aboveLimit;
      }
      const saved = yield* requests.reserve(
        client.sessionId,
        inviting ? "invite" : "create",
        input,
        group.id,
        ids,
      );
      const results: Array<KupaOutsideMembersResult["members"][number]> = [];
      let repeated = saved.repeated;
      for (const [index, member] of members.entries()) {
        const threadId = saved.ids[index];
        if (!threadId) return yield* unavailable;
        yield* active(client);
        const commandId = CommandId.make("outside:" + id + ":" + index);
        const before = yield* requests.accepted(commandId);
        const result = yield* add(
          client,
          projectId,
          root.workspaceRoot,
          group,
          member,
          threadId,
          commandId,
          before,
        ).pipe(
          Effect.provideService(DispatchModeLimit, { ...clientModeCeiling(client), projectId }),
          Effect.tapError(reportFailure),
          Effect.result,
        );
        if (Result.isSuccess(result)) {
          if (!before) repeated = false;
          results.push({ name: result.success.title, threadId, error: null });
        } else
          results.push({
            name: member.type === "new" ? member.name : (titles.get(threadId) ?? ""),
            threadId: null,
            error: isFailure(result.failure)
              ? result.failure.message
              : "Could not join. Repeat the identical call to try again.",
          });
      }
      if (!inviting && results.every((r) => r.threadId === null)) {
        const reasons = [...new Set(results.map((r) => r.error))].join(" ");
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `No group was created. ${reasons} To change the members, use a new clientRequestId.`,
        });
      }
      return {
        projectId,
        groupId: group.id,
        name: group.name,
        members: results,
        repeated,
      } satisfies KupaOutsideMembersResult;
    },
    Effect.tapError(reportFailure),
    Effect.mapError(failed),
  );

  const delivery = Effect.fn("Outside.delivery")(function* (
    client: Client,
    input: KupaOutsideDeliveryReadInput,
    ids: readonly ThreadId[],
    repeated: boolean,
  ) {
    const { projectId, groupId, deliveryId } = input;
    yield* active(client);
    const all = yield* shells(projectId, groupId);
    const byId = new Map(all.map((s) => [s.id, s]));
    const copies = yield* requirements.outsideDelivery({ projectId, groupId }, deliveryId);
    const recipients = yield* Effect.forEach(ids, (threadId, index) =>
      Effect.gen(function* () {
        const shell = byId.get(threadId);
        const messageId = receiptId(deliveryId, index);
        const copy = copies.find((d) => d.threadId === threadId && d.messageId === messageId);
        if (!shell || !copy)
          return {
            threadId,
            name: shell?.title ?? "",
            messageId,
            runId: null,
            status: null,
            held: false,
            files: [],
            fileCount: 0,
            error: !shell
              ? "Member no longer available in this group."
              : !reachable(client, shell)
                ? aboveLimit.message
                : "Not confirmed. Repeat the identical call; it reaches only members it missed.",
            reply: null,
            pending: [],
          };
        const [reply] = copy.runId ? (yield* messages(shell, 1, 0, true, copy.runId)).items : [];
        return {
          ...copy,
          name: shell.title,
          error: null,
          reply: reply ? excerpt(reply.text) : null,
          pending: yield* cards(threadId),
        };
      }),
    );
    return {
      projectId,
      groupId,
      deliveryId,
      recipients,
      repeated,
    } satisfies KupaOutsideDeliveryResult;
  });
  const send = Effect.fn("Outside.send")(
    function* (input: KupaOutsideGroupSendInput) {
      const { projectId, groupId, to } = input;
      const client = yield* authorize(projectId, "send");
      yield* project(projectId);
      const targets = yield* shells(projectId, groupId);
      const byId = new Map(targets.map((s) => [s.id, s]));
      const ids = to === "all" ? [...byId.keys()].sort() : to;
      if (ids.some((id) => !byId.has(id))) return yield* unavailable;
      const batch = yield* requests.reserve(client.sessionId, "send", input, groupId, ids);
      let repeated = batch.repeated;
      for (const [i, threadId] of batch.ids.entries()) {
        const shell = byId.get(threadId);
        if (!shell || !reachable(client, shell)) continue;
        yield* active(client);
        const messageId = receiptId(batch.id, i);
        const attempt = yield* requests.attempt(messageId);
        if (attempt === null) continue;
        const sent = yield* threads
          .sendToThread({
            projectId,
            groupId,
            threadId,
            messageId,
            commandId: CommandId.make(messageId + "." + attempt),
            mode: input.mode ?? "auto",
            text: input.message,
            attachments: [],
            outsideSender: { name: client.label },
            ...actor,
          })
          .pipe(
            Effect.provideService(DispatchModeLimit, { ...clientModeCeiling(client), projectId }),
            Effect.tapError(reportFailure),
            Effect.option,
          );
        if (Option.isSome(sent) && !sent.value.dispatch.replayed) repeated = false;
      }
      return yield* delivery(
        client,
        { projectId, groupId, deliveryId: batch.id },
        batch.ids,
        repeated,
      );
    },
    Effect.tapError(reportFailure),
    Effect.mapError(failed),
  );

  const readDelivery = Effect.fn("Outside.readDelivery")(
    function* (input: KupaOutsideDeliveryReadInput) {
      const { projectId, groupId, deliveryId, waitMs } = input;
      const client = yield* authorize(projectId);
      yield* project(projectId);
      const batch = yield* requests.lookup(client.sessionId, projectId, deliveryId, "send");
      if (batch.groupId !== groupId) return yield* unavailable;
      const result = yield* delivery(client, input, batch.ids, true);
      if (!waitMs || result.recipients.some((r) => r.pending.length)) return result;
      const running = result.recipients.flatMap((r) =>
        r.runId &&
        r.status &&
        ["starting", "preparing", "running", "queued"].includes(r.status) &&
        !r.held
          ? [{ projectId, threadId: r.threadId, runId: r.runId, timeoutMs: waitMs }]
          : [],
      );
      if (!running.length) return result;
      yield* Effect.forEach(
        running,
        (target) =>
          threads
            .waitForThread({ ...target, untilHumanInput: true })
            .pipe(
              Effect.flatMap((wait) =>
                wait.needsHumanInput ? Effect.fail("needs-input") : Effect.void,
              ),
            ),
        {
          concurrency: "unbounded",
          discard: true,
        },
      ).pipe(Effect.timeoutOption(waitMs), Effect.ignore);
      return yield* delivery(client, input, batch.ids, true);
    },
    Effect.tapError(reportFailure),
    Effect.mapError(failed),
  );

  const control = Effect.fn("Outside.control")(
    function* (input: KupaOutsideTaskInput, kind: "pause" | "resume") {
      const { projectId, threadId, runId } = input;
      const client = yield* authorize(projectId, "control");
      yield* project(projectId);
      const s = yield* one(projectId, threadId);
      if (!reachable(client, s)) return yield* aboveLimit;
      const saved = yield* requests.reserve(client.sessionId, kind, input, s.group?.id ?? "", [
        threadId,
      ]);
      const commandId = CommandId.make("outside:" + saved.id);
      const messageId = MessageId.make("outside:" + saved.id);
      let repeated = yield* requests.accepted(commandId);
      if (!repeated) {
        const { run: current, next } = yield* work(s);
        if (
          kind === "pause"
            ? s.activeRunId !== runId || current?.id !== runId || current.status === "queued"
            : next?.runId !== runId
        )
          return yield* notNow;
        yield* active(client);
        const result = yield* threads
          .dispatch(
            kind === "pause"
              ? { type: "run.interrupt", commandId, threadId, runId, holdQueue: true }
              : !next?.continues
                ? { type: "queue.resume", commandId, threadId }
                : {
                    type: "message.dispatch",
                    commandId,
                    threadId,
                    messageId,
                    manualContinuationOfRunId: runId,
                    dispatchMode: { type: "start_immediately" },
                    text: "",
                    attachments: [],
                    ...actor,
                  },
          )
          .pipe(
            Effect.provideService(DispatchModeLimit, { ...clientModeCeiling(client), projectId }),
          );
        repeated = result.replayed === true;
      }
      const continued =
        kind === "pause"
          ? undefined
          : (yield* threads.getThreadRecords(threadId, ["runs"], {
              runForMessageId: messageId,
            })).runs.find((r) => r.manualContinuationOfRunId === runId);
      const { runs, thread } = yield* threads.getThreadRecords(threadId, ["runs"], {
        runIds: [continued?.id ?? runId],
      });
      const run = runs.find((r) => r.id === (continued?.id ?? runId));
      if (!run || !visible(thread, projectId)) return yield* unavailable;
      // A retry after a crash may still owe the queue release. Never release a later pause.
      if (continued) {
        const releaseId = CommandId.make(commandId + ":queue");
        const current = yield* threads.getThreadRecords(threadId, ["runs"], {
          runStatuses: ["queued"],
          includeLatestExecutedRun: true,
        });
        if (
          latestExecutedRun(current.runs)?.id === run.id &&
          current.runs.some((r) => r.status === "queued" && r.queueHeld) &&
          !["interrupted", "cancelled", "failed", "rolled_back"].includes(run.status) &&
          !(yield* requests.accepted(releaseId))
        ) {
          yield* active(client);
          yield* threads.dispatch({ type: "queue.resume", threadId, commandId: releaseId }).pipe(
            Effect.provideService(DispatchModeLimit, {
              ...clientModeCeiling(client),
              projectId,
              continuationId: run.id,
            }),
          );
        }
      }
      return { threadId, run: runState(run), repeated } satisfies KupaOutsideTaskResult;
    },
    Effect.tapError(reportFailure),
    Effect.mapError(failed),
  );
  return { list, readProject, readGroup, readSession, organize, send, readDelivery, control };
});
