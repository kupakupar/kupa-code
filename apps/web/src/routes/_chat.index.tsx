import { createFileRoute, redirect } from "@tanstack/react-router";

// Kupa Code is group-first. Native threads remain available from the member's
// detailed view, rather than replacing the group home with a single-agent draft.
export const Route = createFileRoute("/_chat/")({
  beforeLoad: () => {
    throw redirect({ to: "/groups", replace: true });
  },
});
