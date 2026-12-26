import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { MessageSquareIcon, PlayIcon, SettingsIcon, UserMinusIcon } from "lucide-react";
import { useState } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { threadHasStarted } from "~/lib/chatThreadActions";
import {
  useProjects,
  useQuietThreadProjection,
  useQuietThreadVisibleTurnItems,
} from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { buildThreadRouteParams } from "~/threadRoutes";
import { formatContextWindowCompactionMessage } from "~/components/chat/compaction.logic";
import { ThreadDetailsContext } from "~/components/chat/ThreadDetailsUsage";
import { hasPlanMode } from "~/components/chat/planMode";
import { Button } from "~/components/ui/button";
import { Switch } from "~/components/ui/switch";
import { isAgentTrouble } from "~/kupa/model/agentTrouble";
import { isMemberRunning } from "~/kupa/model/rooms";
import type { AgentTrouble, GroupChatController, GroupChatMember } from "~/kupa/model/types";
import { CommitInput, GroupMemberFields, MemberField } from "~/kupa/chat/GroupMemberFields";
import { ContinueRun } from "~/kupa/chat/ContinueRun";
import { MemberProgress } from "~/kupa/chat/MemberProgress";
import { StopGlyph, StopRuns } from "~/kupa/chat/StopRuns";
import {
  EditableAvatar,
  GroupMemberAvatar,
  GroupMemberStatusLabel,
  useMemberProvider,
} from "~/kupa/design/Avatar";
import { ThreadRules } from "~/kupa/workbench/ThreadRules";
import { ThreadTools } from "~/kupa/workbench/ThreadTools";

const TROUBLE_NOTE = {
  "turned-off": msg("Its agent is turned off in Settings, so messages do not reach it."),
  "not-installed": msg("Its agent is not installed on this computer, so it cannot answer."),
  "signed-out": msg("Its agent is not signed in, so it cannot answer."),
  unavailable: msg("Its agent failed its startup check, so it may not answer."),
} satisfies Record<AgentTrouble, string>;

/** Why the member's agent cannot work, and the settings page where that can be fixed. */
function AgentTroubleNote({ member, trouble }: { member: GroupChatMember; trouble: AgentTrouble }) {
  const m = useMessages();
  return (
    <p className="text-xs text-warning-foreground">
      {m(TROUBLE_NOTE[trouble])}{" "}
      <Link
        to="/settings/providers"
        search={{
          environmentId: member.threadRef.environmentId,
          instanceId: member.thread.modelSelection.instanceId,
        }}
        className="whitespace-nowrap underline underline-offset-2"
      >
        <T>Open its settings</T>
      </Link>
    </p>
  );
}

function MemberContext({ threadRef }: { threadRef: ScopedThreadRef }) {
  const m = useMessages();
  const locale = useFormattingLocale();
  const projection = useQuietThreadProjection(threadRef)?.projection;
  const items = useQuietThreadVisibleTurnItems(threadRef);
  const providerThread = projection?.providerThreads.find(
    (thread) => thread.id === projection.thread.activeProviderThreadId,
  );
  const usage = deriveLatestContextWindowSnapshot(
    items,
    latestProviderTurnTokenUsage(
      projection ? keptProviderTurns(projection) : [],
      projection,
      providerThread,
    ),
    providerThread,
  );
  const threshold = usage?.autoCompactThreshold ?? 0;
  return (
    <MemberField label={<T context="how full an agent's context window is">Context</T>}>
      {usage === null ? (
        <p className="text-xs">
          <T>This session has not reported its context usage.</T>
        </p>
      ) : (
        <ThreadDetailsContext usage={usage} />
      )}
      <p className="text-xs text-muted-foreground">
        {threshold > 0 ? (
          formatContextWindowCompactionMessage(threshold, m, locale)
        ) : (
          <T>This session has not reported a compaction threshold.</T>
        )}
      </p>
    </MemberField>
  );
}

