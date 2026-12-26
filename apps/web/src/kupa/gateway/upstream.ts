/**
 * The pure upstream helpers and shapes the group model is built on. Kupa code outside `gateway`
 * takes them from here, so what still depends on the upstream client runtime is one list.
 */
export { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
/** The key the panel store files a thread under. It is not the format of `threadKey`. */
export { scopedThreadKey } from "@t3tools/client-runtime/environment";
export type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
export type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
export {
  isPendingUserInputOptionSelected,
  normalizeSelectedOptionValues,
  type PendingUserInputDraftAnswer,
  resolvePendingUserInputAnswer,
  togglePendingUserInputOptionSelection,
} from "@t3tools/client-runtime/state/pending-user-input";
export type {
  ThreadPendingUserInput,
  ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
export {
  getQuestionAnswerHistory,
  userInputRequestQuestions,
} from "@t3tools/client-runtime/work-log/user-input";
export { threadGroupName, threadGroups } from "@t3tools/client-runtime/state/thread-groups";
export { providersWithLimits, remainingPercent } from "@t3tools/shared/usageLimits";
export { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
export { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
export { commandDoesWork } from "@t3tools/client-runtime/work-log/command-summary";
export { toolGroupAction } from "@t3tools/client-runtime/work-log/presentation";
export { workEntryDisplayIndicatesToolFailure } from "@t3tools/client-runtime/work-log/presentation";
export type { TimelineEntry, WorkLogEntry } from "~/session-logic";
