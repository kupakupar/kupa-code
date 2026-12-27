import { EnvironmentId, ExecutionEnvironmentDescriptor, ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Atom, AtomRegistry } from "effect/reactivity";

import { PrimaryConnectionTarget } from "../connection/model.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import { createOutsideAppApprovalCodeCommand } from "./peerPairingCode.ts";
import { runAtomCommand } from "./runtime.ts";

const ENV_ID = EnvironmentId.make("env-local");
const PROJECT_A = ProjectId.make("proj-a");
const PROJECT_B = ProjectId.make("proj-b");
const decodeDescriptor = Schema.decodeSync(ExecutionEnvironmentDescriptor);

function makeRuntime(input: {
  readonly outsideProjectGrants: boolean;
  readonly onPost: (body: unknown) => { readonly status: number; readonly body: unknown };
}) {
  const descriptor = decodeDescriptor({
    environmentId: ENV_ID,
    label: "Local",
    platform: { os: "windows", arch: "x64" },
    serverVersion: "0.1.20",
    orchestrationProtocolVersion: 2,
    capabilities: input.outsideProjectGrants ? { outsideProjectGrants: true } : {},
  });

  const httpLayer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        const rawBody =
          request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
        const parsed = rawBody ? JSON.parse(rawBody) : undefined;
        const answer = input.onPost(parsed);
        return HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify(answer.body), {
            status: answer.status,
            headers: { "content-type": "application/json" },
          }),
        );
      }),
    ),
  );

  const registryLayer = Layer.effect(
    EnvironmentRegistry,
    Effect.gen(function* () {
      const prepared = yield* SubscriptionRef.make(
        Option.some({
          environmentId: ENV_ID,
          label: "Local",
          httpBaseUrl: "http://127.0.0.1:3773",
          wsBaseUrl: "ws://127.0.0.1:3773/ws",
          httpAuthorization: null,
          target: new PrimaryConnectionTarget({
            environmentId: ENV_ID,
            label: "Local",
            httpBaseUrl: "http://127.0.0.1:3773",
            wsBaseUrl: "ws://127.0.0.1:3773/ws",
          }),
          descriptor,
        }),
      );
      const supervisor = EnvironmentSupervisor.of({
        target: { environmentId: ENV_ID, label: "Local" },
        prepared,
      } as unknown as EnvironmentSupervisor["Service"]);
      const stub = {
        run: <A, E, R>(_id: EnvironmentId, effect: Effect.Effect<A, E, R>) =>
          Effect.provideService(effect, EnvironmentSupervisor, supervisor),
      };
      return EnvironmentRegistry.of(stub as unknown as EnvironmentRegistry["Service"]);
    }),
  );

  return Atom.runtime(Layer.mergeAll(httpLayer, registryLayer));
}

describe("createOutsideAppApprovalCodeCommand", () => {
  const grant = { projectIds: [PROJECT_A], actions: ["send" as const] };
  const baseResponse = {
    id: "pair-1",
    credential: "GROUP-Q8RZ3NWD5KTC",
    label: "Laifu",
    access: "approval-required" as const,
    grant,
    expiresAt: "2026-12-27T01:10:00.000Z",
  };

  it("returns the GROUP- code when the server echoes the exact grant", async () => {
    const received: unknown[] = [];
    const runtime = makeRuntime({
      outsideProjectGrants: true,
      onPost: (body) => {
        received.push(body);
        return { status: 200, body: baseResponse };
      },
    });
    const registry = AtomRegistry.make();
    const command = createOutsideAppApprovalCodeCommand(runtime);

    const result = await runAtomCommand(
      registry,
      command,
      {
        environmentId: ENV_ID,
        input: { label: "Laifu", access: "approval-required", grant },
      },
      { reportFailure: false },
    );

    expect(result._tag).toBe("Success");
    if (result._tag === "Success") {
      expect(result.value.credential).toBe("GROUP-Q8RZ3NWD5KTC");
      expect(result.value.grant).toEqual(grant);
    }
    expect(received).toEqual([{ label: "Laifu", access: "approval-required", grant }]);
  });

  it("fails instead of returning a whole-environment code when the server omits or alters grant", async () => {
    for (const badBody of [
      { ...baseResponse, grant: undefined },
      { ...baseResponse, credential: "AUTO-Q8RZ3NWD5KTC" },
      { ...baseResponse, grant: { projectIds: [PROJECT_A, PROJECT_B], actions: ["send"] } },
      { ...baseResponse, access: "full-access" },
    ]) {
      const runtime = makeRuntime({
        outsideProjectGrants: true,
        onPost: () => ({ status: 200, body: badBody }),
      });
      const registry = AtomRegistry.make();
      const command = createOutsideAppApprovalCodeCommand(runtime);

      const result = await runAtomCommand(
        registry,
        command,
        {
          environmentId: ENV_ID,
          input: { label: "Laifu", access: "approval-required", grant },
        },
        { reportFailure: false },
      );

      expect(result._tag).toBe("Failure");
    }
  });

  it("refuses before calling the server when outsideProjectGrants capability is absent", async () => {
    let calls = 0;
    const runtime = makeRuntime({
      outsideProjectGrants: false,
      onPost: () => {
        calls += 1;
        return { status: 200, body: baseResponse };
      },
    });
    const registry = AtomRegistry.make();
    const command = createOutsideAppApprovalCodeCommand(runtime);

    const result = await runAtomCommand(
      registry,
      command,
      {
        environmentId: ENV_ID,
        input: { label: "Laifu", access: "approval-required", grant },
      },
      { reportFailure: false },
    );

    expect(result._tag).toBe("Failure");
    expect(calls).toBe(0);
  });
});
