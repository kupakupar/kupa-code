import { AuthOrchestrationOperateScope } from "@t3tools/contracts";

import { useRightPanelStore } from "~/rightPanelStore";
import { useEnvironmentScope } from "~/state/session";
import type { ChatFileAttachment } from "~/types";
import type { GroupChat, GroupChatMember } from "../model/types";

export { useConnectedEnvironmentIds as useConnectedIds } from "~/state/environments";

/** Whether this connection may send to the group, not only read it. */
export function useCanOperate(group: GroupChat): boolean {
  return useEnvironmentScope(
    group.members[0]?.threadRef.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
}

export function openMemberAttachment(member: GroupChatMember, attachment: ChatFileAttachment) {
  useRightPanelStore.getState().openAttachment(member.threadRef, attachment);
}
