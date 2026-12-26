import type {
  EnvironmentId,
  ProviderConsumeResetCreditInput,
  ServerProvider,
  ServerProviderResetCredits,
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshot,
} from "@t3tools/contracts";
import { mSource, msg, plural, part, type Msg } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  collectExternalUsageLinks as collectExternalUsageLinksWith,
  cursorUsageWindowDetails as cursorUsageWindowDetailsBase,
  type LimitPool,
  type LimitPresentations,
  providersWithLimits,
  type ResetCreditChoice,
  resetCountdown,
  unshownFailedHubAccounts,
} from "./usageLimits.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const CURSOR_USAGE_WINDOW_COPY: Readonly<
  Record<string, { readonly label: string | Msg; readonly description: string }>
> = {
  totalPercentUsed: {
    label: msg({ context: "usage limit covering the whole plan" })`Overall`,
    description: msg("All usage on your plan this billing cycle."),
  },
  autoPercentUsed: {
    label: msg("Cursor Models"),
    description: msg("Grok, Composer, and Auto use this allowance."),
  },
  apiPercentUsed: {
    label: msg("Other Models"),
    description: msg("Usage allowance for third-party models such as Claude, GPT, and Gemini."),
  },
};

/** @public */
export function cursorUsageWindowDetails(id: string, pool: LimitPool, resolve: M = mSource) {
  const details = cursorUsageWindowDetailsBase(id, pool);
  const copy = CURSOR_USAGE_WINDOW_COPY[id];
  if (!details || !copy) return details;
  return {
    ...details,
    label: details.label === null ? null : resolve(copy.label),
    description: details.description === undefined ? undefined : resolve(copy.description),
  };
}

const WINDOW_KIND_COPY = {
  session: msg({ context: "usage limit window lasting a few hours" })`Session`,
  weekly: msg({ context: "usage limit window lasting a week" })`Weekly`,
  monthly: msg({ context: "usage limit window lasting a month" })`Monthly`,
};
const WINDOW_LABEL = /^(?:(.+?)(?: · | ))?(session|weekly|monthly)$/i;

/**
 * Providers name their windows in English, some after the models they cover ("Claude and GPT
 * weekly"). Names this does not know are product names and stay as they are.
 * @public
 */
export function usageWindowLabel(label: string, resolve: M = mSource): string {
  const [, family, kind] = WINDOW_LABEL.exec(label.trim()) ?? [];
  if (kind === undefined) return label;
  const kindLabel = resolve(WINDOW_KIND_COPY[kind.toLowerCase() as keyof typeof WINDOW_KIND_COPY]);
  if (family === undefined) return kindLabel;
  const familyLabel =
    family.toLowerCase() === "claude and gpt" ? resolve(msg("Claude and GPT")) : family;
  return `${familyLabel} · ${kindLabel}`;
}

export interface UnlimitedProvider {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly instanceId: ServerProvider["instanceId"];
  readonly driver: ServerProvider["driver"];
  readonly name: string;
  /** Where its requests go instead, when that is known. */
  readonly endpoint: string | undefined;
  readonly reason: string;
}

/** Says that the limits shown are not a measure of what the agent sends. */
export const separateSubscriptionNote = (resolve: M = mSource) =>
  resolve(
    msg("Limits of the signed-in subscription. This agent sends its requests somewhere else."),
  );

function unspentReason(signedIn: boolean, endpoint: string | undefined, resolve: M): string {
  if (signedIn) {
    return endpoint
      ? resolve(
          msg`Requests go to ${{ endpoint }}. The subscription limits on this page are read from the signed-in account and are not worked out from those requests.`,
        )
      : separateSubscriptionNote(resolve);
  }
  return endpoint
    ? resolve(
        msg`Requests go to ${{ endpoint }}, not to a subscription plan, so there are no plan limits to read.`,
      )
    : resolve(msg("This account has no subscription limits."));
}

/**
 * Enabled agents whose requests spend no subscription limits, and why. Without this an agent whose
 * requests go to a custom endpoint would be missing from the page with no explanation.
 * @public
 */
