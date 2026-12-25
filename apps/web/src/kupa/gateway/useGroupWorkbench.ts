import { useEffect, useEffectEvent } from "react";

import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import type { GroupChatId, GroupChatMember, GroupMemberKey } from "../model/types";
import { type GroupPanel, showGroupPanel, useChatStore } from "./chatStore";
import { scopedThreadKey } from "./upstream";

type PanelStoreState = Parameters<Parameters<typeof useRightPanelStore.subscribe>[0]>[0];

export interface GroupWorkbench {
  /** Whose workbench is open beside the chat, or null while it is put away. */
  readonly member: GroupChatMember | null;
  readonly maximized: boolean;
  /** Who `open` shows without a member: the last one shown, else whoever is working, else the first. */
  readonly next: GroupChatMember | null;
  readonly open: (memberKey?: GroupMemberKey) => void;
  readonly close: () => void;
}

/** Whose workbench to show when nobody is named. */
export const nextWorkbenchMember = (
  members: ReadonlyArray<GroupChatMember>,
  last: GroupMemberKey | undefined,
): GroupChatMember | null =>
  members.find(({ key }) => key === last) ??
  members.find(({ status }) => status === "working") ??
  members[0] ??
  null;

/**
 * The workbench beside a group is the panel of one member's own thread, so its tabs are the same
 * in the group and in that member's chat. This only decides whose panel is shown. Links in a
 * message open their thread's panel, so it also follows the member the user acted on last.
 */
export function useGroupWorkbench(
  groupId: GroupChatId,
  members: ReadonlyArray<GroupChatMember>,
  shown: GroupPanel,
): GroupWorkbench {
  const last = useChatStore((state) => state.lastWorkbench[groupId]);
  const ownerKey = typeof shown === "object" && "workbench" in shown ? shown.workbench : null;
  const owner = members.find(({ key }) => key === ownerKey) ?? null;
  const panel = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, owner?.threadRef),
  );

  const follow = useEffectEvent((state: PanelStoreState, previous: PanelStoreState) => {
    if (state.userActionRevisionByThreadKey === previous.userActionRevisionByThreadKey) return;
    const acted = members.find(({ threadRef }) => {
      const key = scopedThreadKey(threadRef);
      return (
        state.userActionRevisionByThreadKey[key] !== previous.userActionRevisionByThreadKey[key]
      );
    });
    if (acted === undefined || acted.key === ownerKey) return;
    if (selectThreadRightPanelState(state.byThreadKey, acted.threadRef).isOpen) {
      showGroupPanel(groupId, { workbench: acted.key });
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the panel store, where links in messages open files
  useEffect(() => useRightPanelStore.subscribe((state, previous) => follow(state, previous)), []);

  const next = nextWorkbenchMember(members, last);

  return {
    next,
    member: panel.isOpen ? owner : null,
    maximized: panel.isOpen && panel.maximized === true,
    open: (memberKey) => {
      const wanted = members.find(({ key }) => key === memberKey) ?? next;
      if (wanted === null) return;
      useRightPanelStore.getState().show(wanted.threadRef);
      showGroupPanel(groupId, { workbench: wanted.key });
    },
    close: () => {
      if (owner !== null) {
        const store = useRightPanelStore.getState();
        store.setMaximized(owner.threadRef, false);
        store.close(owner.threadRef);
      }
      showGroupPanel(groupId, "closed");
    },
  };
}
