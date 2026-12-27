import {
  managedCapabilityDenial,
  managedRuntimeModeDenial,
} from "@t3tools/client-runtime/contract-labels";
import {
  AuthAccessWriteScope,
  AuthMcpClientAccess,
  mcpClientScopes,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";

import { namedClipboardTarget, useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import type { EnvironmentPresentation } from "~/state/environments";
import { useManagedPolicy } from "~/state/managedPolicy";
import { useEnvironmentScope, useEnvironmentSessionState } from "~/state/session";
import { Button } from "../ui/button";
import { closeUseInAnotherApp } from "./useInAnotherAppDialogStore";

/** Why each level cannot be granted on this environment; absent when it can. */
export function useGrantableLevels(environment: EnvironmentPresentation) {
  const environmentId = environment.environmentId;
  const session = useEnvironmentSessionState(environmentId).data;
  const canMint = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const policy = useManagedPolicy(environmentId);
  const gt = useGT();
  const messages = useMessages();
  // The server refuses codes for any level when its policy keeps remote clients out.
  const remoteDenial = managedCapabilityDenial(policy, "remoteClients", messages);
  return new Map(
    AuthMcpClientAccess.literals.flatMap((level) => {
      const reason =
        remoteDenial ??
        (!canMint
          ? gt`This device needs the Manage access permission on ${{ environment: environment.label }}.`
          : session === null ||
              !mcpClientScopes(level).every((scope) => sessionGrantsScope(session, scope))
            ? gt`This device cannot grant this on ${{ environment: environment.label }}.`
            : level === "read-only"
              ? undefined
              : managedRuntimeModeDenial(policy, level, messages));
      return reason === undefined ? [] : [[level, reason] as const];
    }),
  );
}

export function CopyRow({ label, value }: { readonly label: string; readonly value: string }) {
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    timeout: 1500,
    target: namedClipboardTarget(label),
  });
  const gt = useGT();
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2">
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-sm">{value}</span>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt`Copy ${{ label }}`}
        onClick={() => copyToClipboard(value, undefined)}
      >
        {isCopied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
      </Button>
    </div>
  );
}

/** Opens Sharing & access on this environment, where its clients and Kupa Connect tunnels live. */
export function ManageAccessButton({
  environment,
  label,
}: {
  readonly environment: EnvironmentPresentation;
  readonly label?: string;
}) {
  const navigate = useNavigate();
  const gt = useGT();
  return (
    <Button
      variant="ghost"
      onClick={() => {
        closeUseInAnotherApp();
        void navigate({ to: "/settings/access", search: { machine: environment.environmentId } });
      }}
    >
      {label ?? gt`Manage access`}
    </Button>
  );
}
