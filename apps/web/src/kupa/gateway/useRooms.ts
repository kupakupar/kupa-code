import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  CommandId,
  type EnvironmentId,
  isListedThreadLineage,
  OrchestrationV2DispatchCommandError,
  type OrchestrationV2ProjectedTurnItem,
  type PlanId,
  type ThreadGroup,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { useSetThreadGroups } from "~/components/ThreadGroupDialog";
import { toastManager } from "~/components/ui/toast";
import { useMarkThreadVisited } from "~/hooks/useThreadActions";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { newMessageId, newThreadId, randomUUID } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  deriveTimelineEntriesFromVisibleTurnItems,
  deriveTimelineEntriesFromVisibleTurnItemsWithState,
  type TimelineEntriesInput,
  type TimelineEntriesProjection,
} from "~/session-logic";
import {
  readThreadShells,
  useQuietThreadShells,
  useServerConfigs,
  waitForThreadShell,
} from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { vcsEnvironment } from "~/state/vcs";
import { DEFAULT_INTERACTION_MODE } from "~/types";
import {
  isUndelivered,
  outgoingCommandId,
  outgoingFiles,
  outgoingMessage,
  outgoingText,
  retryUndelivered,
  settleDelivery,
} from "../model/outbox";
import {
  activeRunOf,
  deriveGroupChats,
  groupMessageId,
  holdersOf,
  latestActiveMember,
  latestGroupMessage,
  memberBranchName,
  mergeGroupTimeline,
  messageItemId,
} from "../model/rooms";
import type {
  GroupChat,
  GroupChatController,
  GroupChatMember,
  GroupInvite,
  GroupMemberChange,
  GroupMemberDraft,
  GroupMemberKey,
  GroupMessageDelivery,
  GroupMessageDraft,
  GroupMessagePreview,
  UnfinishedRun,
} from "../model/types";
import { changeOutgoing, dropOutgoing, putOutgoing, readOutgoing, useChatStore } from "./chatStore";
import {
  type EnvironmentThreadShell,
  hasUnseenCompletion,
  parseThreadKey,
  threadGroupName,
  threadKey,
} from "./upstream";
import { type CommandFailure, useFailureToast } from "./useFailureToast";
import { useNameList } from "./useNameList";
import { useAgentTrouble } from "./useAgentTrouble";

const isDispatchRefusal = Schema.is(OrchestrationV2DispatchCommandError);
/** Long enough for the server's copy of a sent message to reach the timeline. */
const SENT_COPY_LINGER_MS = 15_000;
/** How far back one click on a quote reads. Each page is a request to every member's server. */
const LOAD_BACK_PAGES = 6;
const LATEST_TURNS = 3;
const NOTHING: ReadonlyArray<never> = [];

/** The groups alone, for views that list them and send nothing. */
export function useGroupChats(): Pick<
  GroupChatController,
  "groups" | "groupEnvironmentIds" | "loading"
> {
  const threads = useQuietThreadShells();
  const connectedIds = useConnectedEnvironmentIds();
  const configs = useServerConfigs();
  const readTrouble = useAgentTrouble();
  return {
    groups: deriveGroupChats(threads, connectedIds, readTrouble),
    groupEnvironmentIds: connectedIds.filter(
      (environmentId) => configs.get(environmentId)?.settings.threadGroupsEnabled === true,
    ),
    loading: connectedIds.some((environmentId) => !configs.has(environmentId)),
  };
}

