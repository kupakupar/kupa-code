import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentProject } from "../gateway/upstream";
import { projectOverviews } from "./projects";
import type { Conversation } from "./rooms";
import type { GroupChatMember } from "./types";

const project = (id: string, change: object = {}) =>
  ({ environmentId: "here", id, title: id, archivedAt: null, ...change }) as EnvironmentProject;

const chat = (name: string, projectId: string, status: GroupChatMember["status"] = "idle") =>
  ({
    key: name,
    name,
    status,
    thread: {
      environmentId: "here",
      projectId,
      runtime: { status: status === "working" ? "running" : "idle" },
    },
  }) as GroupChatMember;

const direct = (member: GroupChatMember, at: string): Conversation => ({
  kind: "direct",
  key: member.key,
  at,
  pinned: false,
  chat: member,
});

const group = (id: string, members: GroupChatMember[], at: string) =>
  ({
    kind: "group",
    key: id,
    at,
    pinned: false,
    group: { id, name: id, members },
  }) as unknown as Conversation;

describe("projectOverviews", () => {
  it("puts what waits on the user first, in the list and inside a project", () => {
    const overviews = projectOverviews(
      [project("quiet"), project("busy"), project("asks"), project("empty")],
      [
        direct(chat("newest", "quiet"), "5"),
        direct(chat("runs", "busy", "working"), "4"),
        direct(chat("later", "asks"), "3"),
        direct(chat("question", "asks", "needs-input"), "1"),
      ],
    );
    expect(overviews.map((overview) => overview.project.id)).toEqual([
      "asks",
      "busy",
      "quiet",
      "empty",
    ]);
    expect(overviews[0]!.conversations.map(({ key }) => key)).toEqual(["question", "later"]);
    expect(overviews[3]).toMatchObject({ conversations: [], working: 0, waiting: 0, at: null });
  });

  it("counts a group across two projects only with its members in each", () => {
    const shared = group(
      "shared",
      [chat("ann", "one", "working"), chat("bob", "two", "needs-approval")],
      "1",
    );
    const [two, one] = projectOverviews([project("one"), project("two")], [shared]);
    expect(two).toMatchObject({ project: { id: "two" }, working: 0, waiting: 1 });
    expect(one).toMatchObject({ project: { id: "one" }, working: 1, waiting: 0 });
  });

  it("leaves out archived projects and the scratch folder", () => {
    expect(
      projectOverviews(
        [project("old", { archivedAt: "1" }), project("s", { isScratch: true })],
        [],
      ),
    ).toEqual([]);
  });
});
