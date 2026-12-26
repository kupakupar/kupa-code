import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";

import { normalizeThreadSearchQuery } from "@t3tools/shared/String";
import { messageSearchTokens } from "@t3tools/shared/paletteSearch";
import { findForMessageMatch, openThreadFindOnQuery } from "~/components/chat/threadFindStore";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { useThreadSearch } from "~/state/queries";
import type { ChatPlace } from "../model/inbox";
import type { SearchProject } from "../model/rooms";

export { useEnvironmentIdentities } from "~/state/environments";
export { useProjectPathSearch } from "~/state/queries";

const MAX_MATCHES = 20;

interface MessageMatch extends ChatPlace {
  readonly key: string;
  readonly source: "user" | "assistant";
  readonly snippet: string;
  readonly query: string;
  /** Shows the message once the chat is open. */
  readonly find: () => void;
}

/** What was said in any listed conversation, best match first, one row for each chat. */
export function useMessageSearch(
  query: string,
  scope: ReadonlyArray<ChatPlace>,
  project: SearchProject | null,
) {
  const connected = useConnectedEnvironmentIds();
  const online =
    project === null ? connected : connected.filter((id) => id === project.environmentId);
  const normalized = normalizeThreadSearchQuery(query);
  const tooShort = messageSearchTokens(normalized).long.length === 0;
  const search = useThreadSearch(
    online,
    query,
    project === null
      ? {}
      : {
          projectIdsByEnvironment: { [project.environmentId]: [project.id] },
        },
  );
  const places = new Map(scope.map((place) => [place.chat.key, place]));
  // A retained snippet can still belong to the previous query or environment selection.
  const current = search.query === normalized && !tooShort && !search.failed;
  const matches = (current ? search.matches : []).flatMap((match): MessageMatch[] => {
    if (!online.includes(match.environmentId)) return [];
    const key = threadKey(scopeThreadRef(match.environmentId, match.threadId));
    const place = places.get(key);
    if (place === undefined) return [];
    return [
      {
        ...place,
        key,
        source: match.source,
        snippet: match.snippet,
        query: search.query,
        find: () =>
          openThreadFindOnQuery(
            scopedThreadKey(place.chat.threadRef),
            findForMessageMatch(match, search.query),
          ),
      },
    ];
  });
  return {
    matches: matches.slice(0, MAX_MATCHES),
    pending: search.isPending,
    failed: search.failed,
    partialFailure: search.partialFailure,
    retry: search.retryFailed,
    offline: online.length === 0,
    someOffline: scope.some(({ chat }) => !online.includes(chat.threadRef.environmentId)),
    tooShort,
    truncated: matches.length > MAX_MATCHES,
  };
}
