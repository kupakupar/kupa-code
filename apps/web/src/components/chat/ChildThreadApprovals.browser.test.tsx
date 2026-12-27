import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({ respond: vi.fn(), approvalsAtom: null as unknown }));

vi.mock("../../state/session", async (original) => ({
  ...(await original<typeof import("../../state/session")>()),
  useEnvironmentScope: () => true,
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.respond }));
vi.mock("../../state/threads", () => ({
  childThreadApprovalsAtom: () => state.approvalsAtom,
  threadEnvironment: { respondToApproval: {} },
}));

import { ChildThreadApprovals } from "./ChildThreadApprovals";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";

function setup() {
  state.respond.mockReset();
  state.respond
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Child environment offline"))))
    .mockResolvedValueOnce(AsyncResult.success(undefined));
  const thread = {
    environmentId: EnvironmentId.make("child-env"),
    threadId: ThreadId.make("child"),
  };
  state.approvalsAtom = Atom.make<ReadonlyArray<ChildThreadApproval>>([
    {
      thread,
      title: "Compile task",
      approval: {
        requestId: RuntimeRequestId.make("approval"),
        requestKind: "command",
        detail: "Run compiler",
        createdAt: "2026-11-01T00:00:00.000Z",
        responseCapability: "live",
      },
    },
  ]);
  return thread;
}

it("shows a failed decision and clears the error when the user retries", async () => {
  const thread = setup();
  await using screen = await render(<ChildThreadApprovals threadRef={thread} />);
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Child environment offline");
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});

it("names an app tool by what it does, and only for the app's own server", async () => {
  const thread = setup();
  const ask = (server: string) => ({
    thread,
    title: server,
    approval: {
      requestId: RuntimeRequestId.make(server),
      requestKind: "mcp-elicitation" as const,
      detail: `Allow the ${server} MCP server to run tool "kupa_thread_read"?`,
      createdAt: "2026-11-01T00:00:00.000Z",
      responseCapability: "live" as const,
    },
  });
  state.approvalsAtom = Atom.make<ReadonlyArray<ChildThreadApproval>>([
    ask("kupa-code"),
    ask("other"),
  ]);
  await using screen = await render(<ChildThreadApprovals threadRef={thread} />, { locale: "zh" });
  await expect.element(screen.getByText("允许“读取 Kupa 会话”吗？")).toBeVisible();
  await expect.element(screen.getByText("允许 other 使用工具 kupa_thread_read 吗？")).toBeVisible();
});

it("localizes exact provider approval labels without changing custom semantics", async () => {
  const respond = vi.fn().mockResolvedValue(undefined);
  await using screen = await render(
    <ComposerPendingApprovalActions
      environmentId={EnvironmentId.make("child-env")}
      requestId={RuntimeRequestId.make("approval")}
      isResponding={false}
      canRespond={true}
      options={[
        { decision: "decline", label: "Reject this special provider request" },
        { decision: "accept", label: "Approve" },
      ]}
      onRespondToApproval={respond}
    />,
    { locale: "zh" },
  );
  await expect
    .element(screen.getByRole("button", { name: "Reject this special provider request" }))
    .toBeInTheDocument();
  await screen.getByRole("button", { name: "批准", exact: true }).click();
  expect(respond).toHaveBeenCalledWith(RuntimeRequestId.make("approval"), "accept");
});
