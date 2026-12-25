import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  KUPA_ISOLATED_CODEX_INSTANCE_ID,
  type ProviderInstanceId,
  type ScopedThreadRef,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import { isAgentMcpServerOff } from "@t3tools/shared/agentTools";
import { isSameOrInsideProjectPath } from "@t3tools/shared/path";
import { useGT } from "gt-react";
import { useState } from "react";

import { useProjects, useQuietThreadShell, useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { isThreadRunning } from "../model/rooms";
import { isOn, switchTool, type ToolKind, type ToolSwitch } from "../model/tools";
import { useFailureToast } from "./useFailureToast";

/** Agents that can hide one skill. The others load all of them whatever a switch says. */
const HIDES_SKILLS: ReadonlySet<string> = new Set(["claudeAgent", "codex", "opencode"]);
/** Agents that take no MCP servers from the app, only the ones in their own config. */
const OWN_MCP_ONLY: ReadonlySet<string> = new Set(["muse", "pi"]);

export interface ThreadTools {
  readonly instanceId: ProviderInstanceId | undefined;
  readonly state: "loading" | "failed" | "ready";
  readonly servers: ReadonlyArray<ToolSwitch>;
  readonly skills: ReadonlyArray<ToolSwitch>;
  /** Servers from the agent's own config, or null when that config is not the one that was read. */
  readonly ownServers: ReadonlyArray<{ readonly name: string; readonly on: boolean }> | null;
  readonly takesServers: boolean;
  readonly hidesSkills: boolean;
  /** Why nothing can be switched now, or null when it can. */
  readonly locked: "readonly" | "running" | "saving" | null;
  readonly refresh: () => void;
  readonly set: (kind: ToolKind, tool: ToolSwitch, on: boolean) => void;
}

/** The MCP servers and skills the thread's next session gets, with this thread's own switches. */
export function useThreadTools(threadRef: ScopedThreadRef): ThreadTools {
  const gt = useGT();
  const report = useFailureToast();
  const { environmentId, threadId } = threadRef;
  const thread = useQuietThreadShell(threadRef);
  const config = useServerConfigs().get(environmentId) ?? null;
  const root = useProjects().find(
    (project) => project.environmentId === environmentId && project.id === thread?.projectId,
  )?.workspaceRoot;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const setOverrides = useOrchestrationCommand(threadEnvironment.setToolOverrides, {
    reportFailure: false,
  });
  const [saving, setSaving] = useState(false);
  const list = useEnvironmentQuery(
    serverEnvironment.toolsList({ environmentId, input: { threadId } }),
  );
  const agents = useEnvironmentQuery(
    serverEnvironment.agentMcpServers({ environmentId, input: {} }),
  );

  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const instanceId = thread?.modelSelection.instanceId;
  const driver = providers.find((entry) => entry.instanceId === instanceId)?.driver ?? "";
  const folder = thread?.worktreePath ?? root;
  const overrides: ThreadToolOverrides = thread?.source.toolOverrides ?? {};
  const tools = (
    kind: ToolKind,
    entries: ReadonlyArray<{ name: string; detail: string; settingsEnabled: boolean }>,
  ) =>
    entries.map(({ name, detail, settingsEnabled }): ToolSwitch => {
      const on = isOn(overrides, kind, name, settingsEnabled);
      return { name, detail, inSettings: settingsEnabled, on };
    });

  const { data } = list;
  const settings = config?.settings;
  return {
    instanceId,
    state: data !== null && config !== null ? "ready" : list.error !== null ? "failed" : "loading",
    servers: tools(
      "mcpServers",
      (data?.mcpServers ?? []).map((server) => ({ ...server, detail: server.summary })),
    ),
    skills: tools(
      "skills",
      (data?.skills ?? [])
        .filter(({ providers }) => instanceId !== undefined && providers.includes(instanceId))
        .map((skill) => ({ ...skill, detail: skill.description ?? "" })),
    ),
    ownServers:
      instanceId === KUPA_ISOLATED_CODEX_INSTANCE_ID || agents.data === null
        ? null
        : agents.data.servers.flatMap(({ name, sources }) => {
            const loaded = sources.filter(
              (source) =>
                source.driver === driver &&
                (source.project === undefined ||
                  (folder !== undefined && isSameOrInsideProjectPath(source.project, folder))),
            );
            if (loaded.length === 0) return [];
            const off =
              loaded.every(({ disabled }) => disabled === true) ||
              (settings !== undefined && isAgentMcpServerOff(settings, name));
            return { name, on: !off };
          }),
    takesServers: !OWN_MCP_ONLY.has(driver),
    hidesSkills: HIDES_SKILLS.has(driver),
    locked: !canOperate
      ? "readonly"
      : saving
        ? "saving"
        : thread === null || isThreadRunning(thread)
          ? "running"
          : null,
    refresh: () => {
      list.refresh();
      agents.refresh();
    },
    set: (kind, tool, on) => {
      setSaving(true);
      const toolOverrides = switchTool(overrides, kind, tool, on);
      void setOverrides({ environmentId, input: { threadId, toolOverrides } }).then((result) => {
        setSaving(false);
        if (result._tag === "Failure") report(gt`Could not change the tools`, result);
      });
    },
  };
}
