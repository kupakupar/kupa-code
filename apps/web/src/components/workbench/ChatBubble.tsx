import type { ReactNode } from "react";

import { cn } from "../../lib/utils";

/** A solid bubble whose corner points at the avatar beside it, in group and direct chats alike. */
export function ChatBubble({ own = false, children }: { own?: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        "relative w-fit min-w-0 max-w-[min(100%,44rem)] rounded-md px-3 py-2 text-sm wrap-anywhere before:absolute before:top-3 before:size-2.5 before:rotate-45 before:bg-inherit",
        own
          ? "bg-(--group-own-bubble) text-(--group-own-bubble-foreground) before:-right-1"
          : "bg-card text-card-foreground before:-left-1",
      )}
    >
      {children}
    </div>
  );
}
