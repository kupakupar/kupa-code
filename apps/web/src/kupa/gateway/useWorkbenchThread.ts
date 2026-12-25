import { useLocation } from "@tanstack/react-router";

import { useChatStore } from "./chatStore";
import { nextWorkbenchMember } from "./useGroupWorkbench";
import { useGroupChats } from "./useRooms";
import type { EnvironmentThreadShell } from "./upstream";

/** On the groups page, whose files "Go to file" and project search look through; null elsewhere. */
export function useWorkbenchThread(): EnvironmentThreadShell | null {
  const pathname = useLocation({ select: (location) => location.pathname });
  const asked = useLocation({ select: ({ search }) => search.group });
  const { groups } = useGroupChats();
  const last = useChatStore((state) => state.lastWorkbench);
  if (pathname !== "/groups") return null;
  const group = asked === undefined ? groups[0] : groups.find(({ id }) => id === asked);
  if (group === undefined) return null;
  return nextWorkbenchMember(group.members, last[group.id])?.thread ?? null;
}
