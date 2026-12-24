import { useEffect, useEffectEvent, useState } from "react";

import {
  type RightPanelSurface,
  selectActiveRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import type { GroupChatMember, GroupMemberKey } from "../model/types";
import { scopedThreadKey } from "./upstream";

/** What the group's preview panel can draw. Everything else opens in the member's own chat. */
const PREVIEWABLE: ReadonlySet<RightPanelSurface["kind"]> = new Set([
  "file",
  "files",
  "preview",
  "diff",
]);

type PanelStoreState = Parameters<Parameters<typeof useRightPanelStore.subscribe>[0]>[0];

export interface MemberPanel {
  readonly member: GroupChatMember;
  readonly surfaces: ReadonlyArray<RightPanelSurface>;
  readonly active: RightPanelSurface;
  readonly activate: (surface: RightPanelSurface) => void;
  readonly closeSurface: (surface: RightPanelSurface) => void;
  readonly close: () => void;
}

const { activateSurface, closeSurface, close: closePanel } = useRightPanelStore.getState();

/**
 * Files and pages opened from a member's messages. Links in a message open their thread's own
 * panel, so this follows the members' panels and shows the one the user acted on last. A panel left
 * open in a thread's own chat stays there.
 */
export function useMemberPanel(members: ReadonlyArray<GroupChatMember>): MemberPanel | null {
  const [ownerKey, setOwnerKey] = useState<GroupMemberKey | null>(null);
  const follow = useEffectEvent((state: PanelStoreState, previous: PanelStoreState) => {
    if (state.userActionRevisionByThreadKey === previous.userActionRevisionByThreadKey) return;
    const acted = members.find(({ threadRef }) => {
      const key = scopedThreadKey(threadRef);
      return (
        state.userActionRevisionByThreadKey[key] !== previous.userActionRevisionByThreadKey[key]
      );
    });
    if (acted === undefined) return;
    const panel = selectThreadRightPanelState(state.byThreadKey, acted.threadRef);
    if (panel.isOpen) setOwnerKey(acted.key);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the panel store, where links in messages open files
  useEffect(() => useRightPanelStore.subscribe((state, previous) => follow(state, previous)), []);

  const member = members.find(({ key }) => key === ownerKey);
  const byThreadKey = useRightPanelStore((state) => state.byThreadKey);
  if (member === undefined) return null;
  const { threadRef } = member;
  const surfaces = selectThreadRightPanelState(byThreadKey, threadRef).surfaces.filter((surface) =>
    PREVIEWABLE.has(surface.kind),
  );
  const active = selectActiveRightPanelSurface(byThreadKey, threadRef);
  if (active === null || !PREVIEWABLE.has(active.kind)) return null;
  return {
    member,
    surfaces,
    active,
    activate: (surface) => activateSurface(threadRef, surface.id),
    closeSurface: (surface) => closeSurface(threadRef, surface.id),
    close: () => {
      setOwnerKey(null);
      closePanel(threadRef);
    },
  };
}
