import {
  KupaRequirementError,
  type KupaRequirement,
  type KupaRequirementDelivery,
  type KupaRequirementsScope,
  type UpdateKupaRequirementInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { isActiveGroupMember } from "../orchestration-v2/threadGroups.ts";
import { batchId } from "./UserGroupDelivery.ts";

export class KupaRequirements extends Context.Service<
  KupaRequirements,
  {
    readonly outsideDelivery: (
      scope: KupaRequirementsScope,
      id: string,
    ) => Effect.Effect<readonly KupaRequirementDelivery[], KupaRequirementError>;
    readonly list: (
      scope: KupaRequirementsScope,
    ) => Effect.Effect<readonly KupaRequirement[], KupaRequirementError>;
    readonly update: (
      input: UpdateKupaRequirementInput,
    ) => Effect.Effect<void, KupaRequirementError>;
  }
>()("t3/collaboration/KupaRequirements") {}

const maxTracked = 128;
const decodePaths = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const isRequirementError = Schema.is(KupaRequirementError);
const storageError = (cause: unknown) =>
  isRequirementError(cause) ? cause : new KupaRequirementError({ reason: "storage" });

type RequirementRow = Omit<KupaRequirement, "deliveries">;
type DeliveryRow = Omit<KupaRequirementDelivery, "held" | "files"> & {
  readonly id: string;
  readonly held: number | null;
  readonly paths: string;
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const random = yield* SecureRandom.SecureRandom;

  // Store only the explicit tracking decision. Runs, queue holds and checkpoint paths
  // are read from the same snapshot as group membership, including after a restart.
  const deliveries = Effect.fn("KupaRequirements.deliveries")(function* (
    scope: KupaRequirementsScope,
    id?: string,
    outside = false,
  ) {
    const source =
      id === undefined
        ? sql`SELECT batch_id FROM kupa_requirements WHERE project_id = ${scope.projectId} AND group_id = ${scope.groupId}`
        : sql`SELECT ${id} AS batch_id`;
    // Keep SQLite's loop order batch → message ID range → thread. Joining threads
    // first scans their entire user history once per tracked batch.
    // CROSS JOIN keeps the current run first. Unary + drops its TEXT affinity so
    // SQLite seeks the continuation index by source ID as well as thread.
    const rows = yield* sql<DeliveryRow>`
      WITH RECURSIVE chain(id, messageId, threadId, cwd, run_id, ordinal, status, held, checkpointId) AS (
        SELECT q.batch_id, m.message_id, m.thread_id,
          coalesce(json_extract(t.payload_json, '$.worktreePath'), p.workspace_root),
          r.run_id, r.ordinal, r.status, json_extract(r.payload_json, '$.queueHeld'),
          json_extract(r.payload_json, '$.checkpointId')
        FROM (${source}) q
        CROSS JOIN orchestration_v2_projection_messages m
        CROSS JOIN orchestration_v2_projection_threads t ON t.thread_id = m.thread_id
        LEFT JOIN projection_projects p ON p.project_id = t.project_id
        LEFT JOIN orchestration_v2_projection_runs r ON r.thread_id = m.thread_id AND r.run_id = m.run_id
        WHERE m.message_id >= 'gm_' || q.batch_id || '.' AND m.message_id < 'gm_' || q.batch_id || '/'
          AND t.project_id = ${scope.projectId} AND p.deleted_at IS NULL
          AND t.deleted_at IS NULL AND t.archived_at IS NULL
          AND m.role = 'user' AND json_extract(m.payload_json, '$.createdBy') = ${outside ? "agent" : "user"}
          ${outside ? sql`AND json_extract(m.payload_json, '$.outsideSender.name') IS NOT NULL` : sql``}
          AND json_extract(m.payload_json, '$.groupId') = ${scope.groupId}
          AND (
            ${outside ? 1 : 0} OR m.run_id IS NULL
            OR r.status NOT IN ('cancelled', 'rolled_back')
            -- Cut short after it started, not taken back before anyone read it.
            OR (r.status = 'cancelled' AND json_extract(r.payload_json, '$.startedAt') IS NOT NULL)
          )
        UNION ALL
        SELECT chain.id, chain.messageId, chain.threadId, chain.cwd, n.run_id, n.ordinal, n.status,
          json_extract(n.payload_json, '$.queueHeld'), json_extract(n.payload_json, '$.checkpointId')
        FROM chain
        CROSS JOIN orchestration_v2_projection_runs n INDEXED BY kupa_run_continuation_idx
        WHERE chain.status IN ('cancelled', 'interrupted', 'failed', 'completed', 'waiting')
          AND n.thread_id = chain.threadId AND n.ordinal > chain.ordinal
          AND json_valid(n.payload_json) AND coalesce(
            json_extract(n.payload_json, '$.restartContinuationOfRunId'),
            json_extract(n.payload_json, '$.usageLimitContinuationOfRunId'),
            json_extract(n.payload_json, '$.manualContinuationOfRunId')
          ) = +chain.run_id
          AND (n.status <> 'cancelled' OR json_extract(n.payload_json, '$.startedAt') IS NOT NULL)
      ), latest AS (
        SELECT id, messageId, threadId, run_id, status, held, max(ordinal)
        FROM chain GROUP BY messageId, threadId
      ), paths AS (
        SELECT a.messageId, a.threadId, json_extract(f.value, '$.path') AS path,
          max(a.ordinal) AS lastChange
        FROM chain a
        CROSS JOIN orchestration_v2_projection_checkpoints c ON c.checkpoint_id = a.checkpointId
          AND c.thread_id = a.threadId AND c.run_id = a.run_id AND c.status = 'ready'
        CROSS JOIN orchestration_v2_projection_checkpoint_scopes s ON s.scope_id = c.scope_id
          AND s.thread_id = a.threadId AND json_extract(s.payload_json, '$.cwd') = a.cwd
        CROSS JOIN json_each(c.payload_json, '$.files') f
        WHERE a.checkpointId IS NOT NULL AND length(json_extract(f.value, '$.path')) BETWEEN 1 AND 512
          AND json_extract(f.value, '$.path') NOT GLOB '[a-zA-Z]:*' AND substr(json_extract(f.value, '$.path'), 1, 1) NOT IN ('/', char(92))
          AND instr('/' || replace(json_extract(f.value, '$.path'), char(92), '/') || '/', '/../') = 0
          AND instr(json_extract(f.value, '$.path'), char(0)) = 0 AND json_extract(f.value, '$.path') NOT GLOB ('*[' || char(1) || '-' || char(31) || char(127) || '-' || char(159) || ']*')
        GROUP BY a.messageId, a.threadId, json_extract(f.value, '$.path')
      ), ranked AS (
        SELECT *, row_number() OVER (PARTITION BY messageId, threadId ORDER BY lastChange DESC, path) AS pos
        FROM paths
      ), files AS (
        SELECT messageId, threadId, count(*) AS fileCount,
          json_group_array(path ORDER BY pos) FILTER (WHERE pos <= 16) AS paths
        FROM ranked GROUP BY messageId, threadId
      )
      SELECT l.id, l.messageId, l.threadId, l.run_id AS runId, l.status, l.held,
        coalesce(files.fileCount, 0) AS fileCount, coalesce(files.paths, '[]') AS paths
      FROM latest l LEFT JOIN files USING(messageId, threadId)
      WHERE ${outside ? 1 : 0} OR l.status IS NULL OR l.status <> 'rolled_back'
      ORDER BY l.messageId
    `;
    const visible = new Map<KupaRequirementDelivery["threadId"], boolean>();
    const grouped = new Map<string, KupaRequirementDelivery[]>();
    for (const row of rows) {
      if (batchId(row.messageId) !== row.id) continue;
      if (!visible.has(row.threadId)) {
        const thread = yield* store.findThread(row.threadId);
        visible.set(
          row.threadId,
          !!thread && isActiveGroupMember(thread, scope.projectId, scope.groupId),
        );
      }
      if (!visible.get(row.threadId)) continue;
      const copies = grouped.get(row.id) ?? [];
      copies.push({
        threadId: row.threadId,
        messageId: row.messageId,
        runId: row.runId,
        status: row.status,
        held: row.status === "queued" && row.held === 1,
        fileCount: row.fileCount,
        files: (yield* decodePaths(row.paths)).filter(
          (path) => !/^(?:[A-Za-z]:|[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)|\p{Cc}/u.test(path),
        ),
      });
      grouped.set(row.id, copies);
    }
    return grouped;
  });

  const list = Effect.fn("KupaRequirements.list")(
    function* (scope: KupaRequirementsScope) {
      const rows = yield* sql<RequirementRow>`
      SELECT batch_id AS id, title, status, revision, created_at AS createdAt, updated_at AS updatedAt
      FROM kupa_requirements WHERE project_id = ${scope.projectId} AND group_id = ${scope.groupId}
      ORDER BY updated_at DESC, batch_id
    `;
      if (!rows.length) return [];
      const byId = yield* deliveries(scope);
      return rows.flatMap((row) => {
        const copies = byId.get(row.id);
        return copies ? [{ ...row, deliveries: copies }] : [];
      });
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );

  const update = Effect.fn("KupaRequirements.update")(
    function* (input: UpdateKupaRequirementInput) {
      const { projectId, groupId, id, status, title, expectedRevision } = input;
      const key = sql`project_id = ${projectId} AND group_id = ${groupId} AND batch_id = ${id}`;
      // A member can disappear between opening the menu and stopping tracking.
      // An exact revision can remove only this marker, without disclosing any hidden data.
      if (status === "removed" && expectedRevision !== null) {
        const removed = yield* sql`
          DELETE FROM kupa_requirements WHERE ${key} AND revision = ${expectedRevision}
          RETURNING batch_id`;
        if (removed.length) return;
      }
      if (!(yield* deliveries(input, id)).has(id)) {
        return yield* new KupaRequirementError({ reason: "sourceUnavailable" });
      }
      const [current] = yield* sql<Pick<RequirementRow, "status" | "title" | "revision">>`
      SELECT status, title, revision FROM kupa_requirements WHERE ${key}
    `;
      if (current?.status === status && current.title === title) return;
      if (!current && status === "removed") return;
      if (
        status === "removed" ||
        (current?.revision ?? null) !== expectedRevision ||
        (!current && status !== "open")
      ) {
        return yield* new KupaRequirementError({ reason: "conflict" });
      }
      const revision = yield* random.uuidV4();
      const now = DateTime.formatIso(yield* DateTime.now);
      if (current) {
        yield* sql`UPDATE kupa_requirements SET title = ${title}, status = ${status},
        revision = ${revision}, updated_at = ${now} WHERE ${key}`;
        return;
      }
      const [count] = yield* sql<{ readonly total: number }>`
      SELECT count(*) AS total FROM kupa_requirements
      WHERE project_id = ${projectId} AND group_id = ${groupId}`;
      // Archive and rejoin keep the user's decision. Only visible batches consume
      // admission slots, even if a restore temporarily brings back more than the limit.
      if (count && count.total >= maxTracked && (yield* deliveries(input)).size >= maxTracked) {
        return yield* new KupaRequirementError({ reason: "limit" });
      }
      yield* sql`INSERT INTO kupa_requirements
      (project_id, group_id, batch_id, title, status, revision, created_at, updated_at)
      VALUES (${projectId}, ${groupId}, ${id}, ${title}, ${status}, ${revision}, ${now}, ${now})`;
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );

  const outsideDelivery = Effect.fn("KupaRequirements.outsideDelivery")(
    function* (scope: KupaRequirementsScope, id: string) {
      return (yield* deliveries(scope, id, true)).get(id) ?? [];
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  return KupaRequirements.of({ list, update, outsideDelivery });
});

export const layer = Layer.effect(KupaRequirements, make);
