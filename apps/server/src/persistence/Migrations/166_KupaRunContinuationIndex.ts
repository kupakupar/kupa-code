import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Match the source precedence used by Orchestrator. Ordinary runs have no index entry.
  yield* sql`
    CREATE INDEX kupa_run_continuation_idx ON orchestration_v2_projection_runs(
      thread_id,
      coalesce(
        json_extract(payload_json, '$.restartContinuationOfRunId'),
        json_extract(payload_json, '$.usageLimitContinuationOfRunId'),
        json_extract(payload_json, '$.manualContinuationOfRunId')
      ),
      ordinal
    )
    WHERE json_valid(payload_json) AND coalesce(
      json_extract(payload_json, '$.restartContinuationOfRunId'),
      json_extract(payload_json, '$.usageLimitContinuationOfRunId'),
      json_extract(payload_json, '$.manualContinuationOfRunId')
    ) IS NOT NULL
  `;
});
