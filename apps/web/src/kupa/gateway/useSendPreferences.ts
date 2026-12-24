import { composerRequiresModifier } from "@t3tools/client-runtime/composer-shortcut-context";

import { useClientSettings } from "~/hooks/useSettings";
import type { WhileWorking } from "../model/types";

/** How the user chose to send in Settings, which groups follow like every other chat. */
export function useSendPreferences(text: string): {
  readonly whileWorking: WhileWorking;
  /** Enter alone starts a new line in this text. */
  readonly enterBreaksLine: boolean;
} {
  const whileWorking = useClientSettings((settings) => settings.followUpBehavior);
  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);
  return { whileWorking, enterBreaksLine: composerRequiresModifier(sendShortcut, text) };
}
