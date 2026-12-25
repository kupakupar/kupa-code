import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  type ContextMenuItem,
  type ContextMenuSource,
  type ScopedThreadRef,
  type ThreadGroup,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { canShareWithGuestAtom } from "~/components/chat/guestShareAvailability";
import {
  buildDraftActionMenuItems,
  canMarkLatestRunUnread,
  joinMenuGroups,
  type ThreadActionMenuId,
} from "~/components/threadActionMenu.logic";
import { openThreadGroupDialog, useSetThreadGroups } from "~/components/ThreadGroupDialog";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import type { DraftId } from "~/composerDraftStore";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useForkThread } from "~/hooks/useForkThread";
import { useThreadActionMenu } from "~/hooks/useThreadActionMenu";
import { useThreadActions } from "~/hooks/useThreadActions";
import { discardComposerDraft } from "~/lib/discardComposerDraft";
import { randomUUID } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readThreadShell, readThreadShells } from "~/state/entities";
import { readEnvironmentScope } from "~/state/session";
import { canMoveThreadWorkspace, openThreadWorkspaceDialog } from "~/state/threadWorkspace";
import { isGroupPinned, latestActiveMember } from "../model/rooms";
import type { GroupChat, GroupChatMember } from "../model/types";
import { editAvatar } from "./avatarStore";
import { useNameList } from "./useNameList";

interface MenuPlace {
  readonly position: { readonly x: number; readonly y: number };
  readonly source: ContextMenuSource;
}

type GroupMenuId =
  | "pin"
  | "unpin"
  | "mark-unread"
  | "picture"
  | "rename"
  | "fork"
  | "move"
  | `move:${string}`
  | "dissolve"
  | "archive"
  | "delete";

/** Settling sorts the project view and changes nothing a chat list shows. */
const PROJECT_VIEW_ACTIONS: ReadonlySet<ThreadActionMenuId> = new Set([
  "settle",
  "unsettle",
  "auto-settle",
]);

/** The dialog that changes a group's name and icon, or ends the group. */
export function openGroupDialog(groupId: string, kind: "rename" | "dissolve") {
  // Archived members keep the group too, so they change with it.
  const threads = readThreadShells().filter((thread) => thread.group?.id === groupId);
  const group = (threads.find((thread) => thread.group?.icon) ?? threads[0])?.group;
  if (group) openThreadGroupDialog({ kind, threads, group });
}

