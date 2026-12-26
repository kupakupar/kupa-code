import type { ServerProviderSlashCommand } from "@t3tools/contracts";
import { msg, type useMessages } from "gt-react";

/** Descriptions the server writes itself. An agent's own reach the menu in the agent's words. */
const OWN_DESCRIPTIONS: Readonly<Record<string, string>> = {
  "Summarize the conversation and reduce context usage": msg(
    "Summarize the conversation and reduce context usage",
  ),
  "Set a goal Codex keeps working toward until it is done": msg(
    "Set a goal Codex keeps working toward until it is done",
  ),
  "Send this thread and Codex logs to OpenAI": msg("Send this thread and Codex logs to OpenAI"),
};

export function providerCommandDescription(
  { description, input }: ServerProviderSlashCommand,
  m: ReturnType<typeof useMessages>,
): string {
  if (description === undefined) return input?.hint ?? m(msg("Run provider command"));
  const own = OWN_DESCRIPTIONS[description];
  return own === undefined ? description : m(own);
}
