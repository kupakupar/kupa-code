import { useNowMinute } from "~/hooks/useNowMinute";
import { useDelegatedUnderParent, useQuietThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { deriveAgentTasks, deriveAwayDigest, deriveChatTasks } from "../model/inbox";
import { deriveConversations } from "../model/rooms";
import { useAway } from "./awayStore";
import { useAgents } from "./useAgents";
import { useAgentTrouble } from "./useAgentTrouble";
import { hasUnseenCompletion } from "./upstream";
import { useGroupChats } from "./useRooms";

/** Groups and single chats as one list, the way the conversation column shows them. */
export function useConversations() {
  const now = useNowMinute();
  const threads = useQuietThreadShells();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const delegatedUnderParent = useDelegatedUnderParent();
  const { groups, groupEnvironmentIds } = useGroupChats();
  const readTrouble = useAgentTrouble();
  return {
    groups,
    groupEnvironmentIds,
    conversations: deriveConversations(groups, threads, {
      connectedEnvironmentIds,
      delegatedUnderParent,
      now: `${now}Z`,
      readTrouble,
    }),
  };
}

/** What waits on the user, and what happened while they were gone. */
export function useInbox() {
  const { conversations } = useConversations();
  const now = Date.parse(`${useNowMinute()}Z`);
  const agents = useAgents(useConnectedEnvironmentIds());
  const away = useAway();
  const digest = away === null ? null : deriveAwayDigest(conversations, away);
  return {
    chatTasks: deriveChatTasks(conversations),
    agentTasks: agents.flatMap(({ environmentId, providers }) =>
      deriveAgentTasks(environmentId, providers, now),
    ),
    // Nothing ended, so there is nothing to catch up on.
    digest: digest !== null && digest.finished.length + digest.failed.length > 0 ? digest : null,
  };
}

/** The numbers on the rail: chats that wait on the user, and replies they have not seen. */
export function useInboxCounts() {
  const { conversations } = useConversations();
  const chats = conversations.flatMap((conversation) =>
    conversation.kind === "direct" ? [conversation.chat] : conversation.group.members,
  );
  return {
    waiting: deriveChatTasks(conversations).length,
    unread: chats.filter(({ thread }) => hasUnseenCompletion(thread)).length,
  };
}
