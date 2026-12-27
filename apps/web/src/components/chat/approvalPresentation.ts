import { resolveT3McpToolPresentation } from "@t3tools/shared/kupaToolPresentationCopy";
import { type M, msg, type Msg } from "gt-react";

import type { PendingApproval } from "../../session-logic";

export const APPROVAL_PRESENTATION = {
  command: {
    label: msg("Command approval"),
    detailLabel: msg({ context: "noun, shell command awaiting approval" })`Command`,
  },
  "file-change": { label: msg("File change approval"), detailLabel: msg("File change") },
  "file-read": { label: msg("File read approval"), detailLabel: msg("File to read") },
  permission: { label: msg("App permission approval"), detailLabel: msg("Permission request") },
  "mcp-elicitation": { label: msg("App access approval"), detailLabel: msg("App access request") },
} satisfies Record<PendingApproval["requestKind"], { label: string; detailLabel: string | Msg }>;

const CODEX_TOOL_QUESTION = /^Allow the ([\w.-]+) MCP server to run tool "([\w.-]+)"\?$/;

/** Codex asks about every tool in one English sentence that names it by its internal id. */
export function approvalQuestion(detail: string, m: M): string {
  const [, server, tool] = CODEX_TOOL_QUESTION.exec(detail) ?? [];
  if (server === undefined || tool === undefined) return detail;
  const own =
    server === "kupa-code" || server === "kupa-code-direct"
      ? resolveT3McpToolPresentation(tool, undefined, m)
      : null;
  return own === null
    ? m(msg`Allow ${{ server }} to use its tool ${{ tool }}?`)
    : m(msg`Allow “${{ action: own.displayName }}”?`);
}
