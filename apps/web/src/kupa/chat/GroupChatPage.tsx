import type { ScopedThreadRef, UploadChatImageAttachment } from "@t3tools/contracts";
import { splitQuote } from "@t3tools/shared/groupQuote";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  EllipsisIcon,
  MessagesSquareIcon,
  PackageOpenIcon,
  PanelRightIcon,
  SearchIcon,
} from "lucide-react";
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
import { useRightPanelSheetLayout } from "~/hooks/useRightPanelSheetLayout";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn, randomUUID } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { buildThreadRouteParams } from "~/threadRoutes";
import { isFileAttachment } from "~/types";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";
import {
  EMPTY_DRAFT,
  type GroupPanel,
  dropOutgoing,
  hideItem,
  noteRecalled,
  readOutgoing,
  showGroupPanel,
  showHiddenItems,
  updateDraft,
  useChatStore,
} from "../gateway/chatStore";
import { useGroupWorkbench } from "../gateway/useGroupWorkbench";
import { useGroupWorkbenchShortcuts } from "../gateway/useWorkbenchShortcuts";
import { useMemberNotes } from "../gateway/useMemberNotes";
import { type GroupQuestion, useGroupQuestions } from "../gateway/useGroupQuestions";
import { useMemberRequests } from "../gateway/useMemberRequests";
import { useRequirements } from "../gateway/useRequirements";
import {
  openMemberAttachment,
  useConnectedIds,
  useOperableMembers,
} from "../gateway/useRoomAccess";
import { useGroupChatController, useGroupTimeline, useReadGroup } from "../gateway/useRooms";
import { addressTo, writtenCommand } from "../model/commands";
import { withoutNotes } from "../model/notes";
import { splitPeerReviewDisplay } from "../model/peerReview";
import { afterMentions, canCheckQuote, isSentToGroup, type RecalledMessage } from "../model/rooms";
import type {
  GroupChat,
  GroupChatController,
  GroupChatMember,
  GroupMemberKey,
  StagedFile,
} from "../model/types";
import { ConversationPanel } from "../shell/ConversationPanel";
import { setCreatingGroup } from "../shell/workbenchStore";
import { type ComposerHandle, GroupComposer } from "./GroupComposer";
import { GroupInviteDialog } from "./GroupInviteDialog";
import { GroupMembersPanel } from "./GroupMembersPanel";
import { ContestedFiles, GroupResultsPanel, useGroupResults } from "./GroupResults";
import { GroupSearch } from "./GroupSearch";
import { GroupTimeline, type TimelineHandle } from "./GroupTimeline";
import { GroupTitle } from "./GroupTitle";
import { QuestionCards } from "./QuestionCard";
import type { MessageCommands } from "./useMessageActions";
import { WorkingMembers } from "./WorkingMembers";
import { MemberWorkbench } from "../workbench/MemberWorkbench";
import { useNameList } from "../gateway/useNameList";

export interface GroupChatSearch {
  readonly group?: string;
}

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

/** A request whose details have not loaded here, so only the thread that asked can answer it. */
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

