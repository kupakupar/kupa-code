/**
 * One-use pairing codes minted on an environment with the user's own session there: a code
 * for linking, so a link card can be answered without fetching a code by hand, and a code
 * that approves one app's sign-in at a set level. Each carries exactly what an agent
 * sign-in with the chosen access needs.
 */
import {
  type AuthCreatePairingCredentialInput,
  type AuthMcpClientAccess,
  type AuthPairingCredentialResult,
  type KupaOutsideGrant,
  parseKupaOutsideCode,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import type { Atom } from "effect/reactivity";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import type { PreparedConnection } from "../connection/model.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import { executeAuthenticatedEnvironmentHttpRequest } from "./environmentHttpAuth.ts";
import { createEnvironmentCommand } from "./runtime.ts";

const MINT_TIMEOUT_MS = 8_000;
const PEER_PAIRING_CODE_LABEL = "Kupa Code link";
const MCP_APPROVAL_CODE_LABEL = "App sign-in";

/** Minting failed; the user can still paste a code from the other environment. */
export class PeerPairingCodeError extends Schema.TaggedError<PeerPairingCodeError>()(
  "PeerPairingCodeError",
  {
    reason: Schema.Literals(["not_allowed", "unavailable"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return this.reason === "not_allowed"
      ? "Your session there cannot create pairing codes. Paste a code from there instead."
      : "Could not get a pairing code from there. Paste a code from there instead.";
  }
}

const mintPairingCredential = Effect.fn("clientRuntime.state.mintPairingCredential")(function* (
  prepared: PreparedConnection,
  payload: AuthCreatePairingCredentialInput,
): Effect.fn.Return<AuthPairingCredentialResult, PeerPairingCodeError, HttpClient.HttpClient> {
  const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
  const remoteAuthorization = yield* Effect.serviceOption(
    RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
  );
  const minted = yield* executeAuthenticatedEnvironmentHttpRequest({
    prepared,
    signer,
    remoteAuthorization,
    group: "auth",
    method: "POST",
    url: (urls) => urls.pairingCredential(),
    timeoutMs: MINT_TIMEOUT_MS,
    request: ({ client, headers }) => client.pairingCredential({ headers, payload }),
  }).pipe(
    Effect.mapError(
      (cause) =>
        new PeerPairingCodeError({
          reason:
            cause._tag === "EnvironmentScopeRequiredError" ||
            cause._tag === "EnvironmentOperationForbiddenError"
              ? "not_allowed"
              : "unavailable",
          cause,
        }),
    ),
  );
  return minted;
});

// Untraced: mintPairingCredential owns the span.
const mintOnEnvironment = Effect.fnUntraced(function* (payload: AuthCreatePairingCredentialInput) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  const prepared = yield* SubscriptionRef.get(supervisor.prepared);
  if (Option.isNone(prepared)) {
    return yield* new PeerPairingCodeError({
      reason: "unavailable",
      cause: "The environment is not connected.",
    });
  }
  if (
    payload.purpose === "peer-link" &&
    prepared.value.descriptor?.capabilities.peerLinkPairingCodes !== true
  ) {
    return yield* new PeerPairingCodeError({
      reason: "unavailable",
      cause: "The environment does not support peer-link pairing codes.",
    });
  }
  if (
    "grant" in payload &&
    payload.grant !== undefined &&
    prepared.value.descriptor?.capabilities.outsideProjectGrants !== true
  ) {
    return yield* new PeerPairingCodeError({
      reason: "unavailable",
      cause: "The environment does not support project-limited app codes.",
    });
  }
  return yield* mintPairingCredential(prepared.value, payload);
});

/**
 * Mints a code on the environment it runs in. Each run mints its own: a code
 * is one-use, so two overlapping answers must never share one.
 */
export function createPeerPairingCodeCommand<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | HttpClient.HttpClient | R, E>,
) {
  return createEnvironmentCommand(runtime, {
    label: "environment-data:peer-pairing-code:mint",
    execute: (access: AuthMcpClientAccess) =>
      mintOnEnvironment({
        label: PEER_PAIRING_CODE_LABEL,
        access,
        purpose: "peer-link",
      }).pipe(
        Effect.filterOrFail(
          (minted) => minted.purpose === "peer-link" && minted.access === access,
          () =>
            new PeerPairingCodeError({
              reason: "unavailable",
              cause: "The environment did not issue a peer-link code.",
            }),
        ),
        Effect.map((minted) => minted.credential),
      ),
  });
}

/**
 * Mints a hidden code that approves one app's sign-in at `access`, and only that. Servers
 * without `mcpApprovalCodes` ignore the level, so check the capability first.
 */
export function createMcpApprovalCodeCommand<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | HttpClient.HttpClient | R, E>,
) {
  return createEnvironmentCommand(runtime, {
    label: "environment-data:mcp-approval-code:mint",
    execute: (access: AuthMcpClientAccess) =>
      mintOnEnvironment({ label: MCP_APPROVAL_CODE_LABEL, access }),
  });
}

function sameOutsideGrant(actual: KupaOutsideGrant, expected: KupaOutsideGrant): boolean {
  if (
    actual.projectIds.length !== expected.projectIds.length ||
    actual.actions.length !== expected.actions.length
  ) {
    return false;
  }
  const actualProjects = new Set(actual.projectIds);
  const actualActions = new Set(actual.actions);
  return (
    expected.projectIds.every((id) => actualProjects.has(id)) &&
    expected.actions.every((action) => actualActions.has(action))
  );
}

export interface OutsideAppCodeRequest {
  readonly label: string;
  readonly access: AuthMcpClientAccess;
  readonly grant: KupaOutsideGrant;
}

/**
 * Mints a `GROUP-…` code limited to chosen projects and actions. Fails if the server omits or
 * alters `grant`, so an unscoped whole-environment code is never handed back to the caller.
 */
export function createOutsideAppApprovalCodeCommand<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | HttpClient.HttpClient | R, E>,
) {
  return createEnvironmentCommand(runtime, {
    label: "environment-data:outside-app-code:mint",
    execute: ({ label, access, grant }: OutsideAppCodeRequest) => {
      const readOnlyMismatch = (grant.actions.length === 0) !== (access === "read-only");
      if (readOnlyMismatch) {
        return Effect.fail(
          new PeerPairingCodeError({
            reason: "unavailable",
            cause: "Read-only access must match an empty action list.",
          }),
        );
      }
      return mintOnEnvironment({ label, access, grant }).pipe(
        Effect.filterOrFail(
          (minted) =>
            minted.grant !== undefined &&
            parseKupaOutsideCode(minted.credential) !== undefined &&
            minted.access === access &&
            sameOutsideGrant(minted.grant, grant),
          () =>
            new PeerPairingCodeError({
              reason: "unavailable",
              cause: "The environment did not return a project-limited code.",
            }),
        ),
      );
    },
  });
}
