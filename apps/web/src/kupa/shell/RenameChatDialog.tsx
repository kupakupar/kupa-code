import { T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { useGroupChatController } from "../gateway/useRooms";
import { isUntitled } from "../model/rooms";
import type { GroupChatMember } from "../model/types";

export function RenameChatDialog({
  chat,
  onClose,
}: {
  chat: GroupChatMember;
  onClose: () => void;
}) {
  const gt = useGT();
  const { updateMember } = useGroupChatController();
  const [name, setName] = useState(isUntitled(chat.name) ? "" : chat.name);
  const [saving, setSaving] = useState(false);
  const wanted = name.trim();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="sm:max-w-sm">
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (wanted === "" || saving) return;
            setSaving(true);
            const saved = wanted === chat.name || (await updateMember(chat, { name: wanted }));
            setSaving(false);
            if (saved) onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Rename thread</T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <Input
              autoFocus
              dir="auto"
              aria-label={gt`Thread name`}
              value={name}
              onFocus={(event) => event.target.select()}
              onChange={(event) => setName(event.target.value)}
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={wanted === "" || saving}>
              <T>Save</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