function MemberRequests({
  member,
  questions,
}: {
  member: GroupChatMember;
  questions: ReadonlyArray<GroupQuestion>;
}) {
  const { approvals, links } = useMemberRequests(
    member,
    questions.flatMap((question) =>
      question.member.key === member.key ? [question.threadRef] : [],
    ),
  );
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
  results,
  workbench,
  panel,
}: {
  title: ReactNode;
  showBack: boolean;
  /** No column is open on the right, so this header runs under the window's own buttons. */
  clearsWindowButtons: boolean;
  search?: { readonly open: boolean; readonly onToggle: () => void };
  results?: { readonly open: boolean; readonly onToggle: () => void };
  workbench?: { readonly open: boolean; readonly onToggle: () => void };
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
      <h1 className="kupa-title flex min-w-0 flex-1 items-baseline overflow-hidden">{title}</h1>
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
      {results === undefined ? null : (
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Results`}
              aria-expanded={results.open}
              onClick={results.onToggle}
            />
          }
          label={gt`Results`}
          side="bottom"
        >
          <PackageOpenIcon />
        </SharedTooltipTrigger>
      )}
      {workbench === undefined ? null : (
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Workbench`}
              aria-expanded={workbench.open}
              onClick={workbench.onToggle}
            />
          }
          label={gt`Workbench: files, changes, terminal and browser`}
          side="bottom"
        >
          <PanelRightIcon />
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

/** What the user typed, without the quote and the review instructions sent along with it. */
function writtenText(
  sent: string,
  sentTo: ReadonlyArray<GroupMemberKey>,
  members: ReadonlyArray<GroupChatMember>,
): Pick<RecalledMessage, "text" | "quote"> {
  const { quote, text } = splitQuote(sent);
  const written = withoutNotes(splitPeerReviewDisplay(text)?.task ?? text);
  // A command went out without its mentions, and sent again as it is it would reach everyone.
  return writtenCommand(written, members) === null
    ? { quote, text: written }
    : {
        quote,
        text: addressTo(
          members.filter(({ key }) => sentTo.includes(key)),
          members,
          written.slice(afterMentions(written, members)),
        ),
      };
}

/** Keyed by group, so an open search and the invite never carry over to another one. */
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
  const nameList = useNameList();
  const navigate = useNavigate();
  const panel = useChatStore((state) =>
    state.panel?.groupId === group.id ? state.panel.show : "closed",
  );
  const [searching, setSearching] = useState(false);
  const [inviting, setInviting] = useState(false);
  const timelineRef = useRef<TimelineHandle>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const draft = useChatStore((state) => state.drafts[group.id] ?? EMPTY_DRAFT);
  const timeline = useGroupTimeline(group);
  const results = useGroupResults(group, timeline.items);
  const tracking = useRequirements(group);
  const workbench = useGroupWorkbench(group.id, group.members, panel);
  useGroupWorkbenchShortcuts(workbench);
  const notes = useMemberNotes(group.id, group.members);
  const narrow = useRightPanelSheetLayout();
  const [layoutElement, setLayoutElement] = useState<HTMLElement | null>(null);
  const operable = useOperableMembers(group);
  const canOperate = operable.length > 0;
  const canRename = operable.length === group.members.length;
  const allowed = (members: ReadonlyArray<GroupChatMember>) =>
    members.filter((member) => operable.includes(member));
  const { copyToClipboard } = useCopyToClipboard<void>({
    onCopy: () => toastManager.add({ type: "success", title: gt`Copied` }),
    onError: () => toastManager.add({ type: "error", title: gt`Could not copy` }),
  });
  useReadGroup(group);

  // One column fits beside the chat, so what is shown there replaces what was. The workbench
  // keeps its tabs while another panel is in its place.
  const openPanel = (next: GroupPanel) => {
    if (next !== "closed") onEngage();
    showGroupPanel(group.id, next);
  };
  const panelOpen = panel !== "closed" && !(typeof panel === "object" && "workbench" in panel);
  const maximized = workbench.member !== null && workbench.maximized;
  const workbenchSheet = narrow && !maximized;
  const questions = useGroupQuestions(group.members);
  const waiting = group.members.filter(
    ({ status }) => status === "needs-approval" || status === "needs-input",
  );

  const reedit = (
    { text, quote, notes: carried = [] }: Pick<RecalledMessage, "text" | "quote" | "notes">,
    {
      images = [],
      files = [],
    }: {
      images?: ReadonlyArray<UploadChatImageAttachment>;
      files?: ReadonlyArray<StagedFile> | undefined;
    } = {},
  ) => {
    updateDraft(group.id, (current) => ({
      ...current,
      quote: current.quote ?? quote,
      text: current.text.trim() === "" ? text : `${current.text}\n${text}`,
      images: [...current.images, ...images.map((file) => ({ key: randomUUID(), file }))],
      files: [...current.files, ...files.map((file) => ({ ...file, state: "ready" as const }))],
      ...(carried.length === 0 ? {} : { carried: [...(current.carried ?? []), ...carried] }),
    }));
    composerRef.current?.focus();
  };

  const unreachable = gt`A server in this group cannot be reached. Try again once it is back.`;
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
      const { recalled, tooLate, unknown } = await controller.recall(group, item.deliveries);
      if (recalled.length > 0) {
        // While someone still has the message it stays, and so do the copies waiting to be resent.
        if (tooLate.length + unknown.length === 0) dropOutgoing(item.id);
        noteRecalled(group.id, {
          id: item.id,
          createdAt: item.createdAt,
          ...writtenText(
            item.text,
            item.deliveries.map(({ memberKey }) => memberKey),
            group.members,
          ),
          notes: item.notes,
          from: [...new Set([...item.recalledFrom, ...recalled.map(({ key }) => key)])],
          elsewhere: tooLate.length + unknown.length > 0 || item.moreCopies === true,
        });
        updateDraft(group.id, (current) =>
          current.quote?.itemId === item.id ? { ...current, quote: null } : current,
        );
      }
      if (unknown.length > 0) {
        toastManager.add({
          type: "warning",
          title: gt`Could not confirm the recall for ${{ names: nameList(unknown.map(({ name }) => name)) }}`,
          description: gt`The server did not answer. Check the message once the connection is back, then recall it again.`,
        });
      }
      if (tooLate.length > 0) {
        const names = nameList(tooLate.map((member) => member.name));
        toastManager.add({
          type: "warning",
          title:
            recalled.length === 0 ? gt`Too late to recall` : gt`Recalled, except from ${{ names }}`,
          description: gt`${{ names }} had already read the message. Use Stop to end that work.`,
        });
      }
    },
    retry: (id) => controller.retry(group, id),
    rewrite: (item) => {
      reedit(
        {
          ...writtenText(
            item.text,
            item.outgoing.map(({ memberKey }) => memberKey),
            group.members,
          ),
          notes: item.notes,
        },
        {
          images: item.localImages,
          files: readOutgoing(item.id)?.files,
        },
      );
      dropOutgoing(item.id);
    },
    discard: dropOutgoing,
    hide: (id) => hideItem(group.id, id),
    tracking: ({ id, deliveries }) => {
      // The server finds a requirement's copies by the id that only a group message has.
      if (!isSentToGroup({ deliveries })) return null;
      const tracked = tracking.requirements.find((requirement) => requirement.id === id);
      if (tracked !== undefined) {
        return {
          tracked: true,
          toggle: () => void tracking.change(tracked, "removed"),
          unavailable: !tracked.complete
            ? unreachable
            : !tracking.canOperateRequirement(tracked)
              ? gt`You can only view some of the members this went to.`
              : undefined,
        };
      }
      const recipients = group.members.filter(({ key }) =>
        deliveries.some(({ memberKey }) => memberKey === key),
      );
      if (recipients.length === 0) return null;
      // Later changes need every member's server, so tracking does not start without them.
      const blocked = tracking.blocked(group.members);
      return {
        tracked: false,
        toggle: (text) => void tracking.track(id, text, recipients),
        unavailable:
          allowed(group.members).length < group.members.length
            ? gt`You can only view some of the members of this group.`
            : blocked === "outdated"
              ? gt`A server these members run on is too old for this. Update Kupa Code there first.`
              : blocked === "unreachable"
                ? unreachable
                : undefined,
      };
    },
    openChat: ({ threadRef }) =>
      void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) }),
  };

  return (
    <div ref={setLayoutElement} className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <div
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden",
          maximized ? "hidden" : "flex",
        )}
        onFocus={onEngage}
      >
        <PageHeader
          title={
            <GroupTitle
              name={group.name}
              memberCount={group.members.length}
              canRename={canRename}
              onRename={(next) => controller.renameGroup(group, next)}
            />
          }
          showBack={showBack}
          clearsWindowButtons={!panelOpen && (workbench.member === null || workbenchSheet)}
          search={{ open: searching, onToggle: () => setSearching(!searching) }}
          results={{
            open: panelOpen && panel === "results",
            onToggle: () => openPanel(panelOpen && panel === "results" ? "closed" : "results"),
          }}
          workbench={{
            open: workbench.member !== null,
            onToggle: () => {
              if (workbench.member !== null) return workbench.close();
              onEngage();
              workbench.open();
            },
          }}
          panel={{
            open: panelOpen && panel !== "results",
            onToggle: () => openPanel(panelOpen && panel !== "results" ? "closed" : "group"),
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
          onLoadBackTo={(itemId, signal) => controller.loadBackTo(group, itemId, signal)}
          onOpenMember={(member) => openPanel({ member })}
          onOpenAttachment={(member, attachment) => {
            if (isFileAttachment(attachment)) openMemberAttachment(member, attachment);
          }}
          onRetry={commands.retry}
          onContinueRun={controller.continueRun}
          operable={operable}
          onCarryOutPlan={controller.carryOutPlan}
          onReedit={reedit}
          requirements={tracking.requirements}
          onOpenRequirements={() => openPanel("results")}
        />
        {waiting.length + questions.length > 0 ? (
          <div className="flex max-h-[min(36rem,60dvh)] shrink-0 flex-col gap-2 overflow-y-auto px-3 pb-3 sm:px-4">
            <QuestionCards
              questions={questions}
              onStop={(member) => void controller.stop([member])}
            />
            {waiting.map((member) => (
              <MemberRequests key={member.key} member={member} questions={questions} />
            ))}
          </div>
        ) : null}
        <ContestedFiles
          group={group}
          files={results.contested}
          onOpen={() => openPanel("results")}
        />
        <WorkingMembers
          members={group.members}
          items={timeline.items}
          heldMembers={timeline.heldMembers}
          operable={operable}
          onStop={(members) => void controller.stop(members)}
          onResume={(members) => void controller.resumeQueues(members)}
          onReveal={(id) => timelineRef.current?.reveal(id)}
        />
        <GroupComposer
          ref={composerRef}
          groupId={group.id}
          members={group.members}
          operable={operable}
          draft={draft}
          notes={notes}
          onDraftChange={(change) => updateDraft(group.id, change)}
          onOpenMember={(member) => openPanel({ member: member.key })}
          onSend={(message) => {
            const quoted = timeline.items.find(({ id }) => id === draft.quote?.itemId);
            controller.send({
              groupId: group.id,
              ...message,
              uncheckedQuoteFor:
                draft.quote === null
                  ? []
                  : message.recipients
                      .filter((recipient) => !canCheckQuote(quoted, group.members, recipient))
                      .map(({ key }) => key),
            });
            timelineRef.current?.toLatest();
          }}
          onStop={(members) => void controller.stop(allowed(members))}
          onPlanMode={(members, on) => {
            for (const member of members) {
              void controller.updateMember(member, { interactionMode: on ? "plan" : "default" });
            }
          }}
        />
      </div>
      {workbench.member !== null ? (
        <MemberWorkbench
          key={workbench.member.key}
          member={workbench.member}
          members={group.members}
          sheet={workbenchSheet}
          layoutElement={layoutElement}
          onSwitch={workbench.open}
          onClose={workbench.close}
        />
      ) : !panelOpen ? null : panel === "results" ? (
        <GroupResultsPanel
          group={group}
          results={results}
          tracking={tracking}
          canOperate={canOperate}
          onReveal={(id) => timelineRef.current?.reveal(id)}
          onClose={() => openPanel("closed")}
        />
      ) : (
        <GroupMembersPanel
          group={group}
          openMemberKey={typeof panel === "object" && "member" in panel ? panel.member : null}
          heldMembers={timeline.heldMembers}
          hiddenCount={timeline.hiddenCount}
          controller={controller}
          canOperate={canOperate}
          canRename={canRename}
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
    </div>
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
                title={
                  <span className="truncate">
                    <T>Group chats</T>
                  </span>
                }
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