/** The groups and every command the group screens can send. */
export function useGroupChatController(): GroupChatController {
  const gt = useGT();
  const nameList = useNameList();
  const m = useMessages();
  const report = useFailureToast();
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
  const setInteractionMode = useOrchestrationCommand(threadEnvironment.setInteractionMode, {
    reportFailure: false,
  });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const interruptTurn = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const cancelQueuedRun = useOrchestrationCommand(threadEnvironment.cancelQueuedRun, {
    reportFailure: false,
  });
  const resumeQueue = useOrchestrationCommand(threadEnvironment.resumeThreadQueue, {
    reportFailure: false,
  });
  const createWorktree = useAtomCommand(vcsEnvironment.createWorktree, { reportFailure: false });
  const removeWorktree = useAtomCommand(vcsEnvironment.removeWorktree, { reportFailure: false });
  const loadEarlierHistory = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    reportFailure: false,
  });

  const succeeded = (
    title: string,
    results: ReadonlyArray<AtomCommandResult<unknown, unknown>>,
  ) => {
    const failure = results.find((result): result is CommandFailure => result._tag === "Failure");
    if (failure !== undefined) report(title, failure);
    return failure === undefined;
  };

  const loadEarlier = async (
    members: ReadonlyArray<GroupChatMember>,
    foldedTurn?: string,
  ): Promise<boolean> => {
    const title = gt`Could not load earlier messages`;
    const results = await Promise.all(
      members.map(({ threadRef }) =>
        loadEarlierHistory({
          environmentId: threadRef.environmentId,
          input: {
            threadId: threadRef.threadId,
            ...(foldedTurn === undefined ? {} : { workAnchorId: foldedTurn }),
          },
        }),
      ),
    );
    if (!succeeded(title, results)) return false;
    // A page that did not arrive is an answer of the command, not a failure of it.
    if (!results.some((result) => result._tag === "Success" && result.value._tag === "error"))
      return true;
    toastManager.add({
      type: "error",
      title,
      description: gt`Check the connection and try again.`,
    });
    return false;
  };

  const createMember = async (group: ThreadGroup, draft: GroupMemberDraft): Promise<boolean> => {
    const { environmentId, worktree: wanted } = draft;
    const threadId = newThreadId();
    let worktree: { readonly path: string; readonly refName: string } | null = null;
    if (wanted !== null) {
      const made = await createWorktree({
        environmentId,
        input: {
          cwd: wanted.projectFolder,
          refName: wanted.fromBranch,
          newRefName: memberBranchName(draft.name, threadId),
          path: null,
        },
      });
      if (made._tag === "Failure") {
        report(gt`Could not add ${{ name: draft.name }}`, made);
        return false;
      }
      worktree = made.value.worktree;
    }
    const undoWorktree = () => {
      if (wanted === null || worktree === null) return;
      void removeWorktree({
        environmentId,
        input: { cwd: wanted.projectFolder, path: worktree.path },
      });
    };
    const created = await createThread({
      environmentId,
      input: {
        threadId,
        projectId: draft.projectId,
        title: draft.name,
        modelSelection: draft.modelSelection,
        runtimeMode: draft.runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        branch: worktree?.refName ?? null,
        worktreePath: worktree?.path ?? null,
      },
    });
    if (created._tag === "Failure") {
      undoWorktree();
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
      undoWorktree();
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

  /** Sends every copy that is on its way and records how each one ended. */
  const deliver = async (id: string, members: ReadonlyArray<GroupChatMember>) => {
    const message = readOutgoing(id);
    if (message === undefined) return;
    const byKey = new Map(members.map((member) => [member.key, member]));
    const failures = await Promise.all(
      message.deliveries.map(async (delivery): Promise<string | null> => {
        if (delivery.state !== "sending") return null;
        const member = byKey.get(delivery.memberKey);
        if (member === undefined) {
          changeOutgoing(id, (current) => settleDelivery(current, delivery.index, "refused"));
          return null;
        }
        if (member.status === "turned-off") {
          const reason = gt`its agent is turned off in Settings`;
          changeOutgoing(id, (current) =>
            settleDelivery(current, delivery.index, "refused", reason),
          );
          return member.name;
        }
        const { threadRef, thread } = member;
        const result = await startTurn({
          environmentId: threadRef.environmentId,
          input: {
            commandId: CommandId.make(outgoingCommandId(message, delivery)),
            threadId: threadRef.threadId,
            groupId: message.groupId,
            dispatchMode: message.whileWorking === "queue" ? "queue" : "auto",
            message: {
              messageId: groupMessageId(message.id, delivery.index),
              role: "user",
              text: outgoingText(message, delivery),
              attachments: [...message.images, ...outgoingFiles(message, threadRef.environmentId)],
              ...((message.notes ?? []).length === 0
                ? {}
                : { context: { version: 1, records: message.notes ?? [] } }),
            },
            runtimeMode: thread.runtimeMode,
            interactionMode: thread.interactionMode,
            createdAt: message.createdAt,
          },
        });
        if (result._tag === "Success") {
          changeOutgoing(id, (current) => settleDelivery(current, delivery.index, "sent"));
          return null;
        }
        const error = squashAtomCommandFailure(result);
        const reason = thrownErrorMessage(error, m) ?? null;
        changeOutgoing(id, (current) =>
          settleDelivery(
            current,
            delivery.index,
            isDispatchRefusal(error) ? "refused" : "lost",
            reason,
          ),
        );
        return member.name;
      }),
    );
    const failed = failures.filter((name) => name !== null);
    if (failed.length > 0) {
      const names = nameList(failed);
      toastManager.add({
        type: "error",
        title: gt`Not delivered to ${{ names }}`,
        description: gt`The message is kept in the chat. Send it again from there.`,
      });
    }
    if (readOutgoing(id)?.deliveries.every((delivery) => delivery.state === "sent") === true) {
      setTimeout(() => dropOutgoing(id), SENT_COPY_LINGER_MS);
    }
  };

  return {
    groups,
    groupEnvironmentIds,
    loading,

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
      const { name, modelSelection, runtimeMode, interactionMode } = change;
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
        ...(interactionMode === undefined
          ? []
          : [setInteractionMode({ environmentId, input: { threadId, interactionMode } })]),
      ]);
      return succeeded(gt`Could not update ${{ name: member.name }}`, results);
    },

    send: ({
      groupId,
      text,
      images,
      files,
      notes,
      recipients,
      uncheckedQuoteFor,
      whileWorking,
    }: GroupMessageDraft) => {
      const message = outgoingMessage({
        id: randomUUID(),
        groupId,
        text,
        images,
        files,
        ...(notes.length === 0 ? {} : { notes }),
        createdAt: new Date().toISOString(),
        recipients: recipients.map((member) => member.key),
        uncheckedQuoteFor,
        whileWorking,
      });
      putOutgoing(message);
      void deliver(message.id, recipients);
    },

    retry: (group: GroupChat, messageId: string) => {
      const message = readOutgoing(messageId);
      if (message?.imagesLost === true || message?.deliveries.some(isUndelivered) !== true) return;
      changeOutgoing(messageId, retryUndelivered);
      void deliver(messageId, group.members);
    },

    recall: async (group: GroupChat, deliveries: ReadonlyArray<GroupMessageDelivery>) => {
      const outcomes = await Promise.all(
        deliveries.map(async ({ memberKey, queuedRunId }) => {
          const member = group.members.find((candidate) => candidate.key === memberKey);
          if (member === undefined) return null;
          if (queuedRunId === null) return { member, outcome: "tooLate" as const };
          const result = await cancelQueuedRun({
            environmentId: member.threadRef.environmentId,
            input: { threadId: member.threadRef.threadId, runId: queuedRunId },
          });
          if (result._tag === "Success") return { member, outcome: "recalled" as const };
          // Only the server's own refusal proves the member has it. No answer proves nothing.
          return isDispatchRefusal(squashAtomCommandFailure(result))
            ? { member, outcome: "tooLate" as const }
            : { member, outcome: "unknown" as const };
        }),
      );
      const ended = (as: "recalled" | "tooLate" | "unknown") =>
        outcomes.flatMap((result) => (result?.outcome === as ? [result.member] : []));
      return {
        recalled: ended("recalled"),
        tooLate: ended("tooLate"),
        unknown: ended("unknown"),
      };
    },

    stop: async (members: ReadonlyArray<GroupChatMember>) =>
      succeeded(
        gt`Could not stop every member`,
        await Promise.all(
          members.flatMap((member) => {
            const runId = activeRunOf(member);
            const { environmentId, threadId } = member.threadRef;
            return runId === null
              ? []
              : [interruptTurn({ environmentId, input: { threadId, runId } })];
          }),
        ),
      ),

    continueRun: async ({ name, threadRef, thread }: GroupChatMember, run: UnfinishedRun) => {
      const { environmentId, threadId } = threadRef;
      const started = await startTurn({
        environmentId,
        input: {
          threadId,
          manualContinuationOfRunId: run.runId,
          message: { messageId: newMessageId(), role: "user", text: "", attachments: [] },
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          dispatchMode: "start",
        },
      });
      return succeeded(gt`${{ name }} could not continue`, [
        started._tag === "Failure" || !run.queueHeld
          ? started
          : await resumeQueue({ environmentId, input: { threadId } }),
      ]);
    },

    carryOutPlan: async ({ name, threadRef, thread }: GroupChatMember, planId: PlanId) => {
      const { environmentId, threadId } = threadRef;
      const interactionMode = DEFAULT_INTERACTION_MODE;
      const left = await setInteractionMode({
        environmentId,
        input: { threadId, interactionMode },
      });
      return succeeded(gt`${{ name }} could not carry out the plan`, [
        left._tag === "Failure"
          ? left
          : await startTurn({
              environmentId,
              input: {
                threadId,
                message: {
                  messageId: newMessageId(),
                  role: "user",
                  text: gt`Carry out the plan.`,
                  attachments: [],
                },
                runtimeMode: thread.runtimeMode,
                interactionMode,
                sourceProposedPlan: { threadId, planId },
              },
            }),
      ]);
    },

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

    loadEarlier,

    loadBackTo: async (group, itemId, signal) => {
      const holders = holdersOf(itemId, group.members);
      const unread = await untilRead(holders, signal);
      const rowsOf = ({ threadRef }: GroupChatMember) =>
        appAtomRegistry.get(
          environmentThreadDetails.isolatedTimelineVisibleTurnItemsAtom(threadRef),
        );
      const found = () =>
        holders.some((member) =>
          rowsOf(member).some(
            ({ item }) =>
              `${member.key}:${item.id}` === itemId ||
              ("messageId" in item && messageItemId(member.key, item.messageId) === itemId),
          ),
        );
      // What a member said on the way to an answer is left out once that turn is over.
      const foldedTurns = () =>
        (itemId.includes("\u0000") ? holders : [])
          .flatMap((member) =>
            rowsOf(member).flatMap(({ item, sourceItemId }) =>
              item.deferredWork?.deferredTurn === true ? [{ member, sourceItemId }] : [],
            ),
          )
          .reverse();
      const unfold = async (limit: number) => {
        for (const { member, sourceItemId } of foldedTurns().slice(0, limit)) {
          if (signal.aborted || found()) return true;
          if (!(await loadEarlier([member], sourceItemId))) return false;
        }
        return true;
      };
      const withEarlier = (members: ReadonlyArray<GroupChatMember>) =>
        members.filter(
          ({ threadRef }) =>
            appAtomRegistry.get(environmentThreadDetails.historyAtom(threadRef)).hasMoreHistory,
        );
      // An answer usually follows soon, so try the latest turns before going further back.
      if (!found() && !(await unfold(LATEST_TURNS))) return "failed";
      for (let page = 0; page < LOAD_BACK_PAGES; page++) {
        if (signal.aborted) return "further";
        if (found()) return "found";
        if (withEarlier(holders).length === 0) break;
        // Every member goes back together, so what was said around the original is there too.
        if (!(await loadEarlier(withEarlier(group.members)))) return "failed";
      }
      if (withEarlier(holders).length === 0 && !(await unfold(LOAD_BACK_PAGES))) return "failed";
      if (found()) return "found";
      if (withEarlier(holders).length + foldedTurns().length > 0) return "further";
      return unread ? "unread" : "absent";
    },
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

