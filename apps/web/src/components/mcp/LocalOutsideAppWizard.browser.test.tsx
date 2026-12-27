import {
  type AuthMcpApprovalDecision,
  type AuthMcpClientAccess,
  AuthMcpAuthorizationRequest,
  EnvironmentId,
  ExecutionEnvironmentDescriptor,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import type { EnvironmentPresentation } from "~/state/environments";
import { render } from "../../../test/render";
import { McpConsent, type McpApprovalTransport } from "../auth/ConnectAgentSurface";
import { Dialog } from "../ui/dialog";
import { WizardPopup } from "../ui/wizard";
import { LocalOutsideAppWizardView, type LocalOutsideAppMint } from "./LocalOutsideAppWizard";

const ENV_ID = EnvironmentId.make("env-local");
const PROJ_A = ProjectId.make("proj-a");
const decodeDescriptor = Schema.decodeSync(ExecutionEnvironmentDescriptor);
const decodeAuthorization = Schema.decodeSync(AuthMcpAuthorizationRequest);

function makeLocalEnv(): EnvironmentPresentation {
  const descriptor = decodeDescriptor({
    environmentId: ENV_ID,
    label: "This computer",
    platform: { os: "windows", arch: "x64" },
    serverVersion: "0.1.20",
    orchestrationProtocolVersion: 2,
    capabilities: { outsideProjectGrants: true },
  });
  return {
    environmentId: ENV_ID,
    label: "This computer",
    displayUrl: "http://127.0.0.1:3773",
    relayManaged: false,
    pinned: false,
    entry: {
      enabled: true,
      target: new PrimaryConnectionTarget({
        environmentId: ENV_ID,
        label: "This computer",
        httpBaseUrl: "http://127.0.0.1:3773",
        wsBaseUrl: "ws://127.0.0.1:3773/ws",
      }),
      profile: Option.none(),
    },
    connection: { phase: "connected", error: null, traceId: null },
    serverConfig: { environment: descriptor } as EnvironmentPresentation["serverConfig"],
    refusedRouteIds: [],
  };
}

describe("LocalOutsideAppWizard and GROUP- approval page", () => {
  it("warns about higher-permission group members, mints a GROUP- code, and rejects responses without grant", async () => {
    const projects: ReadonlyArray<EnvironmentProject> = [
      {
        environmentId: ENV_ID,
        id: PROJ_A,
        title: "Kupa Sandbox",
        workspaceRoot: "/workspace/sandbox",
        repositoryIdentity: null,
        defaultModelSelection: null,
        scripts: [],
        createdAt: "2026-12-27T00:00:00.000Z",
        updatedAt: "2026-12-27T00:00:00.000Z",
      },
    ];
    const threads = [
      {
        environmentId: ENV_ID,
        id: ThreadId.make("t-codex"),
        projectId: PROJ_A,
        title: "Codex",
        runtimeMode: "full-access" as const,
        archivedAt: null,
        deletedAt: null,
        group: { id: "grp-1", name: "Core Trio" },
      },
    ];
    const onMint = vi.fn<LocalOutsideAppMint>();

    await using screen = await render(
      <Dialog open onOpenChange={() => {}}>
        <WizardPopup>
          <LocalOutsideAppWizardView
            environment={makeLocalEnv()}
            mcpUrl="http://127.0.0.1:3773/mcp"
            title="Use Kupa Code in another app (MCP) · This computer"
            levels={new Map<AuthMcpClientAccess, string>()}
            allProjects={projects}
            allThreads={threads}
            shellLive
            onMint={onMint}
          />
        </WizardPopup>
      </Dialog>,
    );

    // Single project is pre-selected; name is required before continuing to Access.
    await expect.element(page.getByRole("button", { name: "Next" })).toBeDisabled();
    await userEvent.type(page.getByLabelText("App name"), "Laifu");
    await expect.element(page.getByRole("button", { name: "Next" })).toBeEnabled();
    await page.getByRole("button", { name: "Next" }).click();

    // Checking Send messages reveals the lowest write level and flags higher-mode members upfront.
    await page.getByText("Send messages").click();
    await expect.element(page.getByText("Some group members cannot be reached")).toBeVisible();
    await expect
      .element(page.getByRole("radio", { name: /Supervised.*Group members out of reach: 1/ }))
      .toBeVisible();
    await expect.element(page.getByText(/Core Trio · Codex \(Full access\)/)).toBeVisible();

    // If the server returns a code without `grant`, treat it as a failure and never show the code.
    onMint.mockResolvedValueOnce(
      Result.succeed({
        id: "pair-bad",
        credential: "AUTO-Q8RZ3NWD5KTC",
        access: "approval-required",
        expiresAt: DateTime.makeUnsafe("2099-01-01T00:00:00.000Z"),
      }),
    );
    await page.getByRole("button", { name: "Get code" }).click();
    await expect.element(page.getByText(/Could not create a project-limited code/)).toBeVisible();
    expect(page.getByText("AUTO-Q8RZ3NWD5KTC").query()).toBeNull();

    // A valid GROUP- response advances to Connect with local URL and code copy rows.
    onMint.mockResolvedValueOnce(
      Result.succeed({
        id: "pair-good",
        credential: "GROUP-Q8RZ3NWD5KTC",
        label: "Laifu",
        access: "approval-required",
        grant: { projectIds: [PROJ_A], actions: ["send"] },
        expiresAt: DateTime.makeUnsafe("2099-01-01T00:00:00.000Z"),
      }),
    );
    await page.getByRole("button", { name: "Get code" }).click();

    await expect.element(page.getByText("http://127.0.0.1:3773/mcp")).toBeVisible();
    await expect.element(page.getByText("GROUP-Q8RZ3NWD5KTC")).toBeVisible();
    await expect.element(page.getByText(/Send messages · up to Supervised/)).toBeVisible();

    // Going back and changing permissions invalidates the stale code so Step 3 cannot be reopened early.
    await page.getByRole("button", { name: "Back" }).click();
    await page.getByText("Send messages").click();
    await expect.element(page.getByRole("button", { name: /Connect/ })).toBeDisabled();
    void screen;
  });

  it("hides access level selection and updates the heading on /connect-agent for GROUP- codes", async () => {
    const decisions: AuthMcpApprovalDecision[] = [];
    const transport: McpApprovalTransport = {
      load: async () => ({
        kind: "ok",
        value: {
          clientName: "Laifu",
          redirectHost: "127.0.0.1:54321",
          environmentHost: "127.0.0.1:3773",
        },
      }),
      decide: async (_auth, decision) => {
        decisions.push(decision);
        return { kind: "ok", value: {} };
      },
    };
    const authorization = decodeAuthorization({
      client_id: "client-1",
      redirect_uri: "http://127.0.0.1:54321/callback",
      response_type: "code",
      code_challenge: "a".repeat(43),
      code_challenge_method: "S256",
    });

    await using screen = await render(
      <McpConsent authorization={authorization} transport={transport} acceptsCode />,
    );

    await expect.element(screen.getByText(/every project on/i)).toBeVisible();
    await expect.element(screen.getByRole("radiogroup")).toBeVisible();

    await userEvent.type(screen.getByLabelText("Sign-in code"), "GROUP-Q8RZ3NWD5KTC");

    expect(screen.getByRole("radiogroup").query()).toBeNull();
    expect(screen.getByText(/every project on/i).query()).toBeNull();
    await expect
      .element(
        screen.getByText(
          "Only the projects and actions chosen when this code was created will be shared.",
        ),
      )
      .toBeVisible();

    // Wait for the 700ms anti-clickjacking arm delay to enable Approve.
    const approve = screen.getByRole("button", { name: "Approve", exact: true });
    await expect.element(approve).toBeEnabled();
    await approve.click();

    await vi.waitFor(() => expect(decisions).toHaveLength(1));
    expect(decisions[0]).toEqual({
      _tag: "pairing-code",
      access: "read-only",
      code: "GROUP-Q8RZ3NWD5KTC",
    });
  });
});
