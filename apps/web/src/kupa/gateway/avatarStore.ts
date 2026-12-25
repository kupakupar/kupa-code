import { create } from "zustand";

import { avatarKey, type AvatarOwner } from "../model/avatar";

const STORAGE_KEY = "kupa:avatars:v1";

interface AvatarState {
  /** Small square pictures as data URLs, kept on this device only. */
  readonly pictures: Readonly<Record<string, string>>;
  /** Whose picture the dialog is changing. */
  readonly editing: AvatarOwner | null;
}

function savedPictures(): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return Object.fromEntries(
      Object.entries(saved ?? {}).filter(
        (entry): entry is [string, string] =>
          typeof entry[1] === "string" && entry[1].startsWith("data:image/"),
      ),
    );
  } catch {
    return {};
  }
}

const useAvatarStore = create<AvatarState>()(() => ({ pictures: savedPictures(), editing: null }));

/** The picture chosen for this owner, or undefined while it has the default one. */
export const useAvatarPicture = (owner: AvatarOwner | null) =>
  useAvatarStore((state) => (owner === null ? undefined : state.pictures[avatarKey(owner)]));

export const useEditedAvatar = () => useAvatarStore((state) => state.editing);

export const editAvatar = (owner: AvatarOwner | null) =>
  useAvatarStore.setState({ editing: owner });

/** Null goes back to the default picture. False when the device has no room to store it. */
export function saveAvatarPicture(owner: AvatarOwner, picture: string | null): boolean {
  const { [avatarKey(owner)]: _replaced, ...others } = useAvatarStore.getState().pictures;
  const pictures = picture === null ? others : { ...others, [avatarKey(owner)]: picture };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pictures));
  } catch {
    return false;
  }
  useAvatarStore.setState({ pictures });
  return true;
}
