import { i18n } from "@pierre/diffs";
import { getLocale, getMessages, msg, onLocaleChange } from "gt-react";

import { DEFAULT_LOCALE } from "../i18n/locales";

// The diff and code editor fills these in itself, so the placeholders have to survive translation.
const count = "{count}";
const index = "{index}";

async function translateDiffMessages(): Promise<void> {
  const locale = getLocale();
  if (locale === DEFAULT_LOCALE) {
    i18n.set();
    return;
  }
  const m = await getMessages();
  if (getLocale() !== locale) return;
  i18n.set({
    locale,
    messages: {
      unmodifiedLines: m(msg`Unmodified lines: ${{ count }}`),
      unknownUnmodifiedLines: m(msg("More unchanged context may be available")),
      expandAll: m(msg("Expand all")),
      noNewlineAtEndOfFile: m(msg("No newline at end of file")),
      acceptCurrentChange: m(msg("Accept current change")),
      acceptIncomingChange: m(msg("Accept incoming change")),
      acceptBoth: m(msg("Accept both")),
      searchPlaceholder: m(msg("Search")),
      replacePlaceholder: m(msg("Replace")),
      noSearchResults: m(msg("No results")),
      searchResultCount: m(msg`Results: ${{ count }}`),
      searchResultPosition: m(msg`${{ index }} of ${{ count }}`),
      matchCase: m(msg("Match case")),
      wholeWord: m(msg("Whole word")),
      regularExpression: m(msg("Use regular expression")),
      replaceMatch: m(msg("Replace")),
      replaceAllMatches: m(msg("Replace all")),
      previousMatch: m(msg("Previous match")),
      nextMatch: m(msg("Next match")),
      closeSearch: m(msg("Close")),
      toggleReplace: m(msg("Show or hide replace")),
    },
  });
}

/** Keeps the text drawn by the diff and code editor components in the app's language. */
export function followLocaleInDiffs(): void {
  void translateDiffMessages();
  onLocaleChange(() => void translateDiffMessages());
}