/** Waits for the members' newest messages. True when some of them cannot be read now. */
const untilRead = (members: ReadonlyArray<GroupChatMember>, signal: AbortSignal) =>
  new Promise<boolean>((resolve) => {
    const offline = new Set(
      members
        .filter(({ status }) => status === "offline")
        .map(({ threadRef }) => threadKey(threadRef)),
    );
    let stop = () => {};
    const done = (unread: boolean) => {
      signal.removeEventListener("abort", onAbort);
      queueMicrotask(() => stop());
      resolve(unread);
    };
    const onAbort = () => done(true);
    signal.addEventListener("abort", onAbort);
    stop = appAtomRegistry.subscribe(
      memberFeedsAtom(JSON.stringify(members.map(({ threadRef }) => threadKey(threadRef)))),
      (feeds) => {
        const waiting = feeds.filter(({ loaded }) => !loaded);
        if (waiting.every(({ key, failed }) => failed || offline.has(key)))
          done(waiting.length > 0);
      },
      { immediate: true },
    );
  });

const NO_MESSAGE_ATOM: Atom.Atom<OrchestrationV2ProjectedTurnItem | null> = Atom.make(null);

const latestMessageItemAtom = Atom.family((key: GroupMemberKey) =>
  Atom.make(
    (get): OrchestrationV2ProjectedTurnItem | null =>
      get(
        environmentThreadDetails.isolatedTimelineVisibleTurnItemsAtom(parseThreadKey(key)),
      ).findLast(
        ({ item }) =>
          (item.type === "proposed_plan" && !item.streaming) ||
          (((item.type === "assistant_message" && !item.streaming) ||
            (item.type === "user_message" &&
              !(item.inputIntent === "queued_turn" && item.status === "pending"))) &&
            (item.text.trim() !== "" || (item.attachments?.length ?? 0) > 0)),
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
/** A member's entries, worked out again only for what changed in its thread. */
function createEntriesProjector() {
  const projections = new Map<GroupMemberKey, TimelineEntriesProjection>();
  return (key: GroupMemberKey, input: TimelineEntriesInput) => {
    const last = projections.get(key);
    const previous =
      last?.input.locale === input.locale && last?.input.resolve === input.resolve ? last : null;
    if (previous?.input.visibleTurnItems === input.visibleTurnItems) return previous.entries;
    const projection = deriveTimelineEntriesFromVisibleTurnItemsWithState(input, previous);
    projections.set(key, projection);
    return projection.entries;
  };
}

export function useGroupTimeline(group: GroupChat) {
  const m = useMessages();
  const [entriesOf] = useState(createEntriesProjector);
  const locale = useFormattingLocale();
  const feeds = useAtomValue(
    memberFeedsAtom(JSON.stringify(group.members.map(({ threadRef }) => threadKey(threadRef)))),
  );
  const outgoing = useChatStore((state) => state.outgoing);
  const recalled = useChatStore((state) => state.recalled[group.id] ?? NOTHING);
  const hidden = useChatStore((state) => state.hidden[group.id] ?? NOTHING);
  const feedByKey = new Map(feeds.map((feed) => [feed.key, feed]));
  const hiddenIds = new Set(hidden);
  const items = mergeGroupTimeline(
    group.members.map((member) => {
      const feed = feedByKey.get(member.key);
      return {
        member,
        entries: entriesOf(member.key, {
          visibleTurnItems: feed?.visibleTurnItems ?? NOTHING,
          optimisticMessages: NOTHING,
          resolve: m,
          ...(locale === undefined ? {} : { locale }),
        }),
        queued: (feed?.queue?.queuedRuns ?? []).map((queued) => ({
          messageId: queued.messageId,
          runId: queued.run.id,
          held: queued.run.queueHeld === true,
          createdAt: DateTime.formatIso(queued.run.requestedAt),
          text: queued.text,
          attachments: queued.attachments,
          context: queued.message?.context,
          sender: queued.message ?? {},
        })),
        partial: feed === undefined || !feed.loaded || feed.hasEarlier,
      };
    }),
    { outgoing: outgoing.filter(({ groupId }) => groupId === group.id), recalled },
  ).filter((item) => !hiddenIds.has(item.id));
  // A lost answer leaves its copy here until the timeline shows that the message did arrive.
  const arrived = items
    .flatMap((item) =>
      item.kind === "message" &&
      item.deliveries.length > 0 &&
      item.outgoing.length === 0 &&
      outgoing.some(({ id }) => id === item.id)
        ? [item.id]
        : [],
    )
    .join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears stored copies once the server's own have loaded
  useEffect(() => {
    if (arrived !== "") arrived.split("\n").forEach(dropOutgoing);
  }, [arrived]);
  const membersWith = (matches: (feed: (typeof feeds)[number]) => boolean) =>
    group.members.filter((member) => {
      const feed = feedByKey.get(member.key);
      return feed !== undefined && matches(feed);
    });
  return {
    items,
    hiddenCount: hidden.length,
    hiddenIds,
    loading: membersWith((feed) => !feed.loaded && !feed.failed).some(
      (member) => member.status !== "offline",
    ),
    unavailableMembers: membersWith((feed) => !feed.loaded && feed.failed),
    earlierMembers: membersWith((feed) => feed.hasEarlier),
    heldMembers: membersWith((feed) => feed.queue?.isHeld === true),
  };
}

/** Marks the open group's replies as read while its window is in front. */
export function useReadGroup(group: GroupChat) {
  const markVisited = useMarkThreadVisited();
  const unread = group.members.filter(({ thread }) => hasUnseenCompletion(thread));
  const unreadKey = unread
    .map(({ key, thread }) => `${key}@${thread.latestRun?.completedAt}`)
    .join("|");
  const markRead = useEffectEvent(() => {
    if (!document.hasFocus()) return;
    for (const { threadRef, thread } of unread) {
      const completedAt = thread.latestRun?.completedAt ?? thread.updatedAt;
      markVisited(
        threadRef,
        Date.parse(thread.updatedAt) > Date.parse(completedAt) ? thread.updatedAt : completedAt,
      );
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the server what the user has seen, now and when the window is next focused
  useEffect(() => {
    if (unreadKey === "") return;
    const onFocus = () => markRead();
    onFocus();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [unreadKey]);
}
