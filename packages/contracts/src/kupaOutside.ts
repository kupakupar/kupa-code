import * as Schema from "effect/Schema";

import { AuthMcpClientAccess, KupaOutsideAction } from "./auth.ts";
import {
  GitRefName,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { KupaRequirementDelivery } from "./kupaRequirements.ts";
import { ProviderOptionSelections } from "./model.ts";
import { OrchestrationV2RunStatus, ThreadGroup } from "./orchestrationV2.ts";
import { OrchestratorMcpClientRequestId, OrchestratorMcpPrompt } from "./orchestratorMcp.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { ProviderRequestKind, RuntimeMode } from "./providerPolicy.ts";

/**
 * The tools an outside app uses to run a person's groups without opening a window. They stand on
 * the commands the app's own buttons send, so every state here is one the window shows too.
 *
 * Every call names its project. A project, group, session or run outside the sign-in's grant is
 * answered exactly like one that does not exist.
 */

const project = { projectId: ProjectId };
const group = { ...project, groupId: ThreadGroup.fields.id };
const session = { ...project, threadId: ThreadId };
const write = { clientRequestId: OrchestratorMcpClientRequestId };

const Excerpt = Schema.Struct({ text: Schema.String, truncated: Schema.Boolean });

/** A card in the app that only the person can answer. Outside apps see it and cannot decide it. */
export const KupaOutsidePendingCard = Schema.Struct({
  requestId: RuntimeRequestId,
  kind: Schema.Union([ProviderRequestKind, Schema.Literal("question")]),
  summary: Schema.String,
  createdAt: IsoDateTime,
});
export type KupaOutsidePendingCard = typeof KupaOutsidePendingCard.Type;

const RunState = Schema.Struct({
  runId: RunId,
  status: OrchestrationV2RunStatus,
  requestedAt: IsoDateTime,
  completedAt: Schema.NullOr(IsoDateTime),
});

export const KupaOutsideSession = Schema.Struct({
  threadId: ThreadId,
  name: Schema.String,
  /** The group it belongs to now, or null for a session of its own. */
  groupId: Schema.NullOr(ThreadGroup.fields.id),
  providerInstanceId: ProviderInstanceId,
  model: Schema.String,
  runtimeMode: RuntimeMode,
  /** False when its mode is above what the person let this app reach; writes to it are refused. */
  reachable: Schema.Boolean,
  workspace: Schema.Struct({
    path: Schema.String,
    branch: Schema.NullOr(Schema.String),
    worktree: Schema.Boolean,
  }),
  /** The active run, else the latest one. */
  run: Schema.NullOr(RunState),
  queued: NonNegativeInt,
  /** Its queue waits for the person or a resume, as after a pause. */
  queueHeld: Schema.Boolean,
  /** The run `kupa_task_resume` takes now: it continues, or only the queue it held is released. */
  resumableRunId: Schema.NullOr(RunId),
  pending: Schema.Array(KupaOutsidePendingCard),
  /** The newest text it wrote for people. Never reasoning. */
  latest: Schema.NullOr(
    Schema.Struct({ messageId: MessageId, ...Excerpt.fields, updatedAt: IsoDateTime }),
  ),
});
export type KupaOutsideSession = typeof KupaOutsideSession.Type;

export const KupaOutsideProjectsResult = Schema.Struct({
  app: Schema.Struct({
    name: Schema.String,
    access: AuthMcpClientAccess,
    /** What it may do besides reading. Null: approved for the whole environment. */
    actions: Schema.NullOr(Schema.Array(KupaOutsideAction)),
    expiresAt: Schema.NullOr(IsoDateTime),
  }),
  projects: Schema.Array(
    Schema.Struct({
      projectId: ProjectId,
      name: Schema.String,
      workspaceRoot: Schema.String,
    }),
  ),
});
export type KupaOutsideProjectsResult = typeof KupaOutsideProjectsResult.Type;

export const KupaOutsideProjectReadInput = Schema.Struct(project);
export type KupaOutsideProjectReadInput = typeof KupaOutsideProjectReadInput.Type;

export const KupaOutsideProjectReadResult = Schema.Struct({
  projectId: ProjectId,
  name: Schema.String,
  groups: Schema.Array(
    Schema.Struct({
      groupId: ThreadGroup.fields.id,
      name: Schema.String,
      members: NonNegativeInt,
      working: NonNegativeInt,
      updatedAt: IsoDateTime,
    }),
  ),
  /** Sessions in no group, newest first. */
  sessions: Schema.Array(
    Schema.Struct({ threadId: ThreadId, name: Schema.String, updatedAt: IsoDateTime }),
  ),
  /** The checkouts a new member can work in, besides a new worktree. */
  worktrees: Schema.Array(
    Schema.Struct({ path: Schema.String, branch: Schema.NullOr(Schema.String) }),
  ),
  agents: Schema.Array(
    Schema.Struct({
      providerInstanceId: ProviderInstanceId,
      name: Schema.String,
      models: Schema.Array(Schema.String),
    }),
  ),
});
export type KupaOutsideProjectReadResult = typeof KupaOutsideProjectReadResult.Type;

export const KupaOutsideGroupReadInput = Schema.Struct(group);
export type KupaOutsideGroupReadInput = typeof KupaOutsideGroupReadInput.Type;

export const KupaOutsideGroupReadResult = Schema.Struct({
  ...group,
  name: Schema.String,
  members: Schema.Array(KupaOutsideSession),
});
export type KupaOutsideGroupReadResult = typeof KupaOutsideGroupReadResult.Type;

export const KupaOutsideSessionReadInput = Schema.Struct({
  ...session,
  limit: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })).annotate({
      description: "Messages to return, newest last. Default 10.",
    }),
  ),
  before: Schema.optional(
    NonNegativeInt.annotate({ description: "`earlier` from the last page, for older messages." }),
  ),
});
export type KupaOutsideSessionReadInput = typeof KupaOutsideSessionReadInput.Type;

