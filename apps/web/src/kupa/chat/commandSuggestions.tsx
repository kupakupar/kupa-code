import { searchSlashCommandItems } from "~/components/chat/composerSlashCommandSearch";
import {
  type CommandItem,
  type MemberCommands,
  useFreshCommands,
} from "../gateway/useMemberCommands";
import type { CommandQuery } from "../model/commands";
import type { GroupChatMember } from "../model/types";

export interface CommandSuggestion {
  readonly item: CommandItem;
  /** Who can run it, out of those the message goes to. */
  readonly members: ReadonlyArray<GroupChatMember>;
}

/** What the members a message goes to can run, one row for each name they share. */
export function commandSuggestions(
  { kind, query }: CommandQuery,
  sources: ReadonlyArray<MemberCommands>,
): ReadonlyArray<CommandSuggestion> {
  const found = new Map<string, { item: CommandItem; members: GroupChatMember[] }>();
  for (const { member, commands, skills } of sources) {
    for (const item of kind === "command" ? commands : skills) {
      const known = found.get(item.id);
      if (known === undefined) found.set(item.id, { item, members: [member] });
      else if (!known.members.includes(member)) known.members.push(member);
    }
  }
  const items = [...found.values()].map(({ item }) => item);
  return searchSlashCommandItems(items, query).flatMap((item) => found.get(item.id) ?? []);
}

/** Mounted while a command is typed, so its list comes from the member's folder as it is now. */
export function FreshCommands({ member }: { member: GroupChatMember }) {
  useFreshCommands(member);
  return null;
}
