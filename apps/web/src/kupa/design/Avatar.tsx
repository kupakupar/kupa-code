import { useAtomValue } from "@effect/atom-react";
import { msg, type Msg, useGT, useMessages } from "gt-react";
import { CameraIcon, UserRoundIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { deriveProviderInstanceEntries } from "~/providerInstances";
import { providersIgnoringCheckedAtAtom } from "~/state/server";
import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { ThreadGroupIcon } from "~/components/ProjectFavicon";
import { editAvatar, useAvatarPicture } from "~/kupa/gateway/avatarStore";
import type { AvatarOwner } from "~/kupa/model/avatar";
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
  md: { box: "kupa-corner size-9", icon: "size-5", text: "text-sm" },
  sm: { box: "size-4 rounded-sm", icon: "size-3", text: "text-2xs" },
};

export const MEMBER_STATUS: Record<GroupMemberStatus, { label: string | Msg; dot: string }> = {
  idle: { label: msg({ context: "group member status" })`Ready`, dot: "bg-success" },
  queued: { label: msg({ context: "group member status" })`Queued`, dot: "bg-muted-foreground" },
  working: { label: msg({ context: "group member status" })`Working`, dot: "bg-info" },
  "needs-approval": { label: msg("Needs approval"), dot: "bg-warning" },
  "needs-input": { label: msg("Has a question"), dot: "bg-warning" },
  "plan-ready": { label: msg("Plan ready"), dot: "bg-warning" },
  failed: { label: msg({ context: "group member status" })`Failed`, dot: "bg-destructive" },
  stopped: {
    label: msg({ context: "group member status" })`Stopped`,
    dot: "bg-muted-foreground",
  },
  "turned-off": {
    label: msg({ context: "group member status, its agent is switched off" })`Turned off`,
    dot: "bg-muted-foreground/40",
  },
  "not-installed": {
    label: msg({ context: "group member status, its agent is missing" })`Not installed`,
    dot: "bg-destructive",
  },
  "signed-out": { label: msg("Not signed in"), dot: "bg-destructive" },
  unavailable: {
    label: msg({ context: "group member status, its agent failed to start" })`Cannot start`,
    dot: "bg-destructive",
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

function AvatarPicture({ src }: { src: string }) {
  return <img src={src} alt="" draggable={false} className="size-full object-cover" />;
}

export function GroupMemberAvatar({
  member,
  size = "md",
}: {
  member: GroupChatMember;
  size?: keyof typeof AVATAR_SIZES;
}) {
  const provider = useMemberProvider(member);
  const picture = useAvatarPicture({
    kind: "agent",
    id: member.thread.modelSelection.instanceId,
    name: member.name,
  });
  const classes = AVATAR_SIZES[size];
  return (
    <span
      aria-hidden
      className={cn(
        // The icon has a high z-index of its own, which would put it above panels over the chat.
        "isolate flex shrink-0 items-center justify-center overflow-hidden font-medium text-foreground",
        classes.box,
        classes.text,
        picture === undefined && TONES[member.tone],
      )}
    >
      {picture !== undefined ? (
        <AvatarPicture src={picture} />
      ) : provider === null ? (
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

/** A picture that opens its own editor. The camera over it says so on hover and focus. */
export function EditableAvatar({
  owner,
  label,
  tabbable = true,
  children,
}: {
  owner: AvatarOwner;
  label: string;
  tabbable?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      tabIndex={tabbable ? undefined : -1}
      aria-label={label}
      onClick={() => editAvatar(owner)}
      className="group/avatar relative isolate kupa-corner kupa-press shrink-0 cursor-pointer overflow-hidden outline-none"
    >
      {children}
      <span
        aria-hidden
        className="absolute inset-0 z-10 flex items-center justify-center bg-black/45 text-white opacity-0 transition-opacity duration-150 group-hover/avatar:opacity-100 group-focus-visible/avatar:opacity-100"
      >
        <CameraIcon className="size-4" />
      </span>
    </button>
  );
}

/**
 * The user's own picture, a plain person glyph until they choose one. Beside a message it stays
 * out of the tab order, which would otherwise stop there once for each message.
 */
export function OwnAvatar({ beside }: { beside?: "message" }) {
  const gt = useGT();
  const picture = useAvatarPicture({ kind: "me" });
  return (
    <EditableAvatar
      owner={{ kind: "me" }}
      label={gt`Change your picture`}
      tabbable={beside !== "message"}
    >
      <span className="flex size-9 items-center justify-center bg-(--group-avatar) text-muted-foreground">
        {picture === undefined ? (
          <UserRoundIcon className="size-5" />
        ) : (
          <AvatarPicture src={picture} />
        )}
      </span>
    </EditableAvatar>
  );
}

/** An agent's picture where no chat of it is at hand, such as its settings. */
export function AgentAvatar({
  instanceId,
  name,
  icon,
}: {
  instanceId: string;
  name: string;
  icon: ReactNode;
}) {
  const gt = useGT();
  const owner = { kind: "agent" as const, id: instanceId, name };
  const picture = useAvatarPicture(owner);
  return (
    <EditableAvatar owner={owner} label={gt`Change ${{ name }}'s picture`}>
      <span className="flex size-9 items-center justify-center bg-(--group-avatar)">
        {picture === undefined ? icon : <AvatarPicture src={picture} />}
      </span>
    </EditableAvatar>
  );
}

/** The group's own icon, or its first members in one tile. */
export function GroupChatAvatar({ group }: { group: GroupChat }) {
  const picture = useAvatarPicture({ kind: "group", id: group.id, name: group.name });
  if (picture !== undefined) {
    return (
      <span aria-hidden className="kupa-corner size-9 shrink-0 overflow-hidden">
        <AvatarPicture src={picture} />
      </span>
    );
  }
  if (group.group.icon) {
    return (
      <span
        aria-hidden
        className="kupa-corner flex size-9 shrink-0 items-center justify-center bg-(--group-avatar) text-foreground"
      >
        <ThreadGroupIcon icon={group.group.icon} className="size-5" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className="flex size-9 shrink-0 flex-wrap content-center items-center justify-center kupa-corner gap-px overflow-hidden bg-(--group-avatar)"
    >
      {group.members.slice(0, 4).map((member) => (
        <GroupMemberAvatar key={member.key} member={member} size="sm" />
      ))}
    </span>
  );
}

export function GroupMemberStatusLabel({ status }: { status: GroupMemberStatus }) {
  const m = useMessages();
  const { label, dot } = MEMBER_STATUS[status];
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden className={cn("size-1.5 rounded-full", dot)} />
      {m(label)}
    </span>
  );
}
