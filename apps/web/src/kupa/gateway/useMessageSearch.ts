import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";

import { findForMessageMatch, openThreadFindOnQuery } from "~/components/chat/threadFindStore";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { useThreadSearch } from "~/state/queries";
import { type ChatPlace, chatsOf } from "../model/inbox";
import type { Conversation } from "../model/rooms";

const MAX_MATCHES = 20;

interface MessageMatch extends ChatPlace {
  readonly key: string;
  readonly source: "user" | "assistant";
  readonly snippet: string;
  /** The words the snippet was found with, which may trail what is typed. */
  readonly query: string;
  readonly at: string | undefined;
  /** Shows the message once the chat is open. */
  readonly find: () => void;
}

/** What was said in any listed conversation, best match first, one row for each chat. */
export function useMessageSearch(query: string, conversations: ReadonlyArray<Conversation>) {
  const search = useThreadSearch(useConnectedEnvironmentIds(), query);
  const places = new Map(chatsOf(conversations).map((place) => [place.chat.key, place]));
  const matches = search.matches.flatMap((match): MessageMatch[] => {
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
        at: match.messageCreatedAt ?? undefined,
        find: () => openThreadFindOnQuery(key, findForMessageMatch(match, search.query)),
      },
    ];
  });
  return {
    matches: matches.slice(0, MAX_MATCHES),
    pending: search.isPending,
    failed: search.failed,
  };
}
