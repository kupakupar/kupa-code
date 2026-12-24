import { createFileRoute } from "@tanstack/react-router";

import { GroupChatPage, type GroupChatSearch } from "../components/groupChat/GroupChatPage";

export const Route = createFileRoute("/_chat/groups")({
  validateSearch: (raw: Record<string, unknown>): GroupChatSearch =>
    typeof raw.group === "string" && raw.group.trim() ? { group: raw.group } : {},
  component: GroupChatPage,
});
