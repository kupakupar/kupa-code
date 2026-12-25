import type { ScopedThreadRef } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Switch } from "~/components/ui/switch";
import { FoldNote, FoldPart, FoldSection } from "../design/FoldSection";
import { type ThreadTools as Tools, useThreadTools } from "../gateway/useThreadTools";
import type { ToolSwitch } from "../model/tools";

const SEARCH_FROM = 9;

function ToolRow({
  tool,
  fixed,
  disabled,
  onChange,
}: {
  tool: ToolSwitch;
  /** The agent has no way to leave this one out, so there is nothing to switch. */
  fixed: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  const gt = useGT();
  return (
    <li className="flex min-w-0 items-center gap-2 py-1">
      <SharedTooltipTrigger
        render={<span className="min-w-0 flex-1" />}
        label={tool.detail}
        side="left"
        disabled={tool.detail === ""}
      >
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate text-sm">{tool.name}</span>
          {fixed || tool.on === tool.inSettings ? null : (
            <span className="kupa-meta shrink-0 text-muted-foreground">
              <T context="this switch differs from the settings">this chat only</T>
            </span>
          )}
        </span>
        {tool.detail === "" ? null : (
          <span className="kupa-meta block truncate text-muted-foreground">{tool.detail}</span>
        )}
      </SharedTooltipTrigger>
      {fixed ? null : (
        <Switch
          size="sm"
          checked={tool.on}
          disabled={disabled}
          aria-label={gt`Use ${{ tool: tool.name }} in this chat`}
          onCheckedChange={onChange}
        />
      )}
    </li>
  );
}

function Servers({ tools }: { tools: Tools }) {
  const { servers, ownServers, takesServers, locked, set } = tools;
  return (
    <FoldPart title={<T>MCP servers</T>}>
      {!takesServers ? (
        <FoldNote>
          <T>This agent only loads the servers in its own config.</T>
        </FoldNote>
      ) : servers.length === 0 ? (
        <FoldNote>
          <T>No servers shared through Kupa Code.</T>
        </FoldNote>
      ) : (
        <ul>
          {servers.map((tool) => (
            <ToolRow
              key={tool.name}
              tool={tool}
              fixed={false}
              disabled={locked !== null}
              onChange={(on) => set("mcpServers", tool, on)}
            />
          ))}
        </ul>
      )}
      {ownServers === null ? (
        <FoldNote>
          <T>Servers in this agent's own config are not listed here.</T>
        </FoldNote>
      ) : ownServers.length === 0 ? null : (
        <ul>
          {ownServers.map(({ name, on }) => (
            <li key={name} className="flex min-w-0 items-center gap-2 py-1">
              <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
              <span className="kupa-meta shrink-0 text-muted-foreground">
                {on ? (
                  <T context="where an MCP server is set up">from the agent's config</T>
                ) : (
                  <T context="an MCP server that is switched off">off</T>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </FoldPart>
  );
}

function Skills({ tools }: { tools: Tools }) {
  const gt = useGT();
  const { skills, hidesSkills, locked, set } = tools;
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const shown = skills.filter(({ name, detail }) =>
    `${name}\n${detail}`.toLowerCase().includes(wanted),
  );
  return (
    <FoldPart
      title={
        hidesSkills && skills.length > 0 ? (
          gt`Skills (${{ on: skills.filter(({ on }) => on).length }} of ${{ count: skills.length }} on)`
        ) : (
          <T>Skills</T>
        )
      }
    >
      {skills.length === 0 ? (
        <FoldNote>
          <T>No skills found for this agent.</T>
        </FoldNote>
      ) : null}
      {skills.length > 0 && !hidesSkills ? (
        <FoldNote>
          <T>This agent loads all of its skills. Single ones cannot be switched off.</T>
        </FoldNote>
      ) : null}
      {skills.length < SEARCH_FROM ? null : (
        <Input
          type="search"
          size="sm"
          aria-label={gt`Search skills`}
          placeholder={gt`Search skills`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {shown.length === 0 && skills.length > 0 ? (
        <FoldNote role="status">
          <T>No skills match</T>
        </FoldNote>
      ) : (
        <ul className="-me-3 max-h-72 overflow-y-auto pe-3">
          {shown.map((tool) => (
            <ToolRow
              key={tool.name}
              tool={tool}
              fixed={!hidesSkills}
              disabled={locked !== null}
              onChange={(on) => set("skills", tool, on)}
            />
          ))}
        </ul>
      )}
    </FoldPart>
  );
}

function ToolsList({ threadRef }: { threadRef: ScopedThreadRef }) {
  const tools = useThreadTools(threadRef);
  if (tools.state === "loading") {
    return (
      <FoldNote role="status">
        <T>Reading the tools…</T>
      </FoldNote>
    );
  }
  if (tools.state === "failed") {
    return (
      <div className="flex items-center justify-between gap-2">
        <FoldNote role="alert">
          <T>The tools could not be read.</T>
        </FoldNote>
        <Button size="xs" variant="outline" onClick={tools.refresh}>
          <T>Try again</T>
        </Button>
      </div>
    );
  }
  return (
    <>
      <FoldNote>
        {tools.locked === "running" ? (
          <T>A session keeps the tools it started with. They can be changed once it is idle.</T>
        ) : tools.locked === "readonly" ? (
          <T>You can view these tools but not change them.</T>
        ) : (
          <T>Changes apply to this chat only, from the next message.</T>
        )}
      </FoldNote>
      <Servers tools={tools} />
      <Skills tools={tools} />
      <Button
        size="xs"
        variant="outline"
        className="self-start"
        render={
          <Link
            to="/settings/providers"
            search={{
              environmentId: threadRef.environmentId,
              instanceId: tools.instanceId,
              tab: "mcp",
            }}
          />
        }
      >
        <T>Set up for every chat</T>
      </Button>
    </>
  );
}

/** What the agent of a thread can use, with switches that count for this thread alone. */
export function ThreadTools({ threadRef }: { threadRef: ScopedThreadRef }) {
  return (
    <FoldSection title={<T>Skills and MCP</T>}>
      <ToolsList threadRef={threadRef} />
    </FoldSection>
  );
}
