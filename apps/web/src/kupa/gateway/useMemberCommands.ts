import {
  dedupeSlashMenuItems,
  getProviderSkillsForSlashMenu,
  getProviderSlashCommandsForSlashMenu,
  isProviderSkillUserInvocable,
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
} from "@t3tools/client-runtime/providerSkills";
import type { ServerProviderSkill } from "@t3tools/contracts";
import { useMessages } from "gt-react";

import type { ComposerCommandItem } from "~/components/chat/ComposerCommandMenu";
import { providerCommandDescription } from "~/components/chat/providerCommandDescription";
import { useProviderWorkspaceSnapshotRefresh } from "~/components/chat/useProviderWorkspaceSnapshotRefresh";
import { useClientSettings } from "~/hooks/useSettings";
import { isOwnChatCommand } from "../model/commands";
import type { GroupChatMember } from "../model/types";
import { useAgents } from "./useAgents";
import { useMemberFolders } from "./useMemberFolders";

export type CommandItem = Extract<
  ComposerCommandItem,
  { readonly type: "provider-slash-command" | "skill" }
>;

export interface MemberCommands {
  readonly member: GroupChatMember;
  /** What "/" offers: the agent's own commands, and its skills when Settings lists them there. */
  readonly commands: ReadonlyArray<CommandItem>;
  /** What "$" offers. */
  readonly skills: ReadonlyArray<CommandItem>;
  /** Whether the agent has a command of this name, listed above or not. */
  readonly runs: (name: string) => boolean;
}

const skillItem = (provider: CommandItem["provider"], skill: ServerProviderSkill): CommandItem => ({
  id: `skill:${skill.name}`,
  type: "skill",
  provider,
  skill,
  label: `$${skill.name}`,
  description: skill.shortDescription ?? skill.description ?? "",
});

/** Each member's commands and skills in the folder it works in, as its own chat lists them. */
export function useMemberCommands(
  members: ReadonlyArray<GroupChatMember>,
): ReadonlyArray<MemberCommands> {
  const m = useMessages();
  const agents = useAgents([...new Set(members.map(({ threadRef }) => threadRef.environmentId))]);
  const folderOf = useMemberFolders();
  const skillsUnderSlash = useClientSettings((settings) => settings.showSkillsInSlashMenu);
  return members.map((member) => {
    const provider = agents
      .find(({ environmentId }) => environmentId === member.threadRef.environmentId)
      ?.providers.find(({ instanceId }) => instanceId === member.thread.modelSelection.instanceId);
    if (provider === undefined) return { member, commands: [], skills: [], runs: () => false };
    const { driver } = provider;
    const folder = folderOf(member);
    const skills = resolveProviderSkillsForCwd(provider, folder);
    const all = resolveProviderSlashCommandsForCwd(provider, folder);
    const native = getProviderSlashCommandsForSlashMenu(
      all,
      skills,
      driver,
      skillsUnderSlash,
    ).filter(({ name }) => !isOwnChatCommand(name));
    return {
      member,
      runs: (wanted: string) => all.some(({ name }) => name.toLowerCase() === wanted.toLowerCase()),
      skills: skills.filter(isProviderSkillUserInvocable).map((skill) => skillItem(driver, skill)),
      commands: dedupeSlashMenuItems<CommandItem>([
        ...native.map((command) => ({
          id: `command:${command.name}`,
          type: "provider-slash-command" as const,
          provider: driver,
          command,
          label: `/${command.name}`,
          description: providerCommandDescription(command, m),
        })),
        ...getProviderSkillsForSlashMenu(skills, skillsUnderSlash).map((skill) =>
          skillItem(driver, skill),
        ),
      ]),
    };
  });
}

/** Has the server look at the member's folder again while mounted, if what it knows is old. */
export function useFreshCommands(member: GroupChatMember) {
  const folder = useMemberFolders()(member) ?? null;
  useProviderWorkspaceSnapshotRefresh({
    environmentId: member.threadRef.environmentId,
    gitCwd: folder,
    instanceId: member.thread.modelSelection.instanceId,
  });
}
