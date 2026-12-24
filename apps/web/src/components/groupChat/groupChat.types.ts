import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  EnvironmentId,
  MessageId,
  ModelSelection,
  ProjectId,
  RunId,
  RuntimeMode,
  ScopedThreadRef,
  ThreadGroup,
  UploadChatImageAttachment,
} from "@t3tools/contracts";

import type { TimelineEntry, WorkLogEntry } from "../../session-logic";
import type { ChatAttachment } from "../../types";

/** Server-persisted id of a thread group. */
export type GroupChatId = ThreadGroup["id"];

/** `threadKey(ref)` of the member's native thread, so two sessions of one provider stay distinct. */
export type GroupMemberKey = string;

export type GroupMemberStatus =
  | "idle"
  | "queued"
  | "working"
  | "needs-approval"
  | "needs-input"
  | "failed"
  | "stopped"
  | "offline";

export interface GroupChatMember {
  readonly key: GroupMemberKey;
  readonly threadRef: ScopedThreadRef;
  /** Unique within the group, so an @mention names one member. */
  readonly name: string;
  /** Index into the avatar palette; it stays put while other members come and go. */
  readonly tone: number;
  readonly status: GroupMemberStatus;
  readonly thread: EnvironmentThreadShell;
}

export interface GroupChat {
  readonly id: GroupChatId;
  readonly name: string;
  /** What the server stores on each member; a new member joins with exactly this. */
  readonly group: ThreadGroup;
  readonly members: ReadonlyArray<GroupChatMember>;
  readonly workingCount: number;
  readonly attentionCount: number;
  readonly lastActivityAt: string;
}

/**
 * One member's part of a group message. `messageId` and `runId` are the native ids in that
 * member's thread; `runId` is null until the member starts on it.
 */
export interface GroupMessageDelivery {
  readonly memberKey: GroupMemberKey;
  readonly messageId: MessageId;
  readonly runId: RunId | null;
  readonly state: "delivered" | "queued";
}

export type GroupMessageSender =
  | { readonly kind: "you" }
  | { readonly kind: "member"; readonly memberKey: GroupMemberKey }
  /** A scheduled task, a subagent, or an agent outside the group. */
  | { readonly kind: "automation" };

/** A group's newest message, as its row in the list shows it. */
export interface GroupMessagePreview {
  readonly sender: GroupMessageSender;
  readonly text: string;
  readonly markdown: boolean;
}

export type GroupTimelineItem =
  | {
      readonly kind: "message";
      readonly id: string;
      readonly createdAt: string;
      readonly sender: GroupMessageSender;
      readonly text: string;
      readonly attachments: ReadonlyArray<ChatAttachment>;
      readonly deliveries: ReadonlyArray<GroupMessageDelivery>;
    }
  | {
      readonly kind: "reply";
      readonly id: string;
      readonly createdAt: string;
      readonly memberKey: GroupMemberKey;
      /** Reads the live text while the reply streams. */
      readonly itemId: string | undefined;
      readonly text: string;
      readonly streaming: boolean;
      readonly attachments: ReadonlyArray<ChatAttachment>;
    }
  | {
      readonly kind: "activity";
      readonly id: string;
      readonly createdAt: string;
      readonly memberKey: GroupMemberKey;
      readonly entries: ReadonlyArray<WorkLogEntry>;
    }
  /** Something only the original thread can show or act on, such as a plan or a widget. */
  | {
      readonly kind: "native";
      readonly id: string;
      readonly createdAt: string;
      readonly memberKey: GroupMemberKey;
      readonly entryKind: Exclude<TimelineEntry["kind"], "message" | "work">;
    };

export interface GroupMemberDraft {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly name: string;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
}

export type GroupInvite =
  | { readonly kind: "new"; readonly draft: GroupMemberDraft }
  | { readonly kind: "thread"; readonly thread: EnvironmentThreadShell };

export interface GroupMemberChange {
  readonly name?: string;
  readonly modelSelection?: ModelSelection;
  readonly runtimeMode?: RuntimeMode;
}

export interface GroupMessageDraft {
  readonly text: string;
  readonly images: ReadonlyArray<UploadChatImageAttachment>;
  readonly recipients: ReadonlyArray<GroupChatMember>;
}

/** What a group controller would add. T3 Code has no command for any of these yet. */
export type GroupUnavailableCapability = "sharedTranscript" | "pauseGroup" | "groupTasks";

/**
 * The only boundary between the group UI and T3 Code. Every method sends real commands and
 * resolves false when any of them was refused, after telling the user.
 */
export interface GroupChatController {
  readonly groups: ReadonlyArray<GroupChat>;
  /** Connected environments with Settings → Labs → Thread groups on. */
  readonly groupEnvironmentIds: ReadonlyArray<EnvironmentId>;
  /** A connected environment has not reported its settings yet, so more may turn out to be on. */
  readonly loading: boolean;
  readonly unavailable: ReadonlyArray<GroupUnavailableCapability>;
  /** A group exists only through its members, so it takes at least one invite. */
  readonly createGroup: (
    name: string,
    invites: ReadonlyArray<GroupInvite>,
  ) => Promise<GroupChatId | null>;
  readonly renameGroup: (group: GroupChat, name: string) => Promise<boolean>;
  readonly invite: (group: GroupChat, invites: ReadonlyArray<GroupInvite>) => Promise<boolean>;
  /** Takes the thread out of the group; the thread itself stays. */
  readonly removeMember: (member: GroupChatMember) => Promise<boolean>;
  readonly updateMember: (member: GroupChatMember, change: GroupMemberChange) => Promise<boolean>;
  /** Resolves false only when no recipient got the message. */
  readonly send: (draft: GroupMessageDraft) => Promise<boolean>;
  /** Stops the members' current runs. */
  readonly stop: (members: ReadonlyArray<GroupChatMember>) => Promise<boolean>;
  /** Continues queues that a stop left on hold. */
  readonly resumeQueues: (members: ReadonlyArray<GroupChatMember>) => Promise<boolean>;
  readonly loadEarlier: (members: ReadonlyArray<GroupChatMember>) => Promise<boolean>;
}
