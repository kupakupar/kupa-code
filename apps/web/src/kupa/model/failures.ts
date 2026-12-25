import {
  type OrchestrationV2ProviderFailureClass,
  SESSION_OPEN_UNSENT_CODE,
} from "@t3tools/contracts";

/** What went wrong, as far as the user can act on it. */
export type FailureKind =
  /** The session never opened and the agent did not see the message. */
  "unsent" | "start" | "sign-in" | "limit" | "connection" | "permission" | "unanswered" | "other";

const BY_MESSAGE: ReadonlyArray<readonly [RegExp, FailureKind]> = [
  [
    /\b(401|unauthori[sz]ed|not (?:logged|signed) in|please (?:log|sign) in|login required)\b/i,
    "sign-in",
  ],
  [/\b(429|rate.?limit|usage limit|quota|overloaded|529)\b/i, "limit"],
  [/failed to open .*session|failed to (?:start|spawn|launch)|\bENOENT\b/i, "start"],
  [/\b(ECONN\w+|ETIMEDOUT|ENOTFOUND|network|socket|fetch failed|disconnected)\b/i, "connection"],
  [/timed? ?out|did not (?:answer|respond)/i, "unanswered"],
];

const BY_CLASS: Partial<Record<OrchestrationV2ProviderFailureClass, FailureKind>> = {
  usage_limit: "limit",
  transport_error: "connection",
  permission_error: "permission",
};

/** Agents report failures in English and with internal ids, so the reason is read from both. */
export function failureKind(
  message: string,
  failureClass?: OrchestrationV2ProviderFailureClass | null,
  code?: string | null,
): FailureKind {
  if (code === SESSION_OPEN_UNSENT_CODE) return "unsent";
  const known = failureClass == null ? undefined : BY_CLASS[failureClass];
  return known ?? BY_MESSAGE.find(([pattern]) => pattern.test(message))?.[1] ?? "other";
}
