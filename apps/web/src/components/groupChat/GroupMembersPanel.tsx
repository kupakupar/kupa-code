import { msg, T, useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, ChevronRightIcon, PlayIcon, UserPlusIcon, XIcon } from "lucide-react";

import { isElectron } from "~/env";
import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import type {
  GroupChat,
  GroupChatController,
  GroupChatMember,
  GroupMemberKey,
  GroupUnavailableCapability,
} from "./groupChat.types";
import { CommitInput, MemberField } from "./GroupMemberFields";
import { GroupMemberSettings } from "./GroupMemberSettings";
import { GroupMemberAvatar, GroupMemberStatusLabel, useMemberProvider } from "./GroupMemberAvatar";

const UNAVAILABLE: Record<GroupUnavailableCapability, { title: string; description: string }> = {
  sharedTranscript: {
    title: msg("Shared history"),
    description: msg(
      "Members do not automatically share the full conversation. Use native peer review to send specific review messages; each member keeps its own thread.",
    ),
  },
  pauseGroup: {
    title: msg("Pause the group"),
    description: msg("Stop ends the current runs. A paused run cannot be continued yet."),
  },
  groupTasks: {
    title: msg("Group tasks"),
    description: msg("Tasks stay in each member's original thread."),
  },
};

function MemberRow({ member, onOpen }: { member: GroupChatMember; onOpen: () => void }) {
  const provider = useMemberProvider(member);
  const { model } = member.thread.modelSelection;
  const modelName = provider?.models.find((candidate) => candidate.slug === model)?.name ?? model;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <GroupMemberAvatar member={member} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{member.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {provider === null ? modelName : `${provider.displayName} · ${modelName}`}
          </span>
        </span>
        <GroupMemberStatusLabel status={member.status} />
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </li>
  );
}

export function GroupMembersPanel({
  group,
  openMemberKey,
  heldMembers,
  controller,
  canOperate,
  onInvite,
  onOpenMember,
  onClose,
}: {
  group: GroupChat;
  /** The member whose card is open, or null for the group itself. */
  openMemberKey: GroupMemberKey | null;
  heldMembers: ReadonlyArray<GroupChatMember>;
  controller: GroupChatController;
  canOperate: boolean;
  onInvite: () => void;
  onOpenMember: (key: GroupMemberKey | null) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const member = group.members.find((candidate) => candidate.key === openMemberKey);
  return (
    <aside
      aria-label={gt`Group settings`}
      className="absolute inset-y-0 right-0 z-20 flex w-80 max-w-full flex-col border-l bg-background lg:static lg:z-auto lg:shrink-0"
    >
      <div
        className={cn(
          "flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 border-b px-3 wco:pr-(--workspace-native-controls-inset)",
          isElectron && "drag-region",
        )}
      >
        {member === undefined ? null : (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Back to group settings`}
            onClick={() => onOpenMember(null)}
          >
            <ArrowLeftIcon />
          </Button>
        )}
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">
          {member?.name ?? <T>Group settings</T>}
        </h2>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={gt`Close group settings`}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {member !== undefined ? (
          <GroupMemberSettings
            key={member.key}
            member={member}
            held={heldMembers.some((candidate) => candidate.key === member.key)}
            controller={controller}
            onRemoved={() => onOpenMember(null)}
          />
        ) : (
          <>
            <div className="p-4">
              <MemberField label={<T>Group name</T>}>
                <CommitInput
                  key={group.name}
                  label={gt`Group name`}
                  value={group.name}
                  disabled={!canOperate}
                  onCommit={(name) => controller.renameGroup(group, name)}
                />
              </MemberField>
            </div>
            <div className="flex items-center justify-between gap-2 border-t px-4 pt-3 pb-1">
              <h3 className="text-xs text-muted-foreground">
                {gt`Members (${{ count: group.members.length }})`}
              </h3>
              <Button size="xs" variant="ghost" disabled={!canOperate} onClick={onInvite}>
                <UserPlusIcon />
                <T context="adds members to a group">Invite</T>
              </Button>
            </div>
            <ul className="pb-3">
              {group.members.map((candidate) => (
                <MemberRow
                  key={candidate.key}
                  member={candidate}
                  onOpen={() => onOpenMember(candidate.key)}
                />
              ))}
            </ul>
            {heldMembers.length > 0 ? (
              <div className="flex flex-col gap-2 border-t p-4">
                <p className="text-xs text-muted-foreground">
                  {gt`Messages are waiting for ${{
                    names: heldMembers.map((candidate) => candidate.name).join(", "),
                  }}`}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canOperate}
                  onClick={() => void controller.resumeQueues(heldMembers)}
                >
                  <PlayIcon />
                  <T>Continue queued messages</T>
                </Button>
              </div>
            ) : null}
            <details className="border-t p-4">
              <summary className="cursor-pointer text-xs text-muted-foreground">
                <T>Not available yet</T>
              </summary>
              <ul className="mt-3 flex flex-col gap-3">
                {controller.unavailable.map((capability) => (
                  <li key={capability} className="flex flex-col gap-1">
                    <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                      {m(UNAVAILABLE[capability].title)}
                      <Badge size="sm" variant="outline">
                        <T>Needs server support</T>
                      </Badge>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {m(UNAVAILABLE[capability].description)}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          </>
        )}
      </div>
    </aside>
  );
}
