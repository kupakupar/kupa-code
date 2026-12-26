import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useMarkThreadVisited } from "~/hooks/useThreadActions";
import {
  readEnvironmentServerConfigLoaded,
  readThreadShell,
  useDelegatedUnderParent,
  useQuietThreadShells,
} from "~/state/entities";
import { environmentIdsKey } from "~/state/environmentAtomList";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { environmentSessionStatesAtom, sessionHasScope } from "~/state/session";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { useUiStateStore } from "~/uiStateStore";
import {
  countActionableTodos,
  deriveAgentTasks,
  deriveAwayDigest,
  deriveChatTasks,
  filterAwayDigest,
  heldQueueCandidateKeys,
  type RequirementTask,
} from "../model/inbox";
import { deriveConversations } from "../model/rooms";
import type { GroupChatMember } from "../model/types";
import { useAway } from "./awayStore";
import { useAgents } from "./useAgents";
import { useAgentTrouble } from "./useAgentTrouble";
import { useFailureToast } from "./useFailureToast";
import { useActionableRequirements } from "./useRequirements";
import { useGroupChats } from "./useRooms";
import { hasUnseenCompletion, parseThreadKey, scopedThreadKey } from "./upstream";

const EMPTY_HELD_KEYS_ATOM: Atom.Atom<ReadonlySet<string>> = Atom.make(
  new Set<string>() as ReadonlySet<string>,
);

