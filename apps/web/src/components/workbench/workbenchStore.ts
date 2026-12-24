import { create } from "zustand";

/** What the column beside the rail lists: conversations, or the project-based thread manager. */
export type WorkbenchView = "chats" | "projects";

interface WorkbenchState {
  readonly view: WorkbenchView;
  readonly creatingGroup: boolean;
}

export const useWorkbenchStore = create<WorkbenchState>()(() => ({
  view: "chats",
  creatingGroup: false,
}));

export const showWorkbenchView = (view: WorkbenchView) => useWorkbenchStore.setState({ view });

export const setCreatingGroup = (creatingGroup: boolean) =>
  useWorkbenchStore.setState({ creatingGroup });
