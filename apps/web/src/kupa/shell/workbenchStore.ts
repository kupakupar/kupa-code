import { create } from "zustand";

/**
 * What the column beside the rail lists: conversations, what waits on the user, projects, or every
 * thread with its settled and snoozed ones, which is reached from the projects.
 */
export type WorkbenchView = "chats" | "inbox" | "projects" | "threads";

interface WorkbenchState {
  readonly view: WorkbenchView;
  readonly creatingGroup: boolean;
  readonly showingRunStatus: boolean;
}

export const useWorkbenchStore = create<WorkbenchState>()(() => ({
  view: "chats",
  creatingGroup: false,
  showingRunStatus: false,
}));

export const showWorkbenchView = (view: WorkbenchView) => useWorkbenchStore.setState({ view });

export const setCreatingGroup = (creatingGroup: boolean) =>
  useWorkbenchStore.setState({ creatingGroup });

export const setShowingRunStatus = (showingRunStatus: boolean) =>
  useWorkbenchStore.setState({ showingRunStatus });
