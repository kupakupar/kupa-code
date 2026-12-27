import {
  EnvironmentId,
  MessageId,
  type OrchestrationV2TurnItem,
  ThreadId,
} from "@t3tools/contracts";
import { withQuote } from "@t3tools/shared/groupQuote";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { ToastProvider } from "~/components/ui/toast";
import { makeThreadFixture } from "~/test-fixtures";
import { render } from "../../../test/render";
import type { WorkLogEntry } from "../gateway/upstream";
import { deriveGroupChats } from "../model/rooms";
import type { GroupChat, GroupTimelineItem, LoadBackResult } from "../model/types";
import { GroupTimeline } from "./GroupTimeline";

const environmentId = EnvironmentId.make("local");

function groupNamed(id: string): GroupChat {
  const threads = ["Claude", "Codex"].map((title, index) =>
    makeThreadFixture({
      environmentId,
      id: ThreadId.make(`${id}-${index}`),
      title,
      group: { id, name: "Launch" },
    }),
  );
  return deriveGroupChats(threads, [environmentId])[0]!;
}

const reply = (memberKey: string, id: string, second: number): GroupTimelineItem => ({
  kind: "reply",
  id: `${memberKey}:${id}`,
  createdAt: `2026-01-01T00:00:${String(second).padStart(2, "0")}.000Z`,
  memberKey,
  itemId: undefined,
  text: id,
  streaming: false,
  isProgress: false,
  attachments: [],
});

const answerTo = (group: GroupChat, itemId: string): GroupTimelineItem => ({
  kind: "message",
  id: `${group.members[1]!.key}:message:group:v1:reply:1`,
  createdAt: "2026-01-01T00:01:00.000Z",
  sender: { kind: "member", memberKey: group.members[0]!.key },
  text: withQuote({ itemId, author: "Codex", text: "The old plan" }, "Do that one."),
  attachments: [],
  notes: [],
  deliveries: [
    {
      memberKey: group.members[1]!.key,
      messageId: MessageId.make("message:group:v1:reply:1"),
      runId: null,
      queuedRunId: null,
      state: "queued",
    },
  ],
  outgoing: [],
  localImages: [],
  imagesLost: false,
  recalledFrom: [],
});

const noop = () => {};
const view = (
  group: GroupChat,
  items: ReadonlyArray<GroupTimelineItem>,
  onLoadBackTo: (itemId: string, signal: AbortSignal) => Promise<LoadBackResult>,
) => (
  <ToastProvider>
    <div className="flex h-[400px] flex-col">
      <GroupTimeline
        ref={null}
        group={group}
        timeline={{
          items: [...items],
          hiddenCount: 0,
          hiddenIds: new Set(),
          loading: false,
          unavailableMembers: [],
          earlierMembers: [...group.members],
          heldMembers: [],
        }}
        commands={{
          canOperate: false,
          copy: noop,
          quote: noop,
          mention: noop,
          recall: noop,
          retry: noop,
          rewrite: noop,
          discard: noop,
          hide: noop,
          tracking: () => null,
          openChat: noop,
        }}
        onLoadEarlier={noop}
        onLoadBackTo={onLoadBackTo}
        onOpenMember={noop}
        onOpenAttachment={noop}
        onRetry={noop}
        onContinueRun={async () => true}
        operable={[]}
        onCarryOutPlan={async () => true}
        onReedit={noop}
        requirements={[]}
        onOpenRequirements={noop}
      />
    </div>
  </ToastProvider>
);

it("goes back to a quoted message that was not loaded yet", async () => {
  const group = groupNamed("far");
  const author = group.members[1]!.key;
  const original = reply(author, "The old plan in full", 1);
  const recent = Array.from({ length: 30 }, (_, index) =>
    reply(author, `Step ${index}`, index + 2),
  );
  const answer = answerTo(group, original.id);
  const search = Promise.withResolvers<LoadBackResult>();
  const onLoadBackTo = vi.fn(() => search.promise);
  await using screen = await render(view(group, [...recent, answer], onLoadBackTo));

  await userEvent.click(screen.getByRole("button", { name: "Codex: The old plan" }));
  await expect.element(page.getByText("Looking for the original…")).toBeVisible();
  expect(onLoadBackTo).toHaveBeenCalledExactlyOnceWith(original.id, expect.any(AbortSignal));

  await screen.rerender(view(group, [original, ...recent, answer], onLoadBackTo));
  search.resolve("found");
  await expect.element(page.getByText("The old plan in full")).toBeInViewport();
  await expect.element(page.getByText("Looking for the original…")).not.toBeInTheDocument();
});

