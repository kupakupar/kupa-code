import type {
  EnvironmentId,
  MessageId,
  ModelSelection,
  PlanId,
  ProjectId,
  ProviderInteractionMode,
  RunId,
  RuntimeMode,
  ScopedThreadRef,
  ThreadGroup,
  UploadChatImageAttachment,
} from "@t3tools/contracts";

import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import type { Quote } from "@t3tools/shared/groupQuote";

import type { ChatAttachment } from "~/types";
import type {
  EnvironmentThreadShell,
  userInputRequestQuestions,
  WorkLogEntry,
} from "../gateway/upstream";
import type { FailureKind } from "./failures";
import type { MessageNote } from "./notes";
import type { OutgoingDelivery } from "./outbox";

/** Server-persisted id of a thread group. */
export type GroupChatId = ThreadGroup["id"];

/** `threadKey(ref)` of the member's native thread, so two sessions of one provider stay distinct. */
export type GroupMemberKey = string;

/** What keeps a member's agent from taking on work. */
export type AgentTrouble =
  /** Switched off in Settings, for the project or everywhere. */
  | "turned-off"
  | "not-installed"
  | "signed-out"
  /** Installed and signed in as far as its server knows, but it failed its startup check. */
  | "unavailable";

export type GroupMemberStatus =
  | "idle"
  | "queued"
  | "working"
  | "needs-approval"
  | "needs-input"
  /** It handed in a plan and waits for the user to approve it. */
  | "plan-ready"
  | "failed"
  | "stopped"
  | AgentTrouble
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
  /** Members whose latest reply the user has not opened the group to see. */
  readonly unreadCount: number;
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
  /** Set while the message waits in the member's queue; cancelling this run takes it back. */
  readonly queuedRunId: RunId | null;
  /** Held: a stop or a restart paused the queue, and only a person can continue it. */
  readonly state: "delivered" | "queued" | "held";
}

export type GroupMessageSender =
  | { readonly kind: "you" }
  | { readonly kind: "member"; readonly memberKey: GroupMemberKey }
  /** An outside app the user connected, by the name they gave it. */
  | { readonly kind: "app"; readonly name: string }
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
      readonly notes: ReadonlyArray<MessageNote>;
      readonly deliveries: ReadonlyArray<GroupMessageDelivery>;
      /** Copies this app is still sending or could not deliver. */
      readonly outgoing: ReadonlyArray<OutgoingDelivery>;
      /** Images of a message no server holds yet. */
      readonly localImages: ReadonlyArray<UploadChatImageAttachment>;
      /** Those images are gone, so the message can be written again but not resent. */
      readonly imagesLost: boolean;
      /** Members it was taken back from while others had already read it. */
      readonly recalledFrom: ReadonlyArray<GroupMemberKey>;
      /** Someone else may have a copy in history that is not loaded. */
      readonly moreCopies?: boolean;
    }
  | {
      readonly kind: "reply";
      readonly id: string;
      readonly createdAt: string;
      readonly memberKey: GroupMemberKey;
      /** Reads the live text while the reply streams. */
      readonly itemId: string | undefined;
      /** Display only. The reply text and what the agent received stay unchanged. */
      readonly peerQuote?: Quote;
      readonly text: string;
      readonly streaming: boolean;
      /** Said on the way to the answer, not as the answer. */
      readonly isProgress: boolean;
      readonly attachments: ReadonlyArray<ChatAttachment>;
    }
  | {
      readonly kind: "activity";
      readonly id: string;
      readonly createdAt: string;
      readonly memberKey: GroupMemberKey;
      readonly entries: ReadonlyArray<WorkLogEntry>;
    }
  /** A question the member asked and the answer its server recorded. */
  | {
      readonly kind: "answers";
      readonly id: string;
      readonly createdAt: string;
      readonly memberKey: GroupMemberKey;
      readonly answer: NonNullable<WorkLogEntry["questionAnswer"]>;
      readonly questions: ReturnType<typeof userInputRequestQuestions>;
    }
  /** A page the member drew, shown in the conversation itself. */
  | {
      readonly kind: "page";
      readonly id: string;
      readonly createdAt: string;
      readonly memberKey: GroupMemberKey;
      readonly page: HtmlRenderReference;
    }
  | {
      readonly kind: "plan";
      readonly id: string;
      readonly createdAt: string;
      readonly memberKey: GroupMemberKey;
      readonly planId: PlanId;
      /** The member's newest plan, not carried out yet. */
      readonly unanswered: boolean;
      readonly markdown: string;
    }
  /** Something that happened to the member's session, drawn as a line between messages. */
  | {
      readonly kind: "notice";
      readonly id: string;
      readonly createdAt: string;
      readonly memberKey: GroupMemberKey;
      readonly runId: RunId | null;
      readonly notice: SessionNotice;
    }
  /** The user took a message back on this device. */
  | {
      readonly kind: "recalled";
      readonly id: string;
      readonly createdAt: string;
      readonly text: string;
      readonly quote: Quote | null;
      readonly notes: ReadonlyArray<MessageNote>;
    }
  /** Something only the original thread can show or act on, such as a widget. */
  | {
      readonly kind: "native";
      readonly id: string;
      readonly createdAt: string;
      readonly memberKey: GroupMemberKey;
      readonly entryKind:
        | "home-widget"
        | "sent-message"
        | "mcp-app"
        | "fork"
        | "handoff"
        | "subagent"
        | "request"
        | "event";
    };

