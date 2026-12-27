import { OrchestratorMcpFailure, type ProjectId, ThreadId } from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export const unavailable = new OrchestratorMcpFailure({
  code: "invalid_request",
  message: "Target not found or unavailable.",
});
export const denied = new OrchestratorMcpFailure({
  code: "capability_denied",
  message: "This connection is not authorized for that action.",
});
const conflict = new OrchestratorMcpFailure({
  code: "invalid_request",
  message:
    "This clientRequestId was used for a different request. Use a new one for a new request.",
});
const snapshot = Schema.fromJsonString(
  Schema.Struct({ groupId: Schema.String, ids: Schema.Array(ThreadId) }),
);
const encode = Schema.encodeSync(snapshot);
const decode = Schema.decodeUnknownEffect(snapshot);
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return item;
    return Object.fromEntries(
      Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
  });

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* Digest.Digest;
  const hash = (value: unknown) =>
    digest.digestHex(Digest.sha256, new TextEncoder().encode(stable(value))).pipe(Effect.orDie);
  const requestId = Effect.fn("OutsideRequests.requestId")(function* (
    sessionId: string,
    key: string,
  ) {
    const hex = yield* hash(["kupa-outside-v1", sessionId, key]);
    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      "8" + hex.slice(13, 16),
      "a" + hex.slice(17, 20),
      hex.slice(20, 32),
    ].join("-");
  });
  const lookup = Effect.fn("OutsideRequests.lookup")(function* (
    sessionId: string,
    projectId: ProjectId,
    id: string,
    kind: string,
  ) {
    const [row] = yield* sql<{
      targets: string;
    }>`SELECT targets FROM kupa_outside_requests WHERE id=${id} AND session_id=${sessionId} AND project_id=${projectId} AND kind=${kind}`;
    if (!row) return yield* unavailable;
    return yield* decode(row.targets);
  });
  // The ledger fixes the audience. The existing command receipts decide which effects actually committed.
  const reserve = Effect.fn("OutsideRequests.reserve")(function* (
    sessionId: string,
    kind: string,
    input: { projectId: ProjectId; clientRequestId: string },
    groupId: string,
    ids: readonly ThreadId[],
  ) {
    const id = yield* requestId(sessionId, input.clientRequestId);
    const fingerprint = yield* hash([kind, input]);
    const [created] =
      yield* sql`INSERT INTO kupa_outside_requests(id,session_id,project_id,kind,fingerprint,targets) VALUES(${id},${sessionId},${input.projectId},${kind},${fingerprint},${encode({ groupId, ids })}) ON CONFLICT(id) DO NOTHING RETURNING id`;
    const [row] = yield* sql<{
      targets: string;
    }>`SELECT targets FROM kupa_outside_requests WHERE id=${id} AND fingerprint=${fingerprint}`;
    if (!row) return yield* conflict;
    const { ids: saved, groupId: savedGroupId } = yield* decode(row.targets);
    return { id, ids: saved, groupId: savedGroupId, repeated: !created };
  });
  const accepted = Effect.fn("OutsideRequests.accepted")(function* (id: string) {
    const [row] =
      yield* sql`SELECT 1 FROM orchestration_command_receipts WHERE command_id=${id} AND status='accepted'`;
    return !!row;
  });
  const attempt = Effect.fn("OutsideRequests.attempt")(function* (messageId: string) {
    const [row] = yield* sql<{
      done: number | null;
      attempts: number;
    }>`SELECT MAX(status='accepted') AS done,COUNT(*) AS attempts FROM orchestration_command_receipts WHERE command_id>=${messageId + "."} AND command_id<${messageId + "/"}`;
    return row?.done ? null : (row?.attempts ?? 0);
  });
  return { requestId, lookup, reserve, accepted, attempt };
});