it("shows the peer's words a member's reply is about, and goes back to them", async () => {
  const group = groupNamed("acknowledged");
  const [claude, codex] = group.members.map(({ key }) => key);
  const original = reply(codex!, "Count the failed commands too", 1);
  const between = Array.from({ length: 30 }, (_, index) =>
    reply(claude!, `Step ${index}`, index + 2),
  );
  const answer = {
    ...reply(claude!, "Codex is right.", 40),
    peerQuote: { itemId: original.id, author: "Codex", text: "Count the failed commands too" },
  } as GroupTimelineItem;
  await using screen = await render(
    view(group, [original, ...between, answer], async () => "absent"),
  );

  await userEvent.click(screen.getByRole("button", { name: /^Codex: Count the failed/ }));
  await expect
    .element(page.getByText("Count the failed commands too", { exact: true }))
    .toBeInViewport();
});

it("says why the original cannot be shown, and offers to go on when there is more", async () => {
  const group = groupNamed("missing");
  const gone = answerTo(group, "local\u0000left-the-group:1");
  const onLoadBackTo = vi.fn(async (): Promise<LoadBackResult> => "absent");
  await using screen = await render(view(group, [gone], onLoadBackTo));
  await userEvent.click(screen.getByRole("button", { name: "Codex: The old plan" }));
  await expect
    .element(page.getByText("It belongs to a member who is no longer in this group."))
    .toBeVisible();

  onLoadBackTo.mockResolvedValue("further");
  await screen.rerender(
    view(group, [answerTo(group, `${group.members[1]!.key}:old`)], onLoadBackTo),
  );
  await userEvent.click(screen.getByRole("button", { name: "Codex: The old plan" }));
  const further = page.getByRole("button", { name: "Keep looking" });
  await expect.element(further).toBeVisible();
  onLoadBackTo.mockReturnValue(new Promise(() => {}));
  await userEvent.click(further);
  expect(onLoadBackTo).toHaveBeenCalledTimes(3);
  await expect.element(page.getByText("Looking for the original…")).toBeVisible();
  // The offer covers the top of the chat, which may be where the original turns up.
  await expect.element(further).not.toBeInTheDocument();
});

it("folds finished steps to their count and says when one failed", async () => {
  const group = groupNamed("steps");
  const step = (
    id: string,
    toolLifecycleStatus: "completed" | "failed",
    item: Partial<OrchestrationV2TurnItem>,
    detail?: string,
  ) =>
    ({
      id,
      createdAt: "2026-01-01T00:00:01.000Z",
      label: id,
      detail,
      tone: item.type === "reasoning" ? "thinking" : "tool",
      itemType: item.type,
      toolLifecycleStatus,
      structuredPayload: item,
    }) as WorkLogEntry;
  const thought = "Weighing whether the other way is safer. ".repeat(12).trim();
  const steps: GroupTimelineItem = {
    kind: "activity",
    id: "steps:1",
    createdAt: "2026-01-01T00:00:01.000Z",
    memberKey: group.members[0]!.key,
    entries: [
      step("run", "failed", { type: "command_execution", input: "npm test", exitCode: 1 }),
      step("think", "completed", { type: "reasoning" }, thought),
    ],
  };
  await using screen = await render(view(group, [steps], async () => "absent"));
  const row = screen.getByRole("button", { name: /2 steps/ });
  await expect.element(row).toHaveTextContent("Claude: 2 steps1 failed");
  await expect.element(row).not.toHaveTextContent("Weighing");
  await userEvent.click(row);
  await expect.element(page.getByText(/^Weighing whether the other way/).first()).toBeVisible();
});
