import type { ServerProvider } from "@t3tools/contracts";

import { getOnboardingProviderState } from "~/onboarding/providerReadiness.logic";
import type { AgentTrouble, GroupMemberStatus } from "./types";

/**
 * What keeps an agent from working, as its server last checked. An agent not checked yet, or one
 * that only has a warning such as a sign-in nobody could verify, is not in trouble.
 */
export function agentTrouble(
  provider: ServerProvider | undefined,
): Exclude<AgentTrouble, "turned-off"> | null {
  switch (getOnboardingProviderState(provider)) {
    case "install":
      return "not-installed";
    case "signIn":
      return "signed-out";
    case "attention":
      return provider?.status === "error" ? "unavailable" : null;
    default:
      return null;
  }
}

const TROUBLES: ReadonlySet<GroupMemberStatus> = new Set<AgentTrouble>([
  "turned-off",
  "not-installed",
  "signed-out",
  "unavailable",
]);

export const isAgentTrouble = (status: GroupMemberStatus): status is AgentTrouble =>
  TROUBLES.has(status);
