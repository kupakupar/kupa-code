import type { ScopedThreadRef } from "@t3tools/contracts";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, EllipsisIcon, MessagesSquareIcon, SearchIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { ChildApproval } from "~/components/chat/ChildThreadApprovals";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { SidebarInset, useSidebarMobile } from "~/components/ui/sidebar";
import { toastManager } from "~/components/ui/toast";
import { isElectron } from "~/env";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { buildThreadRouteParams } from "~/threadRoutes";
import { isFileAttachment } from "~/types";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";
import {
  EMPTY_DRAFT,
  dropOutgoing,
  hideItem,
  noteRecalled,
  showHiddenItems,
  updateDraft,
  useChatStore,
} from "../gateway/chatStore";
import { useMemberPanel } from "../gateway/useMemberPanel";
import { useMemberRequests } from "../gateway/useMemberRequests";
import { openMemberAttachment, useCanOperate, useConnectedIds } from "../gateway/useRoomAccess";
import { useGroupChatController, useGroupTimeline, useReadGroup } from "../gateway/useRooms";
import { splitPeerReviewDisplay } from "../model/peerReview";
import { splitQuote } from "../model/quote";
import type {
  GroupChat,
  GroupChatController,
  GroupChatMember,
  GroupMemberKey,
} from "../model/types";
import { MemberPreviewPanel } from "../preview/MemberPreviewPanel";
import { ConversationPanel } from "../shell/ConversationPanel";
import { setCreatingGroup } from "../shell/workbenchStore";
import { type ComposerHandle, GroupComposer } from "./GroupComposer";
import { GroupInviteDialog } from "./GroupInviteDialog";
import { GroupMembersPanel } from "./GroupMembersPanel";
import { GroupSearch } from "./GroupSearch";
import { GroupTimeline, type TimelineHandle } from "./GroupTimeline";
import type { MessageCommands } from "./useMessageActions";
import { WorkingMembers } from "./WorkingMembers";

export interface GroupChatSearch {
  readonly group?: string;
}

/** The side panel: closed, on the group itself, or on one member's card. */
type PanelState = "closed" | "group" | { readonly member: GroupMemberKey };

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
    <div className="kupa-label flex items-center gap-3 rounded-lg border bg-card p-3">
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

function MemberRequests({ member }: { member: GroupChatMember }) {
  const { approvals, links } = useMemberRequests(member);
  return (
    <>
      {approvals.map((entry) => (
        <ChildApproval key={entry.approval.requestId} entry={entry} />
      ))}
      {links.map(({ key, ...request }) => (
        <RequestLink key={key} {...request} />
      ))}
    </>
  );
}

