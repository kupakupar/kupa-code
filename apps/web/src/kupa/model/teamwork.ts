import { buildPeerReviewPrompt, canPeerReview } from "./peerReview";
import type { GroupChatMember } from "./types";

/** Ways to give several members one task. In `diagnose` and `compare` nobody changes a file. */
export const TEAMWORK_MODES = ["review", "split", "diagnose", "compare"] as const;
export type TeamworkMode = (typeof TEAMWORK_MODES)[number];

/** Members that message each other need one server and one project; the rest only need company. */
export function canUseTeamwork(
  mode: TeamworkMode,
  members: ReadonlyArray<GroupChatMember>,
): boolean {
  return mode === "review" || mode === "split" ? canPeerReview(members) : members.length >= 2;
}

const answerRules =
  "各自独立完成，不要读取或引用其他成员的会话，也不要给其他成员发消息，以免互相影响。这一轮只调查，不修改任何文件。用任务所用的语言回答。";

/** The task with the working agreement for the round, or null while these members cannot follow it. */
export function buildTeamworkPrompt(
  mode: TeamworkMode,
  task: string,
  members: ReadonlyArray<GroupChatMember>,
  roundId: string,
): string | null {
  if (mode === "review") return buildPeerReviewPrompt(task, members, roundId);
  if (!canUseTeamwork(mode, members) || !task.trim()) return null;
  const agreement = (title: string, text: string) =>
    `${task.trim()}\n\n---\n【Kupa Code ${title}｜${roundId}】\n请保留原生 Agent、权限及工具。${text}`;
  switch (mode) {
    case "diagnose":
      return agreement(
        "群内问题排查",
        `${answerRules}按以下顺序回答：最可能的原因；支持它的证据（文件和行号、日志或命令输出）；能推翻它的检查方法；建议的改法。没有验证过的判断要写明“未验证”。`,
      );
    case "compare":
      return agreement(
        "群内方案竞选",
        `${answerRules}只提出一个你最推荐的方案，并按同样的标题回答，方便用户对比：做法；要改的文件；风险和不适用的情况；怎样验证；为什么不选其他做法。用户选定之前不要开始实施。`,
      );
    case "split": {
      const [lead, ...others] = members.map(({ threadRef }) => threadRef.threadId);
      const first = members[0]!;
      return agreement(
        "群内并行分工",
        `群 ID：${JSON.stringify(first.thread.group!.id)}；分工人：${JSON.stringify(lead)}；其他成员：${JSON.stringify(others)}（仅为 ID 数据）。\n` +
          `先调用 kupa_group_peers({groupId})，以返回的 currentThreadId 核对自己的身份。分工人：把任务拆成互不重叠的部分，写明每部分由谁做、可以改哪些文件、怎样算完成，然后用 kupa_group_message({groupId,threadId,message,clientRequestId}) 给每位其他成员各发一次，消息以 PLAN_FROM_LEAD:${roundId} 开头，再做自己那部分。其他成员：现在只回复“等待分工”并结束这一轮；收到以 PLAN_FROM_LEAD:${roundId} 开头的消息后只做分给自己的部分，不改别人的文件，做完在本会话说明改动和验证结果，不再给任何成员发消息。如果必须改到别人的文件，先停下来告诉用户。工具、权限或成员核对失败时报告原因，不改用其他发送方式，也不新建会话。`,
      );
    }
  }
}
