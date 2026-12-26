import { HttpQuotaResponse } from "@t3tools/contracts";
import { QUOTA_READING_TTL_MS } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Hash from "effect/Hash";
import * as Schema from "effect/Schema";

// Magpie's documented /v1/magpie/quotas format. Never forward arbitrary response fields,
// provider diagnostics, account names, balances or keys to the client.
const percent = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 }));
const windowSchema = Schema.Struct({
  name: Schema.String,
  used: Schema.optional(percent),
  remaining: Schema.optional(percent),
  unlimited: Schema.optional(Schema.Boolean),
  resetsAt: Schema.optional(Schema.NullOr(Schema.String)),
});
const entry = Schema.Struct({
  provider: Schema.Literal("codex"),
  kind: Schema.Literal("subscription"),
  user: Schema.optional(Schema.NullOr(Schema.String)),
  windows: Schema.optional(Schema.NullOr(Schema.Array(Schema.Unknown))),
  readAt: Schema.optional(Schema.NullOr(Schema.String)),
  asOf: Schema.optional(Schema.NullOr(Schema.String)),
  error: Schema.optional(Schema.Unknown),
});
const parse = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ data: Schema.Array(Schema.Unknown) })),
);
const isEntry = Schema.is(entry);
const isWindow = Schema.is(windowSchema);
const KNOWN_WINDOWS = new Map([
  ["5 hours", { kind: "session", label: "Session" }],
  ["7 days", { kind: "weekly", label: "Weekly" }],
] as const);

function timestamp(value: string) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.test(value)
    ? Date.parse(value)
    : Number.NaN;
}

export function magpieSubscriptions(
  { data }: { readonly data: readonly unknown[] },
  checkedAt: string,
): typeof HttpQuotaResponse.Type {
  const now = Date.parse(checkedAt);
  const seen = new Map<string, number>();
  const accounts = data.filter(isEntry).map((row, index) => {
    const observed = timestamp(row.asOf ?? row.readAt ?? checkedAt);
    const anonymous = row.user ? (Hash.string(row.user) >>> 0).toString(36) : "account";
    const occurrence = (seen.get(anonymous) ?? 0) + 1;
    seen.set(anonymous, occurrence);
    const id = `codex-${anonymous}-${occurrence}`;
    const stale =
      !Number.isFinite(observed) ||
      observed > now + 60_000 ||
      now - observed > QUOTA_READING_TTL_MS;
    const windows =
      row.error || stale
        ? []
        : (row.windows ?? []).flatMap((window, i) => {
            if (
              !isWindow(window) ||
              window.unlimited ||
              !window.name.trim() ||
              window.name.length > 80
            )
              return [];
            const usedPercent =
              window.used ?? (window.remaining === undefined ? undefined : 100 - window.remaining);
            if (
              usedPercent === undefined ||
              (window.remaining !== undefined && Math.abs(usedPercent + window.remaining - 100) > 1)
            )
              return [];
            const reset = window.resetsAt == null ? undefined : timestamp(window.resetsAt);
            if (reset !== undefined && (!Number.isFinite(reset) || reset <= now)) return [];
            const name = window.name.trim();
            return [
              {
                id: `window-${i}`,
                ...(KNOWN_WINDOWS.get(name as never) ?? { kind: "other" as const, label: name }),
                usedPercent,
                ...(reset === undefined
                  ? {}
                  : { resetsAt: DateTime.formatIso(DateTime.makeUnsafe(reset)) }),
              },
            ];
          });
    return {
      id,
      label: `Codex · ${index + 1}`,
      ...(Number.isFinite(observed)
        ? { checkedAt: DateTime.formatIso(DateTime.makeUnsafe(observed)) }
        : {}),
      status: stale
        ? ("stale" as const)
        : windows.length
          ? ("available" as const)
          : ("unavailable" as const),
      windows,
    };
  });
  return { version: 1, accounts };
}

export const decodeMagpieQuota = parse;
