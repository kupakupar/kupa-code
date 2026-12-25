import type { WorkGroupViewState } from "~/components/chat/timelineRowContext";

/** The message at the top of the window when the user left, and how far it was from that edge. */
export interface TimelinePlace {
  readonly itemId: string;
  readonly offset: number;
  readonly limit: number;
  /** The newest message they had seen, so what came in since is counted. */
  readonly leftAt: string;
}

export interface TimelineView {
  /** What the user folded or unfolded. A row they left alone is not here. */
  readonly unfolded: Map<string, boolean>;
  readonly steps: WorkGroupViewState;
  /** Null at the end of the chat, where new messages stay in view. */
  readonly place: TimelinePlace | null;
}

const MAX_VIEWS = 20;
const views = new Map<string, TimelineView>();

/** How a group was left, so opening a file, a member's chat or another group loses nothing. */
export function timelineView(groupId: string): TimelineView {
  const view = views.get(groupId) ?? {
    unfolded: new Map(),
    steps: { scrollPositions: new Map(), expandedEntries: new Set() },
    place: null,
  };
  views.delete(groupId);
  views.set(groupId, view);
  const [oldest] = views.keys();
  if (views.size > MAX_VIEWS && oldest !== undefined) views.delete(oldest);
  return view;
}

export function leaveTimeline(groupId: string, place: TimelinePlace | null) {
  const view = views.get(groupId);
  if (view !== undefined) views.set(groupId, { ...view, place });
}
