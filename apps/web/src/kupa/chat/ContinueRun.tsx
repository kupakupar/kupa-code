import type { RunId } from "@t3tools/contracts";
import { T } from "gt-react";
import { PlayIcon, RotateCwIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { useUnfinishedRun } from "../gateway/useMemberRuns";
import type { GroupChatController, GroupChatMember } from "../model/types";

/** Shown while there is something to pick up; beside a notice, only when the notice is about it. */
export function ContinueRun({
  member,
  runId,
  size = "xs",
  onContinue,
}: {
  member: GroupChatMember;
  runId?: RunId | null;
  size?: "xs" | "sm";
  onContinue: GroupChatController["continueRun"];
}) {
  const unfinished = useUnfinishedRun(member);
  const [pending, setPending] = useState(false);
  if (unfinished === null || (runId !== undefined && runId !== unfinished.runId)) return null;
  return (
    <Button
      size={size}
      variant="outline"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        await onContinue(member, unfinished);
        setPending(false);
      }}
    >
      {unfinished.unsent ? <RotateCwIcon /> : <PlayIcon />}
      {unfinished.unsent ? (
        <T context="sends a message again that its agent never received">Try again</T>
      ) : (
        <T context="picks up a task that was cut short">Continue the task</T>
      )}
    </Button>
  );
}
