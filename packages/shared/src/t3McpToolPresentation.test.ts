import { describe, expect, it } from "vite-plus/test";

import {
  T3_MCP_TOOL_NAMES,
  kupaMcpToolName,
  resolveT3McpToolId,
  resolveT3McpSummaryAction,
  resolveT3McpToolPresentation,
} from "./t3McpToolPresentation.ts";

describe("resolveT3McpToolPresentation", () => {
  it("recognizes every T3 tool across provider prefixes and completion suffixes", () => {
    for (const tool of T3_MCP_TOOL_NAMES) {
      const name = kupaMcpToolName(tool);
      expect(name).not.toMatch(/^t3_/);
      expect(resolveT3McpToolId(name)).toBe(resolveT3McpToolId(tool));
      expect(resolveT3McpToolId(`kupa-code-thread_id_${name}`)).toBe(resolveT3McpToolId(tool));
      const presentation = resolveT3McpToolPresentation(tool);
      for (const prefix of [
        "mcp__t3-code__",
        "mcp__t3_code__",
        "mcp__t3code__",
        "T3-code.",
        "t3code.",
        "t3-code-direct.",
        "kupa-code-direct.",
        "mcp__kupa_code_direct__",
        "Kupa Code Direct ",
        "kupa-code/",
        "mcp__kupa-code__",
        "mcp__t3_code_direct__",
        "t3_code/",
        "t3code:",
        "mcp_t3-code_",
        "T3 Code ",
        "t3-code · ",
      ]) {
        expect(resolveT3McpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveT3McpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
  it("keeps member calls distinct from the project grant API", () => {
    expect(resolveT3McpToolId("kupa_group_message")).toBe("t3_group_send");
    expect(resolveT3McpToolId("kupa_group_send")).toBe("kupa_group_send");
    expect(resolveT3McpToolId("kupa_project_inspect")).toBe("t3_project_read");
    expect(resolveT3McpToolId("kupa_project_read")).toBe("kupa_project_read");
    expect(kupaMcpToolName("t3_other_extension")).toBe("t3_other_extension");
  });
});

describe("resolveT3McpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveT3McpSummaryAction("mcp__t3-code__t3_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveT3McpSummaryAction("t3_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveT3McpSummaryAction("t3_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveT3McpSummaryAction("t3_thread_configure", {})).toBe("thread-configuration");
    expect(resolveT3McpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveT3McpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
