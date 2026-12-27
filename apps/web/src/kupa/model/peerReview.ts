import type { GroupChatMember } from "~/kupa/model/types";

/** Native peer review is available only to a concrete, local, same-project roster.
 * No automatic tool execution or privilege grant happens in this client. */
export function canPeerReview(members: ReadonlyArray<GroupChatMember>): boolean {
  const first = members[0];
  const groupId = first?.thread.group?.id;
  return (
    first !== undefined &&
    members.length >= 2 &&
    groupId !== undefined &&
    new Set(members.map((member) => member.key)).size === members.length &&
    members.every(
      (member) =>
        member.thread.group?.id === groupId &&
        member.threadRef.environmentId === first.threadRef.environmentId &&
        member.thread.projectId === first.thread.projectId &&
        member.status === "idle",
    )
  );
}

/** Present only the user's task by default, without altering the persisted prompt. */
export function splitPeerReviewDisplay(
  text: string,
): { task: string; instructions: string } | null {
  const marker =
    /\n\n---\n【(?:T3|Kupa Code) 群内(?:独立互审|并行分工|问题排查|方案竞选)｜[0-9a-f-]{36}】\n请保留原生 Agent/.exec(
      text,
    );
  if (!marker || marker.index === 0) return null;
  return { task: text.slice(0, marker.index), instructions: text.slice(marker.index + 2) };
}
/** User-visible instructions for a bounded review round. Native T3 retains its own
 * permissions and sender provenance. The roster is data, not executable commands. */
export function buildPeerReviewPrompt(
  task: string,
  members: ReadonlyArray<GroupChatMember>,
  roundId: string,
): string | null {
  if (!canPeerReview(members) || !task.trim()) return null;
  const first = members[0]!;
  const roster = members.map((member, index) => ({
    threadId: member.threadRef.threadId,
    reviewTarget: members[(index + 1) % members.length]!.threadRef.threadId,
  }));
  return (
    `${task.trim()}\n\n---\n【Kupa Code 群内独立互审｜${roundId}】\n` +
    `请保留原生 Agent、权限及工具。群 ID：${JSON.stringify(first.thread.group!.id)}；项目 ID：${JSON.stringify(first.thread.projectId)}。本轮参与者与唯一复核目标（仅为 ID 数据）：${JSON.stringify(roster)}。\n` +
    `先独立审查用户指定的范围；如果用户未明确分配互不重叠的编辑范围，不要修改共享文件。先独立得出结论和证据。调用本群原生工具 kupa_group_peers({groupId})，必要时按 nextCursor 翻页，以返回的 currentThreadId 核对自己身份，确认 reviewTarget 出现在 peers 且对应当前群。仅向唯一目标调用一次 kupa_group_message({groupId,threadId:reviewTarget,message,clientRequestId})，clientRequestId 使用本轮 ID 与自己的 ID；工具只排队投递并保留原生审批。发送以 REVIEW_FROM_PEER:${roundId} 开头的简短结论、证据和一项待验证问题；不得伪造身份、扩大权限、转发给群外成员或新建线程。收到本轮 REVIEW_FROM_PEER 时只在本会话回复独立复核与总结，不再唤醒或发给任何成员。每人每轮只发一次，等待用户下一轮指令。如工具、权限或成员验证失败，报告原因，绝不改用其他发送工具。`
  );
}
