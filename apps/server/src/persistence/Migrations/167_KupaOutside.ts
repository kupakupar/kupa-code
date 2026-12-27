import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE auth_pairing_links ADD COLUMN outside_json TEXT`;
  yield* sql`ALTER TABLE auth_sessions ADD COLUMN outside_json TEXT`;
  // Freeze targets before the first dispatch. Do not store prompts or credentials here.
  yield* sql`
    CREATE TABLE kupa_outside_requests (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES auth_sessions(session_id) ON DELETE CASCADE,
      project_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      targets TEXT NOT NULL
    )`;
  yield* sql`CREATE INDEX kupa_outside_session ON kupa_outside_requests(session_id)`;
});
