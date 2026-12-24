import { T } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

const FOLDED_PX = 380;
/** Folding a message that is barely taller would cost a click and save nothing. */
const FOLD_FROM_PX = 640;

/**
 * Folds long content on screen only: nothing is removed and one click brings it back. The agent
 * compacting its own context is a different thing and shows as a line in the conversation.
 */
export function Foldable({
  startOpen,
  children,
}: {
  /** Read once: a message being read must not fold because a newer one arrived. */
  startOpen: boolean;
  children: ReactNode;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(false);
  const [open, setOpen] = useState(startOpen);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the DOM knows how tall the rendered message is
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (content === null) return;
    return observeResize(content, () => setTall(content.offsetHeight > FOLD_FROM_PX));
  }, []);
  const folded = tall && !open;
  return (
    <div className="min-w-0">
      <div
        style={folded ? { maxHeight: FOLDED_PX } : undefined}
        className={cn(
          "min-w-0",
          folded &&
            "overflow-hidden [mask-image:linear-gradient(to_bottom,black_calc(100%-4rem),transparent)]",
        )}
      >
        <div ref={contentRef} className="flow-root min-w-0">
          {children}
        </div>
      </div>
      {tall ? (
        <div className="pt-1">
          <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <ChevronUpIcon /> : <ChevronDownIcon />}
            {open ? <T>Fold</T> : <T>Show all</T>}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
