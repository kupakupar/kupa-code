import { RunId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { Button } from "~/components/ui/button";
import type { GroupChatMember } from "../model/types";
import { StopRuns } from "./StopRuns";

const member = (name: string, run: string | null) =>
  ({
    key: name,
    name,
    thread: { runtime: { activeRunId: run === null ? null : RunId.make(run) } },
  }) as GroupChatMember;

it("asks first, and never stops a run that started after it asked", async () => {
  const onStop = vi.fn();
  const view = (members: ReadonlyArray<GroupChatMember>) => (
    <StopRuns members={members} label="Stop all" button={<Button />} onStop={onStop} />
  );
  await using screen = await render(view([member("Ann", "ann-1"), member("Bob", "bob-1")]));
  const ask = () => userEvent.click(screen.getByRole("button", { name: "Stop all" }));
  const confirm = page.getByRole("button", { name: "Stop", exact: true });

  await ask();
  await expect.element(page.getByText("Stop Ann and Bob?")).toBeVisible();
  await screen.rerender(view([member("Ann", "ann-1"), member("Bob", "bob-2")]));
  await expect.element(page.getByText("Stop Ann?")).toBeVisible();
  await userEvent.click(confirm);
  expect(onStop.mock.calls).toEqual([[[member("Ann", "ann-1")]]]);

  await ask();
  await expect.element(confirm).toBeVisible();
  await screen.rerender(view([member("Ann", "ann-2"), member("Bob", "bob-3")]));
  await expect.element(confirm).not.toBeInTheDocument();
  expect(onStop).toHaveBeenCalledTimes(1);
});

it("says why there is nothing to stop when only background work is left", async () => {
  await using screen = await render(
    <StopRuns
      members={[member("Ann", null)]}
      label="Stop Ann"
      button={<Button />}
      onStop={vi.fn()}
    />,
  );
  const stop = screen.getByRole("button", { name: "Stop Ann" });
  await expect.element(stop).toHaveAttribute("aria-disabled", "true");
  await userEvent.hover(stop);
  await expect.element(page.getByText(/^There is no running task to stop/u)).toBeVisible();
  await userEvent.keyboard("{Tab}{Enter}");
  await expect.element(stop).toHaveFocus();
  await expect.element(page.getByText("Stop Ann?")).not.toBeInTheDocument();
});
