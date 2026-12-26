import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { CircleGaugeIcon, UsersIcon } from "lucide-react";

import { type CommandPaletteActionItem, ITEM_ICON_CLASS } from "~/components/CommandPalette.logic";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { useNameList } from "../gateway/useNameList";
import { useGroupChats } from "../gateway/useRooms";
import { setCreatingGroup, setShowingRunStatus } from "./workbenchStore";

/** Every group as a command palette row, latest activity first, and what else the workbench can do. */
export function useGroupPaletteItems(): {
  readonly groups: ReadonlyArray<CommandPaletteActionItem>;
  readonly create: CommandPaletteActionItem | null;
  readonly runStatus: CommandPaletteActionItem;
} {
  const gt = useGT();
  const m = useMessages();
  const nameList = useNameList();
  const navigate = useNavigate();
  const { groups, groupEnvironmentIds } = useGroupChats();
  const rows = groups.map(({ id, name, members, lastActivityAt }): CommandPaletteActionItem => {
    const names = members.map((member) => member.name);
    return {
      kind: "action",
      value: `group-chat:${id}`,
      searchTerms: [name, ...names],
      title: name,
      description: nameList(names),
      descriptionBelow: true,
      timestamp: formatRelativeTimeLabel(lastActivityAt, undefined, m),
      icon: <UsersIcon className={ITEM_ICON_CLASS} />,
      run: () => navigate({ to: "/groups", search: { group: id } }),
    };
  });
  return {
    groups: rows,
    create:
      groupEnvironmentIds.length === 0
        ? null
        : {
            kind: "action",
            value: "action:new-group",
            searchTerms: ["new group", "group chat", "create"],
            title: gt`New group`,
            icon: <UsersIcon className={ITEM_ICON_CLASS} />,
            run: async () => setCreatingGroup(true),
          },
    runStatus: {
      kind: "action",
      value: "action:run-status",
      searchTerms: ["what is running", "status", "running", "stopped", "quit"],
      title: gt`What is running`,
      icon: <CircleGaugeIcon className={ITEM_ICON_CLASS} />,
      run: async () => setShowingRunStatus(true),
    },
  };
}
