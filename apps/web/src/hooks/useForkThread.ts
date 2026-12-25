import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type RunId, type ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { msg, useMessages } from "gt-react";

import { newThreadId } from "../lib/utils";
import { readThreadShell, waitForThreadShell } from "../state/entities";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";

export type ForkResult =
  | { readonly kind: "forked"; readonly threadRef: ScopedThreadRef }
  /** `reason` is null when the user's own navigation or a closed window ended the attempt. */
  | { readonly kind: "failed"; readonly reason: string | null };

/** Copies a thread up to a reply into a chat of its own. Works on threads that are not open. */
export function useForkThread() {
  const m = useMessages();
  const fork = useAtomCommand(threadEnvironment.forkFromRun, { reportFailure: false });
  const setGroup = useOrchestrationCommand(threadEnvironment.setGroup, { reportFailure: false });

  return async (
    source: Pick<EnvironmentThreadShell, "environmentId" | "id" | "title" | "group">,
    /** Where to copy up to; the latest finished reply when left out. */
    point: { readonly sourceThreadId?: ThreadId; readonly runId?: RunId } = {},
  ): Promise<ForkResult> => {
    const { environmentId } = source;
    const threadRef = scopeThreadRef(environmentId, newThreadId());
    const result = await fork({
      environmentId,
      input: {
        sourceThreadId: point.sourceThreadId ?? source.id,
        targetThreadId: threadRef.threadId,
        ...(point.runId === undefined ? {} : { runId: point.runId }),
        title: m(msg`${{ title: source.title }} fork`),
      },
    });
    if (result._tag === "Failure") {
      return {
        kind: "failed",
        reason: isAtomCommandInterrupted(result)
          ? null
          : (thrownErrorMessage(squashAtomCommandFailure(result), m) ??
            m(msg("Failed to fork this response."))),
      };
    }
    if (!(await waitForThreadShell(threadRef))) {
      return {
        kind: "failed",
        reason: m(
          msg(
            "The fork was created, but its thread data did not reach this client. Reconnect and try opening it from the sidebar.",
          ),
        ),
      };
    }
    if (source.group == null) {
      // The server puts a chat and its fork in a new group, which here would turn one person's
      // chat into a group conversation. Failing to undo it costs only that tidiness.
      await Promise.all(
        [scopeThreadRef(environmentId, source.id), threadRef].map(async (ref) => {
          const group = readThreadShell(ref)?.group;
          if (group == null) return;
          await setGroup({
            environmentId,
            input: { threadId: ref.threadId, group: null, expectedGroup: group },
          });
        }),
      );
    }
    return { kind: "forked", threadRef };
  };
}
