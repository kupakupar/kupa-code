import { useAtomValue } from "@effect/atom-react";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, EllipsisIcon, MessagesSquareIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { create } from "zustand";

import { isElectron } from "~/env";
import { cn } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useChildThreadInputs } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { childThreadApprovalsAtom, environmentThreadDetails } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../../workspaceTitlebar";
import { ChildApproval } from "../chat/ChildThreadApprovals";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset, useSidebarMobile } from "../ui/sidebar";
import { ConversationPanel } from "../workbench/ConversationPanel";
import { setCreatingGroup } from "../workbench/workbenchStore";
import type {
  GroupChat,
  GroupChatController,
  GroupChatMember,
  GroupMemberKey,
} from "./groupChat.types";
import { EMPTY_GROUP_DRAFT, GroupComposer, type GroupComposerDraft } from "./GroupComposer";
import { GroupInviteDialog } from "./GroupInviteDialog";
import { GroupMembersPanel } from "./GroupMembersPanel";
import { GroupTimeline } from "./GroupTimeline";
import { useGroupChatController, useGroupTimeline } from "./useGroupChatController";

export interface GroupChatSearch {
  readonly group?: string;
}

/** The side panel: closed, on the group itself, or on one member's card. */
type PanelState = "closed" | "group" | { readonly member: GroupMemberKey };

// Outside the page, so what was typed survives a visit to Settings or a thread.
const useGroupDrafts = create<Readonly<Record<string, GroupComposerDraft>>>()(() => ({}));

function Notice({
  title,
  description,
  action,
}: {
  title: string;
  description: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <MessagesSquareIcon />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}

/** A request that only the thread that asked can answer. */
function RequestLink({
  threadRef,
  name,
  kind,
}: {
  threadRef: ScopedThreadRef;
  name: string;
  kind: "question" | "approval";
}) {
  const gt = useGT();
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-card p-3 text-xs">
      <span className="min-w-0 flex-1">
        {kind === "question"
          ? gt`${{ name }} has a question for you.`
          : gt`${{ name }} needs an approval.`}
      </span>
      <Button
        size="xs"
        variant="outline"
        render={<Link to="/$environmentId/$threadId" params={buildThreadRouteParams(threadRef)} />}
      >
        <T>Open chat</T>
      </Button>
    </div>
  );
}

/**
 * Everything the member and its subagents wait on. Approvals are answered here; a question, or an
 * approval whose details have not loaded, links to the thread that asked.
 */
function MemberRequests({ member }: { member: GroupChatMember }) {
  const { threadRef, name, thread, status } = member;
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(threadRef));
  const childApprovals = useAtomValue(childThreadApprovalsAtom(threadRef));
  const children = useChildThreadInputs(threadRef);
  const approvals = requests?.approvals ?? [];
  const hasQuestion = thread.hasPendingUserInput || (requests?.userInputs.length ?? 0) > 0;
  const hasUnloadedApproval = thread.hasPendingApprovals && approvals.length === 0;
  const childName = (title: string) => `${name} · ${title}`;
  const loadedChildren = new Set(childApprovals.map((entry) => threadKey(entry.thread)));
  const linkedChildren = children.flatMap((child) => {
    const ref = { environmentId: child.environmentId, threadId: child.id };
    const key = threadKey(ref);
    return loadedChildren.has(key) ? [] : [{ key, ref, child }];
  });
  // The status can arrive before the request behind it.
  const hasNothingElse =
    approvals.length + childApprovals.length + linkedChildren.length === 0 &&
    !hasQuestion &&
    !hasUnloadedApproval;
  return (
    <>
      {approvals.map((approval) => (
        <ChildApproval
          key={approval.requestId}
          entry={{ thread: threadRef, title: name, approval }}
        />
      ))}
      {childApprovals.map((entry) => (
        <ChildApproval
          key={`${threadKey(entry.thread)}:${entry.approval.requestId}`}
          entry={{ ...entry, title: childName(entry.title) }}
        />
      ))}
      {hasUnloadedApproval || (hasNothingElse && status === "needs-approval") ? (
        <RequestLink threadRef={threadRef} name={name} kind="approval" />
      ) : null}
      {hasQuestion || (hasNothingElse && status === "needs-input") ? (
        <RequestLink threadRef={threadRef} name={name} kind="question" />
      ) : null}
      {linkedChildren.map(({ key, ref, child }) => (
        <RequestLink
          key={key}
          threadRef={ref}
          name={childName(child.title)}
          kind={child.hasPendingApprovals ? "approval" : "question"}
        />
      ))}
    </>
  );
}

function PageHeader({
  title,
  showBack,
  panel,
}: {
  title: ReactNode;
  showBack: boolean;
  /** The open group's side panel; absent when no group is open. */
  panel?: { readonly open: boolean; readonly onToggle: () => void };
}) {
  const gt = useGT();
  const navigate = useNavigate();
  return (
    <header
      className={cn(
        "flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 border-b px-3 sm:px-5",
        isElectron && "drag-region",
        // An open panel is the rightmost column, so its own header clears the window buttons.
        panel?.open !== true && "wco:pr-(--workspace-native-controls-inset)",
        COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
      )}
    >
      {showBack ? (
        <span className="md:hidden">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Back to groups`}
            onClick={() => void navigate({ to: "/groups" })}
          >
            <ArrowLeftIcon />
          </Button>
        </span>
      ) : null}
      <h1 className="min-w-0 flex-1 truncate text-base font-medium">{title}</h1>
      {panel === undefined ? null : (
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Group settings`}
              aria-expanded={panel.open}
              onClick={panel.onToggle}
            />
          }
          label={gt`Group settings`}
          side="bottom"
        >
          <EllipsisIcon />
        </SharedTooltipTrigger>
      )}
    </header>
  );
}

