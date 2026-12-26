import { useGT } from "gt-react";

import type { ChatPlace } from "../model/inbox";
import { isUntitled } from "../model/rooms";

export function useChatName() {
  const gt = useGT();
  return ({ chat }: Pick<ChatPlace, "chat">) =>
    isUntitled(chat.name) ? gt`Untitled thread` : chat.name;
}

/** Whose chat it is, and in which group. */
export function usePlaceName() {
  const nameOf = useChatName();
  return (place: ChatPlace) =>
    place.group === null ? nameOf(place) : `${nameOf(place)} · ${place.group.name}`;
}
