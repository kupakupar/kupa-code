import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { GroupTitle } from "./GroupTitle";

function TitleHarness({
  initialName = "Core Architecture",
  memberCount = 3,
  canRename = true,
  onRename = async () => true,
  width = 480,
}: {
  initialName?: string;
  memberCount?: number;
  canRename?: boolean;
  onRename?: (next: string) => Promise<boolean>;
  width?: number;
}) {
  const [name, setName] = useState(initialName);
  return (
    <div style={{ width }} className="flex items-center gap-2 border-b px-3 py-2">
      <h1 className="kupa-title flex min-w-0 flex-1 items-baseline overflow-hidden">
        <GroupTitle
          name={name}
          memberCount={memberCount}
          canRename={canRename}
          onRename={async (next) => {
            const ok = await onRename(next);
            if (ok) setName(next);
            return ok;
          }}
        />
      </h1>
      <button type="button" data-testid="right-action" className="shrink-0 px-2">
        Settings
      </button>
    </div>
  );
}

describe("GroupTitle", () => {
  it("enters edit mode on double-click, saves on Enter, and ignores IME composing Enter", async () => {
    const onRename = vi.fn(async (_next: string) => true);
    await using screen = await render(<TitleHarness onRename={onRename} />);

    const trigger = screen.getByRole("button", { name: "Core Architecture" });
    await expect.element(trigger).toBeVisible();

    // Single click must not open the input.
    await trigger.click();
    await expect
      .element(screen.getByRole("textbox", { name: "Group name" }))
      .not.toBeInTheDocument();

    await trigger.dblClick();
    const input = screen.getByRole("textbox", { name: "Group name" });
    await expect.element(input).toHaveValue("Core Architecture");

    await userEvent.clear(input);
    await userEvent.type(input, "工作台迭代");

    // Simulate Chinese IME composition Enter — must NOT save or close edit mode.
    const inputEl = input.element() as HTMLInputElement;
    inputEl.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }),
    );
    expect(onRename).not.toHaveBeenCalled();
    await expect.element(input).toBeVisible();

    // Real Enter saves once and closes edit mode.
    await userEvent.keyboard("{Enter}");
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(onRename).toHaveBeenCalledWith("工作台迭代");
    await expect.element(screen.getByRole("button", { name: "工作台迭代" })).toBeVisible();
  });

  it("supports F2 keyboard entry, Escape cancel without saving, and empty blur revert", async () => {
    const onRename = vi.fn(async (_next: string) => true);
    await using screen = await render(<TitleHarness onRename={onRename} />);

    const trigger = screen.getByRole("button", { name: "Core Architecture" });
    (trigger.element() as HTMLButtonElement).focus();
    await userEvent.keyboard("{F2}");

    const input = screen.getByRole("textbox", { name: "Group name" });
    await userEvent.clear(input);
    await userEvent.type(input, "Temporary");
    await userEvent.keyboard("{Escape}");

    expect(onRename).not.toHaveBeenCalled();
    await expect.element(screen.getByRole("button", { name: "Core Architecture" })).toBeVisible();

    // Re-enter with Enter on trigger, clear to whitespace, blur -> reverts silently.
    await userEvent.keyboard("{Enter}");
    const input2 = screen.getByRole("textbox", { name: "Group name" });
    await userEvent.clear(input2);
    await userEvent.type(input2, "   ");
    await screen.getByTestId("right-action").click();

    expect(onRename).not.toHaveBeenCalled();
    await expect.element(screen.getByRole("button", { name: "Core Architecture" })).toBeVisible();
  });

  it("stays read-only when canRename is false and never pushes right header buttons on narrow width", async () => {
    const onRename = vi.fn(async (_next: string) => true);
    await using screen = await render(
      <TitleHarness
        initialName="A Very Long Group Title That Should Truncate Cleanly On Narrow Screens"
        canRename={false}
        onRename={onRename}
        width={300}
      />,
    );

    await expect
      .element(screen.getByRole("button", { name: /A Very Long Group Title/ }))
      .not.toBeInTheDocument();
    const rightBtn = screen.getByTestId("right-action").element().getBoundingClientRect();
    const container = screen.container.firstElementChild!.getBoundingClientRect();
    expect(rightBtn.right).toBeLessThanOrEqual(container.right + 1);
  });
});
