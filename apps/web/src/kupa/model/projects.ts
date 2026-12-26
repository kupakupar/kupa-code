import type { EnvironmentProject } from "../gateway/upstream";
import { type Conversation, filterConversations, isMemberRunning } from "./rooms";
import type { GroupChatMember } from "./types";

export interface ProjectOverview {
  readonly project: EnvironmentProject;
  /** Groups with a member in the project, and its own chats: waiting, then running, then latest. */
  readonly conversations: ReadonlyArray<Conversation>;
  readonly working: number;
  readonly waiting: number;
  /** Null for a project nothing was started in. */
  readonly at: string | null;
}

const NEEDS_USER: ReadonlySet<GroupChatMember["status"]> = new Set([
  "needs-approval",
  "needs-input",
  "plan-ready",
]);

const chatsOf = (conversation: Conversation) =>
  conversation.kind === "direct" ? [conversation.chat] : conversation.group.members;

/** How soon the user wants to see it: 2 waits on them, 1 is running. */
const urgency = (chats: ReadonlyArray<GroupChatMember>) =>
  chats.some(({ status }) => NEEDS_USER.has(status)) ? 2 : chats.some(isMemberRunning) ? 1 : 0;

const inProject = (chat: GroupChatMember, project: EnvironmentProject) =>
  chat.thread.environmentId === project.environmentId && chat.thread.projectId === project.id;

/**
 * Every open project with what goes on in it. What waits on the user comes first, then what
 * runs, then the latest. A group across two projects counts in each only with its members there.
 */
export function projectOverviews(
  projects: ReadonlyArray<EnvironmentProject>,
  conversations: ReadonlyArray<Conversation>,
): ProjectOverview[] {
  return projects
    .filter((project) => project.archivedAt == null && !project.isScratch)
    .map((project): ProjectOverview => {
      const here = (conversation: Conversation) =>
        chatsOf(conversation).filter((chat) => inProject(chat, project));
      const own = filterConversations(conversations, "", "all", project).toSorted(
        (a, b) => urgency(here(b)) - urgency(here(a)) || b.at.localeCompare(a.at),
      );
      const chats = own.flatMap(here);
      return {
        project,
        conversations: own,
        working: chats.filter(isMemberRunning).length,
        waiting: chats.filter(({ status }) => NEEDS_USER.has(status)).length,
        at: own.reduce<string | null>(
          (latest, { at }) => (latest === null || at > latest ? at : latest),
          null,
        ),
      };
    })
    .toSorted(
      (a, b) =>
        Number(b.waiting > 0) - Number(a.waiting > 0) ||
        Number(b.working > 0) - Number(a.working > 0) ||
        (b.at ?? "").localeCompare(a.at ?? "") ||
        a.project.title.localeCompare(b.project.title),
    );
}
