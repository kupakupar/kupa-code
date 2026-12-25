/** Whose picture it is. An agent's picture is shared by every chat that runs on that agent. */
export type AvatarOwner =
  | { readonly kind: "me" }
  | { readonly kind: "agent"; readonly id: string; readonly name: string }
  | { readonly kind: "group"; readonly id: string; readonly name: string };

export const avatarKey = (owner: AvatarOwner): string =>
  owner.kind === "me" ? "me" : `${owner.kind}:${owner.id}`;

/** Which square of a picture is kept: its center as a share of each side, and how close it is. */
export interface AvatarCrop {
  readonly centerX: number;
  readonly centerY: number;
  /** 1 keeps the largest square that fits. */
  readonly zoom: number;
}

export const MAX_AVATAR_ZOOM = 5;
export const INITIAL_CROP: AvatarCrop = { centerX: 0.5, centerY: 0.5, zoom: 1 };

interface Size {
  readonly width: number;
  readonly height: number;
}

const between = (low: number, value: number, high: number) => Math.min(Math.max(low, value), high);

/** The crop moved back inside the picture, so the square never shows past its edges. */
export function clampCrop(size: Size, crop: AvatarCrop): AvatarCrop {
  const zoom = between(1, crop.zoom, MAX_AVATAR_ZOOM);
  const half = Math.min(size.width, size.height) / zoom / 2;
  return {
    centerX: between(half / size.width, crop.centerX, 1 - half / size.width),
    centerY: between(half / size.height, crop.centerY, 1 - half / size.height),
    zoom,
  };
}

/** The kept square in the picture's own pixels. */
export function cropSquare(size: Size, crop: AvatarCrop) {
  const { centerX, centerY, zoom } = clampCrop(size, crop);
  const side = Math.min(size.width, size.height) / zoom;
  return { left: centerX * size.width - side / 2, top: centerY * size.height - side / 2, side };
}
