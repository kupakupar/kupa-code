import { RegistryContext } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type AuthSessionState,
  EnvironmentId,
  type KupaRequirement,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  type UpdateKupaRequirementInput,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { setLocale } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { DEFAULT_LOCALE } from "~/i18n/locales";
import { sessionHasScope } from "~/state/session";
import { makeThreadFixture } from "~/test-fixtures";
import { act, render } from "../../../test/render";
import { RequirementRow } from "../chat/GroupRequirements";
import { deriveGroupChats } from "../model/rooms";
import type { GroupChat } from "../model/types";
import {
  type ActionableRequirements,
  type GroupRequirements,
  type RequirementsGateway,
  RequirementsGatewayContext,
  useActionableRequirements,
  useRequirements,
} from "./useRequirements";

await setLocale(DEFAULT_LOCALE);

const ENV_A = EnvironmentId.make("env-a");
const ENV_B = EnvironmentId.make("env-b");
const PROJ_A = ProjectId.make("proj-a");
const PROJ_B = ProjectId.make("proj-b");
const REQ_ID = "7841bdad-21d1-49e9-a40c-8224ad5932a4";
const REV_1 = "11111111-1111-4111-8111-111111111111";
const REV_2 = "22222222-2222-4222-8222-222222222222";
const REV_3 = "33333333-3333-4333-8333-333333333333";

function makeSession(canOperate: boolean): AsyncResult.AsyncResult<AuthSessionState, never> {
  const grants = canOperate ? [AuthOrchestrationOperateScope] : [];
  return AsyncResult.success({
    authenticated: true,
    auth: {
      policy: "loopback-browser",
      bootstrapMethods: ["one-time-token"],
      sessionMethods: ["browser-session-cookie"],
      sessionCookieName: "t3_session",
    },
    scopes: grants,
    permissions: grants,
  } as unknown as AuthSessionState);
}

function makeRequirement(
  threadId: ThreadId,
  options: {
    readonly revision?: string;
    readonly status?: KupaRequirement["status"];
    readonly title?: string;
  } = {},
): KupaRequirement {
  return {
    id: REQ_ID,
    title: options.title ?? "Original title",
    status: options.status ?? "open",
    revision: options.revision ?? REV_1,
    createdAt: "2026-12-27T01:00:00.000Z",
    updatedAt: "2026-12-27T01:00:00.000Z",
    deliveries: [
      {
        threadId,
        messageId: MessageId.make(`msg-${threadId}`),
        runId: null,
        status: "completed",
        held: false,
        files: [],
        fileCount: 0,
      },
    ],
  };
}

function makeCrossEnvGroup(
  options: {
    readonly groupId?: string;
    readonly runId?: string;
    readonly status?: "running" | "completed";
    readonly completedAt?: string | null;
    readonly updatedAt?: string;
  } = {},
): GroupChat {
  const groupId = options.groupId ?? "group-1";
  const latestRun =
    options.runId === undefined
      ? undefined
      : {
          runId: RunId.make(options.runId),
          status: options.status ?? "running",
          requestedAt: "2026-12-27T01:00:00.000Z",
          startedAt: "2026-12-27T01:00:00.000Z",
          completedAt: options.completedAt ?? null,
          assistantMessageId: null,
        };
  const threadPrefix = groupId === "group-1" ? "" : `${groupId}-`;
  const threadA = makeThreadFixture({
    environmentId: ENV_A,
    projectId: PROJ_A,
    id: ThreadId.make(`${threadPrefix}thread-a`),
    title: "Member A",
    group: { id: groupId, name: "Cross-env group" },
    ...(options.updatedAt === undefined ? {} : { updatedAt: options.updatedAt }),
    ...(latestRun === undefined ? {} : { latestRun }),
  });
  const threadB = makeThreadFixture({
    environmentId: ENV_B,
    projectId: PROJ_B,
    id: ThreadId.make(`${threadPrefix}thread-b`),
    title: "Member B",
    group: { id: groupId, name: "Cross-env group" },
    ...(options.updatedAt === undefined ? {} : { updatedAt: options.updatedAt }),
  });
  return deriveGroupChats([threadA, threadB], [ENV_A, ENV_B])[0]!;
}

