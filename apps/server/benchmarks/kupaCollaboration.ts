#!/usr/bin/env node
// Local storage probe. No model, desktop, HTTP server or real project is opened.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EventId,
  MessageId,
  ProviderDriverKind,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ConversationMessage,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Command, Flag } from "effect/cli";
import { permitsDelivery } from "../src/collaboration/UserGroupDelivery.ts";
import * as ProjectStore from "../src/orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../src/orchestration-v2/ProjectionStore.ts";
import * as ThreadSearch from "../src/orchestration-v2/ThreadSearch.ts";
import * as Sqlite from "../src/persistence/Sqlite.ts";
import { makeSqlStatementCounter } from "./SqlStatementCounter.integration.ts";
import { fleetProjectCreated, threadCreated } from "./TransferBudgetV2Fixture.integration.ts";

const members = ["codex", "claudeAgent", "antigravity"].map((name, index) => ({
  driver: ProviderDriverKind.make(name),
  threadId: ThreadId.make(`kupa-bench-${name}`),
  index,
}));
const scope = { projectId: fleetProjectCreated.payload.projectId, groupId: "kupa-bench" };
const pageSize = 32;
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const batch = (n: number) => `bead0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const round = (value: number) => Math.round(value * 100) / 100;
const mib = (bytes: number) => round(bytes / (1024 * 1024));

type Sample = { ms: number; statements: number };
function summarize(values: Sample[]) {
  const sorted = values.map((v) => v.ms).sort((a, b) => a - b);
  const percentile = (q: number) => round(sorted[Math.ceil(q * sorted.length) - 1]!);
  return {
    n: sorted.length,
    medianMs: percentile(0.5),
    maxMs: percentile(1),
    maxSqliteSpans: Math.max(...values.map((v) => v.statements)),
    ...(sorted.length >= 20 ? { p95Ms: percentile(0.95) } : {}),
  };
}

function message(member: (typeof members)[number], n: number): OrchestrationV2ConversationMessage {
  const user = n % 2 === 0;
  const time = DateTime.makeUnsafe(Date.UTC(2026, 5, 1, 0, 0, n));
  return {
    id: MessageId.make(user ? `gm_${batch(n)}.${member.index}` : `answer-${n}-${member.index}`),
    threadId: member.threadId,
    groupId: scope.groupId,
    nodeId: null,
    runId: null,
    role: user ? "user" : "assistant",
    createdBy: user ? "user" : "agent",
    creationSource: user ? "web" : "provider",
    text: `${n === 2 ? "查找标记 kupaneedle" : "对照"} ${n} ${"Kupa 代码与记录 ".repeat(10)}`,
    attachments: [],
    streaming: false,
    createdAt: time,
    updatedAt: time,
  };
}

const write = Effect.fn("bench.write")(function* (
  store: ProjectionStore.ProjectionStoreV2Shape,
  entry: OrchestrationV2ConversationMessage,
  ordinal: number,
) {
  const { threadId, id: messageId, text, createdAt: occurredAt } = entry;
  yield* store.apply({
    type: "message.updated",
    id: EventId.make(`msg-${messageId}`),
    threadId,
    occurredAt,
    payload: entry,
  });
  const item = {
    id: TurnItemId.make(`item-${messageId}`),
    threadId,
    ordinal,
    messageId,
    text,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    status: "completed" as const,
    title: null,
    startedAt: occurredAt,
    completedAt: occurredAt,
    updatedAt: occurredAt,
  };
  yield* store.apply({
    type: "turn-item.updated",
    id: EventId.make(`row-${messageId}`),
    threadId,
    occurredAt,
    payload:
      entry.role === "user"
        ? {
            ...item,
            type: "user_message",
            createdBy: "user",
            creationSource: "web",
            inputIntent: "turn_start",
            attachments: [],
          }
        : { ...item, type: "assistant_message", streaming: false },
  });
});

const continuationId = (messageId: MessageId, hop: number) => RunId.make(`${messageId}/${hop}`);

const seedRecovery = Effect.fn("bench.seedRecovery")(function* (
  store: ProjectionStore.ProjectionStoreV2Shape,
  count: number,
  tracked: number,
) {
  for (const member of members) {
    const { threadId, driver } = member;
    const { modelSelection, providerInstanceId } = threadCreated(driver, threadId).payload;
    // Put the tracked sources first, then unrelated history, then two waves of continuations.
    for (let hop = 0; hop <= 2; hop++) {
      for (let i = 0; i < (hop === 0 ? count / 2 : tracked); i++) {
        const source = message(member, 2 * i);
        const runId = continuationId(source.id, hop);
        const done = hop === 2 || i >= tracked;
        const ordinal = 1 + i + (hop === 0 ? 0 : count / 2 + (hop - 1) * tracked);
        const occurredAt = DateTime.makeUnsafe(Date.UTC(2026, 5, 1, 0, 0, 2 * (ordinal - 1)));
        yield* store.apply({
          type: "run.created",
          id: EventId.make(`create-${runId}`),
          threadId,
          runId,
          occurredAt,
          payload: {
            id: runId,
            threadId,
            ordinal,
            providerInstanceId,
            modelSelection,
            providerThreadId: null,
            userMessageId: hop ? MessageId.make(`continue-${runId}`) : source.id,
            rootNodeId: null,
            activeAttemptId: null,
            status: done ? "completed" : "cancelled",
            requestedAt: occurredAt,
            startedAt: occurredAt,
            completedAt: occurredAt,
            checkpointId: null,
            contextHandoffId: null,
            ...(hop ? { restartContinuationOfRunId: continuationId(source.id, hop - 1) } : {}),
          },
        });
        if (hop === 0) {
          yield* store.apply({
            type: "message.updated",
            id: EventId.make(`link-${runId}`),
            threadId,
            occurredAt,
            payload: { ...source, runId },
          });
        }
      }
    }
  }
});

const probe = Effect.fn("bench.kupa")(function* (
  revision: string,
  long: boolean,
  withTracking: boolean,
  recovery: boolean,
) {
  if (!/^[a-f0-9]{40}$/.test(revision))
    return yield* Effect.die("Pass git rev-parse HEAD as --revision");
  const count = long ? 1000 : 80;
  const rounds = long ? 25 : 5;
  const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({
    prefix: "kupa-bench-",
  });
  const db = (yield* Path.Path).join(folder, "statev2.sqlite");
  const services = () =>
    Layer.mergeAll(ProjectionStore.layer, ProjectStore.layer, ThreadSearch.layer).pipe(
      Layer.provideMerge(Sqlite.layerFromPath(db)),
    );
  const counter = makeSqlStatementCounter();
  const timings = new Map<string, Sample[]>();
  const measure = Effect.fn("bench.measure")(function* <A, E, R>(
    label: string,
    task: Effect.Effect<A, E, R>,
  ) {
    const before = counter.count();
    const start = performance.now();
    const result = yield* task.pipe(Effect.withTracer(counter.tracer));
    const values = timings.get(label) ?? [];
    values.push({ ms: performance.now() - start, statements: counter.count() - before });
    timings.set(label, values);
    return result;
  });
  const cpu = process.cpuUsage();
  const start = performance.now();
  const tracking = withTracking
    ? yield* Effect.promise(() => import("../src/collaboration/KupaRequirements.ts"))
    : null;
  const ready = Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const sql = yield* SqlClient.SqlClient;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const search = yield* ThreadSearch.ThreadSearch;
    yield* projects.apply(fleetProjectCreated);
    yield* measure(
      "seed",
      sql.withTransaction(
        Effect.gen(function* () {
          for (const member of members) {
            yield* store.apply(
              threadCreated(member.driver, member.threadId, {
                group: { id: scope.groupId, name: "Kupa bench" },
              }),
            );
            for (let n = 0; n < count; n++) yield* write(store, message(member, n), n + 1);
          }
        }),
      ),
    );
    const deliver = (index: number, attempt: number, fail = false) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const entry = message(members[index]!, count);
          if (!(yield* permitsDelivery(sql, store, entry, `${entry.id}.${attempt}`))) return false;
          yield* write(store, entry, count + 1);
          if (fail) return yield* Effect.fail("synthetic-rollback" as const);
          return true;
        }),
      );
    const results = yield* measure(
      "threeWritersOneRollback",
      Effect.forEach(members, ({ index }) => Effect.result(deliver(index, 0, index === 1)), {
        concurrency: 3,
      }),
    );
    for (const [i, result] of results.entries()) {
      if (
        i === 1
          ? result._tag !== "Failure" || result.failure !== "synthetic-rollback"
          : result._tag !== "Success" || !result.success
      )
        return yield* Effect.die("unexpected delivery");
    }
    if (!(yield* measure("retry", deliver(1, 1)))) return yield* Effect.die("retry rejected");
    if (yield* measure("duplicate", deliver(1, 2))) return yield* Effect.die("duplicate accepted");
    const page = (beforePosition: number) =>
      store.getTimelinePage(members[0]!.threadId, {
        limit: pageSize,
        beforePosition,
        view: "messages",
      });
    let pageBytes = 0;
    const read = Effect.gen(function* () {
      const first = yield* measure("latestPage", page(Number.POSITIVE_INFINITY));
      const previous = yield* measure("previousPage", page(first.items[0]!.position));
      const rows = [...previous.items, ...first.items];
      if (
        first.items.length !== pageSize ||
        previous.items.length !== pageSize ||
        rows.some((row, i) => row.position !== count + 1 - 2 * pageSize + i) ||
        new Set(rows.map((row) => row.sourceItemId)).size !== rows.length
      )
        return yield* Effect.die("gap or duplicate");
      pageBytes = new TextEncoder().encode(yield* encodeJson(first)).length;
      for (const query of ["kupaneedle", "查找标记"]) {
        const found = yield* measure(
          query === "kupaneedle" ? "latinSearch" : "cjkSearch",
          search.searchThreads({ query, projectId: scope.projectId, limit: 3 }),
        );
        if (new Set(found.matches.map((m) => m.threadId)).size !== 3)
          return yield* Effect.die("search missed a thread");
      }
    });
    yield* read;
    for (const label of ["latestPage", "previousPage", "latinSearch", "cjkSearch"]) {
      timings.set(`first.${label}`, timings.get(label)!);
      timings.delete(label);
    }
    const heap = process.memoryUsage().heapUsed;
    for (let n = 0; n < rounds; n++) yield* read;
    const heapDeltaMiB = mib(process.memoryUsage().heapUsed - heap);
    const tracked = withTracking ? Math.min(128, count / 2) : 0;
    if (tracking) {
      yield* Effect.gen(function* () {
        const requirements = yield* tracking.KupaRequirements;
        for (let n = 0; n < tracked; n++) {
          yield* measure(
            "track",
            requirements.update({
              ...scope,
              id: batch(2 * n),
              title: `Requirement ${n}`,
              status: "open",
              expectedRevision: null,
            }),
          );
        }
        for (let n = 0; n < rounds; n++) {
          const list = yield* measure("list", requirements.list(scope));
          if (
            list.length !== tracked ||
            new Set(list.map((r) => r.id)).size !== tracked ||
            list.some(
              (r) =>
                r.deliveries.length !== 3 ||
                new Set(r.deliveries.map((d) => d.threadId)).size !== 3,
            )
          )
            return yield* Effect.die("incomplete tracking");
        }
        if (recovery)
          yield* measure("seedRecovery", sql.withTransaction(seedRecovery(store, count, tracked)));
      }).pipe(Effect.provide(tracking.layer));
    }
    return { pageBytes, heapDeltaMiB, tracked };
  });
  const report = yield* ready.pipe(Effect.provide(services()));
  yield* measure(
    "reopenAndCount",
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      for (const member of members) {
        if ((yield* store.getMessageCount(member.threadId)) !== count + 1)
          return yield* Effect.die("wrong durable count");
        const latest = yield* store.getTimelinePage(member.threadId, {
          view: "messages",
          beforePosition: Number.POSITIVE_INFINITY,
          limit: 1,
        });
        const item = latest.items[0]?.item;
        if (item?.type !== "user_message" || item.messageId !== message(member, count).id)
          return yield* Effect.die("wrong durable delivery");
      }
      if (report.tracked) {
        const sql = yield* SqlClient.SqlClient;
        const [row] = yield* sql<{ n: number }>`SELECT count(*) AS n FROM kupa_requirements`;
        if (row?.n !== report.tracked) return yield* Effect.die("lost tracking on reopen");
      }
    }).pipe(Effect.provide(services())),
  );
  if (recovery && tracking) {
    yield* Effect.gen(function* () {
      const requirements = yield* tracking.KupaRequirements;
      for (let n = 0; n < (long ? 7 : 3); n++) {
        const rows = yield* measure("recoveredList", requirements.list(scope));
        if (
          rows.length !== report.tracked ||
          rows.some(
            (row) =>
              row.deliveries.length !== members.length ||
              members.some(({ index, threadId }) => {
                const d = row.deliveries.find((delivery) => delivery.threadId === threadId);
                return (
                  !d ||
                  d.messageId !== `gm_${row.id}.${index}` ||
                  d.runId !== continuationId(d.messageId, 2) ||
                  d.status !== "completed"
                );
              }),
          )
        )
          return yield* Effect.die("lost or stale continuation on reopen");
      }
    }).pipe(Effect.provide(tracking.layer.pipe(Layer.provide(services()))));
  }
  const used = process.cpuUsage(cpu);
  return {
    schema: 1,
    revision,
    node: process.version,
    sqlite: process.versions.sqlite,
    platform: yield* HostProcess.Platform,
    arch: yield* HostProcess.Architecture,
    members: members.length,
    messagesPerMember: count,
    pageSize,
    rounds,
    ...report,
    elapsedMs: round(performance.now() - start),
    cpuMs: round((used.user + used.system) / 1000),
    processPeakMiB: round(process.resourceUsage().maxRSS / 1024),
    metrics: Object.fromEntries([...timings].map(([k, v]) => [k, summarize(v)])),
  };
}, Effect.scoped);

const command = Command.make(
  "kupa-collaboration",
  {
    revision: Flag.String("revision").pipe(
      Flag.withDescription("Full SHA of the measured checkout"),
    ),
    long: Flag.Boolean("long").pipe(
      Flag.withDescription("1000 history rows per member, 25 reads"),
      Flag.withDefault(false),
    ),
    tracking: Flag.Boolean("tracking").pipe(
      Flag.withDescription("Separate 0.1.17+ workload with tracked group batches"),
      Flag.withDefault(false),
    ),
    recovery: Flag.Boolean("recovery").pipe(
      Flag.withDescription("Include tracking and two continuation hops per tracked member"),
      Flag.withDefault(false),
    ),
  },
  ({ revision, long, tracking, recovery }) =>
    probe(revision, long, tracking || recovery, recovery).pipe(
      Effect.timeout("90 seconds"),
      Effect.flatMap(encodeJson),
      Effect.flatMap((result) => Console.log(result)),
    ),
);

if (import.meta.main) {
  Command.run(command, { version: "1.0.0" }).pipe(
    Effect.provide(Layer.merge(NodeCrypto.layer, NodeServices.layer)),
    NodeRuntime.runMain,
  );
}
