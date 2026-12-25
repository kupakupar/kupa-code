import { Link } from "@tanstack/react-router";
import { T } from "gt-react";
import { SettingsIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import type { GroupChatMember } from "../model/types";

/** Opens the settings of the agent the member runs on. */
export function AgentSettingsLink({ member }: { member: GroupChatMember }) {
  return (
    <Button
      size="xs"
      variant="outline"
      render={
        <Link
          to="/settings/providers"
          search={{
            environmentId: member.threadRef.environmentId,
            instanceId: member.thread.modelSelection.instanceId,
          }}
        />
      }
    >
      <SettingsIcon />
      <T>Agent settings</T>
    </Button>
  );
}
