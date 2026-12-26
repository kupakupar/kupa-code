import type { DesktopAgentJobs } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { useAgentPrograms } from "../gateway/agentPrograms";
import { render, stubGlobal } from "../../../test/render";
import { AgentPrograms } from "./AgentPrograms";

const NONE_RUNNING = "None of the programs Kupa Code started is running.";

const report = (groups: DesktopAgentJobs["groups"]): DesktopAgentJobs => ({
  version: 1,
  type: "agentJobs",
  requestId: "1",
  incomplete: false,
  groups,
});

function Panel({ workKey }: { workKey: string }) {
  return <AgentPrograms {...useAgentPrograms(workKey)} />;
}

it("never repeats an older all-clear while it is still asking", async () => {
  const replies: Array<(jobs: DesktopAgentJobs) => void> = [];
  using _bridge = stubGlobal("desktopBridge", {
    inspectAgentJobs: () => new Promise((resolve) => replies.push(resolve)),
  });
  await using screen = await render(<Panel workKey="idle" />);
  await vi.waitFor(() => expect(replies).toHaveLength(1));
  replies[0]!(report([]));
  await expect.element(page.getByText(NONE_RUNNING)).toBeVisible();

  // Work that starts and ends before the answers arrive leaves the same key as at first.
  await screen.rerender(<Panel workKey="busy" />);
  await screen.rerender(<Panel workKey="idle" />);
  await vi.waitFor(() => expect(replies).toHaveLength(3));
  await expect.element(page.getByText("Checking…")).toBeVisible();
  await expect.element(page.getByText(NONE_RUNNING)).not.toBeInTheDocument();

  replies[2]!(report([{ agent: "codex", phase: "running", count: 1 }]));
  await expect.element(page.getByText("1 running")).toBeVisible();
});
