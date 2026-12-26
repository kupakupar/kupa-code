import { useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import ThreadSidebar from "~/components/Sidebar";
import type { SidebarRouteReveal } from "~/components/sidebar/routeReveal";
import { Button } from "~/components/ui/button";
import { useSidebarMobile } from "~/components/ui/sidebar";
import { ConversationPanel } from "~/kupa/shell/ConversationPanel";
import { InboxPanel } from "~/kupa/shell/InboxPanel";
import { ProjectsPanel } from "~/kupa/shell/ProjectsPanel";
import { showWorkbenchView, useWorkbenchStore } from "~/kupa/shell/workbenchStore";

/** The column beside the rail: conversations, what waits on the user, projects, or every thread. */
export function WorkbenchSidebar({ routeReveal }: { routeReveal: SidebarRouteReveal }) {
  const gt = useGT();
  const view = useWorkbenchStore((state) => state.view);
  const { setOpenMobile } = useSidebarMobile();
  // On phones the group page without a group is the conversation list itself.
  const pageListsChats = useLocation({
    select: ({ pathname, search }) =>
      /^\/groups\/?$/.test(pathname) && !(search as { group?: string }).group,
  });
  const listsThreads = view === "threads";
  const backToChats =
    view === "chats" ? null : (
      <div className="flex shrink-0 items-center border-b p-2 md:hidden">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            showWorkbenchView("chats");
            if (pageListsChats) setOpenMobile(false);
          }}
        >
          <ArrowLeftIcon />
          {gt`Chat`}
        </Button>
      </div>
    );
  return (
    <>
      {view === "chats" ? <ConversationPanel /> : null}
      {view === "inbox" ? (
        <>
          {backToChats}
          <InboxPanel />
        </>
      ) : null}
      {view === "projects" ? (
        <>
          {backToChats}
          <ProjectsPanel />
        </>
      ) : null}
      {/* Stays mounted while hidden: thread shortcuts, and what follows a settled or snoozed
          thread, are registered by this list. */}
      <div className={cn("flex min-h-0 flex-1 flex-col", !listsThreads && "hidden")}>
        <div className="flex shrink-0 items-center border-b p-2">
          <Button size="sm" variant="ghost" onClick={() => showWorkbenchView("projects")}>
            <ArrowLeftIcon />
            {gt`Projects`}
          </Button>
        </div>
        <ThreadSidebar routeReveal={routeReveal} showChrome={listsThreads} />
      </div>
    </>
  );
}
