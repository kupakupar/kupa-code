import type { ScopedThreadRef } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, Var } from "gt-react";
import { BotIcon, ChevronLeftIcon } from "lucide-react";

import { useQuietThreadShell } from "../../state/entities";
import { directChat } from "../groupChat/groupChat.logic";
import { GroupMemberAvatar } from "../groupChat/GroupMemberAvatar";
import { Button } from "../ui/button";

/** The picture an agent has in the list and in its groups, for views that know only its thread. */
export function ChatAvatar({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const thread = useQuietThreadShell(threadRef);
  if (thread === null) {
    return (
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-md bg-(--group-avatar) text-muted-foreground"
      >
        <BotIcon className="size-5" />
      </span>
    );
  }
  // The picture does not show the status, so whether the environment is connected does not matter.
  return <GroupMemberAvatar member={directChat(thread, [])} />;
}

/** The way back from a member's own chat to the group it belongs to. */
export function BackToGroup({ threadRef }: { threadRef: ScopedThreadRef }) {
  const group = useQuietThreadShell(threadRef)?.group;
  if (group == null) return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      render={<Link to="/groups" search={{ group: group.id }} />}
    >
      <ChevronLeftIcon />
      <span className="max-w-40 truncate">
        <T>
          Back to <Var>{group.name}</Var>
        </T>
      </span>
    </Button>
  );
}
