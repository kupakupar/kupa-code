import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { GroupInviteDialog } from "../groupChat/GroupInviteDialog";
import { useGroupChatController } from "../groupChat/useGroupChatController";
import { setCreatingGroup, useWorkbenchStore } from "./workbenchStore";

function CreateGroupDialog() {
  const controller = useGroupChatController();
  const navigate = useNavigate();
  const router = useRouter();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- router listener that closes the dialog when the page under it changes
  useEffect(
    () =>
      router.subscribe("onBeforeLoad", ({ hrefChanged }) => {
        if (hrefChanged) setCreatingGroup(false);
      }),
    [router],
  );
  return (
    <GroupInviteDialog
      group={null}
      controller={controller}
      onClose={() => setCreatingGroup(false)}
      onCreated={(id) => {
        // Closed while its members were being added: the user has moved on, so stay where they are.
        if (!useWorkbenchStore.getState().creatingGroup) return;
        setCreatingGroup(false);
        void navigate({ to: "/groups", search: { group: id } });
      }}
    />
  );
}

/** Mounted once at the root: every list that opens it can close, or unmount, right after. */
export function CreateGroupDialogHost() {
  const creatingGroup = useWorkbenchStore((state) => state.creatingGroup);
  return creatingGroup ? <CreateGroupDialog /> : null;
}
