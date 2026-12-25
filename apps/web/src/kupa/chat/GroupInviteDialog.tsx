import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { threadGroupName } from "@t3tools/client-runtime/state/thread-groups";
import type { ModelSelection, RuntimeMode } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { PlusIcon, Trash2Icon, UsersIcon } from "lucide-react";
import { useState } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { randomUUID } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { resolveCompatibleRuntimeMode } from "~/components/chat/runtimeModeConfig";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { isUntitled } from "~/kupa/model/rooms";
import type { GroupChat, GroupChatController, GroupChatId, GroupInvite } from "~/kupa/model/types";
import {
  GroupMemberFields,
  MemberField,
  useMemberModelOptions,
} from "~/kupa/chat/GroupMemberFields";
import { useProjectBranch } from "~/kupa/gateway/useProjectBranch";
import { useInvitableThreads } from "~/kupa/gateway/useRooms";
import { useNameList } from "../gateway/useNameList";

const MAX_SHOWN_THREADS = 50;

interface NewMember {
  readonly key: string;
  readonly name: string;
  /** Null follows the project's defaults. */
  readonly selection: ModelSelection | null;
  readonly runtimeMode: RuntimeMode | null;
}

const newMember = (): NewMember => ({
  key: randomUUID(),
  name: "",
  selection: null,
  runtimeMode: null,
});

const projectKey = (project: EnvironmentProject) => `${project.environmentId}:${project.id}`;

