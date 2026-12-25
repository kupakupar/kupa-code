import type { OrchestrationMessageContext } from "@t3tools/contracts";
import {
  collectComposerContextReferences,
  type ComposerContextReferenceOccurrence,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";

/**
 * What a message carries besides its words: comments on code, terminal output, marks on a page.
 * The text only holds a link to each, and an agent reads the ones that are linked.
 */
export type MessageNote = OrchestrationMessageContext["records"][number];

export function withNotes(text: string, links: ReadonlyArray<string>): string {
  if (links.length === 0) return text;
  return text === "" ? links.join(" ") : `${text}\n\n${links.join(" ")}`;
}

/** The text with each link as the words it shows, for previews, copies, search and titles. */
export const plainNotes = (text: string) =>
  replaceComposerContextReferences(text, ({ label }) => label);

/** The words alone. The links are written again when the message is sent again. */
export const withoutNotes = (text: string) =>
  replaceComposerContextReferences(text, () => "").trimEnd();

export function splitNotes(
  text: string,
): ReadonlyArray<string | ComposerContextReferenceOccurrence> {
  const pieces: Array<string | ComposerContextReferenceOccurrence> = [];
  let from = 0;
  for (const link of collectComposerContextReferences(text)) {
    if (link.start > from) pieces.push(text.slice(from, link.start));
    pieces.push(link);
    from = link.end;
  }
  if (from < text.length) pieces.push(text.slice(from));
  return pieces;
}