export function collectUnlimitedProviders(
  presentations: LimitPresentations,
  resolve: M = mSource,
): readonly UnlimitedProvider[] {
  return [...presentations].flatMap(([environmentId, { entry, serverConfig }]) =>
    providersWithLimits(serverConfig?.providers ?? []).flatMap((provider): UnlimitedProvider[] => {
      const limits = provider.usageLimits;
      const subscription = limits?.subscription;
      if (!subscription) {
        if (limits?.unavailable?.reason !== "unsupported") return [];
        if (limits.unavailable.message || limits.externalUsage) return [];
      }
      const name = provider.displayName?.trim() || String(provider.driver);
      const { endpoint } = provider.auth;
      return [
        {
          key: `${environmentId}:${provider.instanceId}`,
          environmentId,
          instanceId: provider.instanceId,
          driver: provider.driver,
          name: presentations.size > 1 ? `${entry.target.label} · ${name}` : name,
          endpoint,
          reason: unspentReason(subscription !== undefined, endpoint, resolve),
        },
      ];
    }),
  );
}

/** @public */
export function collectExternalUsageLinks(presentations: LimitPresentations, resolve: M = mSource) {
  return collectExternalUsageLinksWith(presentations, (provider, environment) =>
    resolve(msg`${{ provider }} on ${{ environment }}`),
  );
}

/** @public */
export function limitsNotice(
  limits: ServerProviderUsageLimits,
  resolve: M = mSource,
): string | null {
  if (limits.needsUsageAccess) {
    return resolve(msg("Allow usage access to show this agent's limits."));
  }
  if (limits.unavailable?.reason === "unsupported") {
    return limits.unavailable.message ?? resolve(msg("This account has no subscription limits."));
  }
  if (limits.unavailable?.reason === "probeFailed") {
    const { message } = limits.unavailable;
    return message ? readErrorText(message, resolve) : resolve(msg("Could not read limits."));
  }
  return limits.windows.length === 0 ? resolve(msg("No limits reported.")) : null;
}

const READ_ERRORS = [
  msg("Codex could not be started to read usage."),
  msg("Codex exited before it could report usage."),
  msg("Codex did not answer the usage request."),
  msg("Could not read the HTTP quota source."),
  msg("Could not read the subscription limits from Magpie."),
  msg("Magpie reports no Codex subscription limits."),
  msg("Magpie on this machine needs no key. Remove it from the source."),
];

/** Servers report why a read failed in English. Reasons this does not know stay as they are. */
function readErrorText(error: string, resolve: M): string {
  const code = /^Codex could not read usage \((.+)\)\.$/.exec(error)?.[1];
  if (code) return resolve(msg`Codex could not read usage (${{ code }}).`);
  const known = READ_ERRORS.find((message) => mSource(message) === error);
  return known ? resolve(known) : error;
}

/** A usage report names its source in front of the reason, as "source: reason". */
export function limitsReportNotice(notice: string, resolve: M = mSource): string {
  const reasonAt = notice.lastIndexOf(": ") + 2;
  return notice.slice(0, reasonAt) + readErrorText(notice.slice(reasonAt), resolve);
}

/** @public */
export function collectLimitNotices(
  presentations: LimitPresentations,
  resolve: M = mSource,
): readonly string[] {
  const label = (environmentLabel: string, subject: string) =>
    presentations.size > 1 ? `${environmentLabel} · ${subject}` : subject;
  const notices = new Set<string>();
  // A failed hub read needs no notice when another report already shows the account's row.
  const failedAccounts = unshownFailedHubAccounts(presentations);
  for (const presentation of presentations.values()) {
    const environmentLabel = presentation.entry.target.label;
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      const limits = provider.usageLimits;
      // A bare unsupported means the account has no limits; an external usage link shows its message.
      if (
        limits?.unavailable?.reason === "unsupported" &&
        (!limits.unavailable.message || limits.externalUsage)
      ) {
        continue;
      }
      const notice = limits ? limitsNotice(limits, resolve) : null;
      const name = provider.displayName?.trim() || String(provider.driver);
      if (notice) notices.add(`${label(environmentLabel, name)}: ${notice}`);
    }
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      if (source.error) {
        notices.add(
          `${label(environmentLabel, source.label)}: ${readErrorText(source.error, resolve)}`,
        );
      } else if (source.accounts.length === 0 && source.unreadProviders?.length) {
        notices.add(
          resolve(
            msg`${{ source: label(environmentLabel, source.label) }}: No Codex, Claude, or Grok accounts. Skipped ${{ providers: source.unreadProviders.join(", ") }}.`,
          ),
        );
      } else if (
        (source.kind === "http" ? (source.quotaAccounts?.length ?? 0) : source.accounts.length) ===
        0
      ) {
        notices.add(
          resolve(msg`${{ source: label(environmentLabel, source.label) }}: No accounts reported.`),
        );
      }
      for (const account of source.accounts) {
        const name = failedAccounts.get(account);
        if (name === undefined) continue;
        const notice = limitsNotice(account.usageLimits, resolve);
        notices.add(`${label(environmentLabel, source.label)} · ${name}: ${notice}`);
      }
    }
  }
  return [...notices];
}

