import { describe, expect, it } from "vite-plus/test";

import { isOn, switchTool } from "./tools";

describe("switchTool", () => {
  it("keeps the other switches, and follows the settings again once they agree", () => {
    const start = { mcpServers: { github: false }, skills: { Review: false } };
    const off = switchTool(start, "skills", { name: "deploy", inSettings: true }, false);
    expect(off).toEqual({
      mcpServers: { github: false },
      skills: { Review: false, deploy: false },
    });
    expect(isOn(off, "skills", "review", true)).toBe(false);
    expect(switchTool(off, "skills", { name: "review", inSettings: true }, true)).toEqual({
      mcpServers: { github: false },
      skills: { deploy: false },
    });
  });
});
