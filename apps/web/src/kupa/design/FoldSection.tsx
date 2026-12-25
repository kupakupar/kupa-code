import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";

/**
 * One closed row per subject, so a card names everything it can show without showing it all. What
 * is inside mounts when it opens, and so does whatever it has to ask the server for.
 */
export function FoldSection({
  title,
  summary,
  children,
}: {
  title: ReactNode;
  summary?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Collapsible className="min-w-0">
      <CollapsibleTrigger className="group/fold flex min-h-10 w-full min-w-0 items-center gap-2 px-(--fold-inset,1rem) py-2 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {summary === undefined ? null : (
          <span className="kupa-label max-w-[60%] truncate text-muted-foreground">{summary}</span>
        )}
        <ChevronRightIcon
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-aria-expanded/fold:rotate-90 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel data-fold-panel>
        <div className="flex min-w-0 flex-col gap-3 px-(--fold-inset,1rem) pt-1 pb-4">
          {children}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** A named part of an open section. */
export function FoldPart({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-1">
      <h4 className="kupa-label flex min-w-0 text-muted-foreground">{title}</h4>
      {children}
    </section>
  );
}

export function FoldNote({ children, role }: { children: ReactNode; role?: "alert" | "status" }) {
  return (
    <p role={role} className="kupa-label text-muted-foreground">
      {children}
    </p>
  );
}
