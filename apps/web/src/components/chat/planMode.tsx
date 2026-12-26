import type { PlanId, ServerProvider } from "@t3tools/contracts";
import { msg, T } from "gt-react";
import { ListChecksIcon } from "lucide-react";
import { createContext, use } from "react";

import type { MessageResolver } from "~/i18n/messages";
import { Button } from "../ui/button";
import { MenuCheckboxItem } from "../ui/menu";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/** Only an agent that hands back a plan to approve gets the mode; the others would just stall. */
export const hasPlanMode = (
  provider: Pick<ServerProvider, "showInteractionModeToggle"> | null | undefined,
) => provider?.showInteractionModeToggle === true;

interface PlanMode {
  readonly on: boolean;
  readonly setOn: (on: boolean) => void;
  /** The plan waiting for an answer; null while the agent works and once it was carried out. */
  readonly openPlanId: PlanId | null;
  readonly carryOut: (planId: PlanId) => void;
}

/** Null where the chosen agent has no plan mode of its own or the thread cannot change. */
export const PlanModeContext = createContext<PlanMode | null>(null);

/** Sits under the permission modes: they say what the agent may do, this says when. */
export function PlanModeMenuItem() {
  const mode = use(PlanModeContext);
  if (mode === null) return null;
  return (
    <MenuCheckboxItem variant="switch" checked={mode.on} onCheckedChange={mode.setOn}>
      <span className="block">
        <T>Plan mode</T>
      </span>
      <span className="block text-muted-foreground text-xs">
        <T>Changes files only after you approve its plan.</T>
      </span>
    </MenuCheckboxItem>
  );
}

export function planModeBannerItem(
  onTurnOff: () => void,
  resolve: MessageResolver,
): ComposerBannerStackItem {
  return {
    id: "plan-mode",
    variant: "info",
    icon: <ListChecksIcon />,
    title: resolve(msg("Plan mode is on")),
    description: resolve(msg("Changes files only after you approve its plan.")),
    dismissLabel: resolve(msg("Turn off plan mode")),
    onDismiss: onTurnOff,
  };
}

export function PlanAnswer({ onCarryOut }: { onCarryOut: () => void }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <Button size="sm" onClick={onCarryOut}>
        <T>Carry out this plan</T>
      </Button>
      <span className="text-muted-foreground text-xs">
        <T>Or write back what to change.</T>
      </span>
    </div>
  );
}
