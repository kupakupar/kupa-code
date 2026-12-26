import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { plainNotes } from "../model/notes";
import { splitQuote } from "../model/quote";
import { itemText, searchTimeline } from "../model/rooms";
import type { GroupChat, GroupTimelineItem } from "../model/types";

const MAX_RESULTS = 50;
const BEFORE_MATCH = 30;

/** The part of `text` around the match, so a hit deep in a long report still shows why it hit. */
function excerpt(text: string, query: string) {
  const flat = text.replace(/\s+/g, " ").trim();
  const at = flat.toLowerCase().indexOf(query.trim().replace(/\s+/g, " ").toLowerCase());
  const start = Math.max(0, at - BEFORE_MATCH);
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + 160)}`;
}

/** Looks through the messages that are loaded and jumps to the one picked. */
export function GroupSearch({
  group,
  items,
  hasEarlier,
  onLoadEarlier,
  onReveal,
  onClose,
}: {
  group: GroupChat;
  items: ReadonlyArray<GroupTimelineItem>;
  hasEarlier: boolean;
  onLoadEarlier: () => void;
  onReveal: (itemId: string) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const found = searchTimeline(items, query);
  const senderOf = (item: GroupTimelineItem) => {
    const key =
      item.kind === "message"
        ? item.sender.kind === "member"
          ? item.sender.memberKey
          : null
        : "memberKey" in item
          ? item.memberKey
          : null;
    if (key !== null) return group.members.find((member) => member.key === key)?.name ?? "";
    return item.kind === "message" && item.sender.kind === "automation" ? gt`Automation` : gt`Me`;
  };
  return (
    <div
      role="search"
      className="flex max-h-[45%] shrink-0 flex-col gap-2 border-b bg-background px-3 py-2 sm:px-5"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="flex items-center gap-2">
        <Input
          autoFocus
          type="search"
          size="sm"
          aria-label={gt`Search this group`}
          placeholder={gt`Search loaded messages in this group`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button size="icon-sm" variant="ghost" aria-label={gt`Close search`} onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      {query.trim() === "" ? null : (
        <>
          <ul className="min-h-0 overflow-y-auto">
            {found.slice(0, MAX_RESULTS).map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onReveal(item.id)}
                  className="flex w-full cursor-pointer flex-col rounded-md px-2 py-1.5 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <span className="kupa-meta text-muted-foreground">{senderOf(item)}</span>
                  <span className="kupa-label line-clamp-2 wrap-anywhere">
                    {excerpt(plainNotes(splitQuote(itemText(item) ?? "").text), query)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p role="status" className="kupa-meta flex items-center gap-2 text-muted-foreground">
            {found.length === 0
              ? gt`Nothing found in the loaded messages.`
              : gt`${{ count: found.length }} found in the loaded messages.`}
            {hasEarlier ? (
              <Button size="xs" variant="link" onClick={onLoadEarlier}>
                <T>Load earlier messages</T>
              </Button>
            ) : null}
          </p>
        </>
      )}
    </div>
  );
}
