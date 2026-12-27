import {
  AuthMcpClientAccess,
  EnvironmentId,
  ExecutionEnvironmentDescriptor,
  KUPA_OUTSIDE_PROJECTS_MAX,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  type ConnectionCatalogEntry,
  PrimaryConnectionTarget,
} from "@t3tools/client-runtime/connection";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentPresentation } from "~/state/environments";
import {
  canOfferLocalOutsideApp,
  defaultSelectedProjectIds,
  findUnreachableGroupMembers,
  formatOutsideAppActionsSummary,
  formatOutsideAppProjectsSummary,
  resolveOutsideAppAccess,
  toggleOutsideActionSelection,
  toggleOutsideProjectSelection,
} from "./localOutsideApp.logic";

const LOCAL_ENV = EnvironmentId.make("env-local");
const REMOTE_ENV = EnvironmentId.make("env-remote");
const PROJECT_A = ProjectId.make("project-a");
const PROJECT_B = ProjectId.make("project-b");
const decodeDescriptor = Schema.decodeSync(ExecutionEnvironmentDescriptor);

function makeEnvironment(options: {
  readonly environmentId: EnvironmentId;
  readonly target?: ConnectionCatalogEntry["target"];
  readonly profile?: ConnectionCatalogEntry["profile"];
  readonly phase?: EnvironmentPresentation["connection"]["phase"];
  readonly outsideProjectGrants?: boolean;
  readonly threadGroupsEnabled?: boolean;
}): EnvironmentPresentation {
  const target: ConnectionCatalogEntry["target"] =
    options.target ??
    new PrimaryConnectionTarget({
      environmentId: options.environmentId,
      label: "This computer",
      httpBaseUrl: "http://127.0.0.1:3773",
      wsBaseUrl: "ws://127.0.0.1:3773/ws",
    });
  const descriptor = decodeDescriptor({
    environmentId: options.environmentId,
    label: "This computer",
    platform: { os: "windows", arch: "x64" },
    serverVersion: "0.1.20",
    orchestrationProtocolVersion: 2,
    capabilities: options.outsideProjectGrants ? { outsideProjectGrants: true } : {},
  });
  return {
    environmentId: options.environmentId,
    label: "This computer",
    displayUrl: "http://127.0.0.1:3773",
    relayManaged: false,
    pinned: false,
    entry: {
      enabled: true,
      target,
      profile: options.profile ?? Option.none(),
    },
    connection: {
      phase: options.phase ?? "connected",
      error: null,
      traceId: null,
    },
    serverConfig: {
      environment: descriptor,
      settings: { threadGroupsEnabled: options.threadGroupsEnabled ?? true },
    } as EnvironmentPresentation["serverConfig"],
    refusedRouteIds: [],
  };
}

describe("canOfferLocalOutsideApp", () => {
  it("offers local onboarding only for this connected machine with outsideProjectGrants and a loopback URL", () => {
    const ok = makeEnvironment({ environmentId: LOCAL_ENV, outsideProjectGrants: true });
    expect(canOfferLocalOutsideApp({ environment: ok, primaryEnvironmentId: LOCAL_ENV })).toEqual({
      mcpUrl: "http://127.0.0.1:3773/mcp",
    });

    // Every action works on groups, so a code would be useless while they are off.
    expect(
      canOfferLocalOutsideApp({
        environment: makeEnvironment({
          environmentId: LOCAL_ENV,
          outsideProjectGrants: true,
          threadGroupsEnabled: false,
        }),
        primaryEnvironmentId: LOCAL_ENV,
      }),
    ).toBeNull();

    // Missing capability on an older server
    expect(
      canOfferLocalOutsideApp({
        environment: makeEnvironment({ environmentId: LOCAL_ENV, outsideProjectGrants: false }),
        primaryEnvironmentId: LOCAL_ENV,
      }),
    ).toBeNull();

    // Disconnected local environment
    expect(
      canOfferLocalOutsideApp({
        environment: makeEnvironment({
          environmentId: LOCAL_ENV,
          phase: "offline",
          outsideProjectGrants: true,
        }),
        primaryEnvironmentId: LOCAL_ENV,
      }),
    ).toBeNull();

    // Remote machine (not primary, not desktop local)
    expect(
      canOfferLocalOutsideApp({
        environment: makeEnvironment({
          environmentId: REMOTE_ENV,
          outsideProjectGrants: true,
          target: new BearerConnectionTarget({
            environmentId: REMOTE_ENV,
            label: "Remote",
            connectionId: "conn-remote",
          }),
          profile: Option.some(
            new BearerConnectionProfile({
              connectionId: "conn-remote",
              environmentId: REMOTE_ENV,
              label: "Remote",
              httpBaseUrl: "https://remote.example.com",
              wsBaseUrl: "wss://remote.example.com/ws",
            }),
          ),
        }),
        primaryEnvironmentId: LOCAL_ENV,
      }),
    ).toBeNull();
  });
});

