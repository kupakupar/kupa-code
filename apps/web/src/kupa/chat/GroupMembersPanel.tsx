import { T, useGT } from "gt-react";
import { ArrowLeftIcon, ChevronRightIcon, PlayIcon, UserPlusIcon, XIcon } from "lucide-react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import type {
  GroupChat,
  GroupChatController,
  GroupChatMember,
  GroupMemberKey,
} from "~/kupa/model/types";
import { CommitInput, MemberField } from "~/kupa/chat/GroupMemberFields";
import { GroupMemberSettings } from "~/kupa/chat/GroupMemberSettings";
import {
  EditableAvatar,
  GroupChatAvatar,
  GroupMemberAvatar,
  GroupMemberStatusLabel,
  useMemberProvider,
} from "~/kupa/design/Avatar";
import { useNameList } from "../gateway/useNameList";

function MemberRow({ member, onOpen }: { member: GroupChatMember; onOpen: () => void }) {
  const provider = useMemberProvider(member);
  const { model } = member.thread.modelSelection;
  const modelName = provider?.models.find((candidate) => candidate.slug === model)?.name ?? model;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <GroupMemberAvatar member={member} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{member.name}</span>
          <span className="block truncate kupa-label text-muted-foreground">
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
  hiddenCount,
  controller,
  canOperate,
  canRename,
  onShowHidden,
  onInvite,
  onOpenMember,
  onClose,
}: {
  group: GroupChat;
  /** The member whose card is open, or null for the group itself. */
  openMemberKey: GroupMemberKey | null;
  heldMembers: ReadonlyArray<GroupChatMember>;
  hiddenCount: number;
  controller: GroupChatController;
  canOperate: boolean;
  /** The name is stored on every member, so changing it takes access to all of them. */
  canRename: boolean;
  onShowHidden: () => void;
  onInvite: () => void;
  onOpenMember: (key: GroupMemberKey | null) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const nameList = useNameList();
  const member = group.members.find((candidate) => candidate.key === openMemberKey);
  return (
    <aside
      aria-label={gt`Group settings`}
      className="kupa-slide-in absolute inset-y-0 right-0 z-20 flex w-80 max-w-full flex-col border-l bg-background lg:static lg:z-auto lg:shrink-0"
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
            <div className="flex flex-col gap-4 p-4">
              <div className="flex items-center gap-3">
                <EditableAvatar
                  owner={{ kind: "group", id: group.id, name: group.name }}
                  label={gt`Change group picture`}
                >
                  <GroupChatAvatar group={group} />
                </EditableAvatar>
                <span className="kupa-label text-muted-foreground">
                  <T>Click the picture to change it</T>
                </span>
              </div>
              <MemberField label={<T>Group name</T>}>
                <CommitInput
                  key={group.name}
                  label={gt`Group name`}
                  value={group.name}
                  disabled={!canRename}
                  onCommit={(name) => controller.renameGroup(group, name)}
                />
              </MemberField>
            </div>
            <div className="flex items-center justify-between gap-2 border-t px-4 pt-3 pb-1">
              <h3 className="kupa-label text-muted-foreground">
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
                <p className="kupa-label text-muted-foreground">
                  {gt`Queued messages for ${{
                    names: nameList(heldMembers.map((candidate) => candidate.name)),
                  }} are paused. They run after you continue.`}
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
            {hiddenCount > 0 ? (
              <div className="flex items-center justify-between gap-2 border-t p-4">
                <span className="kupa-label text-muted-foreground">
                  {gt`Hidden on this device: ${{ count: hiddenCount }}`}
                </span>
                <Button size="xs" variant="outline" onClick={onShowHidden}>
                  <T>Show them again</T>
                </Button>
              </div>
            ) : null}
            <p className="kupa-label border-t p-4 text-muted-foreground">
              <T>
                Each member keeps its own conversation and only sees messages sent to it. Quote a
                message, or use peer review, to pass on what another member said.
              </T>
            </p>
          </>
        )}
      </div>
    </aside>
  );
}
