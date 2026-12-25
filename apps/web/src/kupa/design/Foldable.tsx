import { T } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { Button } from "~/components/ui/button";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

const FOLDED_PX = 380;
/** Folding a message that is barely taller would cost a click and save nothing. */
const FOLD_FROM_PX = 640;

function scrollerOf(element: HTMLElement) {
  let parent = element.parentElement;
  while (parent !== null && !/auto|scroll/.test(getComputedStyle(parent).overflowY)) {
    parent = parent.parentElement;
  }
  return parent;
}

/**
 * Folds long content on screen only: nothing is removed and one click brings it back. The agent
 * compacting its own context is a different thing and shows as a line in the conversation.
 */
export function Foldable({
  startOpen,
  onOpenChange,
  children,
}: {
  /** Read once: a message being read must not fold because a newer one arrived. */
  startOpen: boolean;
  /** Also told how it started, so that a caller can bring it back the same way. */
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(false);
  const [open, setOpen] = useState(startOpen);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the DOM knows how tall the rendered message is
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (content === null) return;
    return observeResize(content, () => {
      // Hidden behind a full-size workbench it has no height, which says nothing about its length.
      if (content.offsetHeight > 0) setTall(content.offsetHeight > FOLD_FROM_PX);
    });
  }, []);
  const reportOpen = useEffectEvent((next: boolean) => onOpenChange?.(next));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the caller outlives this and has no other way to know
  useEffect(() => {
    reportOpen(open);
  }, [open]);
  const folded = tall && !open;
  /** Holds the start still when opening, to read on from there, and the button when folding. */
  const toggle = () => {
    const root = rootRef.current;
    if (root === null) return;
    const edge = open ? "bottom" : "top";
    const before = root.getBoundingClientRect()[edge];
    flushSync(() => setOpen(!open));
    scrollerOf(root)?.scrollBy({
      top: root.getBoundingClientRect()[edge] - before,
      behavior: "instant",
    });
  };
  return (
    <div ref={rootRef} className="min-w-0">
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
          <Button size="xs" variant="ghost" aria-expanded={open} onClick={toggle}>
            {open ? <ChevronUpIcon /> : <ChevronDownIcon />}
            {open ? <T>Fold</T> : <T>Show all</T>}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