function PageHeader({
  title,
  showBack,
  clearsWindowButtons,
  search,
  panel,
}: {
  title: ReactNode;
  showBack: boolean;
  /** No column is open on the right, so this header runs under the window's own buttons. */
  clearsWindowButtons: boolean;
  search?: { readonly open: boolean; readonly onToggle: () => void };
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
        clearsWindowButtons && "wco:pr-(--workspace-native-controls-inset)",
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
      <h1 className="kupa-title min-w-0 flex-1 truncate">{title}</h1>
      {search === undefined ? null : (
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Search this group`}
              aria-expanded={search.open}
              onClick={search.onToggle}
            />
          }
          label={gt`Search this group`}
          side="bottom"
        >
          <SearchIcon />
        </SharedTooltipTrigger>
      )}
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
  const gt = useGT();
  const navigate = useNavigate();
  const [panel, setPanel] = useState<PanelState>("closed");
  const [searching, setSearching] = useState(false);
  const [inviting, setInviting] = useState(false);
  const timelineRef = useRef<TimelineHandle>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const draft = useChatStore((state) => state.drafts[group.id] ?? EMPTY_DRAFT);
  const timeline = useGroupTimeline(group);
  const preview = useMemberPanel(group.members);
  const canOperate = useCanOperate(group);
  const { copyToClipboard } = useCopyToClipboard<void>({
    onCopy: () => toastManager.add({ type: "success", title: gt`Copied` }),
    onError: () => toastManager.add({ type: "error", title: gt`Could not copy` }),
  });
  useReadGroup(group);

  // One column fits beside the chat, so opening either side panel puts the other away.
  const openPanel = (next: PanelState) => {
    if (next !== "closed") {
      onEngage();
      preview?.close();
    }
    setPanel(next);
  };
  const panelOpen = panel !== "closed" && preview === null;
  const waiting = group.members.filter(
    ({ status }) => status === "needs-approval" || status === "needs-input",
  );

  const commands: MessageCommands = {
    canOperate,
    copy: (text) => copyToClipboard(text),
    quote: (quote, author) => {
      updateDraft(group.id, (current) => ({ ...current, quote }));
      // Answering one member is usually meant for them; the mention shows that and can be removed.
      if (author !== null && draft.text.trim() === "") composerRef.current?.mention(author.name);
      else composerRef.current?.focus();
    },
    mention: (member) => composerRef.current?.mention(member.name),
    recall: async (item) => {
      const { recalled, tooLate } = await controller.recall(group, item.deliveries);
      if (recalled.length > 0) {
        dropOutgoing(item.id);
        const { quote, text } = splitQuote(item.text);
        noteRecalled(group.id, {
          id: item.id,
          createdAt: item.createdAt,
          text: splitPeerReviewDisplay(text)?.task ?? text,
          quote,
        });
      }
      if (tooLate.length > 0) {
        const names = tooLate.map((member) => member.name).join(", ");
        toastManager.add({
          type: "warning",
          title:
            recalled.length === 0 ? gt`Too late to recall` : gt`Recalled, except from ${{ names }}`,
          description: gt`${{ names }} had already read the message. Use Stop to end that work.`,
        });
      }
    },
    retry: (id) => controller.retry(group, id),
    discard: dropOutgoing,
    hide: (id) => hideItem(group.id, id),
    openChat: ({ threadRef }) =>
      void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) }),
  };

  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" onFocus={onEngage}>
        <PageHeader
          title={`${group.name} (${group.members.length})`}
          showBack={showBack}
          clearsWindowButtons={!panelOpen && preview === null}
          search={{ open: searching, onToggle: () => setSearching(!searching) }}
          panel={{
            open: panelOpen,
            onToggle: () => openPanel(panelOpen ? "closed" : "group"),
          }}
        />
        {searching ? (
          <GroupSearch
            group={group}
            items={timeline.items}
            hasEarlier={timeline.earlierMembers.length > 0}
            onLoadEarlier={() => void controller.loadEarlier(timeline.earlierMembers)}
            onReveal={(id) => timelineRef.current?.reveal(id)}
            onClose={() => setSearching(false)}
          />
        ) : null}
        <GroupTimeline
          ref={timelineRef}
          group={group}
          timeline={timeline}
          commands={commands}
          onLoadEarlier={() => void controller.loadEarlier(timeline.earlierMembers)}
          onOpenMember={(member) => openPanel({ member })}
          onOpenAttachment={(member, attachment) => {
            if (isFileAttachment(attachment)) openMemberAttachment(member, attachment);
          }}
          onRetry={commands.retry}
          onReedit={({ text, quote }) => {
            updateDraft(group.id, (current) => ({
              ...current,
              quote: current.quote ?? quote,
              text: current.text.trim() === "" ? text : `${current.text}\n${text}`,
            }));
            composerRef.current?.focus();
          }}
        />
        {waiting.length > 0 ? (
          <div className="flex max-h-80 shrink-0 flex-col gap-2 overflow-y-auto px-3 pb-3 sm:px-4">
            {waiting.map((member) => (
              <MemberRequests key={member.key} member={member} />
            ))}
          </div>
        ) : null}
        <WorkingMembers
          members={group.members}
          heldMembers={timeline.heldMembers}
          canOperate={canOperate}
          onStop={(members) => void controller.stop(members)}
          onResume={(members) => void controller.resumeQueues(members)}
        />
        <GroupComposer
          ref={composerRef}
          members={group.members}
          draft={draft}
          canOperate={canOperate}
          onDraftChange={(change) => updateDraft(group.id, change)}
          onSend={(message) => {
            controller.send({ groupId: group.id, ...message });
            timelineRef.current?.toLatest();
          }}
          onStop={(members) => void controller.stop(members)}
        />
      </div>
      {preview !== null ? (
        <MemberPreviewPanel panel={preview} />
      ) : panel === "closed" ? null : (
        <GroupMembersPanel
          group={group}
          openMemberKey={panel === "group" ? null : panel.member}
          heldMembers={timeline.heldMembers}
          hiddenCount={timeline.hiddenCount}
          controller={controller}
          canOperate={canOperate}
          onShowHidden={() => showHiddenItems(group.id)}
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
  const connectedIds = useConnectedIds();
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
              <PageHeader
                title={<T>Group chats</T>}
                showBack={asked !== undefined}
                clearsWindowButtons
              />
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
