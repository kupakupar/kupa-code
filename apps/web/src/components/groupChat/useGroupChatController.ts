import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { threadGroupName } from "@t3tools/client-runtime/state/thread-groups";
import {
  type EnvironmentId,
  isListedThreadLineage,
  type OrchestrationV2ProjectedTurnItem,
  type ThreadGroup,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { newThreadId, randomUUID } from "../../lib/utils";
import { deriveTimelineEntriesFromVisibleTurnItems } from "../../session-logic";
import {
  readThreadShells,
  useQuietThreadShells,
  useServerConfigs,
  waitForThreadShell,
} from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { useSetThreadGroups } from "../ThreadGroupDialog";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  deriveGroupChats,
  groupMessageId,
  latestActiveMember,
  latestGroupMessage,
  mergeGroupTimeline,
} from "./groupChat.logic";
import type {
  GroupChat,
  GroupChatController,
  GroupChatMember,
  GroupInvite,
  GroupMemberChange,
  GroupMemberDraft,
  GroupMemberKey,
  GroupMessageDraft,
  GroupMessagePreview,
  GroupUnavailableCapability,
} from "./groupChat.types";

const UNAVAILABLE: ReadonlyArray<GroupUnavailableCapability> = [
  "sharedTranscript",
  "pauseGroup",
  "groupTasks",
];

type Failure = Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>;

/** The groups alone, for views that list them and send nothing. */
export function useGroupChats(): Pick<
  GroupChatController,
  "groups" | "groupEnvironmentIds" | "loading"
> {
  const threads = useQuietThreadShells();
  const connectedIds = useConnectedEnvironmentIds();
  const configs = useServerConfigs();
  return {
    groups: deriveGroupChats(threads, connectedIds),
    groupEnvironmentIds: connectedIds.filter(
      (environmentId) => configs.get(environmentId)?.settings.threadGroupsEnabled === true,
    ),
    loading: connectedIds.some((environmentId) => !configs.has(environmentId)),
  };
}

