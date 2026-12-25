import { useGT } from "gt-react";
import { ChevronRightIcon, CircleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import type { FailureKind } from "../model/failures";

/** A failure in the reader's own words, and what they can do about it. */
export function useFailureCopy() {
  const gt = useGT();
  return (kind: FailureKind, name: string): { readonly title: string; readonly hint: string } => {
    switch (kind) {
      case "unsent":
        return {
          title: gt`${{ name }} could not start`,
          hint: gt`It has not received the message, so trying again will not repeat any work.`,
        };
      case "start":
        return {
          title: gt`${{ name }} could not start`,
          hint: gt`Send the message again. If this keeps happening, check the agent in Settings.`,
        };
      case "sign-in":
        return {
          title: gt`${{ name }} is not signed in`,
          hint: gt`Sign in again in the agent's settings, then resend the message.`,
        };
      case "limit":
        return {
          title: gt`${{ name }} reached its usage limit`,
          hint: gt`Wait for the limit to reset, or hand the work to another agent.`,
        };
      case "connection":
        return {
          title: gt`${{ name }} lost its connection`,
          hint: gt`Check the network, then send the message again.`,
        };
      case "permission":
        return {
          title: gt`${{ name }} was not allowed to do this`,
          hint: gt`Check its permissions, then send the message again.`,
        };
      case "unanswered":
        return {
          title: gt`${{ name }} did not answer in time`,
          hint: gt`Send the message again. If this keeps happening, check the agent in Settings.`,
        };
      case "other":
        return {
          title: gt`${{ name }} ran into a problem`,
          hint: gt`Send the message again, or open the details to see what the agent reported.`,
        };
    }
  };
}

/** The reason first; the agent's own words, often English and full of ids, only when asked for. */
export function FailureText({
  kind,
  name,
  detail,
}: {
  kind: FailureKind;
  name: string;
  detail: string;
}) {
  const gt = useGT();
  const { title, hint } = useFailureCopy()(kind, name);
  return (
    <>
      <p role="alert" className="font-medium">
        {title}
      </p>
      <p>{hint}</p>
      <Collapsible>
        <CollapsibleTrigger className="group mt-1 flex cursor-pointer items-center gap-1 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <ChevronRightIcon
            aria-hidden
            className="size-3 transition-transform duration-150 group-data-panel-open:rotate-90"
          />
          {gt({ context: "unfolds the technical text of an error" })`Details`}
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <p className="mt-1 max-h-40 overflow-y-auto font-mono whitespace-pre-wrap wrap-anywhere">
            {detail}
          </p>
        </CollapsiblePanel>
      </Collapsible>
    </>
  );
}

export function FailureNotice({
  actions,
  ...props
}: {
  kind: FailureKind;
  name: string;
  detail: string;
  actions?: ReactNode;
}) {
  return (
    <div className="kupa-label flex min-w-0 items-start gap-2 rounded-lg bg-(--error-surface) px-3 py-2 text-destructive-foreground">
      <CircleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <FailureText {...props} />
        {actions === undefined ? null : (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-foreground empty:hidden">
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}
