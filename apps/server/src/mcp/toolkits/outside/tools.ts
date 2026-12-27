import * as C from "@t3tools/contracts";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import { McpInvocationContext, outsideClientOnly } from "../../McpInvocationContext.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";

const common = {
  failure: C.OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [McpInvocationContext, ThreadManagementService],
};
export const OutsideToolkit = Toolkit.make(
  Tool.make("kupa_projects", {
    ...common,
    description: `List authorized projects and actions. A project grant covers up to ${C.KUPA_OUTSIDE_PROJECTS_MAX} projects.`,
    success: C.KupaOutsideProjectsResult,
  })
    .annotate(McpSchema.EnabledWhen, outsideClientOnly)
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Idempotent, true),
  Tool.make("kupa_project_read", {
    ...common,
    description:
      "List this project's active groups, ungrouped sessions, checkouts and agent models.",
    parameters: C.KupaOutsideProjectReadInput,
    success: C.KupaOutsideProjectReadResult,
  })
    .annotate(McpSchema.EnabledWhen, outsideClientOnly)
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Idempotent, true),
  Tool.make("kupa_group_read", {
    ...common,
    description: "Read group members and current work, including cards only the user can answer.",
    parameters: C.KupaOutsideGroupReadInput,
    success: C.KupaOutsideGroupReadResult,
  })
    .annotate(McpSchema.EnabledWhen, outsideClientOnly)
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Idempotent, true),
  Tool.make("kupa_session_read", {
    ...common,
    description: "Page through visible messages and read run and queue state.",
    parameters: C.KupaOutsideSessionReadInput,
    success: C.KupaOutsideSessionReadResult,
  })
    .annotate(McpSchema.EnabledWhen, outsideClientOnly)
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Idempotent, true),
  Tool.make("kupa_delivery_read", {
    ...common,
    description: "Check a delivery by this app, optionally waiting for replies. Does not resend.",
    parameters: C.KupaOutsideDeliveryReadInput,
    success: C.KupaOutsideDeliveryResult,
  })
    .annotate(McpSchema.EnabledWhen, outsideClientOnly)
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Idempotent, true),
  Tool.make("kupa_group_create", {
    ...common,
    description: `Create a group with up to ${C.KUPA_OUTSIDE_NEW_MEMBERS_MAX} members without starting a turn. Retry unchanged with the same clientRequestId. If a member's error needs other settings, add it with kupa_group_invite.`,
    parameters: C.KupaOutsideGroupCreateInput,
    success: C.KupaOutsideMembersResult,
  })
    .annotate(McpSchema.EnabledWhen, outsideClientOnly)
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Idempotent, true),
  Tool.make("kupa_group_invite", {
    ...common,
    description: "Add members to a group. Retry unchanged to complete missing members.",
    parameters: C.KupaOutsideGroupInviteInput,
    success: C.KupaOutsideMembersResult,
  })
    .annotate(McpSchema.EnabledWhen, outsideClientOnly)
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Idempotent, true),
  Tool.make("kupa_group_send", {
    ...common,
    description:
      "Send as this app to named members or all current members. Retrying the identical call with the same clientRequestId reaches only members it missed; never resend under a new one.",
    parameters: C.KupaOutsideGroupSendInput,
    success: C.KupaOutsideDeliveryResult,
  })
    .annotate(McpSchema.EnabledWhen, outsideClientOnly)
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Idempotent, true),
  Tool.make("kupa_task_pause", {
    ...common,
    description:
      "Request a stop for a specified active run. Keeps queued work on hold. Check actual status.",
    parameters: C.KupaOutsideTaskInput,
    success: C.KupaOutsideTaskResult,
  })
    .annotate(McpSchema.EnabledWhen, outsideClientOnly)
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Idempotent, true),
  Tool.make("kupa_task_resume", {
    ...common,
    description:
      "Continue the run named by resumableRunId, or release the queue it left on hold. Never answers a pending approval.",
    parameters: C.KupaOutsideTaskInput,
    success: C.KupaOutsideTaskResult,
  })
    .annotate(McpSchema.EnabledWhen, outsideClientOnly)
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Idempotent, true),
);