/** The groups and every command the group page can send, all through T3 Code's own commands. */
export function useGroupChatController(): GroupChatController {
  const gt = useGT();
  const m = useMessages();
  const { groups, groupEnvironmentIds, loading } = useGroupChats();
  const setThreadGroups = useSetThreadGroups();
  const createThread = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const deleteThread = useOrchestrationCommand(threadEnvironment.delete, { reportFailure: false });
  const setGroup = useOrchestrationCommand(threadEnvironment.setGroup, { reportFailure: false });
  const updateMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const setModelSelection = useOrchestrationCommand(threadEnvironment.setModelSelection, {
    reportFailure: false,
  });
  const setRuntimeMode = useOrchestrationCommand(threadEnvironment.setRuntimeMode, {
    reportFailure: false,
  });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const interruptTurn = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const resumeQueue = useOrchestrationCommand(threadEnvironment.resumeThreadQueue, {
    reportFailure: false,
  });
  const loadEarlierHistory = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    reportFailure: false,
  });

  const report = (title: string, failure: Failure) => {
    if (isAtomCommandInterrupted(failure)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description:
          thrownErrorMessage(squashAtomCommandFailure(failure), m) ??
          gt`Check the connection and try again.`,
      }),
    );
  };

  const succeeded = (
    title: string,
    results: ReadonlyArray<AtomCommandResult<unknown, unknown>>,
  ) => {
    const failure = results.find((result): result is Failure => result._tag === "Failure");
    if (failure !== undefined) report(title, failure);
    return failure === undefined;
  };

  const createMember = async (group: ThreadGroup, draft: GroupMemberDraft): Promise<boolean> => {
    const { environmentId } = draft;
    const threadId = newThreadId();
    const created = await createThread({
      environmentId,
      input: {
        threadId,
        projectId: draft.projectId,
        title: draft.name,
        modelSelection: draft.modelSelection,
        runtimeMode: draft.runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
      },
    });
    if (created._tag === "Failure") {
      report(gt`Could not add ${{ name: draft.name }}`, created);
      return false;
    }
    const joined = await setGroup({
      environmentId,
      input: { threadId, group, expectedGroup: null },
    });
    if (joined._tag === "Failure") {
      report(gt`Could not add ${{ name: draft.name }}`, joined);
      void deleteThread({ environmentId, input: { threadId, onlyIfUnused: true } });
      return false;
    }
    await waitForThreadShell({ environmentId, threadId });
    return true;
  };

  const applyInvites = async (group: ThreadGroup, invites: ReadonlyArray<GroupInvite>) => {
    const joining = invites.flatMap((invite) =>
      invite.kind === "thread" ? [{ thread: invite.thread, group }] : [],
    );
    const failed = joining.length === 0 ? [] : await setThreadGroups(joining);
    let added = joining.length - failed.length;
    for (const invite of invites) {
      if (invite.kind === "new" && (await createMember(group, invite.draft))) added += 1;
    }
    return added;
  };

  return {
    groups,
    groupEnvironmentIds,
    loading,
    unavailable: UNAVAILABLE,

    createGroup: async (rawName: string, invites: ReadonlyArray<GroupInvite>) => {
      const name = threadGroupName(rawName);
      if (name === null || invites.length === 0) return null;
      const group: ThreadGroup = { id: randomUUID(), name };
      return (await applyInvites(group, invites)) > 0 ? group.id : null;
    },

    renameGroup: async (group: GroupChat, rawName: string) => {
      const name = threadGroupName(rawName);
      if (name === null) return false;
      // Archived members and those a tag filter hides keep the group too, so they are renamed with it.
      const members = readThreadShells().filter((thread) => thread.group?.id === group.id);
      const renamed: ThreadGroup = { ...group.group, name };
      const failed = await setThreadGroups(members.map((thread) => ({ thread, group: renamed })));
      return failed.length === 0;
    },

    invite: async (group: GroupChat, invites: ReadonlyArray<GroupInvite>) =>
      (await applyInvites(group.group, invites)) === invites.length,

    removeMember: async (member: GroupChatMember) =>
      (await setThreadGroups([{ thread: member.thread, group: null }])).length === 0,

    updateMember: async (member: GroupChatMember, change: GroupMemberChange) => {
      const { environmentId, threadId } = member.threadRef;
      const { name, modelSelection, runtimeMode } = change;
      const results = await Promise.all([
        ...(name === undefined
          ? []
          : [updateMetadata({ environmentId, input: { threadId, title: name } })]),
        ...(modelSelection === undefined
          ? []
          : [setModelSelection({ environmentId, input: { threadId, modelSelection } })]),
        ...(runtimeMode === undefined
          ? []
          : [setRuntimeMode({ environmentId, input: { threadId, runtimeMode } })]),
      ]);
      return succeeded(gt`Could not update ${{ name: member.name }}`, results);
    },

    send: async ({ text, images, recipients }: GroupMessageDraft) => {
      const groupMessage = randomUUID();
      const createdAt = new Date().toISOString();
      const results = await Promise.all(
        recipients.map(({ threadRef, thread }, index) =>
          startTurn({
            environmentId: threadRef.environmentId,
            input: {
              threadId: threadRef.threadId,
              message: {
                messageId: groupMessageId(groupMessage, index),
                role: "user",
                text,
                attachments: images,
              },
              runtimeMode: thread.runtimeMode,
              interactionMode: thread.interactionMode,
              createdAt,
            },
          }),
        ),
      );
      const missed = recipients.filter((_, index) => results[index]?._tag === "Failure");
      const names = missed.map((member) => member.name).join(", ");
      succeeded(gt`Not delivered to ${{ names }}`, results);
      return missed.length < recipients.length;
    },

    stop: async (members: ReadonlyArray<GroupChatMember>) =>
      succeeded(
        gt`Could not stop every member`,
        await Promise.all(
          members.map(({ threadRef, thread }) => {
            const runId = thread.runtime?.activeRunId ?? null;
            return interruptTurn({
              environmentId: threadRef.environmentId,
              input: { threadId: threadRef.threadId, ...(runId === null ? {} : { runId }) },
            });
          }),
        ),
      ),

    resumeQueues: async (members: ReadonlyArray<GroupChatMember>) =>
      succeeded(
        gt`Could not resume every queue`,
        await Promise.all(
          members.map(({ threadRef }) =>
            resumeQueue({
              environmentId: threadRef.environmentId,
              input: { threadId: threadRef.threadId },
            }),
          ),
        ),
      ),

    loadEarlier: async (members: ReadonlyArray<GroupChatMember>) =>
      succeeded(
        gt`Could not load earlier messages`,
        await Promise.all(
          members.map(({ threadRef }) =>
            loadEarlierHistory({
              environmentId: threadRef.environmentId,
              input: { threadId: threadRef.threadId },
            }),
          ),
        ),
      ),
  };
}

/** The threads a user can bring into a group on these environments. */
export function useInvitableThreads(
  environmentIds: ReadonlyArray<EnvironmentId>,
  groupId: string | null,
): ReadonlyArray<EnvironmentThreadShell> {
  return useQuietThreadShells().filter(
    (thread) =>
      thread.archivedAt === null &&
      isListedThreadLineage(thread.lineage) &&
      environmentIds.includes(thread.environmentId) &&
      (groupId === null || thread.group?.id !== groupId),
  );
}