function makeEnv(options: {
  readonly connected?: ReadonlyArray<EnvironmentId>;
  readonly sessionA?: AsyncResult.AsyncResult<AuthSessionState, never>;
  readonly sessionB?: AsyncResult.AsyncResult<AuthSessionState, never>;
  readonly listA: AsyncResult.AsyncResult<ReadonlyArray<KupaRequirement>, unknown>;
  readonly listB: AsyncResult.AsyncResult<ReadonlyArray<KupaRequirement>, unknown>;
}) {
  const registry = AtomRegistry.make();
  const connectedAtom = Atom.make<ReadonlyArray<EnvironmentId>>(
    options.connected ?? [ENV_A, ENV_B],
  );
  const serverConfigsAtom = Atom.make(
    new Map([
      [ENV_A, { environment: { capabilities: { kupaRequirements: true } } }],
      [ENV_B, { environment: { capabilities: { kupaRequirements: true } } }],
    ]),
  );
  const sessionAtoms = new Map<
    EnvironmentId,
    Atom.Writable<AsyncResult.AsyncResult<AuthSessionState, unknown>>
  >([
    [
      ENV_A,
      Atom.make<AsyncResult.AsyncResult<AuthSessionState, unknown>>(
        options.sessionA ?? makeSession(true),
      ),
    ],
    [
      ENV_B,
      Atom.make<AsyncResult.AsyncResult<AuthSessionState, unknown>>(
        options.sessionB ?? makeSession(true),
      ),
    ],
  ]);
  const listAtomA = Atom.make<AsyncResult.AsyncResult<ReadonlyArray<KupaRequirement>, unknown>>(
    options.listA,
  );
  const listAtomB = Atom.make<AsyncResult.AsyncResult<ReadonlyArray<KupaRequirement>, unknown>>(
    options.listB,
  );
  const sessionListFamily = Atom.family((idsKey: string) => {
    const ids = idsKey === "" ? [] : (idsKey.split("\n") as EnvironmentId[]);
    return Atom.make((get) =>
      ids.map((id) => {
        const atom = sessionAtoms.get(id);
        return atom === undefined ? AsyncResult.initial<AuthSessionState>() : get(atom);
      }),
    );
  });

  const sentUpdates: Array<{
    readonly environmentId: EnvironmentId;
    readonly input: UpdateKupaRequirementInput;
  }> = [];

  const gateway: RequirementsGateway = {
    listAtom: ({ environmentId }) => (environmentId === ENV_A ? listAtomA : listAtomB),
    connectedEnvironmentIdsAtom: connectedAtom,
    serverConfigsAtom,
    sessionStatesAtom: sessionListFamily,
    updateRequirement: async (request) => {
      sentUpdates.push(request);
      return AsyncResult.success(undefined);
    },
  };

  return {
    registry,
    gateway,
    connectedAtom,
    listAtomA,
    listAtomB,
    sessionAtoms,
    sentUpdates,
    [Symbol.dispose]() {
      registry.dispose();
    },
  };
}

