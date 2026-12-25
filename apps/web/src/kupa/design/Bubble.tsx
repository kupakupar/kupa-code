import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

/**
 * A solid bubble whose corner points at the avatar beside it, in group and direct chats alike.
 * It never grows past its column: long words wrap, and code and tables scroll inside it.
 */
export function ChatBubble({
  own = false,
  wide = false,
  children,
}: {
  own?: boolean;
  /** Fills the column instead of hugging its content, for pages and other framed things. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "kupa-body kupa-corner relative min-w-0 px-3.5 py-2.5 wrap-anywhere before:absolute before:top-3 before:size-2.5 before:rotate-45 before:bg-inherit",
        wide ? "w-full max-w-[56rem]" : "w-fit max-w-[min(100%,46rem)]",
        own
          ? "bg-(--group-own-bubble) text-(--group-own-bubble-foreground) before:-right-1"
          : "bg-card text-card-foreground before:-left-1",
      )}
    >
      {children}
    </div>
  );
}
