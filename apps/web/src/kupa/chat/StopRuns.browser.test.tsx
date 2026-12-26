import { RunId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { Button } from "~/components/ui/button";
import type { GroupChatMember } from "../model/types";
import { StopRuns } from "./StopRuns";

const member = (name: string, run: string) =>
  ({ key: name, name, thread: { runtime: { activeRunId: RunId.make(run) } } }) as GroupChatMember;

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