describe("useRequirements & useActionableRequirements cross-environment guards", () => {
  it("keeps cached Failure(previousSuccess), waiting, and disconnected scopes read-only without marking complete or writable", async () => {
    const group = makeCrossEnvGroup();
    const reqA = makeRequirement(ThreadId.make("thread-a"));
    const reqB = makeRequirement(ThreadId.make("thread-b"));

    const staleFailureB = AsyncResult.failure(Cause.fail("network-error"), {
      previousSuccess: Option.some(AsyncResult.success([reqB])),
    });
    const waitingB = AsyncResult.waiting(AsyncResult.success([reqB]));

    for (const scenario of [
      {
        name: "refresh failure with previousSuccess",
        apply: (env: ReturnType<typeof makeEnv>) => {
          env.registry.set(env.listAtomB, staleFailureB);
        },
      },
      {
        name: "in-flight waiting refresh",
        apply: (env: ReturnType<typeof makeEnv>) => {
          env.registry.set(env.listAtomB, waitingB);
        },
      },
      {
        name: "environment B disconnected while cached success remains",
        apply: (env: ReturnType<typeof makeEnv>) => {
          env.registry.set(env.connectedAtom, [ENV_A]);
        },
      },
    ]) {
      using env = makeEnv({
        connected: [ENV_A, ENV_B],
        listA: AsyncResult.success([reqA]),
        listB: AsyncResult.success([reqB]),
      });
      let actionable!: ActionableRequirements;
      let tracking!: GroupRequirements;
      function Harness() {
        actionable = useActionableRequirements([group]);
        tracking = useRequirements(group);
        return null;
      }

      await using _screen = await render(
        <RegistryContext value={env.registry}>
          <RequirementsGatewayContext value={env.gateway}>
            <Harness />
          </RequirementsGatewayContext>
        </RegistryContext>,
      );

      // Fresh baseline across both environments is complete and operable.
      expect(tracking.requirements[0]!, `${scenario.name} baseline`).toMatchObject({
        complete: true,
        stage: "ready",
      });
      expect(tracking.incomplete, `${scenario.name} baseline`).toBe(false);
      expect(
        tracking.canOperateRequirement(tracking.requirements[0]!),
        `${scenario.name} baseline`,
      ).toBe(true);
      expect(actionable.incompleteGroups, `${scenario.name} baseline`).toBe(0);
      expect(actionable.items, `${scenario.name} baseline`).toHaveLength(1);
      expect(actionable.items[0]!.canOperate, `${scenario.name} baseline`).toBe(true);

      // Now degrade environment B while keeping old cached data.
      await act(async () => {
        scenario.apply(env);
      });

      // Cached copy stays visible read-only in Results, but completeness & write gates stay closed.
      expect(tracking.requirements, scenario.name).toHaveLength(1);
      expect(tracking.requirements[0]!, scenario.name).toMatchObject({
        complete: false,
        stage: "unknown",
      });
      expect(tracking.incomplete, scenario.name).toBe(true);
      expect(tracking.canOperateRequirement(tracking.requirements[0]!), scenario.name).toBe(false);
      expect(actionable.incompleteGroups, scenario.name).toBe(1);
      expect(actionable.items, scenario.name).toEqual([]);

      await act(async () => {
        await tracking.change(tracking.requirements[0]!, "removed");
      });
      expect(env.sentUpdates, scenario.name).toEqual([]);
    }
  });

  it("blocks GroupResults and direct change calls when one environment in a tracked group is read-only", async () => {
    const group = makeCrossEnvGroup();
    const reqA = makeRequirement(ThreadId.make("thread-a"));
    const reqB = makeRequirement(ThreadId.make("thread-b"));

    using env = makeEnv({
      sessionA: makeSession(true),
      sessionB: makeSession(false),
      listA: AsyncResult.success([reqA]),
      listB: AsyncResult.success([reqB]),
    });

    let actionable!: ActionableRequirements;
    let tracking!: GroupRequirements;
    let groupHasAnyOperableMember = false;
    function Harness() {
      actionable = useActionableRequirements([group]);
      tracking = useRequirements(group);
      groupHasAnyOperableMember = [ENV_A, ENV_B].some((id) =>
        sessionHasScope(env.registry.get(env.sessionAtoms.get(id)!), AuthOrchestrationOperateScope),
      );
      const requirement = tracking.requirements[0];
      return requirement === undefined ? null : (
        <ul>
          <RequirementRow
            group={group}
            requirement={requirement}
            // Mirrors GroupResultsPanel: GroupChatPage's canOperate is true because Env A is writable,
            // so tracking.canOperateRequirement(requirement) must block partial cross-env mutations.
            canOperate={groupHasAnyOperableMember && tracking.canOperateRequirement(requirement)}
            onChange={tracking.change}
            onReveal={() => undefined}
          />
        </ul>
      );
    }

    await using _screen = await render(
      <RegistryContext value={env.registry}>
        <RequirementsGatewayContext value={env.gateway}>
          <Harness />
        </RequirementsGatewayContext>
      </RegistryContext>,
    );

    expect(groupHasAnyOperableMember).toBe(true);

    expect(actionable.items).toHaveLength(1);
    expect(actionable.items[0]!.canOperate).toBe(false);
    expect(tracking.requirements).toHaveLength(1);
    expect(tracking.requirements[0]!.complete).toBe(true);
    expect(tracking.canOperateRequirement(tracking.requirements[0]!)).toBe(false);
    await expect.element(page.getByText("Original title")).toBeVisible();
    expect(page.getByRole("button", { name: "Requirement actions" }).query()).toBeNull();
    expect(page.getByRole("button", { name: "Accept" }).query()).toBeNull();

    // Neither Results change nor Inbox accept/remove sends a partial write to writable env A.
    await act(async () => {
      await tracking.change(tracking.requirements[0]!, "removed");
      const accepted = await actionable.accept(actionable.items[0]!);
      const removed = await actionable.remove(actionable.items[0]!);
      expect(accepted).toBe(false);
      expect(removed).toBe(false);
    });
    expect(env.sentUpdates).toEqual([]);

    // Also prove submit-time re-check blocks writes if B loses permission right before submit.
    await act(async () => {
      env.registry.set(env.sessionAtoms.get(ENV_B)!, makeSession(true));
    });
    const snapshot = tracking.requirements[0]!;
    expect(tracking.canOperateRequirement(snapshot)).toBe(true);
    await expect.element(page.getByRole("button", { name: "Accept" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Requirement actions" })).toBeVisible();
    env.registry.set(env.sessionAtoms.get(ENV_B)!, makeSession(false));
    await act(async () => {
      await tracking.change(snapshot, "removed");
    });
    expect(env.sentUpdates).toEqual([]);
  });

  it("refuses unverified undo after another client recreates the requirement as r3, and only sends an explicit verified revision", async () => {
    const group = makeCrossEnvGroup();
    const reqA1 = makeRequirement(ThreadId.make("thread-a"), {
      revision: REV_1,
      title: "Old title",
    });
    const reqB1 = makeRequirement(ThreadId.make("thread-b"), {
      revision: REV_1,
      title: "Old title",
    });
    const reqA3 = makeRequirement(ThreadId.make("thread-a"), {
      revision: REV_3,
      status: "accepted",
      title: "Recreated by peer",
    });
    const reqB3 = makeRequirement(ThreadId.make("thread-b"), {
      revision: REV_3,
      status: "accepted",
      title: "Recreated by peer",
    });

    using env = makeEnv({
      listA: AsyncResult.success([reqA1]),
      listB: AsyncResult.success([reqB1]),
    });

    let actionable!: ActionableRequirements;
    function Harness() {
      actionable = useActionableRequirements([group]);
      return null;
    }

    await using _screen = await render(
      <RegistryContext value={env.registry}>
        <RequirementsGatewayContext value={env.gateway}>
          <Harness />
        </RequirementsGatewayContext>
      </RegistryContext>,
    );

    const originalTask = actionable.items[0]!;
    expect(originalTask.canOperate).toBe(true);

    // Accept r1 -> server produces r2 (RPC returns void), then peer recreates same id as r3.
    await act(async () => {
      const ok = await actionable.accept(originalTask);
      expect(ok).toBe(true);
    });
    expect(env.sentUpdates).toHaveLength(2);
    env.sentUpdates.length = 0;

    env.registry.set(env.listAtomA, AsyncResult.success([reqA3]));
    env.registry.set(env.listAtomB, AsyncResult.success([reqB3]));

    // Calling reopenAccepted without server-verified revisions refuses to guess r3 and sends zero RPCs.
    let undoneWithoutProof = true;
    await act(async () => {
      undoneWithoutProof = await actionable.reopenAccepted(originalTask);
    });
    expect(undoneWithoutProof).toBe(false);
    expect(env.sentUpdates).toEqual([]);

    // With explicit verified r2 revisions, it sends ONLY expectedRevision: r2 (never r3).
    const verifiedR2 = new Map([
      [`${ENV_A}:${PROJ_A}`, REV_2],
      [`${ENV_B}:${PROJ_B}`, REV_2],
    ]);
    await act(async () => {
      await actionable.reopenAccepted(originalTask, verifiedR2);
    });
    expect(env.sentUpdates).toHaveLength(2);
    for (const call of env.sentUpdates) {
      expect(call.input).toMatchObject({
        status: "open",
        expectedRevision: REV_2,
      });
    }

    // Undo of removal uses expectedRevision: null (rejected by server if peer created r3),
    // and still checks live submit-time freshness/permission before firing.
    env.sentUpdates.length = 0;
    await act(async () => {
      const restored = await actionable.restoreRemoved(originalTask);
      expect(restored).toBe(true);
    });
    expect(env.sentUpdates).toHaveLength(2);
    for (const call of env.sentUpdates) {
      expect(call.input).toMatchObject({
        status: "open",
        expectedRevision: null,
      });
    }

    env.sentUpdates.length = 0;
    env.registry.set(env.listAtomB, AsyncResult.waiting(AsyncResult.success([reqB3])));
    await act(async () => {
      const blocked = await actionable.restoreRemoved(originalTask);
      expect(blocked).toBe(false);
    });
    expect(env.sentUpdates).toEqual([]);
  });

  it("deduplicates progress refreshes across mounted consumers while keeping post-write, reconnect, and group-switch refreshes fresh", async () => {
    const reqA = makeRequirement(ThreadId.make("thread-a"));
    const reqB = makeRequirement(ThreadId.make("thread-b"));
    using env = makeEnv({
      connected: [ENV_A, ENV_B],
      listA: AsyncResult.success([reqA]),
      listB: AsyncResult.success([reqB]),
    });

    const listAtom2A = Atom.make<AsyncResult.AsyncResult<ReadonlyArray<KupaRequirement>, unknown>>(
      AsyncResult.success([]),
    );
    const listAtom2B = Atom.make<AsyncResult.AsyncResult<ReadonlyArray<KupaRequirement>, unknown>>(
      AsyncResult.success([]),
    );
    const gateway: RequirementsGateway = {
      ...env.gateway,
      listAtom: ({ environmentId }, groupId) => {
        if (groupId === "group-2") return environmentId === ENV_A ? listAtom2A : listAtom2B;
        return environmentId === ENV_A ? env.listAtomA : env.listAtomB;
      },
    };

    let actionable!: ActionableRequirements;
    function MultiConsumerHarness(props: { readonly group: GroupChat }) {
      actionable = useActionableRequirements([props.group]);
      useActionableRequirements([props.group]);
      useRequirements(props.group);
      return null;
    }

    const group1Run1 = makeCrossEnvGroup({
      groupId: "group-1",
      runId: "run-1",
      status: "running",
      updatedAt: "2026-12-27T01:01:00.000Z",
    });

    await using screen = await render(
      <RegistryContext value={env.registry}>
        <RequirementsGatewayContext value={gateway}>
          <MultiConsumerHarness group={group1Run1} />
        </RequirementsGatewayContext>
      </RegistryContext>,
    );

    using refreshSpy = vi.spyOn(env.registry, "refresh");
    const countRefreshes = (atom: Atom.Atom<unknown>) =>
      refreshSpy.mock.calls.filter(([target]) => target === atom).length;

    // 1. One member progress change across 3 mounted consumers refreshes each scope exactly once.
    const group1Run1Done = makeCrossEnvGroup({
      groupId: "group-1",
      runId: "run-1",
      status: "completed",
      completedAt: "2026-12-27T01:02:00.000Z",
      updatedAt: "2026-12-27T01:02:00.000Z",
    });
    await screen.rerender(
      <RegistryContext value={env.registry}>
        <RequirementsGatewayContext value={gateway}>
          <MultiConsumerHarness group={group1Run1Done} />
        </RequirementsGatewayContext>
      </RegistryContext>,
    );
    expect(countRefreshes(env.listAtomA)).toBe(1);
    expect(countRefreshes(env.listAtomB)).toBe(1);

    // 2. Explicit mutation refreshes each scope exactly once (not suppressed, not doubled).
    refreshSpy.mockClear();
    await act(async () => {
      const ok = await actionable.accept(actionable.items[0]!);
      expect(ok).toBe(true);
    });
    expect(countRefreshes(env.listAtomA)).toBe(1);
    expect(countRefreshes(env.listAtomB)).toBe(1);

    // 3. Disconnect ENV_B while progress advances, then reconnect: ENV_B catches up once on reconnect.
    refreshSpy.mockClear();
    const group1Run2 = makeCrossEnvGroup({
      groupId: "group-1",
      runId: "run-2",
      status: "running",
      updatedAt: "2026-12-27T01:03:00.000Z",
    });
    await act(async () => {
      env.registry.set(env.connectedAtom, [ENV_A]);
    });
    await screen.rerender(
      <RegistryContext value={env.registry}>
        <RequirementsGatewayContext value={gateway}>
          <MultiConsumerHarness group={group1Run2} />
        </RequirementsGatewayContext>
      </RegistryContext>,
    );
    expect(countRefreshes(env.listAtomA)).toBe(1);
    expect(countRefreshes(env.listAtomB)).toBe(0);

    refreshSpy.mockClear();
    await act(async () => {
      env.registry.set(env.connectedAtom, [ENV_A, ENV_B]);
    });
    expect(countRefreshes(env.listAtomA)).toBe(0);
    expect(countRefreshes(env.listAtomB)).toBe(1);

    // 4. Switching away to another group and back clears stale progress without cancelling mount fetch,
    //    and subsequent progress changes still refresh once.
    refreshSpy.mockClear();
    const group2 = makeCrossEnvGroup({ groupId: "group-2", runId: "run-g2", status: "running" });
    await screen.rerender(
      <RegistryContext value={env.registry}>
        <RequirementsGatewayContext value={gateway}>
          <MultiConsumerHarness group={group2} />
        </RequirementsGatewayContext>
      </RegistryContext>,
    );
    const group1Run3 = makeCrossEnvGroup({
      groupId: "group-1",
      runId: "run-3",
      status: "running",
      updatedAt: "2026-12-27T01:04:00.000Z",
    });
    await screen.rerender(
      <RegistryContext value={env.registry}>
        <RequirementsGatewayContext value={gateway}>
          <MultiConsumerHarness group={group1Run3} />
        </RequirementsGatewayContext>
      </RegistryContext>,
    );
    expect(countRefreshes(env.listAtomA)).toBe(0);
    expect(countRefreshes(env.listAtomB)).toBe(0);

    const group1Run3Done = makeCrossEnvGroup({
      groupId: "group-1",
      runId: "run-3",
      status: "completed",
      completedAt: "2026-12-27T01:05:00.000Z",
      updatedAt: "2026-12-27T01:05:00.000Z",
    });
    await screen.rerender(
      <RegistryContext value={env.registry}>
        <RequirementsGatewayContext value={gateway}>
          <MultiConsumerHarness group={group1Run3Done} />
        </RequirementsGatewayContext>
      </RegistryContext>,
    );
    expect(countRefreshes(env.listAtomA)).toBe(1);
    expect(countRefreshes(env.listAtomB)).toBe(1);
  });
});