describe("project and action selection rules", () => {
  it("preselects only when there is a single project and caps selection at 16", () => {
    expect(defaultSelectedProjectIds([])).toEqual([]);
    expect(defaultSelectedProjectIds([{ id: PROJECT_A }])).toEqual([PROJECT_A]);
    expect(defaultSelectedProjectIds([{ id: PROJECT_A }, { id: PROJECT_B }])).toEqual([]);

    let selected: ReadonlyArray<ProjectId> = [];
    for (let i = 0; i < KUPA_OUTSIDE_PROJECTS_MAX + 3; i += 1) {
      selected = toggleOutsideProjectSelection(selected, ProjectId.make(`p-${i}`), true);
    }
    expect(selected).toHaveLength(KUPA_OUTSIDE_PROJECTS_MAX);
    expect(toggleOutsideProjectSelection(selected, ProjectId.make("p-0"), false)).toHaveLength(
      KUPA_OUTSIDE_PROJECTS_MAX - 1,
    );
  });

  it("uses read-only when no actions are selected and the lowest grantable write tier otherwise", () => {
    const noneDisabled = new Map<AuthMcpClientAccess, string>();
    expect(
      resolveOutsideAppAccess({
        actions: [],
        pickedWriteLevel: "auto",
        disabledLevels: noneDisabled,
      }),
    ).toBe("read-only");

    expect(
      resolveOutsideAppAccess({
        actions: toggleOutsideActionSelection([], "send", true),
        pickedWriteLevel: null,
        disabledLevels: noneDisabled,
      }),
    ).toBe("approval-required");

    const lowestDisabled = new Map<AuthMcpClientAccess, string>([["approval-required", "Blocked"]]);
    expect(
      resolveOutsideAppAccess({
        actions: ["send"],
        pickedWriteLevel: null,
        disabledLevels: lowestDisabled,
      }),
    ).toBe("auto-accept-edits");
  });

  it("lists only active group members in selected projects whose runtimeMode exceeds the chosen cap", () => {
    const groupA = { id: "g-1", name: "Release Team" };
    const threads = [
      {
        environmentId: LOCAL_ENV,
        id: ThreadId.make("t-high"),
        projectId: PROJECT_A,
        title: "Codex",
        runtimeMode: "full-access" as const,
        archivedAt: null,
        deletedAt: null,
        group: groupA,
      },
      {
        environmentId: LOCAL_ENV,
        id: ThreadId.make("t-ok"),
        projectId: PROJECT_A,
        title: "Claude",
        runtimeMode: "approval-required" as const,
        archivedAt: null,
        deletedAt: null,
        group: groupA,
      },
      {
        environmentId: LOCAL_ENV,
        id: ThreadId.make("t-ungrouped"),
        projectId: PROJECT_A,
        title: "Solo",
        runtimeMode: "full-access" as const,
        archivedAt: null,
        deletedAt: null,
        group: null,
      },
      {
        environmentId: LOCAL_ENV,
        id: ThreadId.make("t-other-project"),
        projectId: PROJECT_B,
        title: "Other",
        runtimeMode: "full-access" as const,
        archivedAt: null,
        deletedAt: null,
        group: { id: "g-2", name: "Other" },
      },
    ];

    // Read-only never warns
    expect(
      findUnreachableGroupMembers({
        threads,
        environmentId: LOCAL_ENV,
        selectedProjectIds: [PROJECT_A],
        actions: [],
        access: "read-only",
      }),
    ).toEqual([]);

    // Write action at approval-required warns about Codex (full-access) in Release Team
    expect(
      findUnreachableGroupMembers({
        threads,
        environmentId: LOCAL_ENV,
        selectedProjectIds: [PROJECT_A],
        actions: ["send"],
        access: "approval-required",
      }),
    ).toEqual([
      {
        threadId: ThreadId.make("t-high"),
        title: "Codex",
        groupName: "Release Team",
        runtimeMode: "full-access",
      },
    ]);
  });

  it("formats outside app summaries for scoped and whole-environment sessions", () => {
    expect(
      formatOutsideAppProjectsSummary({
        grant: undefined,
        projectNamesById: new Map(),
        projectsLoaded: true,
        locale: "en",
      }),
    ).toEqual({ text: "Entire Kupa Code", fullList: null });

    expect(
      formatOutsideAppProjectsSummary({
        grant: { projectIds: [PROJECT_A, PROJECT_B], actions: [] },
        projectNamesById: new Map(),
        projectsLoaded: false,
        locale: "en",
      }),
    ).toEqual({ text: "2 projects", fullList: null });

    expect(
      formatOutsideAppProjectsSummary({
        grant: { projectIds: [PROJECT_A, PROJECT_B, ProjectId.make("project-c")], actions: [] },
        projectNamesById: new Map([
          [PROJECT_A, "Alpha"],
          [PROJECT_B, "Beta"],
          [ProjectId.make("project-c"), "Gamma"],
        ]),
        projectsLoaded: true,
        locale: "en",
      }),
    ).toEqual({ text: "Alpha, Beta +1", fullList: "Alpha, Beta, Gamma" });

    expect(
      formatOutsideAppActionsSummary({
        access: "read-only",
        grant: { projectIds: [PROJECT_A], actions: [] },
        locale: "en",
      }),
    ).toBe("Read only");

    expect(
      formatOutsideAppActionsSummary({
        access: "auto",
        grant: { projectIds: [PROJECT_A], actions: ["organize", "send"] },
        locale: "zh-CN",
      }),
    ).toBe("Create groups and invite members、Send messages · up to Auto");
  });
});