const heldQueueKeysAtom = Atom.family((keysJson: string) => {
  const keys = JSON.parse(keysJson) as ReadonlyArray<string>;
  return Atom.make((get): ReadonlySet<string> => {
    const held = new Set<string>();
    for (const key of keys) {
      const queue = get(environmentThreadDetails.queueWorkflowAtom(parseThreadKey(key)));
      if (queue?.isHeld === true) held.add(key);
    }
    return held;
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel("web-inbox-held-queues"));
});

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

/** Shared actionable To do source so the rail badge, panel, and OS notifications always agree. */
export function useActionableInbox() {
  const { groups, conversations } = useConversations();
  const now = Date.parse(`${useNowMinute()}Z`);
  const connectedIds = useConnectedEnvironmentIds();
  const agents = useAgents(connectedIds);
  const candidates = heldQueueCandidateKeys(conversations);
  const heldThreadKeys = useAtomValue(
    candidates.length === 0 ? EMPTY_HELD_KEYS_ATOM : heldQueueKeysAtom(JSON.stringify(candidates)),
  );
  const chatTasks = deriveChatTasks(conversations, heldThreadKeys);
  const requirements = useActionableRequirements(groups);
  const agentTasks = agents.flatMap(({ environmentId, providers }) =>
    deriveAgentTasks(environmentId, providers, now),
  );
  const actionableCount = countActionableTodos({
    chatTasks,
    requirementTasks: requirements.items,
    agentTasks,
  });
  return {
    conversations,
    connectedIds,
    chatTasks,
    requirements,
    agentTasks,
    actionableCount,
  };
}

/** What waits on the user, what happened while they were gone, and the actions that resolve them. */
export function useInbox(options?: { readonly onOpenResults?: (groupId: string) => void }) {
  const gt = useGT();
  const report = useFailureToast();
  const markVisited = useMarkThreadVisited();
  const markThreadUnreadMutation = useAtomCommand(threadEnvironment.markUnread, {
    reportFailure: false,
  });
  const markThreadUnreadLocal = useUiStateStore((state) => state.markThreadUnread);
  const resumeQueue = useOrchestrationCommand(threadEnvironment.resumeThreadQueue, {
    reportFailure: false,
  });

  const markThreadUnread = (target: GroupChatMember["threadRef"]) => {
    const thread = readThreadShell(target);
    if (
      readEnvironmentServerConfigLoaded(target.environmentId) &&
      (thread === null || thread.lastVisitedAt !== undefined)
    ) {
      void markThreadUnreadMutation({
        environmentId: target.environmentId,
        input: { threadId: target.threadId },
      });
      return;
    }
    markThreadUnreadLocal(scopedThreadKey(target), thread?.latestRun?.completedAt);
  };
  const { conversations, connectedIds, chatTasks, requirements, agentTasks, actionableCount } =
    useActionableInbox();
  const away = useAway();
  const rawDigest = away === null ? null : deriveAwayDigest(conversations, away);
  const digest = filterAwayDigest(rawDigest, chatTasks);

  const sessions = useAtomValue(environmentSessionStatesAtom(environmentIdsKey(connectedIds)));
  const operableEnvironments = new Set<EnvironmentId>(
    connectedIds.filter((_, index) => {
      const session = sessions[index];
      return session !== undefined && sessionHasScope(session, AuthOrchestrationOperateScope);
    }),
  );

  const showUndoToast = (title: string, onUndo: () => Promise<void> | void) => {
    let undone = false;
    const toastId = toastManager.add(
      stackedThreadToast({
        type: "info",
        title,
        actionProps: {
          children: gt`Undo`,
          onClick: () => {
            if (undone) return;
            undone = true;
            toastManager.close(toastId);
            void onUndo();
          },
        },
        actionVariant: "outline",
      }),
    );
  };

  return {
    chatTasks,
    requirementTasks: requirements.items,
    incompleteRequirements: requirements.incompleteGroups,
    agentTasks,
    actionableCount,
    digest,
    canOperateChat: (chat: GroupChatMember) =>
      operableEnvironments.has(chat.threadRef.environmentId),

    resumePausedQueue: async (chat: GroupChatMember, label: string): Promise<boolean> => {
      const result = await resumeQueue({
        environmentId: chat.threadRef.environmentId,
        input: { threadId: chat.threadRef.threadId },
      });
      if (result._tag === "Failure") {
        report(gt`Could not continue queued messages for ${{ name: label }}`, result);
        return false;
      }
      toastManager.add({
        type: "success",
        title: gt`Continued queued messages for ${{ name: label }}`,
      });
      return true;
    },

    dismissFailedTask: (chat: GroupChatMember, label: string) => {
      const completedAt = chat.thread.latestRun?.completedAt ?? chat.thread.updatedAt;
      const seenAt =
        Date.parse(chat.thread.updatedAt) > Date.parse(completedAt)
          ? chat.thread.updatedAt
          : completedAt;
      markVisited(chat.threadRef, seenAt);
      showUndoToast(gt`Dismissed failure for ${{ name: label }}`, () =>
        markThreadUnread(chat.threadRef),
      );
    },

    acceptRequirement: async (task: RequirementTask): Promise<boolean> => {
      const ok = await requirements.accept(task);
      if (ok) {
        // The update RPC returns void without the new server revision, so we open Results
        // where the user can inspect the current revision and explicitly reopen if needed.
        const onOpenResults = options?.onOpenResults;
        if (onOpenResults !== undefined) {
          const toastId = toastManager.add(
            stackedThreadToast({
              type: "info",
              title: gt`Accepted "${{ title: task.requirement.title }}"`,
              actionProps: {
                children: gt`Open results`,
                onClick: () => {
                  toastManager.close(toastId);
                  onOpenResults(task.group.id);
                },
              },
              actionVariant: "outline",
            }),
          );
        } else {
          toastManager.add({
            type: "info",
            title: gt`Accepted "${{ title: task.requirement.title }}"`,
          });
        }
      }
      return ok;
    },

    removeRequirement: async (task: RequirementTask): Promise<boolean> => {
      const ok = await requirements.remove(task);
      if (ok) {
        showUndoToast(gt`Stopped tracking "${{ title: task.requirement.title }}"`, async () => {
          await requirements.restoreRemoved(task);
        });
      }
      return ok;
    },
  };
}

/** The numbers on the rail: items waiting on the user, and replies they have not seen. */
export function useInboxCounts() {
  const { conversations, actionableCount } = useActionableInbox();
  const chats = conversations.flatMap((conversation) =>
    conversation.kind === "direct" ? [conversation.chat] : conversation.group.members,
  );
  return {
    waiting: actionableCount,
    unread: chats.filter(({ thread }) => hasUnseenCompletion(thread)).length,
  };
}
