import {
  AuthTerminalOperateScope,
  type ResolvedKeybindingsConfig,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { getTerminalLabel, resolveTerminalSessionLabel } from "@t3tools/shared/terminalLabelsCopy";
import { useMessages } from "gt-react";

import type { PersistentThreadTerminalPanelProps } from "~/components/PersistentThreadTerminals";
import { useThreadTerminalActions } from "~/components/terminal/useThreadTerminalActions";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { shortcutLabelForCommand } from "~/keybindings";
import { confirmTerminalClose } from "~/lib/terminalCloseConfirm";
import { focusActivePanelTerminal, focusTerminal } from "~/lib/terminalFocus";
import type { TerminalContextSelection } from "~/lib/terminalContext";
import { randomUUID } from "~/lib/utils";
import {
  type RightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";
import { useKnownTerminalSessions } from "~/state/terminalSessions";
import { useTerminalUiStateStore } from "~/terminalUiStateStore";
import { MAX_TERMINALS_PER_GROUP } from "~/types";

/** The terminals of a member's workbench. They are sessions of its own thread, in its own folder. */
export function useMemberTerminals(
  threadRef: ScopedThreadRef,
  active: RightPanelSurface | null,
  keybindings: ResolvedKeybindingsConfig,
) {
  const m = useMessages();
  const actions = useThreadTerminalActions(threadRef);
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthTerminalOperateScope);
  const sessions = useKnownTerminalSessions({
    environmentId: threadRef.environmentId,
    threadId: threadRef.threadId,
  });
  const labels = new Map(
    (sessions ?? []).map(({ target, state }) => [
      target.terminalId,
      resolveTerminalSessionLabel(target.terminalId, state.summary, m),
    ]),
  );

  const add = useStableCallback(() => {
    const launched = actions.launchTerminal({
      place: (terminalId) => useRightPanelStore.getState().openTerminal(threadRef, terminalId),
    });
    if (launched) focusTerminal(threadRef, launched.terminalId);
  });
  const split = useStableCallback((direction: "horizontal" | "vertical") => {
    if (active?.kind !== "terminal" || active.terminalIds.length >= MAX_TERMINALS_PER_GROUP) return;
    const launched = actions.launchTerminal({
      place: (terminalId) =>
        useRightPanelStore.getState().splitTerminal(threadRef, active.id, terminalId, direction),
    });
    if (launched) focusTerminal(threadRef, launched.terminalId);
  });
  const splitRight = useStableCallback(() => split("horizontal"));
  const splitDown = useStableCallback(() => split("vertical"));
  const activate = useStableCallback((terminalId: string) => {
    if (active?.kind !== "terminal") return;
    useRightPanelStore.getState().activateTerminal(threadRef, active.id, terminalId);
    focusTerminal(threadRef, terminalId);
  });
  const close = useStableCallback((terminalId: string, target: ScopedThreadRef = threadRef) => {
    if (!readEnvironmentScope(target.environmentId, AuthTerminalOperateScope)) return;
    const store = useRightPanelStore.getState();
    const surface = selectThreadRightPanelState(store.byThreadKey, target).surfaces.find(
      (entry) => entry.kind === "terminal" && entry.terminalIds.includes(terminalId),
    );
    if (surface === undefined) return;
    actions.closeTerminalSession(terminalId, target);
    useTerminalUiStateStore.getState().closeTerminal(target, terminalId);
    store.closeTerminal(target, surface.id, terminalId);
    focusActivePanelTerminal(target);
  });
  const requestClose = useStableCallback((terminalId: string) => {
    const label = labels.get(terminalId) ?? getTerminalLabel(terminalId, m);
    void confirmTerminalClose([label], window).then((confirmed) => {
      if (confirmed) close(terminalId);
    });
  });
  const run = useStableCallback((command: string) => {
    const launched = actions.launchTerminal({
      place: (terminalId) => useRightPanelStore.getState().openTerminal(threadRef, terminalId),
    });
    if (launched === null) return;
    void launched.result.then((result) => {
      if (result._tag === "Success")
        void actions.writeToTerminal(launched.terminalId, `${command}\r`);
    });
  });
  const quote = useStableCallback((selection: TerminalContextSelection) => {
    useComposerDraftStore.getState().addTerminalContexts(threadRef, [
      {
        ...selection,
        id: randomUUID(),
        threadId: threadRef.threadId,
        createdAt: new Date().toISOString(),
      },
    ]);
  });

  const shortcut = (command: Parameters<typeof shortcutLabelForCommand>[1]) =>
    shortcutLabelForCommand(keybindings, command) ?? undefined;
  const panel: Omit<PersistentThreadTerminalPanelProps, "visible" | "threadRef" | "surface"> = {
    launchContext: null,
    keybindings,
    onAddTerminalContext: quote,
    onSplitTerminal: splitRight,
    onSplitTerminalVertical: splitDown,
    onNewTerminal: add,
    onActiveTerminalChange: activate,
    onCloseTerminal: close,
    splitShortcutLabel: shortcut("terminal.split"),
    splitVerticalShortcutLabel: shortcut("terminal.splitVertical"),
    newShortcutLabel: shortcut("terminal.new"),
    closeShortcutLabel: shortcut("terminal.close"),
  };
  return { add, splitRight, splitDown, requestClose, run, labels, canOperate, panel };
}