export function GroupMemberSettings({
  member,
  held,
  controller,
  onRemoved,
}: {
  member: GroupChatMember;
  /** A stop left messages waiting in the member's queue. */
  held: boolean;
  controller: GroupChatController;
  onRemoved: () => void;
}) {
  const gt = useGT();
  const { thread, threadRef, status } = member;
  const provider = useMemberProvider(member);
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const [removing, setRemoving] = useState(false);
  const projects = useProjects();
  const project =
    projects.find(
      (candidate) =>
        candidate.environmentId === thread.environmentId && candidate.id === thread.projectId,
    ) ?? null;
  const disabled = !canOperate || status === "offline";
  const started = threadHasStarted(thread);
  const running = isMemberRunning(member);
  const planning = thread.interactionMode === "plan";
  return (
    <div className="flex flex-col">
      <div className="flex flex-col gap-5 p-4">
        <div className="flex items-center gap-3">
          <EditableAvatar
            owner={{
              kind: "agent",
              id: thread.modelSelection.instanceId,
              name: provider?.displayName ?? member.name,
            }}
            label={gt`Change this agent's picture`}
          >
            <GroupMemberAvatar member={member} />
          </EditableAvatar>
          <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
            {provider === null ? null : (
              <span className="max-w-full truncate text-sm">{provider.displayName}</span>
            )}
            <GroupMemberStatusLabel status={status} />
          </div>
          <Button
            size="sm"
            render={
              <Link to="/$environmentId/$threadId" params={buildThreadRouteParams(threadRef)} />
            }
          >
            <MessageSquareIcon />
            <T>Open chat</T>
          </Button>
        </div>
        {canOperate ? null : (
          <p className="text-xs text-muted-foreground">
            <T>You can view this member but not change it.</T>
          </p>
        )}
        {isAgentTrouble(status) ? <AgentTroubleNote member={member} trouble={status} /> : null}
        <MemberProgress member={member} />
        <MemberField label={<T context="what a group member is called">Name</T>}>
          <CommitInput
            key={thread.title}
            label={gt`Member name`}
            value={thread.title}
            disabled={disabled}
            onCommit={(name) => controller.updateMember(member, { name })}
          />
        </MemberField>
        <GroupMemberFields
          environmentId={threadRef.environmentId}
          project={project}
          cwd={thread.worktreePath ?? project?.workspaceRoot ?? null}
          selection={thread.modelSelection}
          runtimeMode={thread.runtimeMode}
          lockInstance={started}
          disabled={disabled}
          onSelectionChange={(modelSelection) =>
            void controller.updateMember(member, { modelSelection })
          }
          onRuntimeModeChange={(runtimeMode) =>
            void controller.updateMember(member, { runtimeMode })
          }
        />
        {hasPlanMode(provider?.snapshot) || planning ? (
          <label className="flex cursor-pointer items-start justify-between gap-3">
            <span className="min-w-0">
              <span className="block text-sm">
                <T>Plan mode</T>
              </span>
              <span className="block text-xs text-muted-foreground">
                <T>Changes files only after you approve its plan.</T>
              </span>
            </span>
            <Switch
              size="sm"
              checked={planning}
              disabled={disabled}
              onCheckedChange={(on) =>
                void controller.updateMember(member, { interactionMode: on ? "plan" : "default" })
              }
            />
          </label>
        ) : null}
        {started ? (
          <p className="text-xs text-muted-foreground">
            <T>To move this session to another provider, switch it in its original thread.</T>
          </p>
        ) : null}
        <MemberContext threadRef={threadRef} />
      </div>
      <div className="border-y py-1">
        <ThreadRules threadRef={threadRef} />
        <ThreadTools threadRef={threadRef} />
      </div>
      <div className="flex flex-col items-stretch gap-2 p-4">
        <Button
          size="sm"
          variant="outline"
          render={
            <Link
              to="/settings/providers"
              search={{
                environmentId: threadRef.environmentId,
                instanceId: thread.modelSelection.instanceId,
              }}
            />
          }
        >
          <SettingsIcon />
          <T>Provider and CLI settings</T>
        </Button>
        {running ? (
          <StopRuns
            members={[member]}
            disabled={disabled}
            label={gt`Stop ${{ name: member.name }}`}
            button={
              <Button size="sm" variant="outline">
                <StopGlyph />
                <T context="stops a group member's current run">Stop</T>
              </Button>
            }
            onStop={(members) => void controller.stop(members)}
          />
        ) : null}
        <ContinueRun member={member} size="sm" onContinue={controller.continueRun} />
        {held ? (
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => void controller.resumeQueues([member])}
          >
            <PlayIcon />
            <T>Continue queued messages</T>
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="destructive-outline"
          disabled={disabled || removing}
          onClick={async () => {
            setRemoving(true);
            const removed = await controller.removeMember(member);
            setRemoving(false);
            if (removed) onRemoved();
          }}
        >
          <UserMinusIcon />
          <T>Remove from group</T>
        </Button>
        <p className="text-xs text-muted-foreground">
          <T>Removing a member keeps its thread and history.</T>
        </p>
      </div>
    </div>
  );
}
