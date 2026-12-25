import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, XIcon } from "lucide-react";
import { useRouter } from "@tanstack/react-router";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";

import { getCommandPaletteOpener } from "../commandPaletteStore";
import { useNativeTitlebarHeight } from "../lib/windowControlsOverlay";
import { requestWorkspaceContentFocus, requestWorkspaceFocus } from "../lib/workspaceFocus";
import { useCloseAppModal } from "./sidebar/mainAppLocation";
import { GlobalVoiceInputIndicator } from "./chat/GlobalVoiceInputIndicator";
import { AppNavRail } from "~/kupa/shell/NavRail";
import { Button } from "./ui/button";
import { DialogBackdrop } from "./ui/dialog";
import { closeOpenPopups } from "./ui/open-popups";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { useRevealSidebar } from "./ui/sidebar";

/**
 * Page beside the rail for the Settings and Usage routes. Esc, the close button, or the rail's
 * lists return to the page that opened it. Keyboard guards that skip dialogs exempt
 * `[data-app-modal]`, because these pages own their shortcuts.
 */
export function AppRouteModal({
  label,
  actionsRef,
  children,
}: {
  label: string;
  actionsRef?: RefObject<DialogPrimitive.Root.Actions | null>;
  children: ReactNode;
}) {
  const closeAppModal = useCloseAppModal();
  const revealSidebar = useRevealSidebar();
  const [open, setOpen] = useState(true);
  const ownActionsRef = useRef<DialogPrimitive.Root.Actions | null>(null);
  const rootActionsRef = actionsRef ?? ownActionsRef;
  const closeReasonRef = useRef<DialogPrimitive.Root.ChangeEventReason | null>(null);
  // Focus the surface, not its first control: no stray focus ring, no phone keyboard.
  // On close, return focus to the opener only after a keyboard close (Esc, or a shortcut that
  // closes through `actionsRef`); after a pointer close it would paint a focus ring.
  const popupRef = useRef<HTMLDivElement>(null);
  const [opener] = useState(
    () =>
      getCommandPaletteOpener() ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null),
  );
  // Leave a strip for the native window controls (macOS traffic lights, the Windows and Linux
  // caption buttons).
  const nativeTitlebarHeight = useNativeTitlebarHeight();
  const router = useRouter();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- popups opened before a keyboard shortcut opened the modal would stay drawn above it
  useEffect(closeOpenPopups, []);
  // Leaving the page without closing (Navigation: Back) unmounts a focused field during a
  // commit, when React no longer delivers its blur, so commit-on-blur rows would drop what was
  // typed. Blur text fields before the navigation renders; other controls keep their focus.
  // Not onBeforeNavigate: the router skips it while a past redirect is still recorded.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- router listener that blurs a field before navigation unmounts it
  useEffect(
    () =>
      router.subscribe("onBeforeLoad", ({ pathChanged }) => {
        const focused = document.activeElement;
        if (pathChanged && focused?.matches("input, textarea, [contenteditable]")) {
          blurFocusedWithin(popupRef.current);
        }
      }),
    [router],
  );

  const closeToList = () => {
    const fromKeyboard = document.activeElement?.matches(":focus-visible") === true;
    revealSidebar();
    rootActionsRef.current?.close();
    // Every close through the actions counts as a keyboard one; a click on the rail is not.
    if (!fromKeyboard) closeReasonRef.current = "close-press";
  };

  return (
    <DialogPrimitive.Root
      open={open}
      actionsRef={rootActionsRef}
      // Portaled layers outside this tree (toasts, Clerk, confirm dialogs) are not backdrop presses.
      disablePointerDismissal
      onOpenChange={(nextOpen, eventDetails) => {
        if (nextOpen) return;
        // Base UI's dismiss handler fires on held Esc repeats after a nested popup closes.
        if (eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
          return eventDetails.cancel();
        }
        // Some IMEs cancel composition with an Escape that reports keyCode 229.
        if (
          eventDetails.reason === "escape-key" &&
          (eventDetails.event.isComposing || eventDetails.event.keyCode === 229)
        ) {
          return eventDetails.cancel();
        }
        // Esc from a layer outside Base UI (Clerk's modals) is that layer's to handle.
        const target = eventDetails.event.target;
        if (
          eventDetails.reason === "escape-key" &&
          target !== document.body &&
          target instanceof Node &&
          !popupRef.current?.contains(target)
        ) {
          return eventDetails.cancel();
        }
        // Closing unmounts a focused field without a blur, so commit-on-blur rows would
        // drop what was typed. Blur first so they commit.
        blurFocusedWithin(popupRef.current);
        closeReasonRef.current = eventDetails.reason;
        setOpen(false);
      }}
      onOpenChangeComplete={(nextOpen) => {
        if (!nextOpen) void closeAppModal();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogBackdrop />
        <DialogPrimitive.Viewport
          style={
            {
              "--app-modal-titlebar-height": `${nativeTitlebarHeight}px`,
              "--app-modal-top-inset": `max(env(safe-area-inset-top), ${nativeTitlebarHeight}px)`,
            } as CSSProperties
          }
          // Electron hit-tests drag regions under the page regardless of z-index.
          className="fixed inset-0 z-50 [-webkit-app-region:no-drag]"
        >
          <DialogPrimitive.Popup
            ref={popupRef}
            initialFocus={popupRef}
            finalFocus={(closeType) => {
              const keyboardClose =
                closeType === "keyboard" || closeReasonRef.current === "imperative-action";
              if (!keyboardClose) return false;
              if (!opener?.isConnected || opener === document.body) {
                // Dismissing a popup on open can remove its focused control.
                requestWorkspaceContentFocus();
                return false;
              }
              if (!opener.closest("[inert]")) return opener;
              // The thread behind the modal stays inert until the route closes, so its area
              // takes focus once it is usable again.
              const area = opener.closest<HTMLElement>("[data-workspace-area]");
              if (area?.dataset.workspaceArea)
                requestWorkspaceFocus({ area: area.dataset.workspaceArea });
              return false;
            }}
            aria-label={label}
            data-slot="dialog-popup"
            data-app-modal=""
            className="relative flex size-full min-h-0 min-w-0 flex-col overflow-hidden bg-background pb-safe text-foreground outline-none transition-opacity duration-150 ease-out [-webkit-app-region:no-drag] data-ending-style:opacity-0 data-starting-style:opacity-0"
          >
            {/* The emptied strip still moves the window, as the titlebar it replaces does. */}
            <div
              aria-hidden
              className="absolute inset-x-0 top-0 h-(--app-modal-titlebar-height) bg-(--group-nav) [-webkit-app-region:drag]"
            />
            {/* The shell's rail is inert behind the page, so the page draws the same one. Only the page
                starts below the titlebar: the rail leaves that room itself, as it does in the shell. */}
            <div className="flex min-h-0 flex-1 [--app-rail-width:60px]">
              <AppNavRail onShowList={closeToList} />
              <div className="relative flex min-h-0 min-w-0 flex-1 flex-col pt-(--app-modal-top-inset)">
                {children}
              </div>
            </div>
            <GlobalVoiceInputIndicator />
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function blurFocusedWithin(container: HTMLElement | null) {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && container?.contains(focused)) focused.blur();
}

export function AppRouteModalBack() {
  return (
    // Phones have no rail to leave by.
    <span className="md:hidden">
      <DialogPrimitive.Close render={<Button size="sm" variant="ghost" />}>
        <ArrowLeftIcon />
        <T>Back</T>
      </DialogPrimitive.Close>
    </span>
  );
}

export function AppRouteModalClose() {
  const gt = useGT();
  return (
    <SharedTooltipTrigger
      render={
        <DialogPrimitive.Close
          aria-label={gt`Close`}
          render={<Button size="icon-sm" variant="ghost" />}
        />
      }
      label={
        <>
          <T>Close (Esc)</T>
        </>
      }
      side="bottom"
    >
      <XIcon />
    </SharedTooltipTrigger>
  );
}
