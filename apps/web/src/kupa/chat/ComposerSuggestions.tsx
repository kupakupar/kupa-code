import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

/** One row of the list above the input while a mention, command or skill is typed. */
export interface Suggestion {
  readonly key: string;
  readonly icon?: ReactNode;
  readonly label: string;
  readonly description?: string;
  /** Set when only some of the members it would go to can use it. */
  readonly note?: string | undefined;
  readonly pick: () => void;
}

const keepInView = (row: HTMLLIElement | null) => row?.scrollIntoView({ block: "nearest" });

export const suggestionRowId = (listId: string, index: number) => `${listId}-${index}`;

export function ComposerSuggestions({
  listId,
  label,
  rows,
  active,
  described,
}: {
  listId: string;
  label: string;
  rows: ReadonlyArray<Suggestion>;
  active: number;
  /** Rows carry descriptions, so the list is wider and shows the active one's in full. */
  described: boolean;
}) {
  return (
    <div
      // Keeps the caret in the text while a row is picked.
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        "absolute bottom-full left-0 z-10 mb-1 max-w-full overflow-hidden rounded-lg border bg-popover shadow-lg",
        described ? "w-128" : "w-64",
      )}
    >
      <ul id={listId} role="listbox" aria-label={label} className="max-h-64 overflow-y-auto p-1">
        {rows.map((row, index) => (
          <li
            key={row.key}
            id={suggestionRowId(listId, index)}
            ref={index === active ? keepInView : undefined}
            role="option"
            aria-selected={index === active}
            onClick={row.pick}
            className={cn(
              "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent",
              index === active && "bg-accent",
            )}
          >
            {row.icon}
            <span className={cn("truncate", described ? "max-w-1/2 shrink-0" : "min-w-0")}>
              {row.label}
            </span>
            {described ? (
              <span className="kupa-label min-w-0 flex-1 truncate text-muted-foreground">
                {row.description}
              </span>
            ) : null}
            {row.note === undefined ? null : (
              <span className="kupa-meta max-w-1/3 shrink-0 truncate text-muted-foreground">
                {row.note}
              </span>
            )}
          </li>
        ))}
      </ul>
      {described ? (
        // Two lines tall whatever it says, so the list stays put while the keyboard moves through it.
        <p
          aria-hidden
          className="kupa-label line-clamp-2 h-[calc(2lh+--spacing(3))] border-t px-3 py-1.5 wrap-anywhere text-muted-foreground"
        >
          {rows[active]?.description}
        </p>
      ) : null}
    </div>
  );
}
