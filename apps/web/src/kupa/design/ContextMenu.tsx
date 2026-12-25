import { ContextMenu as Primitive } from "@base-ui/react/context-menu";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { usePortalContainer } from "~/components/ui/portal-container";
import { cn } from "~/lib/utils";

export interface ContextMenuAction {
  readonly key: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly onSelect: () => void;
  readonly destructive?: boolean;
  /** Why the action cannot be used now. Shown under its name, so a gray row explains itself. */
  readonly unavailable?: string | undefined;
}

/**
 * One right-click menu for a whole region. `actionsFor` gets the element under the pointer and
 * returns what can be done with it; an empty list leaves the browser's own menu alone.
 */
export function ContextMenuRegion({
  actions,
  onTarget,
  children,
}: {
  actions: ReadonlyArray<ContextMenuAction>;
  /** Called before the menu opens; returns whether there is something to act on. */
  onTarget: (target: Element) => boolean;
  children: ReactNode;
}) {
  const container = usePortalContainer();
  return (
    <Primitive.Root>
      <Primitive.Trigger
        render={<div className="contents" />}
        onContextMenuCapture={(event) => {
          if (!(event.target instanceof Element) || !onTarget(event.target)) {
            event.stopPropagation();
          }
        }}
      >
        {children}
      </Primitive.Trigger>
      <Primitive.Portal container={container}>
        <Primitive.Positioner className="z-[130]" sideOffset={2}>
          <Primitive.Popup className="min-w-40 max-w-72 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg outline-none [-webkit-app-region:no-drag]">
            {actions.map(({ key, label, icon: Icon, onSelect, destructive, unavailable }) => (
              <Primitive.Item
                key={key}
                disabled={unavailable !== undefined}
                onClick={onSelect}
                className={cn(
                  "kupa-body flex cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-1 outline-none select-none data-disabled:cursor-default data-disabled:text-muted-foreground data-highlighted:bg-accent",
                  destructive && "text-destructive-foreground",
                )}
              >
                <Icon aria-hidden className="mt-1 size-4 shrink-0 opacity-80" />
                <span className="min-w-0">
                  {label}
                  {unavailable === undefined ? null : (
                    <span className="kupa-meta block">{unavailable}</span>
                  )}
                </span>
              </Primitive.Item>
            ))}
          </Primitive.Popup>
        </Primitive.Positioner>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
