import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";

import { useRightPanelStore } from "~/rightPanelStore";
import { environmentIdsKey } from "~/state/environmentAtomList";
import { environmentSessionStatesAtom, sessionHasScope } from "~/state/session";
import type { ChatFileAttachment } from "~/types";
import type { GroupChat, GroupChatMember } from "../model/types";

export { useConnectedEnvironmentIds as useConnectedIds } from "~/state/environments";

/** The members this connection may send to. A group can span servers that grant different access. */
export function useOperableMembers(group: GroupChat): ReadonlyArray<GroupChatMember> {
  const ids = [...new Set(group.members.map(({ threadRef }) => threadRef.environmentId))];
  const sessions = useAtomValue(environmentSessionStatesAtom(environmentIdsKey(ids)));
  const operable = new Set(
    ids.filter((_, index) => {
      const session = sessions[index];
      return session !== undefined && sessionHasScope(session, AuthOrchestrationOperateScope);
    }),
  );
  return group.members.filter(({ threadRef }) => operable.has(threadRef.environmentId));
}

/** Opens a file of the member's folder beside the group. */
export function openMemberFile(member: GroupChatMember, path: string) {
  useRightPanelStore.getState().openFile(member.threadRef, path);
}

/** Opens what the member changed, run by run. */
export function openMemberChanges(member: GroupChatMember) {
  useRightPanelStore.getState().open(member.threadRef, "diff");
}

export function openMemberAttachment(member: GroupChatMember, attachment: ChatFileAttachment) {
  useRightPanelStore.getState().openAttachment(member.threadRef, attachment);
}