export type SessionNotice =
  /** The provider summarised its own context. Unlike a folded message, this cannot be undone. */
  | {
      readonly type: "compaction";
      readonly running: boolean;
      readonly summary: string | null;
      readonly tokensBefore: number | null;
      readonly tokensAfter: number | null;
    }
  | { readonly type: "stopped" }
  /** Kupa Code itself did something with the thread, such as resuming it. */
  | { readonly type: "system"; readonly text: string }
  | { readonly type: "error"; readonly failure: FailureKind; readonly message: string };

export interface GroupMemberDraft {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly name: string;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  /** Gives the member a worktree of its own, started from this branch, instead of the project's folder. */
  readonly worktree: { readonly projectFolder: string; readonly fromBranch: string } | null;
}

export type GroupInvite =
  | { readonly kind: "new"; readonly draft: GroupMemberDraft }
  | { readonly kind: "thread"; readonly thread: EnvironmentThreadShell };

export interface GroupMemberChange {
  readonly name?: string;
  readonly modelSelection?: ModelSelection;
  readonly runtimeMode?: RuntimeMode;
  readonly interactionMode?: ProviderInteractionMode;
}

/**
 * A file on its way out with a message. Every environment with a recipient holds its own upload,
 * and each member's thread takes a copy of it, so one upload serves the whole group.
 */
export interface StagedFile {
  readonly key: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly ids: Readonly<Record<EnvironmentId, string>>;
}

/** What a member in the middle of a task does with a message: read it at once, or when done. */
export type WhileWorking = "steer" | "queue";

export interface GroupMessageDraft {
  readonly groupId: GroupChatId;
  readonly text: string;
  readonly files: ReadonlyArray<StagedFile>;
  readonly images: ReadonlyArray<UploadChatImageAttachment>;
  readonly notes: ReadonlyArray<MessageNote>;
  readonly recipients: ReadonlyArray<GroupChatMember>;
  /** Recipients whose server does not hold the quoted message. */
  readonly uncheckedQuoteFor: ReadonlyArray<GroupMemberKey>;
  readonly whileWorking: WhileWorking;
}

/** The member's last run, when it ended early in a way that can be picked up without repeating work. */
export interface UnfinishedRun {
  readonly runId: RunId;
  /** The agent never received the message, so it is sent again rather than continued. */
  readonly unsent: boolean;
  readonly queueHeld: boolean;
}

export interface RecallResult {
  /** Members the message was taken back from before they read it. */
  readonly recalled: ReadonlyArray<GroupChatMember>;
  /** Members that had started on it by the time the recall arrived. */
  readonly tooLate: ReadonlyArray<GroupChatMember>;
  /** Members whose server did not answer, so the message may or may not be back. */
  readonly unknown: ReadonlyArray<GroupChatMember>;
}

/**
 * Everything the group screens can ask for. Each method sends real commands and resolves false
 * when any of them was refused, after telling the user.
 */
export interface GroupChatController {
  readonly groups: ReadonlyArray<GroupChat>;
  /** Connected environments where groups are switched on. */
  readonly groupEnvironmentIds: ReadonlyArray<EnvironmentId>;
  /** A connected environment has not reported its settings yet, so more may turn out to be on. */
  readonly loading: boolean;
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
  /** Returns at once; the outbox shows each member's delivery. */
  readonly send: (draft: GroupMessageDraft) => void;
  /** Sends an outgoing message again, to the members that did not get it. */
  readonly retry: (group: GroupChat, messageId: string) => void;
  /** Takes a message back from every member that has not started on it. */
  readonly recall: (
    group: GroupChat,
    deliveries: ReadonlyArray<GroupMessageDelivery>,
  ) => Promise<RecallResult>;
  /** Stops the members' current runs. */
  readonly stop: (members: ReadonlyArray<GroupChatMember>) => Promise<boolean>;
  /** Picks up a run that was cut short, or sends again what its agent never received. */
  readonly continueRun: (member: GroupChatMember, run: UnfinishedRun) => Promise<boolean>;
  /** Approves a member's plan: it leaves plan mode and starts the work. */
  readonly carryOutPlan: (member: GroupChatMember, planId: PlanId) => Promise<boolean>;
  /** Continues queues that a stop left on hold. */
  readonly resumeQueues: (members: ReadonlyArray<GroupChatMember>) => Promise<boolean>;
  readonly loadEarlier: (members: ReadonlyArray<GroupChatMember>) => Promise<boolean>;
  /** Loads earlier pages until one holds the item, and stops after a few that do not. */
  readonly loadBackTo: (
    group: GroupChat,
    itemId: string,
    signal: AbortSignal,
  ) => Promise<LoadBackResult>;
}

/**
 * `further`: there is more history than one search goes through. `unread`: a member that may hold
 * the item cannot be read now. `failed`: already reported.
 */
export type LoadBackResult = "found" | "further" | "absent" | "unread" | "failed";