export const KupaOutsideSessionReadResult = Schema.Struct({
  session: KupaOutsideSession,
  messages: Schema.Array(
    Schema.Struct({
      messageId: MessageId,
      runId: Schema.NullOr(RunId),
      /** `automatic` is anything else that wrote it: a schedule, a linked computer. */
      from: Schema.Literals(["person", "app", "session", "member", "automatic"]),
      name: Schema.NullOr(Schema.String),
      ...Excerpt.fields,
      createdAt: IsoDateTime,
    }),
  ),
  earlier: Schema.NullOr(NonNegativeInt),
});
export type KupaOutsideSessionReadResult = typeof KupaOutsideSessionReadResult.Type;

export const KupaOutsideWorkspace = Schema.Union([
  Schema.Struct({ type: Schema.Literal("project") }),
  Schema.Struct({
    type: Schema.Literal("new_worktree"),
    baseRef: Schema.optional(
      GitRefName.annotate({ description: "Branch or commit to start from. Default: current." }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("existing_worktree"),
    path: TrimmedNonEmptyString.annotate({ description: "One `kupa_project_read` lists." }),
  }),
]);
export type KupaOutsideWorkspace = typeof KupaOutsideWorkspace.Type;

export const KupaOutsideNewMember = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("new"),
    name: ThreadGroup.fields.name,
    providerInstanceId: ProviderInstanceId,
    model: TrimmedNonEmptyString,
    options: Schema.optional(ProviderOptionSelections),
    runtimeMode: Schema.optional(
      RuntimeMode.annotate({ description: "Default: the highest this app may give." }),
    ),
    workspace: KupaOutsideWorkspace,
  }),
  Schema.Struct({
    type: Schema.Literal("existing"),
    threadId: ThreadId.annotate({ description: "A session of this project in no group." }),
  }),
]);
export type KupaOutsideNewMember = typeof KupaOutsideNewMember.Type;

export const KUPA_OUTSIDE_NEW_MEMBERS_MAX = 8;
const members = Schema.Array(KupaOutsideNewMember).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(KUPA_OUTSIDE_NEW_MEMBERS_MAX),
);

export const KupaOutsideGroupCreateInput = Schema.Struct({
  ...project,
  name: ThreadGroup.fields.name,
  members,
  ...write,
});
export type KupaOutsideGroupCreateInput = typeof KupaOutsideGroupCreateInput.Type;

export const KupaOutsideGroupInviteInput = Schema.Struct({ ...group, members, ...write });
export type KupaOutsideGroupInviteInput = typeof KupaOutsideGroupInviteInput.Type;

/** `members` follows the input's order. A repeat of the call finishes only what is still missing. */
export const KupaOutsideMembersResult = Schema.Struct({
  ...group,
  name: Schema.String,
  members: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      threadId: Schema.NullOr(ThreadId),
      error: Schema.NullOr(Schema.String),
    }),
  ),
  repeated: Schema.Boolean,
});
export type KupaOutsideMembersResult = typeof KupaOutsideMembersResult.Type;

export const KupaOutsideGroupSendInput = Schema.Struct({
  ...group,
  to: Schema.Union([
    Schema.Literal("all"),
    Schema.Array(ThreadId).check(Schema.isMinLength(1), Schema.isMaxLength(64), Schema.isUnique()),
  ]).annotate({ description: "`all` is everyone in the group when this first arrives." }),
  message: OrchestratorMcpPrompt,
  mode: Schema.optional(
    Schema.Literals(["auto", "queue"]).annotate({
      description: "`auto` (default) reaches a working member mid-turn; `queue` waits its turn.",
    }),
  ),
  ...write,
});
export type KupaOutsideGroupSendInput = typeof KupaOutsideGroupSendInput.Type;

/** The shared part of the message ids one group message has in its recipients' sessions. */
export const KupaOutsideDeliveryId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
);

export const KupaOutsideDeliveryReadInput = Schema.Struct({
  ...group,
  deliveryId: KupaOutsideDeliveryId,
  waitMs: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 45_000 })).annotate({
      description: "Return early once every recipient has stopped or one needs the person.",
    }),
  ),
});
export type KupaOutsideDeliveryReadInput = typeof KupaOutsideDeliveryReadInput.Type;

export const KupaOutsideDeliveryResult = Schema.Struct({
  ...group,
  deliveryId: KupaOutsideDeliveryId,
  recipients: Schema.Array(
    Schema.Struct({
      ...KupaRequirementDelivery.fields,
      name: Schema.String,
      /** Why it did not arrive. Null when it did. */
      error: Schema.NullOr(Schema.String),
      reply: Schema.NullOr(Excerpt),
      pending: Schema.Array(KupaOutsidePendingCard),
    }),
  ),
  /** Nothing new was sent: this request had already arrived. Always true for a read. */
  repeated: Schema.Boolean,
});
export type KupaOutsideDeliveryResult = typeof KupaOutsideDeliveryResult.Type;

export const KupaOutsideTaskInput = Schema.Struct({ ...session, runId: RunId, ...write });
export type KupaOutsideTaskInput = typeof KupaOutsideTaskInput.Type;

/**
 * A pause is a request: `run.status` reads `interrupted` once the agent really stopped. A resume
 * answers with the new run that carries the paused one on, or with the same run when it had already
 * ended and only its queue was waiting.
 */
export const KupaOutsideTaskResult = Schema.Struct({
  threadId: ThreadId,
  run: RunState,
  repeated: Schema.Boolean,
});
export type KupaOutsideTaskResult = typeof KupaOutsideTaskResult.Type;