/** Right-click menus of the conversation list. */
export function useConversationMenus({ onRename }: { onRename: (chat: GroupChatMember) => void }) {
  const gt = useGT();
  const nameList = useNameList();
  const m = useMessages();
  const navigate = useNavigate();
  const threadMenu = useThreadActionMenu({
    threadRef: null,
    projectCwd: null,
    canShareWithGuest: false,
  });
  const actions = useThreadActions();
  const forkThread = useForkThread();
  const setThreadGroups = useSetThreadGroups();

  const fail = (title: string, description: string) =>
    toastManager.add(stackedThreadToast({ type: "error", title, description }));

  /** One after another: a worktree question for one member must not overlap the next. */
  const forEachMember = async (
    group: GroupChat,
    title: string,
    run: (threadRef: ScopedThreadRef) => Promise<AtomCommandResult<unknown, unknown>>,
  ) => {
    for (const { threadRef, name } of group.members) {
      const result = await run(threadRef);
      if (result._tag === "Success") continue;
      if (isAtomCommandInterrupted(result)) return;
      fail(
        title,
        `${name}: ${thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Check the connection and try again.`}`,
      );
      return;
    }
  };

  const forkGroup = async (group: GroupChat) => {
    const forks = await Promise.all(group.members.map(({ thread }) => forkThread(thread)));
    const made = forks.flatMap((fork) => {
      const thread = fork.kind === "forked" ? readThreadShell(fork.threadRef) : null;
      return thread === null ? [] : [thread];
    });
    const unanswered: string[] = [];
    const reasons: string[] = [];
    for (const [index, { name, thread }] of group.members.entries()) {
      const fork = forks[index];
      if (fork?.kind !== "failed" || fork.reason === null) continue;
      if (thread.latestRun == null) unanswered.push(name);
      else reasons.push(`${name}: ${fork.reason}`);
    }
    if (unanswered.length > 0) {
      reasons.unshift(
        gt`These members have no finished reply to copy from: ${{ names: nameList(unanswered) }}`,
      );
    }
    if (made.length > 0) {
      const { icon } = group.group;
      const copy: ThreadGroup = {
        id: randomUUID(),
        name: gt`${{ title: group.name }} fork`,
        ...(icon === undefined ? {} : { icon }),
      };
      await setThreadGroups(made.map((thread) => ({ thread, group: copy })));
      void navigate({ to: "/groups", search: { group: copy.id } });
    }
    if (reasons.length > 0) {
      fail(
        made.length === 0 ? gt`Could not fork this group` : gt`Some members were not copied`,
        reasons.join("\n"),
      );
    }
  };

  const runGroupAction = async (group: GroupChat, action: GroupMenuId) => {
    switch (action) {
      case "pin":
        return forEachMember(group, gt`Could not pin this group`, (ref) => actions.pinThread(ref));
      case "unpin":
        return forEachMember(group, gt`Could not unpin this group`, (ref) =>
          actions.unpinThread(ref),
        );
      case "mark-unread": {
        const member = latestActiveMember(group);
        if (member !== undefined) actions.markThreadUnread(member.threadRef);
        return;
      }
      case "picture":
        return editAvatar({ kind: "group", id: group.id, name: group.name });
      case "rename":
      case "dissolve":
        return openGroupDialog(group.id, action);
      case "fork":
        return forkGroup(group);
      case "archive":
        return forEachMember(group, gt`Could not archive the whole group`, (ref) =>
          actions.archiveThread(ref),
        );
      case "delete": {
        const confirmed = await settlePromise(
          async () =>
            (await readLocalApi()?.dialogs.confirm(
              [
                gt`Delete group "${{ name: group.name }}"?`,
                gt`This permanently clears the conversation history of every member.`,
              ].join("\n"),
              { variant: "destructive" },
            )) === true,
        );
        if (confirmed._tag === "Failure" || !confirmed.value) return;
        return forEachMember(group, gt`Could not delete the whole group`, (ref) =>
          actions.deleteThread(ref),
        );
      }
      default: {
        const member = group.members.find(({ key }) => `move:${key}` === action);
        if (member !== undefined) openThreadWorkspaceDialog(member.threadRef, "project");
      }
    }
  };

  const groupItems = (group: GroupChat): ReadonlyArray<ContextMenuItem<GroupMenuId>> => {
    const canOperate = group.members.every(({ threadRef }) =>
      readEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope),
    );
    const lock = { disabled: !canOperate };
    const running = group.members.some(({ thread }) => !threadRuntimeCanArchive(thread.runtime));
    const latest = latestActiveMember(group)?.thread;
    const movable = group.members.filter(({ thread }) => canMoveThreadWorkspace(thread));
    return joinMenuGroups<GroupMenuId>([
      [
        isGroupPinned(group)
          ? { id: "unpin", label: gt`Unpin group`, icon: "pin-off", ...lock }
          : { id: "pin", label: gt`Pin group`, icon: "pin", ...lock },
        ...(latest !== undefined && canMarkLatestRunUnread(latest.latestRun, latest.source)
          ? [{ id: "mark-unread" as const, label: gt`Mark unread`, icon: "mail-open" }]
          : []),
      ],
      [
        { id: "rename", label: gt`Rename group…`, icon: "pencil", ...lock },
        { id: "picture", label: gt`Set group picture…`, icon: "image" },
        {
          id: "fork",
          label: gt`Fork group`,
          icon: "git-fork",
          disabled: !canOperate || !group.members.some(({ thread }) => thread.latestRun != null),
        },
        ...(movable.length > 0
          ? [
              {
                id: "move" as const,
                label: gt`Move a member to project`,
                icon: "folder",
                children: movable.map(({ key, name, thread }) => ({
                  id: `move:${key}` as const,
                  label: name,
                  disabled: !threadRuntimeCanArchive(thread.runtime),
                })),
              },
            ]
          : []),
      ],
      [
        { id: "dissolve", label: gt`Dissolve group…`, icon: "ungroup", ...lock },
        {
          id: "archive",
          label: gt`Archive group`,
          icon: "archive",
          disabled: !canOperate || running,
        },
        { id: "delete", label: gt`Delete group…`, icon: "trash", destructive: true, ...lock },
      ],
    ]);
  };

  /** Shows a menu and runs the choice. */
  const show = async <T extends string>(
    items: ReadonlyArray<ContextMenuItem<T>>,
    { position, source }: MenuPlace,
    run: (choice: T) => unknown,
  ) => {
    const api = readLocalApi();
    if (!api) return;
    const choice = await settlePromise(() =>
      api.contextMenu.show(items, position, source, { minWidth: 184 }),
    );
    if (choice._tag === "Success" && choice.value !== null) await run(choice.value);
  };

  return {
    openGroupMenu: (group: GroupChat, place: MenuPlace) =>
      void show(groupItems(group), place, (action) => runGroupAction(group, action)),

    openChatMenu: (
      chat: GroupChatMember,
      projectCwd: string | null,
      agentName: string | null,
      place: MenuPlace,
    ) => {
      const menu = threadMenu.readMenu(undefined, {
        threadRef: chat.threadRef,
        projectCwd,
        onStartRename: () => onRename(chat),
        canShareWithGuest: appAtomRegistry.get(canShareWithGuestAtom(chat.threadRef.environmentId)),
      });
      if (menu === null) return;
      const { instanceId } = chat.thread.modelSelection;
      const items: Array<ContextMenuItem<ThreadActionMenuId | "picture">> = [];
      for (const item of menu.items) {
        if (PROJECT_VIEW_ACTIONS.has(item.id)) continue;
        items.push(item);
        if (item.id === "rename" && agentName !== null) {
          items.push({
            id: "picture",
            label: gt`Set picture of ${{ name: agentName }}…`,
            icon: "image",
          });
        }
      }
      void show(items, place, (action) =>
        action === "picture"
          ? editAvatar({ kind: "agent", id: instanceId, name: agentName ?? instanceId })
          : menu.run(action),
      );
    },

    openDraftMenu: (draftId: DraftId, place: MenuPlace) =>
      void show(
        buildDraftActionMenuItems(
          { hasPath: false, hasBranch: false, hasProject: false },
          m,
        ).filter((item) => item.id === "discard"),
        place,
        () => {
          // The menu may outlive the draft: one being sent must not be thrown away.
          const current = useComposerDraftStore.getState().getDraftSession(draftId);
          if (current && !current.promotedTo) discardComposerDraft(draftId);
        },
      ),
  };
}
