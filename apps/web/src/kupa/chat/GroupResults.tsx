import { part, plural, useGT, useMessages } from "gt-react";
import {
  AppWindowIcon,
  FileCodeIcon,
  FileDiffIcon,
  FileTextIcon,
  GlobeIcon,
  ImageIcon,
  type LucideIcon,
  PackageIcon,
  PaperclipIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { isElectron } from "~/env";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { type ChatFileAttachment, isFileAttachment } from "~/types";
import { GroupMemberAvatar } from "../design/Avatar";
import type { GroupRequirements } from "../gateway/useRequirements";
import { useMemberFolders } from "../gateway/useMemberFolders";
import { openMemberAttachment, openMemberChanges, openMemberFile } from "../gateway/useRoomAccess";
import {
  deriveGroupResults,
  type GroupResults,
  type ResultFile,
  resultFileKind,
  type ResultFileKind,
} from "../model/results";
import type { GroupChat, GroupChatMember, GroupMemberKey, GroupTimelineItem } from "../model/types";
import { RequirementRow } from "./GroupRequirements";
import { useNameList } from "../gateway/useNameList";

const PAGE_SIZE = 100;

const FILE_ICON: Record<ResultFileKind, LucideIcon> = {
  page: GlobeIcon,
  document: FileTextIcon,
  image: ImageIcon,
  package: PackageIcon,
  code: FileCodeIcon,
};

const ROW =
  "flex w-full min-w-0 items-center gap-2.5 px-4 py-2 text-start outline-none enabled:cursor-pointer enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

export function useGroupResults(
  group: GroupChat,
  items: ReadonlyArray<GroupTimelineItem>,
): GroupResults {
  return deriveGroupResults(group, items, useMemberFolders());
}

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Several members changed the same file in this round. Shown before anyone builds on the result. */
export function ContestedFiles({
  group,
  files,
  onOpen,
}: {
  group: GroupChat;
  files: ReadonlyArray<ResultFile>;
  onOpen: () => void;
}) {
  const gt = useGT();
  const nameList = useNameList();
  const [dismissed, setDismissed] = useState("");
  const signature = files.map(({ key, members }) => `${key}|${members.toSorted().join()}`).join();
  if (files.length === 0 || signature === dismissed) return null;
  const names = nameList(
    [...new Set(files.flatMap(({ members }) => members))].flatMap(
      (key) => group.members.find((member) => member.key === key)?.name ?? [],
    ),
  );
  return (
    <div className="px-3 pb-2 sm:px-4">
      <div className="kupa-label flex items-center gap-2 rounded-lg bg-(--warning-surface) py-1.5 ps-3 pe-1.5 text-warning-foreground">
        <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
        <p role="status" className="min-w-0 flex-1 wrap-anywhere">
          {files.length === 1
            ? gt`${{ names }} changed the same file: ${{ files: fileName(files[0]!.path) }}. Check that nothing was overwritten.`
            : gt`${{ names }} changed ${{ count: files.length }} of the same files. Check that nothing was overwritten.`}
        </p>
        <Button size="xs" variant="ghost" onClick={onOpen}>
          {gt`View`}
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Dismiss`}
          onClick={() => setDismissed(signature)}
        >
          <XIcon />
        </Button>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="py-2">
      <h3 className="kupa-label px-4 pb-1 text-muted-foreground">{title}</h3>
      <ul>{children}</ul>
    </section>
  );
}

function Row({
  Icon,
  title,
  detail,
  at,
  makers,
  onOpen,
}: {
  Icon: LucideIcon;
  title: string;
  detail: string | null;
  at: string;
  makers: ReadonlyArray<GroupChatMember>;
  /** Absent when only the member's own chat could show it. */
  onOpen: (() => void) | undefined;
}) {
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}Z`);
  return (
    <li>
      <button type="button" className={ROW} disabled={onOpen === undefined} onClick={onOpen}>
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{title}</span>
          <span className="kupa-label flex min-w-0 gap-1.5 text-muted-foreground">
            {detail === null ? null : <span className="min-w-0 truncate">{detail}</span>}
            <span className="shrink-0">{formatRelativeTimeLabel(at, now, m)}</span>
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          {makers.map((member) => (
            <SharedTooltipTrigger
              key={member.key}
              render={<span role="img" aria-label={member.name} />}
              label={member.name}
            >
              <GroupMemberAvatar member={member} size="sm" />
            </SharedTooltipTrigger>
          ))}
        </span>
      </button>
    </li>
  );
}

/** Everything this group has made, from the steps its members' agents recorded. */
export function GroupResultsPanel({
  group,
  results,
  tracking,
  canOperate,
  onReveal,
  onClose,
}: {
  group: GroupChat;
  results: GroupResults;
  tracking: GroupRequirements;
  canOperate: boolean;
  onReveal: (itemId: string) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const folderOf = useMemberFolders();
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const memberOf = (key: GroupMemberKey) => group.members.find((member) => member.key === key);
  const makers = (keys: ReadonlyArray<GroupMemberKey>) =>
    keys.flatMap((key) => memberOf(key) ?? []);
  const needle = query.trim().toLowerCase();
  const found = (text: string) => needle === "" || text.toLowerCase().includes(needle);
  const files = results.files.filter(({ path }) => found(path));
  const pages = results.pages.filter(({ title }) => found(title));
  const attachments = results.attachments.filter(
    (entry): entry is typeof entry & { readonly attachment: ChatFileAttachment } =>
      isFileAttachment(entry.attachment) && found(entry.attachment.name),
  );
  const total = results.files.length + results.pages.length + results.attachments.length;
  const row = (file: ResultFile) => {
    const [latest] = makers(file.members);
    return (
      <Row
        key={file.key}
        Icon={FILE_ICON[resultFileKind(file.path)]}
        title={fileName(file.path)}
        detail={file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : null}
        at={file.at}
        makers={makers(file.members)}
        onOpen={
          latest !== undefined && file.inside ? () => openMemberFile(latest, file.path) : undefined
        }
      />
    );
  };
  return (
    <aside
      aria-label={gt`Results`}
      className="kupa-slide-in absolute inset-y-0 right-0 z-20 flex w-80 max-w-full flex-col border-l bg-background lg:static lg:z-auto lg:shrink-0"
    >
      <div
        className={cn(
          "flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 border-b px-3 wco:pr-(--workspace-native-controls-inset)",
          isElectron && "drag-region",
        )}
      >
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{gt`Results`}</h2>
        <Button size="icon-sm" variant="ghost" aria-label={gt`Close results`} onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        {tracking.blocked(group.members) === "outdated" &&
        tracking.requirements.length === 0 ? null : (
          <Section title={gt`Requirements`}>
            {tracking.incomplete ? (
              <li role="status" className="kupa-label px-4 py-1 text-warning-foreground">
                {gt`A server in this group cannot be reached, so some requirements or their latest state may be missing.`}
              </li>
            ) : null}
            {tracking.requirements.length === 0 && !tracking.incomplete ? (
              <li className="kupa-label px-4 py-1 text-muted-foreground">
                {gt`Right-click a message you sent and choose "Track as a requirement" to follow its work here.`}
              </li>
            ) : (
              tracking.requirements.map((requirement) => (
                <RequirementRow
                  key={requirement.id}
                  group={group}
                  requirement={requirement}
                  canOperate={canOperate && tracking.canOperateRequirement(requirement)}
                  onChange={tracking.change}
                  onReveal={() => onReveal(requirement.id)}
                />
              ))
            )}
          </Section>
        )}
        <Section title={gt`This round`}>
          {group.members.map((member) => {
            const changed = results.round.filter(({ members }) => members.includes(member.key));
            const folder = folderOf(member);
            // None seen is not none made: a command can change files without the agent saying so.
            const facts = [
              changed.length === 0
                ? null
                : gt`${plural(
                    { count: changed.length },
                    {
                      one: part`${{ count: changed.length }} file changed`,
                      other: part`${{ count: changed.length }} files changed`,
                    },
                  )}`,
              folder === undefined
                ? null
                : member.thread.worktreePath === null
                  ? gt`project folder`
                  : gt`own worktree`,
            ].filter((fact) => fact !== null);
            return (
              <li key={member.key} className="flex items-center gap-2.5 px-4 py-1.5">
                <GroupMemberAvatar member={member} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{member.name}</span>
                  <span className="kupa-label block truncate text-muted-foreground">
                    {facts.join(" · ")}
                  </span>
                </span>
                <Button size="xs" variant="outline" onClick={() => openMemberChanges(member)}>
                  <FileDiffIcon />
                  {gt`Changes`}
                </Button>
              </li>
            );
          })}
        </Section>
        {results.contested.length === 0 ? null : (
          <Section title={gt`Changed by more than one member`}>
            {results.contested.map(row)}
          </Section>
        )}
        {total < 8 ? null : (
          <div className="px-4 py-1">
            <Input
              type="search"
              size="sm"
              aria-label={gt`Search results`}
              placeholder={gt`Search results`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        )}
        {pages.length === 0 ? null : (
          <Section title={gt`Pages in the chat`}>
            {pages.map(({ id, title, at, memberKey }) => (
              <Row
                key={id}
                Icon={AppWindowIcon}
                title={title}
                detail={null}
                at={at}
                makers={makers([memberKey])}
                onOpen={() => onReveal(id)}
              />
            ))}
          </Section>
        )}
        {attachments.length === 0 ? null : (
          <Section title={gt`Files sent in the chat`}>
            {attachments.map(({ id, at, memberKey, attachment }) => {
              const sender = memberOf(memberKey);
              return (
                <Row
                  key={`${id}:${attachment.id}`}
                  Icon={PaperclipIcon}
                  title={attachment.name}
                  detail={null}
                  at={at}
                  makers={makers([memberKey])}
                  onOpen={
                    sender === undefined
                      ? undefined
                      : () => openMemberAttachment(sender, attachment)
                  }
                />
              );
            })}
          </Section>
        )}
        {files.length === 0 ? null : (
          <Section title={gt`Files`}>{files.slice(0, limit).map(row)}</Section>
        )}
        {files.length > limit ? (
          <div className="flex justify-center py-2">
            <Button size="xs" variant="ghost-muted" onClick={() => setLimit(limit + PAGE_SIZE)}>
              {gt`Show more`}
            </Button>
          </div>
        ) : null}
        <p className="kupa-label px-4 pt-2 text-muted-foreground">
          {total === 0
            ? gt`Nothing yet. Files the members edit and pages they draw are listed here.`
            : needle !== "" && files.length + pages.length + attachments.length === 0
              ? gt`Nothing matches.`
              : gt`Covers the loaded messages and files changed with an agent's own edit tools. Files changed by a command are not listed.`}
        </p>
      </div>
    </aside>
  );
}
