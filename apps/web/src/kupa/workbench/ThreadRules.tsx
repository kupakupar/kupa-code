import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  CircleHelpIcon,
  FileTextIcon,
  type LucideIcon,
  RefreshCwIcon,
  RotateCwIcon,
} from "lucide-react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { FoldNote, FoldPart, FoldSection } from "../design/FoldSection";
import { useThreadRules } from "../gateway/useThreadRules";
import type { RuleFile, RuleGroupKind } from "../model/rules";

const GROUP_TITLE: Record<RuleGroupKind, Parameters<ReturnType<typeof useMessages>>[0]> = {
  project: msg("Project rules"),
  global: msg("Global rules"),
  source: msg("Your original global rules"),
};

const STATUS: Record<
  RuleFile["status"],
  { Icon: LucideIcon; label: Parameters<ReturnType<typeof useMessages>>[0]; tone: string }
> = {
  loaded: {
    Icon: CheckIcon,
    label: msg({ context: "a rule file the agent session has read" })`Loaded`,
    tone: "text-success-foreground",
  },
  pendingRestart: {
    Icon: RotateCwIcon,
    label: msg("Needs a restart"),
    tone: "text-warning-foreground",
  },
  unknown: { Icon: CircleHelpIcon, label: msg("Not confirmed"), tone: "text-muted-foreground" },
};

/** The end of a path says which folder it is; the start is the same for all of them. */
const shortFolder = (folder: string) => {
  const parts = folder.split(/[/\\]/);
  return parts.length < 4 ? folder : `…/${parts.slice(-2).join("/")}`;
};

function RuleRow({ file, onOpen }: { file: RuleFile; onOpen: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}Z`);
  const { Icon, label, tone } = STATUS[file.status];
  const detail =
    file.presence === "unreadable"
      ? gt`Could not be read`
      : file.presence === "deleted"
        ? gt`Deleted after the session loaded it`
        : file.status === "pendingRestart"
          ? gt`Changed after the session loaded it`
          : file.modifiedAt === null
            ? null
            : gt`Changed ${{ time: formatRelativeTimeLabel(file.modifiedAt, now, m) }}`;
  return (
    <li>
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            disabled={file.presence !== "present"}
            onClick={onOpen}
            className="kupa-corner -mx-2 flex w-[calc(100%+1rem)] min-w-0 items-center gap-2 px-2 py-1.5 text-start outline-none enabled:cursor-pointer enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          />
        }
        label={file.path}
        side="left"
        variant="code"
      >
        <FileTextIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{file.name}</span>
          {detail === null ? null : (
            <span className="kupa-meta block truncate text-muted-foreground">{detail}</span>
          )}
        </span>
        <span className={cn("kupa-label flex shrink-0 items-center gap-1", tone)}>
          <Icon aria-hidden className="size-3.5" />
          {m(label)}
        </span>
      </SharedTooltipTrigger>
    </li>
  );
}

function RulesList({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const m = useMessages();
  const { state, groups, refresh, open, restart } = useThreadRules(threadRef);
  const files = groups.flatMap((group) => group.files);
  const stale = files.some(({ status }) => status === "pendingRestart");
  const reported = files.some(({ status }) => status !== "unknown");

  if (state === "loading") {
    return (
      <FoldNote role="status">
        <T>Reading the rules…</T>
      </FoldNote>
    );
  }
  if (state === "outdated") {
    return (
      <FoldNote>
        <T>Update Kupa Code on this environment to see its rules here.</T>
      </FoldNote>
    );
  }
  if (state === "failed") {
    return (
      <div className="flex items-center justify-between gap-2">
        <FoldNote role="alert">
          <T>The rules could not be read.</T>
        </FoldNote>
        <Button size="xs" variant="outline" onClick={refresh}>
          <T>Try again</T>
        </Button>
      </div>
    );
  }
  if (state === "unavailable") {
    return (
      <FoldNote>
        <T>Kupa Code cannot tell which rule files this agent uses.</T>
      </FoldNote>
    );
  }
  return (
    <>
      {groups.map(({ kind, folder, files: own, missing }) => (
        <FoldPart
          key={kind}
          title={
            <>
              <span className="shrink-0">{m(GROUP_TITLE[kind])}</span>
              <SharedTooltipTrigger
                render={<span className="min-w-0 truncate ps-1.5 opacity-70" />}
                label={folder}
                variant="code"
              >
                {shortFolder(folder)}
              </SharedTooltipTrigger>
            </>
          }
        >
          {own.length === 0 ? null : (
            <ul>
              {own.map((file) => (
                <RuleRow key={file.path} file={file} onOpen={() => open(file.path)} />
              ))}
            </ul>
          )}
          {missing.length === 0 ? null : (
            <p className="kupa-meta wrap-anywhere text-muted-foreground">
              {gt`Not there: ${{ files: missing.join(", ") }}`}
            </p>
          )}
        </FoldPart>
      ))}
      {state === "partial" ? (
        <FoldNote>
          <T>Some places could not be read, so rules may be missing here.</T>
        </FoldNote>
      ) : null}
      {files.length > 0 && !reported ? (
        <FoldNote>
          <T>
            This session has not said which files it loaded, so none of them can be shown as in
            effect.
          </T>
        </FoldNote>
      ) : null}
      {stale ? (
        <FoldNote>
          <T>
            The session still works with what it loaded. A restart makes it read the files again.
          </T>
        </FoldNote>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs" variant="outline" onClick={refresh}>
          <RefreshCwIcon />
          <T>Check again</T>
        </Button>
        {stale ? (
          <Button
            size="xs"
            variant="outline"
            disabled={restart === null}
            onClick={restart ?? undefined}
          >
            <RotateCwIcon />
            <T>Restart the session</T>
          </Button>
        ) : null}
      </div>
    </>
  );
}

/** Which rule files the agent of a thread works by. Kupa only reads them. */
export function ThreadRules({ threadRef }: { threadRef: ScopedThreadRef }) {
  return (
    <FoldSection title={<T context="instruction files such as AGENTS.md">Rules</T>}>
      <RulesList threadRef={threadRef} />
    </FoldSection>
  );
}
