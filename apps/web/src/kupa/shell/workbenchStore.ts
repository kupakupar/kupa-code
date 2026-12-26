import type { DesktopQuitStage } from "@t3tools/contracts";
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
  /** The part of a quit the desktop app asked to show, or null when nobody is quitting. */
  readonly quitStage: DesktopQuitStage | null;
}

export const useWorkbenchStore = create<WorkbenchState>()(() => ({
  view: "chats",
  creatingGroup: false,
  showingRunStatus: false,
  quitStage: null,
}));

export const showWorkbenchView = (view: WorkbenchView) => useWorkbenchStore.setState({ view });

export const setCreatingGroup = (creatingGroup: boolean) =>
  useWorkbenchStore.setState({ creatingGroup });

export const setShowingRunStatus = (showingRunStatus: boolean) =>
  useWorkbenchStore.setState({ showingRunStatus });

export const showQuitStage = (quitStage: DesktopQuitStage) =>
  useWorkbenchStore.setState({ quitStage });

/** Takes one stage down, and leaves a newer one that has replaced it. */
export const endQuitStage = (id: string) =>
  useWorkbenchStore.setState(({ quitStage }) => (quitStage?.id === id ? { quitStage: null } : {}));