function InviteForm({
  group,
  controller,
  projects,
  onClose,
  onCreated,
}: {
  group: GroupChat | null;
  controller: GroupChatController;
  projects: readonly [EnvironmentProject, ...EnvironmentProject[]];
  onClose: () => void;
  onCreated: (id: GroupChatId) => void;
}) {
  const gt = useGT();
  const nameList = useNameList();
  const { environments } = useEnvironments();
  const invitable = useInvitableThreads(controller.groupEnvironmentIds, group?.id ?? null);
  const [name, setName] = useState("");
  const [members, setMembers] = useState<ReadonlyArray<NewMember>>(() => [newMember()]);
  const [pickedIds, setPickedIds] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [pickedProject, setPickedProject] = useState<string | null>(null);
  // A new member usually belongs where the group already works.
  const groupThread = group?.members[0]?.thread;
  const project =
    projects.find((candidate) => projectKey(candidate) === pickedProject) ??
    projects.find(
      (candidate) =>
        candidate.environmentId === groupThread?.environmentId &&
        candidate.id === groupThread?.projectId,
    ) ??
    projects[0];
  const { entries, defaultSelection, readySelections, unfinishedAgents, defaultRuntimeMode } =
    useMemberModelOptions(project.environmentId, project);

  const branch = useProjectBranch(project);
  const [ownFolders, setOwnFolders] = useState(false);
  const worktree =
    ownFolders && branch !== null
      ? { projectFolder: project.workspaceRoot, fromBranch: branch }
      : null;

  const environmentLabel = (candidate: EnvironmentProject) =>
    environments.find((environment) => environment.environmentId === candidate.environmentId)
      ?.label ?? candidate.environmentId;
  const projectLabel = (candidate: EnvironmentProject) =>
    controller.groupEnvironmentIds.length > 1
      ? `${candidate.title} · ${environmentLabel(candidate)}`
      : candidate.title;
  const providerName = (selection: ModelSelection | null) =>
    entries.find((entry) => entry.instanceId === selection?.instanceId)?.displayName ?? "";

  const chosenAgents = new Set(
    members.map((member) => (member.selection ?? defaultSelection)?.instanceId),
  );
  const missingAgents = readySelections.filter(({ instanceId }) => !chosenAgents.has(instanceId));

  const threadId = (thread: (typeof invitable)[number]) => `${thread.environmentId}:${thread.id}`;
  const needle = query.trim().toLowerCase();
  const matching = invitable
    .filter((thread) => thread.title.toLowerCase().includes(needle))
    .toSorted((a, b) =>
      (b.latestUserMessageAt ?? b.createdAt).localeCompare(a.latestUserMessageAt ?? a.createdAt),
    );
  const picked = invitable.filter((thread) => pickedIds.has(threadId(thread)));

  const invites: ReadonlyArray<GroupInvite> = [
    ...members.flatMap((member): GroupInvite[] => {
      const selection = member.selection ?? defaultSelection;
      if (selection === null) return [];
      const entry = entries.find((candidate) => candidate.instanceId === selection.instanceId);
      return [
        {
          kind: "new",
          draft: {
            environmentId: project.environmentId,
            projectId: project.id,
            name: member.name.trim() || providerName(selection) || selection.model,
            modelSelection: selection,
            runtimeMode: resolveCompatibleRuntimeMode(
              member.runtimeMode ?? defaultRuntimeMode,
              entry?.snapshot.supportedRuntimeModes,
            ).mode,
            worktree,
          },
        },
      ];
    }),
    ...picked.map((thread) => ({ kind: "thread" as const, thread })),
  ];
  const ready =
    !busy &&
    invites.length > 0 &&
    invites.length === members.length + picked.length &&
    (group !== null || threadGroupName(name) !== null);

  const change = (key: string, next: Partial<NewMember>) =>
    setMembers((current) =>
      current.map((member) => (member.key === key ? { ...member, ...next } : member)),
    );

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    if (group !== null) {
      await controller.invite(group, invites);
      // Those who did join would join twice on a retry, so failures are left to their messages.
      onClose();
      return;
    }
    const created = await controller.createGroup(name, invites);
    setBusy(false);
    if (created !== null) onCreated(created);
  };

  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {group === null ? <T>New group</T> : gt`Invite to ${{ name: group.name }}`}
        </DialogTitle>
        <DialogDescription>
          <T>
            Each member is its own session. Members of one project share its folder unless you give
            them separate ones.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-5">
          {group === null ? (
            <MemberField label={<T>Group name</T>}>
              <Input
                autoFocus
                dir="auto"
                aria-label={gt`Group name`}
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </MemberField>
          ) : null}
          <MemberField label={<T>Project for new members</T>}>
            <Select
              value={projectKey(project)}
              disabled={busy}
              onValueChange={(next) => {
                if (next === null || next === projectKey(project)) return;
                setPickedProject(next);
                // Another project may offer other providers, models, and permissions.
                setMembers((current) =>
                  current.map((member) => ({ ...member, selection: null, runtimeMode: null })),
                );
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Project for new members`}>
                <SelectValue>{projectLabel(project)}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {projects.map((candidate) => (
                  <SelectItem key={projectKey(candidate)} value={projectKey(candidate)}>
                    {projectLabel(candidate)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </MemberField>
          <MemberField label={<T>Folder for new members</T>}>
            <Select
              value={worktree === null ? "shared" : "separate"}
              disabled={busy || branch === null}
              onValueChange={(next) => setOwnFolders(next === "separate")}
            >
              <SelectTrigger size="sm" aria-label={gt`Folder for new members`}>
                <SelectValue>
                  {worktree === null ? (
                    <T>Share the project folder</T>
                  ) : (
                    <T>A separate Git worktree each</T>
                  )}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="shared">
                  <T>Share the project folder</T>
                </SelectItem>
                <SelectItem value="separate">
                  <T>A separate Git worktree each</T>
                </SelectItem>
              </SelectPopup>
            </Select>
            <p className="kupa-meta text-muted-foreground">
              {branch === null ? (
                <T>Separate folders need a project that is a Git repository on a branch.</T>
              ) : worktree === null ? (
                <T>
                  Everyone sees the same files at once. Edits to one file can overwrite each other.
                </T>
              ) : (
                gt`Each member starts a branch of its own from ${{ branch }}. Uncommitted changes are not copied.`
              )}
            </p>
          </MemberField>
          {defaultSelection === null ? (
            <p className="text-sm text-warning">
              <T>
                No provider is ready in this project. Set one up in{" "}
                <Link to="/settings/providers" className="underline underline-offset-2">
                  Settings → Providers
                </Link>
                .
              </T>
            </p>
          ) : (
            members.map((member) => {
              const selection = member.selection ?? defaultSelection;
              return (
                <fieldset
                  key={member.key}
                  disabled={busy}
                  className="flex min-w-0 flex-col gap-3 rounded-lg border p-3"
                >
                  <div className="flex items-center gap-2">
                    <Input
                      size="sm"
                      dir="auto"
                      aria-label={gt`Member name`}
                      placeholder={providerName(selection) || gt`Member name`}
                      maxLength={80}
                      value={member.name}
                      onChange={(event) => change(member.key, { name: event.target.value })}
                    />
                    <Button
                      size="icon-sm"
                      variant="ghost-destructive"
                      aria-label={gt`Remove this new member`}
                      onClick={() =>
                        setMembers((current) =>
                          current.filter((candidate) => candidate.key !== member.key),
                        )
                      }
                    >
                      <Trash2Icon />
                    </Button>
                  </div>
                  <GroupMemberFields
                    environmentId={project.environmentId}
                    project={project}
                    cwd={project.workspaceRoot}
                    selection={selection}
                    runtimeMode={member.runtimeMode ?? defaultRuntimeMode}
                    disabled={busy}
                    onSelectionChange={(next) => change(member.key, { selection: next })}
                    onRuntimeModeChange={(next) => change(member.key, { runtimeMode: next })}
                  />
                </fieldset>
              );
            })
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy || defaultSelection === null}
              onClick={() => setMembers((current) => [...current, newMember()])}
            >
              <PlusIcon />
              <T>Add a new member</T>
            </Button>
            {missingAgents.length > 0 ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  setMembers((current) => [
                    ...current,
                    ...missingAgents.map((selection) => ({ ...newMember(), selection })),
                  ])
                }
              >
                <UsersIcon />
                <T>Add every ready agent</T>
              </Button>
            ) : null}
          </div>
          {defaultSelection === null ? null : (
            <p className="kupa-meta text-muted-foreground">
              {unfinishedAgents.length > 0 ? (
                <T>
                  <Var>{nameList(unfinishedAgents.map((entry) => entry.displayName))}</Var> cannot
                  join yet. See why under{" "}
                  <Link to="/settings/providers" className="underline underline-offset-2">
                    Settings → Providers
                  </Link>
                  .
                </T>
              ) : (
                <T>
                  To work with more agents, such as Antigravity, add them under{" "}
                  <Link to="/settings/providers" className="underline underline-offset-2">
                    Settings → Providers
                  </Link>
                  .
                </T>
              )}
            </p>
          )}
          {invitable.length > 0 ? (
            <MemberField label={<T>Or bring in existing threads</T>}>
              <Input
                type="search"
                size="sm"
                aria-label={gt`Search threads`}
                placeholder={gt`Search threads`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <ul className="max-h-56 overflow-y-auto rounded-lg border p-1">
                {matching.slice(0, MAX_SHOWN_THREADS).map((thread) => {
                  const id = threadId(thread);
                  return (
                    <li key={id}>
                      <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent">
                        <Checkbox
                          checked={pickedIds.has(id)}
                          disabled={busy}
                          onCheckedChange={(checked) =>
                            setPickedIds((current) => {
                              const next = new Set(current);
                              if (checked) next.add(id);
                              else next.delete(id);
                              return next;
                            })
                          }
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {isUntitled(thread.title) ? gt`Untitled thread` : thread.title}
                        </span>
                        {thread.group ? (
                          <span className="max-w-32 shrink-0 truncate text-xs text-muted-foreground">
                            {gt`Leaves ${{ group: thread.group.name }}`}
                          </span>
                        ) : null}
                      </label>
                    </li>
                  );
                })}
              </ul>
              {matching.length > MAX_SHOWN_THREADS ? (
                <p className="text-xs text-muted-foreground">
                  {gt`Showing the latest ${{ count: MAX_SHOWN_THREADS }}. Search to find the rest.`}
                </p>
              ) : null}
            </MemberField>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onClose}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" disabled={!ready}>
          {group === null ? <T>Create group</T> : <T context="adds members to a group">Invite</T>}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Creates a group when `group` is null, otherwise adds members to it. */
export function GroupInviteDialog({
  group,
  controller,
  onClose,
  onCreated,
}: {
  group: GroupChat | null;
  controller: GroupChatController;
  onClose: () => void;
  onCreated: (id: GroupChatId) => void;
}) {
  const projects = useProjects().filter((project) =>
    controller.groupEnvironmentIds.includes(project.environmentId),
  );
  const [first, ...rest] = projects;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        {first === undefined ? (
          <>
            <DialogHeader>
              <DialogTitle>
                <T>Add a project first</T>
              </DialogTitle>
              <DialogDescription>
                <T>Group members work in a project. Add one, then create the group.</T>
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                <T>Close</T>
              </Button>
              <Button
                onClick={() => {
                  onClose();
                  openCommandPalette({ open: "add-project" });
                }}
              >
                <T>Add project</T>
              </Button>
            </DialogFooter>
          </>
        ) : (
          <InviteForm
            group={group}
            controller={controller}
            projects={[first, ...rest]}
            onClose={onClose}
            onCreated={onCreated}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
}
