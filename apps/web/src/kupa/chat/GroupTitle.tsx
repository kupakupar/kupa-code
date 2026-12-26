import { useGT } from "gt-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

const GROUP_NAME_MAX_LENGTH = 80;

/**
 * Group heading that stays plain until hovered, then edits in place on double-click or F2/Enter.
 * Only the text control opts out of window dragging so the surrounding titlebar stays draggable.
 */
export function GroupTitle({
  name,
  memberCount,
  canRename,
  onRename,
}: {
  name: string;
  memberCount: number;
  canRename: boolean;
  onRename: (nextName: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [saving, setSaving] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const cancellingRef = useRef(false);
  const committingRef = useRef(false);
  const restoreFocusRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the inline input on enter and returns focus on keyboard exit
  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
      return;
    }
    if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      triggerRef.current?.focus();
    }
  }, [editing]);

  const startEditing = () => {
    if (!canRename || saving) return;
    cancellingRef.current = false;
    committingRef.current = false;
    setDraft(name);
    setEditing(true);
  };

  const cancel = (restoreFocus: boolean) => {
    cancellingRef.current = true;
    restoreFocusRef.current = restoreFocus;
    setDraft(name);
    setEditing(false);
  };

  const commit = async (restoreFocus: boolean) => {
    if (cancellingRef.current) {
      cancellingRef.current = false;
      return;
    }
    if (committingRef.current) return;
    const next = draft.trim();
    if (!canRename || next === "" || next === name) {
      restoreFocusRef.current = restoreFocus;
      setDraft(name);
      setEditing(false);
      return;
    }
    committingRef.current = true;
    setSaving(true);
    const saved = await onRename(next);
    committingRef.current = false;
    setSaving(false);
    restoreFocusRef.current = restoreFocus;
    if (!saved) setDraft(name);
    setEditing(false);
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "F2" || event.key === "Enter") {
      event.preventDefault();
      startEditing();
    }
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      cancel(true);
      return;
    }
    if (event.key === "Enter") {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      void commit(true);
    }
  };

  return (
    <span className="flex min-w-0 max-w-full items-baseline">
      {editing ? (
        <span className="-mx-0.5 inline-grid min-w-[min(8rem,100%)] max-w-full shrink items-baseline">
          <span
            aria-hidden
            className="invisible col-start-1 row-start-1 overflow-hidden border-b border-transparent px-0.5 whitespace-pre"
          >
            {draft || " "}
          </span>
          <input
            ref={inputRef}
            type="text"
            dir="auto"
            aria-label={gt`Group name`}
            maxLength={GROUP_NAME_MAX_LENGTH}
            value={draft}
            disabled={saving || !canRename}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleInputKeyDown}
            onBlur={() => void commit(false)}
            className="kupa-title col-start-1 row-start-1 w-full min-w-0 rounded-xs border-b border-ring bg-transparent px-0.5 text-foreground outline-none"
          />
        </span>
      ) : canRename ? (
        <SharedTooltipTrigger
          label={gt`${{ name }} · Double-click to rename`}
          side="bottom"
          render={
            <button
              ref={triggerRef}
              type="button"
              dir="auto"
              aria-keyshortcuts="F2 Enter"
              onDoubleClick={(event) => {
                event.preventDefault();
                startEditing();
              }}
              onKeyDown={handleTriggerKeyDown}
              className="-mx-0.5 min-w-0 max-w-full cursor-text truncate rounded-xs border-b border-transparent px-0.5 text-start outline-none hover:border-dashed hover:border-muted-foreground/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
          }
        >
          {name}
        </SharedTooltipTrigger>
      ) : (
        <SharedTooltipTrigger
          label={name}
          side="bottom"
          render={<span dir="auto" className="min-w-0 truncate" />}
        >
          {name}
        </SharedTooltipTrigger>
      )}
      <span className="ms-1 shrink-0">({memberCount})</span>
    </span>
  );
}
