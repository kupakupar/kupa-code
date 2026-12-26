import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, MessageSquareIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { buildThreadRouteParams } from "~/threadRoutes";
import { GroupMemberAvatar, GroupMemberStatusLabel } from "../design/Avatar";
import type { GroupChatMember, GroupMemberKey } from "../model/types";

/** Names whose workbench is open and changes to another member's. Each keeps its own tabs. */
export function MemberSwitcher({
  member,
  members,
  onSwitch,
}: {
  member: GroupChatMember;
  members: ReadonlyArray<GroupChatMember>;
  onSwitch: (key: GroupMemberKey) => void;
}) {
  const gt = useGT();
  return (
    <Menu>
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              <Button
                size="sm"
                variant="ghost"
                aria-label={gt`Workbench of ${{ name: member.name }}. Change member`}
              />
            }
          />
        }
        label={member.name}
        side="bottom"
      >
        <GroupMemberAvatar member={member} size="sm" />
        {/* In a narrow panel the tabs need the room more; the tooltip still names the member. */}
        <span className="max-w-24 truncate @max-lg/panel-tabs:hidden">{member.name}</span>
        <ChevronDownIcon />
      </SharedTooltipTrigger>
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>
            <T>Whose workbench</T>
          </MenuGroupLabel>
          <MenuRadioGroup value={member.key} onValueChange={onSwitch}>
            {members.map((entry) => (
              <MenuRadioItem key={entry.key} value={entry.key} closeOnClick>
                <span className="flex w-full min-w-44 items-center gap-2.5">
                  <GroupMemberAvatar member={entry} size="sm" />
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                  <GroupMemberStatusLabel status={entry.status} />
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuItem
          render={
            <Link
              to="/$environmentId/$threadId"
              params={buildThreadRouteParams(member.threadRef)}
            />
          }
        >
          <MessageSquareIcon />
          {gt`Open ${{ name: member.name }}'s chat`}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