/** @public */
export function formatDuration(ms: number, resolve: M = mSource): string {
  const remaining = Math.max(0, ms);
  const days = Math.floor(remaining / DAY);
  const hours = Math.floor((remaining % DAY) / HOUR);
  const minutes = Math.floor((remaining % HOUR) / MINUTE);
  if (days > 0) return resolve(msg`${{ days }}d ${{ hours }}h`);
  if (hours > 0) return resolve(msg`${{ hours }}h ${{ minutes }}m`);
  // Time still left under a minute counts as a minute, so a countdown never reads "0m" early.
  return resolve(msg`${{ minutes: remaining > 0 ? Math.max(1, minutes) : 0 }}m`);
}

/** @public */
export function resetCreditChoices(
  credits: ServerProviderResetCredits,
  input: ProviderConsumeResetCreditInput,
  now: number,
  compact = false,
  resolve: M = mSource,
): ReadonlyArray<ResetCreditChoice> {
  const expiresIn = (at: string | undefined) =>
    at ? formatDuration(Date.parse(at) - now, resolve) : null;
  if (credits.options && "instanceId" in input) {
    return credits.options.map((option) => {
      const expires = expiresIn(option.expiresAt);
      const values = { label: option.label, count: option.availableCount };
      return {
        key: option.creditId,
        summary: expires
          ? resolve(
              msg`${{ label: values.label }} · ${{ count: values.count }} left · expires in ${{ expires }}`,
            )
          : resolve(msg`${{ label: values.label }} · ${{ count: values.count }} left`),
        actionLabel: resolve(msg({ context: "button that redeems a reset credit" })`Use`),
        confirmDescription: resolve(
          msg`${{ label: option.label }}: ${{ description: option.description }} This cannot be undone.`,
        ),
        availableCount: option.availableCount,
        input: { ...input, creditId: option.creditId },
      };
    });
  }
  const count = credits.availableCount;
  const expires = expiresIn(credits.nextExpiresAt);
  return [
    {
      key: "next",
      summary:
        count === 0
          ? resolve(msg("No reset credits banked"))
          : compact
            ? expires
              ? resolve(msg`${{ count }} banked · expires in ${{ expires }}`)
              : resolve(msg`${{ count }} banked`)
            : expires
              ? resolve(
                  msg`${plural(
                    { count },
                    {
                      one: part`${{ count }} reset credit banked · next expires in ${{ expires }}`,
                      other: part`${{ count }} reset credits banked · next expires in ${{ expires }}`,
                    },
                  )}`,
                )
              : resolve(
                  msg`${plural(
                    { count },
                    {
                      one: part`${{ count }} reset credit banked`,
                      other: part`${{ count }} reset credits banked`,
                    },
                  )}`,
                ),
      actionLabel: resolve(msg("Use reset")),
      confirmDescription: resolve(
        msg(
          "This redeems one credit on your account and clears the current rate-limit windows. It cannot be undone.",
        ),
      ),
      availableCount: count,
      input,
    },
  ];
}

/**
 * `full` reads "resets in 2h 5m", `in` reads "in 2h 5m", `refill` reads "↻ 2h 5m".
 * @public
 */
/** Why a quota source has nothing to show for an account. Null when it says what is left. */
export function quotaNotice(
  account: NonNullable<UsageLimitSourceSnapshot["quotaAccounts"]>[number],
  resolve: M = mSource,
): string | null {
  if (account.status === "stale") {
    return resolve(msg("Out of date. What is left is unknown until the source reads it again."));
  }
  return account.windows.length === 0
    ? resolve(msg("The source could not say what is left."))
    : null;
}

export function formatResetsIn(
  window: ServerProviderUsageWindow,
  now: number,
  resolve: M = mSource,
  style: "full" | "in" | "refill" = "full",
): string | null {
  const countdown = resetCountdown(window, now);
  if (countdown === null) return null;
  if (countdown.kind === "now") return resolve(msg("resets now"));
  if (countdown.kind === "momentarily") return resolve(msg("Resets momentarily"));
  const duration = formatDuration(countdown.ms, resolve);
  if (style === "in") {
    return resolve(msg({ context: "time until a usage window resets" })`in ${{ duration }}`);
  }
  if (style === "refill") return resolve(msg`↻ ${{ duration }}`);
  return resolve(msg`resets in ${{ duration }}`);
}
