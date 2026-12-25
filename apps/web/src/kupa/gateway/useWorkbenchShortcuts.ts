import { useEffect, useEffectEvent } from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "~/components/chat/composerFocusRedirect";
import { useThreadTerminalActions } from "~/components/terminal/useThreadTerminalActions";
import { focusTerminal } from "~/lib/terminalFocus";
import {
  type RightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { type CommandHandlers, registerCommands } from "~/shortcuts/dispatcher";
import { isRightPanelShortcutBlockedByContextMenu } from "~/shortcuts/rightPanelShortcuts";
import type { GroupWorkbench } from "./useGroupWorkbench";
import type { MemberWorkbenchState } from "./useMemberWorkbench";

type Command =
  | "rightPanel.toggle"
  | "rightPanel.toggleMaximized"
  | "diff.toggle"
  | "terminal.toggle";

/** The narrow workbench is a sheet, so it must not block the keys that put it away. */
const OPEN_LAYER = `:is(${TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR}):not([data-slot="sheet-popup"])`;

const blocked = () => isCommandPaletteOpen(window) || document.querySelector(OPEN_LAYER) !== null;

const lastTerminal = (surfaces: ReadonlyArray<RightPanelSurface>) =>
  surfaces.findLast((surface) => surface.kind === "terminal");

/**
 * The workbench keys of a group, the same ones a single chat has. While it is put away they open
 * it for the member it last showed.
 */
export function useGroupWorkbenchShortcuts(workbench: GroupWorkbench) {
  const threadRef = workbench.next?.threadRef ?? null;
  const terminals = useThreadTerminalActions(threadRef);
  const run = useEffectEvent((command: Command) => {
    if (command === "rightPanel.toggle" && workbench.member !== null) return workbench.close();
    if (threadRef === null) return;
    workbench.open();
    const store = useRightPanelStore.getState();
    if (command === "rightPanel.toggleMaximized") store.setMaximized(threadRef, true);
    if (command === "diff.toggle") store.open(threadRef, "diff");
    if (command === "terminal.toggle") {
      const terminal = lastTerminal(
        selectThreadRightPanelState(store.byThreadKey, threadRef).surfaces,
      );
      if (terminal !== undefined) return store.activateSurface(threadRef, terminal.id);
      const launched = terminals.launchTerminal({
        place: (terminalId) => store.openTerminal(threadRef, terminalId),
      });
      if (launched) focusTerminal(threadRef, launched.terminalId);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the group's workbench keys with the app's key dispatcher
  useEffect(() => {
    const on = (command: Command) => (event: KeyboardEvent) => {
      if (event.repeat || blocked()) return false;
      event.preventDefault();
      run(command);
    };
    return registerCommands({
      "rightPanel.toggle": on("rightPanel.toggle"),
      "rightPanel.toggleMaximized": on("rightPanel.toggleMaximized"),
      "diff.toggle": on("diff.toggle"),
      "terminal.toggle": on("terminal.toggle"),
    });
  }, []);
}

/** The keys that act on the open workbench. Terminal keys run first, or the terminal takes them. */
export function useMemberWorkbenchShortcuts(
  state: MemberWorkbenchState,
  { onClose, closeSelectedTabs }: { onClose: () => void; closeSelectedTabs: () => boolean },
) {
  const { active, surfaces, actions, closing, terminals } = state;
  const commands: CommandHandlers = {
    "rightPanel.toggle": () => onClose(),
    "rightPanel.toggleMaximized": () => actions.toggleRightPanelMaximizedStable(),
    "rightPanel.close": () => {
      if (closeSelectedTabs()) return;
      if (active !== null) closing.closeSurface(active);
      else onClose();
    },
    "diff.toggle": () => {
      if (active?.kind === "diff") onClose();
      else actions.addDiffSurfaceStable();
    },
    "terminal.toggle": () => {
      const terminal = lastTerminal(surfaces);
      if (active?.kind === "terminal") onClose();
      else if (terminal === undefined) terminals.add();
      else actions.activateRightPanelSurfaceStable(terminal);
    },
  };
  const terminalCommands: CommandHandlers = {
    "terminal.new": () => terminals.add(),
    "terminal.split": () => terminals.splitRight(),
    "terminal.splitVertical": () => terminals.splitDown(),
    "terminal.close": () => {
      if (active?.kind !== "terminal") return false;
      terminals.requestClose(active.activeTerminalId);
    },
  };
  const run = useEffectEvent((command: keyof CommandHandlers, event: KeyboardEvent) => {
    if (event.repeat || blocked() || isRightPanelShortcutBlockedByContextMenu(command))
      return false;
    const handled = (terminalCommands[command] ?? commands[command])?.(event);
    if (handled === false) return false;
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the open workbench's keys with the app's key dispatcher
  useEffect(() => {
    const forward = (names: ReadonlyArray<keyof CommandHandlers>): CommandHandlers =>
      Object.fromEntries(names.map((name) => [name, (event: KeyboardEvent) => run(name, event)]));
    const releases = [
      registerCommands(
        forward([
          "rightPanel.toggle",
          "rightPanel.toggleMaximized",
          "rightPanel.close",
          "diff.toggle",
          "terminal.toggle",
        ]),
        { context: state.getShortcutContext },
      ),
      registerCommands(
        forward(["terminal.new", "terminal.split", "terminal.splitVertical", "terminal.close"]),
        { capture: true, context: state.getShortcutContext },
      ),
    ];
    return () => releases.forEach((release) => release());
  }, [state.getShortcutContext]);
}
