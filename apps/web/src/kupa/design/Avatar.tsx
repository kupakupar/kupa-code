import { useAtomValue } from "@effect/atom-react";
import { msg, type Msg, useMessages } from "gt-react";
import { UserRoundIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { deriveProviderInstanceEntries } from "~/providerInstances";
import { providersIgnoringCheckedAtAtom } from "~/state/server";
import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { ThreadGroupIcon } from "~/components/ProjectFavicon";
import type { GroupChat, GroupChatMember, GroupMemberStatus } from "~/kupa/model/types";

const TONES = [
  "bg-sky-500/20",
  "bg-amber-500/20",
  "bg-emerald-500/20",
  "bg-violet-500/20",
  "bg-rose-500/20",
  "bg-cyan-500/20",
  "bg-orange-500/20",
  "bg-lime-500/20",
];

const AVATAR_SIZES = {
  md: { box: "size-9 rounded-md", icon: "size-5", text: "text-sm" },
  sm: { box: "size-4 rounded-sm", icon: "size-3", text: "text-2xs" },
};

const STATUS: Record<GroupMemberStatus, { label: string | Msg; dot: string }> = {
  idle: { label: msg({ context: "group member status" })`Ready`, dot: "bg-success" },
  queued: { label: msg({ context: "group member status" })`Queued`, dot: "bg-muted-foreground" },
  working: { label: msg({ context: "group member status" })`Working`, dot: "bg-info" },
  "needs-approval": { label: msg("Needs approval"), dot: "bg-warning" },
  "needs-input": { label: msg("Has a question"), dot: "bg-warning" },
  failed: { label: msg({ context: "group member status" })`Failed`, dot: "bg-destructive" },
  stopped: {
    label: msg({ context: "group member status" })`Stopped`,
    dot: "bg-muted-foreground",
  },
  offline: {
    label: msg({ context: "group member status" })`Offline`,
    dot: "bg-muted-foreground/40",
  },
};

/** The provider the member runs on, or null while its server has not reported it. */
export function useMemberProvider(member: GroupChatMember) {
  const { instanceId } = member.thread.modelSelection;
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(member.threadRef.environmentId));
  return (
    deriveProviderInstanceEntries(providers).find((entry) => entry.instanceId === instanceId) ??
    null
  );
}

export function GroupMemberAvatar({
  member,
  size = "md",
}: {
  member: GroupChatMember;
  size?: keyof typeof AVATAR_SIZES;
}) {
  const provider = useMemberProvider(member);
  const classes = AVATAR_SIZES[size];
  return (
    <span
      aria-hidden
      className={cn(
        // The icon has a high z-index of its own, which would put it above panels over the chat.
        "isolate flex shrink-0 items-center justify-center overflow-hidden font-medium text-foreground",
        classes.box,
        classes.text,
        TONES[member.tone],
      )}
    >
      {provider === null ? (
        member.name.slice(0, 1).toUpperCase()
      ) : (
        <ProviderInstanceIcon
          driverKind={provider.driverKind}
          displayName={provider.displayName}
          accentColor={provider.accentColor}
          acpRegistryAgentId={provider.acpRegistryAgentId}
          acpRegistryIconUrl={provider.acpRegistryIconUrl}
          className={classes.icon}
          iconClassName={classes.icon}
        />
      )}
    </span>
  );
}

/** T3 Code has no profile picture for its user, so this is a plain person glyph. */
export function OwnAvatar() {
  return (
    <span
      aria-hidden
      className="flex size-9 shrink-0 items-center justify-center rounded-md bg-(--group-avatar) text-muted-foreground"
    >
      <UserRoundIcon className="size-5" />
    </span>
  );
}

/** The group's own icon, or its first members in one tile. */
export function GroupChatAvatar({ group }: { group: GroupChat }) {
  if (group.group.icon) {
    return (
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-md bg-(--group-avatar) text-foreground"
      >
        <ThreadGroupIcon icon={group.group.icon} className="size-5" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className="flex size-9 shrink-0 flex-wrap content-center items-center justify-center gap-px overflow-hidden rounded-md bg-(--group-avatar)"
    >
      {group.members.slice(0, 4).map((member) => (
        <GroupMemberAvatar key={member.key} member={member} size="sm" />
      ))}
    </span>
  );
}

export function GroupMemberStatusLabel({ status }: { status: GroupMemberStatus }) {
  const m = useMessages();
  const { label, dot } = STATUS[status];
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden className={cn("size-1.5 rounded-full", dot)} />
      {m(label)}
    </span>
  );
}
