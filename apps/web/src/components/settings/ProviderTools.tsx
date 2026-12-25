import { useAtomValue } from "@effect/atom-react";
import {
  dedupeProviderSkillsByName,
  resolveProviderSkillsForCwd,
  resolveProviderSkillSourceKind,
  resolveProviderSlashCommandsForCwd,
} from "@t3tools/client-runtime/providerSkills";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { writeAgentMcpServerOff } from "@t3tools/client-runtime/state/server";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  mcpServerTransportSummary,
  type ProviderDriverKind,
  type ServerProvider,
  type ServerProviderSkill,
} from "@t3tools/contracts";
import { isAgentMcpServerOff } from "@t3tools/shared/agentTools";
import { Link } from "@tanstack/react-router";
import { msg, part, plural, useGT, useMessages } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useOpenInPreferredEditor } from "../../editorPreferences";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useProviderWorkspaceSnapshotRefresh } from "../chat/useProviderWorkspaceSnapshotRefresh";
import { McpServerIcon } from "../McpServerIcon";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";

export type ProviderDetailTab = "general" | "models" | "mcp" | "skills" | "commands";

/** What one agent's settings are divided into. Its own tools are only known while it is on. */
export function ProviderDetailTabs({
  tab,
  showTools,
  onChange,
}: {
  readonly tab: ProviderDetailTab;
  readonly showTools: boolean;
  readonly onChange: (tab: ProviderDetailTab) => void;
}) {
  const gt = useGT();
  const tabs: ReadonlyArray<{ readonly value: ProviderDetailTab; readonly label: string }> = [
    { value: "general", label: gt({ context: "tab with an agent's main settings" })`General` },
    { value: "models", label: gt`Models` },
    ...(showTools
      ? ([
          { value: "mcp", label: "MCP" },
          { value: "skills", label: gt`Skills` },
          { value: "commands", label: gt`Commands` },
        ] as const)
      : []),
  ];
  return (
    <div className="px-3 sm:px-4">
      <ToggleGroup
        aria-label={gt`Agent settings`}
        value={[tab]}
        onValueChange={(next) => {
          const picked = tabs.find(({ value }) => value === next[0]);
          if (picked !== undefined) onChange(picked.value);
        }}
      >
        {tabs.map(({ value, label }) => (
          <Toggle key={value} value={value}>
            {label}
          </Toggle>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** MCP servers this agent loads from its own config files. */
export function ProviderMcpSection({
  environmentId,
  driver,
  displayName,
}: {
  readonly environmentId: EnvironmentId;
  readonly driver: ProviderDriverKind;
  readonly displayName: string;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    serverEnvironment.agentMcpServers({ environmentId, input: {} }),
    useMessages(),
  );
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  const settings = config?.settings;
  const serversOff = settings?.disabledAgentMcpServers ?? [];
  const setOff = (server: string, off: boolean) => {
    if (config?.environment.capabilities.agentMcpServerUpdates === true) {
      void updateSettings({
        environmentId,
        input: { patch: { setAgentMcpServerOff: { name: server, off } } },
      });
      return;
    }
    void writeAgentMcpServerOff(environmentId, serversOff, { server, off }, (next) =>
      updateSettings({ environmentId, input: { patch: { disabledAgentMcpServers: next } } }),
    );
  };
  const servers = (query.data?.servers ?? []).flatMap((server) => {
    const sources = server.sources.filter((source) => source.driver === driver);
    return sources.length === 0 ? [] : [{ server, sources }];
  });
  const shared = Object.entries(settings?.mcpServers ?? {});
  return (
    <>
      <SettingsSection
        title={gt`From ${{ provider: displayName }}'s own config`}
        description={gt`Turning a server off here skips it in Kupa Code for every agent that has one with this name. The agent's own files stay as they are.`}
      >
        {servers.map(({ server, sources }) => {
          const offInAgent = sources.every((source) => source.disabled === true);
          const off =
            settings !== undefined &&
            isAgentMcpServerOff(
              {
                disabledAgentMcpServers: serversOff,
                mcpServers: settings.mcpServers,
                projectSettingsOverrides: settings.projectSettingsOverrides,
              },
              server.name,
            );
          return (
            <SettingsRow
              key={`${server.name}\n${sources.map(({ file, project }) => `${file}:${project ?? ""}`).join("\n")}`}
              title={
                <span className="inline-flex min-w-0 items-center gap-2">
                  <McpServerIcon icon={server.icon} command={server.transport?.type === "stdio"} />
                  <span className="truncate">{server.name}</span>
                </span>
              }
              description={
                <>
                  <span className="block font-mono text-xs wrap-anywhere">
                    {server.transport === undefined
                      ? gt`SSE transport`
                      : mcpServerTransportSummary(server.transport)}
                  </span>
                  <span className="block text-xs wrap-anywhere">
                    {sources.map(({ file, project }) => project ?? file).join(", ")}
                  </span>
                </>
              }
              control={
                offInAgent ? (
                  <Badge variant="secondary" size="sm">
                    {gt`Off in the agent's config`}
                  </Badge>
                ) : (
                  <Switch
                    checked={!off}
                    disabled={!canWrite || settings === undefined}
                    onCheckedChange={(checked) => setOff(server.name, !checked)}
                    aria-label={gt`Use ${{ server: server.name }} in Kupa Code`}
                  />
                )
              }
            />
          );
        })}
        {servers.length > 0 ? null : query.data !== null ? (
          <SettingsRow
            title={gt`No MCP servers found`}
            description={gt`${{ provider: displayName }}'s config files name none.`}
          />
        ) : query.error === null ? (
          <SettingsRow title={<ScanningLabel>{gt`Reading the config files…`}</ScanningLabel>} />
        ) : (
          <SettingsRow
            title={gt`Couldn't read the config files`}
            description={<span role="alert">{query.error}</span>}
            control={
              <Button variant="outline" size="sm" onClick={() => query.refresh()}>
                {gt`Try again`}
              </Button>
            }
          />
        )}
      </SettingsSection>
      <SettingsSection title={gt`Shared through Kupa Code`}>
        <SettingsRow
          title={
            shared.length === 0
              ? gt`No shared MCP servers`
              : gt`${plural(
                  { count: shared.length },
                  {
                    one: part`${{ count: shared.length }} shared MCP server`,
                    other: part`${{ count: shared.length }} shared MCP servers`,
                  },
                )}`
          }
          description={
            shared.length === 0
              ? gt`Servers added once in MCP settings reach every agent.`
              : shared.map(([name]) => name).join(", ")
          }
          control={
            <Button size="sm" variant="outline" render={<Link to="/settings/tools" replace />}>
              {gt`Manage`}
            </Button>
          }
        />
      </SettingsSection>
    </>
  );
}

function ScanningLabel({ children }: { readonly children: ReactNode }) {
  return (
    <span role="status" className="inline-flex items-center gap-2">
      <Spinner size="sm" tone="muted" />
      {children}
    </span>
  );
}

/**
 * Agents find skills and commands per folder, so these lists follow one project the user picks. The
 * machine's own are part of every project's.
 */
function useProjectCatalog(environmentId: EnvironmentId, provider: ServerProvider) {
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && project.archivedAt == null,
  );
  const [pickedId, setPickedId] = useState<string | null>(null);
  const project = projects.find(({ id }) => id === pickedId) ?? projects[0];
  const cwd = project?.workspaceRoot ?? null;
  const { scanning } = useProviderWorkspaceSnapshotRefresh({
    environmentId,
    gitCwd: cwd,
    instanceId: provider.instanceId,
  });
  return { projects, project, cwd, scanning, pick: setPickedId };
}

function CatalogToolbar({
  catalog,
  count,
  query,
  onQueryChange,
}: {
  readonly catalog: ReturnType<typeof useProjectCatalog>;
  readonly count: number;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
}) {
  const gt = useGT();
  const { projects, project, pick } = catalog;
  if (projects.length < 2 && count < 8) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 px-3 sm:px-4">
      <Input
        type="search"
        size="sm"
        className="min-w-40 flex-1"
        aria-label={gt({ context: "search box placeholder" })`Search`}
        placeholder={gt({ context: "search box placeholder" })`Search`}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
      />
      {project === undefined || projects.length < 2 ? null : (
        <Select value={project.id} onValueChange={(value) => pick(value)}>
          <SelectTrigger size="sm" className="max-w-56" aria-label={gt`Project`}>
            <SelectValue>{project.title}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {projects.map(({ id, title }) => (
              <SelectItem key={id} value={id}>
                {title}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      )}
    </div>
  );
}

const matchesQuery = (query: string, ...texts: ReadonlyArray<string | undefined>) => {
  const needle = query.trim().toLowerCase();
  return needle === "" || texts.some((text) => text?.toLowerCase().includes(needle) === true);
};

const SKILL_SOURCE_COPY = {
  project: msg("In this project"),
  repo: msg("In this project"),
  personal: msg("Yours"),
  system: msg("Built in"),
  app: msg("From a plugin"),
  other: msg("Other"),
};

/** Claude names a plugin's skills "plugin:skill"; other agents only show it in the path. */
function skillPlugin(skill: ServerProviderSkill): string | null {
  const at = skill.name.indexOf(":");
  return at > 0 ? skill.name.slice(0, at) : null;
}

export function ProviderSkillsSection({
  environmentId,
  provider,
}: {
  readonly environmentId: EnvironmentId;
  readonly provider: ServerProvider;
}) {
  const gt = useGT();
  const m = useMessages();
  const [query, setQuery] = useState("");
  const catalog = useProjectCatalog(environmentId, provider);
  const editors =
    useAtomValue(serverEnvironment.configValueAtom(environmentId))?.availableEditors ?? [];
  const openInEditor = useOpenInPreferredEditor(environmentId, editors);
  const skills = dedupeProviderSkillsByName(resolveProviderSkillsForCwd(provider, catalog.cwd));
  const groups = new Map<string, ServerProviderSkill[]>();
  for (const skill of skills) {
    if (!matchesQuery(query, skill.name, skill.displayName, skill.description)) continue;
    const plugin = skillPlugin(skill);
    const title =
      plugin === null
        ? m(SKILL_SOURCE_COPY[resolveProviderSkillSourceKind(skill)])
        : gt`Plugin: ${{ plugin }}`;
    groups.set(title, [...(groups.get(title) ?? []), skill]);
  }
  const open = async (skill: ServerProviderSkill) => {
    const result = await openInEditor(skill.path);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: gt`Could not open the skill`,
      ...(error instanceof Error ? { description: error.message } : {}),
    });
  };
  return (
    <>
      <CatalogToolbar
        catalog={catalog}
        count={skills.length}
        query={query}
        onQueryChange={setQuery}
      />
      {[...groups].map(([title, group]) => (
        <SettingsSection key={title} title={title}>
          {group.map((skill) => (
            <SettingsRow
              key={skill.path}
              title={
                <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
                  <span className="wrap-anywhere">{skill.displayName ?? skill.name}</span>
                  {skill.enabled ? null : (
                    <Badge variant="secondary" size="sm">
                      {gt({ context: "a skill that is switched off" })`Off`}
                    </Badge>
                  )}
                  {skill.userInvocationOnly ? (
                    <Badge variant="secondary" size="sm">
                      {gt`Only when you ask`}
                    </Badge>
                  ) : null}
                </span>
              }
              description={
                <span className="line-clamp-2">{skill.shortDescription ?? skill.description}</span>
              }
              control={
                editors.length === 0 ? undefined : (
                  <SharedTooltipTrigger
                    render={
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt`Open ${{ skill: skill.name }} in the editor`}
                        onClick={() => void open(skill)}
                      >
                        <ExternalLinkIcon />
                      </Button>
                    }
                    label={skill.path}
                    variant="code"
                  />
                )
              }
            />
          ))}
        </SettingsSection>
      ))}
      {groups.size > 0 ? null : (
        <SettingsSection title={gt`Skills`} hideTitle>
          <SettingsRow
            title={
              catalog.scanning ? (
                <ScanningLabel>{gt`Looking for skills…`}</ScanningLabel>
              ) : skills.length > 0 ? (
                gt`No skills match`
              ) : (
                gt`No skills found`
              )
            }
          />
        </SettingsSection>
      )}
    </>
  );
}

export function ProviderCommandsSection({
  environmentId,
  provider,
}: {
  readonly environmentId: EnvironmentId;
  readonly provider: ServerProvider;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const catalog = useProjectCatalog(environmentId, provider);
  const commands = resolveProviderSlashCommandsForCwd(provider, catalog.cwd);
  const shown = commands.filter(({ name, description }) => matchesQuery(query, name, description));
  return (
    <>
      <CatalogToolbar
        catalog={catalog}
        count={commands.length}
        query={query}
        onQueryChange={setQuery}
      />
      <SettingsSection
        title={gt`Commands`}
        description={gt`Type / in this agent's chat to use one.`}
      >
        {shown.map(({ name, description, input }) => (
          <SettingsRow
            key={name}
            title={
              <code className="font-mono text-sm">
                /{name}
                {input?.hint ? <span className="text-muted-foreground"> {input.hint}</span> : null}
              </code>
            }
            description={description}
          />
        ))}
        {shown.length > 0 ? null : (
          <SettingsRow
            title={
              catalog.scanning ? (
                <ScanningLabel>{gt`Looking for commands…`}</ScanningLabel>
              ) : commands.length > 0 ? (
                gt`No commands match`
              ) : (
                gt`No commands found`
              )
            }
          />
        )}
      </SettingsSection>
    </>
  );
}