// Hooks cannot run once per member, so one atom reads every member's thread. Streamed reply text
// is left out here; each reply bubble reads its own.
const memberFeedsAtom = Atom.family((keys: string) =>
  Atom.make((get) =>
    (JSON.parse(keys) as string[]).map((key) => {
      const ref = parseThreadKey(key);
      return {
        key,
        visibleTurnItems: get(environmentThreadDetails.isolatedTimelineVisibleTurnItemsAtom(ref)),
        queue: get(environmentThreadDetails.queueWorkflowAtom(ref)),
        loaded: get(environmentThreadDetails.quietThreadAtom(ref)) !== null,
        hasEarlier: get(environmentThreadDetails.historyAtom(ref)).hasMoreHistory,
        failed: get(environmentThreadDetails.errorOptionAtom(ref))._tag === "Some",
      };
    }),
  ).pipe(Atom.setIdleTTL(0), Atom.withLabel("web-group-member-feeds")),
);

const NO_MESSAGE_ATOM: Atom.Atom<OrchestrationV2ProjectedTurnItem | null> = Atom.make(null);

const latestMessageItemAtom = Atom.family((key: GroupMemberKey) =>
  Atom.make(
    (get): OrchestrationV2ProjectedTurnItem | null =>
      get(
        environmentThreadDetails.isolatedTimelineVisibleTurnItemsAtom(parseThreadKey(key)),
      ).findLast(
        ({ item }) =>
          ((item.type === "assistant_message" && !item.streaming) ||
            (item.type === "user_message" &&
              !(item.inputIntent === "queued_turn" && item.status === "pending"))) &&
          (item.text.trim() !== "" || (item.attachments?.length ?? 0) > 0),
      ) ?? null,
  ).pipe(Atom.setIdleTTL(0), Atom.withLabel("web-group-latest-message")),
);

/**
 * The group's newest message, or null until it is known. The server leaves
 * `latestVisibleMessage` empty on thread shells, so this follows the thread of the member active
 * last; `enabled` bounds how many groups do that at once.
 */
export function useGroupLatestMessage(
  group: GroupChat,
  enabled: boolean,
): GroupMessagePreview | null {
  const speaker = enabled ? latestActiveMember(group) : undefined;
  const row = useAtomValue(
    speaker === undefined ? NO_MESSAGE_ATOM : latestMessageItemAtom(speaker.key),
  );
  if (speaker === undefined || row === null) return null;
  return latestGroupMessage(
    mergeGroupTimeline(
      group.members.map((member) => ({
        member,
        entries:
          member.key === speaker.key
            ? deriveTimelineEntriesFromVisibleTurnItems({
                visibleTurnItems: [row],
                optimisticMessages: [],
              })
            : [],
        queued: [],
      })),
    ),
  );
}

/** One group's merged timeline, following every member's thread while the group is open. */
export function useGroupTimeline(group: GroupChat) {
  const m = useMessages();
  const locale = useFormattingLocale();
  const feeds = useAtomValue(
    memberFeedsAtom(JSON.stringify(group.members.map(({ threadRef }) => threadKey(threadRef)))),
  );
  const feedByKey = new Map(feeds.map((feed) => [feed.key, feed]));
  const items = mergeGroupTimeline(
    group.members.map((member) => {
      const feed = feedByKey.get(member.key);
      return {
        member,
        entries: deriveTimelineEntriesFromVisibleTurnItems({
          visibleTurnItems: feed?.visibleTurnItems ?? [],
          optimisticMessages: [],
          resolve: m,
          ...(locale === undefined ? {} : { locale }),
        }),
        queued: (feed?.queue?.queuedRuns ?? []).map((queued) => ({
          messageId: queued.messageId,
          createdAt: DateTime.formatIso(queued.run.requestedAt),
          text: queued.text,
          attachments: queued.attachments,
          sender: queued.message ?? {},
        })),
      };
    }),
  );
  const membersWith = (matches: (feed: (typeof feeds)[number]) => boolean) =>
    group.members.filter((member) => {
      const feed = feedByKey.get(member.key);
      return feed !== undefined && matches(feed);
    });
  return {
    items,
    loading: membersWith((feed) => !feed.loaded && !feed.failed).some(
      (member) => member.status !== "offline",
    ),
    unavailableMembers: membersWith((feed) => !feed.loaded && feed.failed),
    earlierMembers: membersWith((feed) => feed.hasEarlier),
    heldMembers: membersWith((feed) => feed.queue?.isHeld === true),
  };
}
