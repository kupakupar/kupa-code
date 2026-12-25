import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useDelegatedUnderParent, useQuietThreadShells } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { providersIgnoringCheckedAtAtom } from "~/state/server";
import { deriveAgentTasks, deriveAwayDigest, deriveChatTasks } from "../model/inbox";
import { deriveConversations } from "../model/rooms";
import { useAway } from "./awayStore";
import { hasUnseenCompletion } from "./upstream";
import { useGroupChats } from "./useRooms";
import { useIsTurnedOff } from "./useTurnedOff";

/** Groups and single chats as one list, the way the conversation column shows them. */
export function useConversations() {
  const now = useNowMinute();
  const threads = useQuietThreadShells();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const delegatedUnderParent = useDelegatedUnderParent();
  const { groups, groupEnvironmentIds } = useGroupChats();
  const isTurnedOff = useIsTurnedOff();
  return {
    groups,
    groupEnvironmentIds,
    conversations: deriveConversations(groups, threads, {
      connectedEnvironmentIds,
      delegatedUnderParent,
      now: `${now}Z`,
      isTurnedOff,
    }),
  };
}

// Hooks cannot run once per environment, so one atom reads every environment's agents.
const agentsAtom = Atom.family((keys: string) =>
  Atom.make((get) =>
    (JSON.parse(keys) as EnvironmentId[]).map((environmentId) => ({
      environmentId,
      providers: get(providersIgnoringCheckedAtAtom(environmentId)),
    })),
  ).pipe(Atom.setIdleTTL(0), Atom.withLabel("web-inbox-agents")),
);

/** What waits on the user, and what happened while they were gone. */
export function useInbox() {
  const { conversations } = useConversations();
  const now = Date.parse(`${useNowMinute()}Z`);
  const agents = useAtomValue(agentsAtom(JSON.stringify(useConnectedEnvironmentIds())));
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
