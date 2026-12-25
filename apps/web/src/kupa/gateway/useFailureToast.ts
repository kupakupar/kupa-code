import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";

export type CommandFailure = Extract<AtomCommandResult<unknown, unknown>, { _tag: "Failure" }>;

/** Says what did not work and why. A command the user moved away from stays quiet. */
export function useFailureToast() {
  const gt = useGT();
  const m = useMessages();
  return (title: string, failure: CommandFailure) => {
    if (isAtomCommandInterrupted(failure)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description:
          thrownErrorMessage(squashAtomCommandFailure(failure), m) ??
          gt`Check the connection and try again.`,
      }),
    );
  };
}