/** Keyed by group, so the panel, an open member and the invite never carry over to another one. */
function GroupConversation({
  group,
  controller,
  showBack,
  onEngage,
}: {
  group: GroupChat;
  controller: GroupChatController;
  showBack: boolean;
  /** The user started working in this group. */
  onEngage: () => void;
}) {
  const [panel, setPanel] = useState<PanelState>("closed");
  const [inviting, setInviting] = useState(false);
  const openPanel = (next: PanelState) => {
    if (next !== "closed") onEngage();
    setPanel(next);
  };
  const draft = useGroupDrafts((drafts) => drafts[group.id] ?? EMPTY_GROUP_DRAFT);
  const timeline = useGroupTimeline(group);
  const canOperate = useEnvironmentScope(
    group.members[0]?.threadRef.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const waiting = group.members.filter(
    ({ status }) => status === "needs-approval" || status === "needs-input",
  );
  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" onFocus={onEngage}>
        <PageHeader
          title={`${group.name} (${group.members.length})`}
          showBack={showBack}
          panel={{
            open: panel !== "closed",
            onToggle: () => openPanel(panel === "closed" ? "group" : "closed"),
          }}
        />
        <GroupTimeline
          group={group}
          timeline={timeline}
          onLoadEarlier={() => void controller.loadEarlier(timeline.earlierMembers)}
          onOpenMember={(member) => openPanel({ member })}
        />
        {waiting.length > 0 ? (
          <div className="flex max-h-80 shrink-0 flex-col gap-2 overflow-y-auto px-3 pb-3 sm:px-4">
            {waiting.map((member) => (
              <MemberRequests key={member.key} member={member} />
            ))}
          </div>
        ) : null}
        <GroupComposer
          members={group.members}
          draft={draft}
          canOperate={canOperate}
          onDraftChange={(update) =>
            useGroupDrafts.setState((drafts) => ({
              [group.id]: update(drafts[group.id] ?? EMPTY_GROUP_DRAFT),
            }))
          }
          onSend={controller.send}
          onStop={(members) => void controller.stop(members)}
        />
      </div>
      {panel === "closed" ? null : (
        <GroupMembersPanel
          group={group}
          openMemberKey={panel === "group" ? null : panel.member}
          heldMembers={timeline.heldMembers}
          controller={controller}
          canOperate={canOperate}
          onInvite={() => setInviting(true)}
          onOpenMember={(member) => openPanel(member === null ? "group" : { member })}
          onClose={() => openPanel("closed")}
        />
      )}
      {inviting ? (
        <GroupInviteDialog
          group={group}
          controller={controller}
          onClose={() => setInviting(false)}
          onCreated={() => setInviting(false)}
        />
      ) : null}
    </>
  );
}

export function GroupChatPage() {
  const search = useSearch({ from: "/_chat/groups" });
  const navigate = useNavigate();
  const gt = useGT();
  const connectedIds = useConnectedEnvironmentIds();
  const controller = useGroupChatController();
  const { isMobile } = useSidebarMobile();

  const { groups, groupEnvironmentIds, loading } = controller;
  const asked = search.group;
  const group =
    asked === undefined ? groups[0] : groups.find((candidate) => candidate.id === asked);
  const canCreate = groupEnvironmentIds.length > 0;

  const notice =
    group !== undefined ? null : connectedIds.length === 0 ? (
      <Notice
        title={gt`No environment connected`}
        description={gt`Connect an environment to see its group chats.`}
      />
    ) : loading ? (
      <p role="status" className="p-6 text-sm text-muted-foreground">
        <T>Loading group chats…</T>
      </p>
    ) : !canCreate ? (
      <Notice
        title={gt`Thread groups are off`}
        description={
          <T>
            Group chats are built on thread groups. Turn them on for this server in{" "}
            <Link to="/settings/labs" className="underline underline-offset-2">
              Settings → Labs
            </Link>
            .
          </T>
        }
      />
    ) : asked !== undefined ? (
      <Notice
        title={gt`This group is not here`}
        description={gt`It may still be syncing, or its members were removed, archived, or hidden by a tag filter.`}
      />
    ) : (
      <Notice
        title={gt`No group chats yet`}
        description={gt`Put several agents in one group and message them together.`}
        action={
          <Button size="sm" onClick={() => setCreatingGroup(true)}>
            <T>New group</T>
          </Button>
        }
      />
    );

  // With no group asked for, the page follows the latest activity. Name the group in the URL once
  // the user works in it, or a reply elsewhere would swap it out while they type.
  const keepGroup = () => {
    if (asked === undefined && group !== undefined) {
      void navigate({ to: "/groups", search: { group: group.id }, replace: true });
    }
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("groups", 1)}
      className="h-dvh min-h-0 flex-row overflow-hidden overscroll-y-none"
    >
      {/* Phones show one column: the conversation list, until a chat is opened from it. */}
      {isMobile && asked === undefined ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-sidebar">
          <ConversationPanel />
        </div>
      ) : (
        <div className="relative flex min-h-0 min-w-0 flex-1">
          {group === undefined ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <PageHeader title={<T>Group chats</T>} showBack={asked !== undefined} />
              <div className="flex min-h-0 flex-1 flex-col">{notice}</div>
            </div>
          ) : (
            <GroupConversation
              key={group.id}
              group={group}
              controller={controller}
              showBack={asked !== undefined}
              onEngage={keepGroup}
            />
          )}
        </div>
      )}
    </SidebarInset>
  );
}
