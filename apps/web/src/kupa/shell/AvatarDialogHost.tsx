import { T, useGT } from "gt-react";
import { ImagePlusIcon, SmilePlusIcon } from "lucide-react";
import { type DragEvent, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { toastManager } from "~/components/ui/toast";
import { readFileAsDataUrl } from "~/lib/imageCompression";
import { cn } from "~/lib/utils";
import {
  editAvatar,
  saveAvatarPicture,
  useAvatarPicture,
  useEditedAvatar,
} from "../gateway/avatarStore";
import { openGroupDialog } from "../gateway/useConversationMenus";
import {
  type AvatarCrop,
  type AvatarOwner,
  clampCrop,
  cropSquare,
  INITIAL_CROP,
  MAX_AVATAR_ZOOM,
} from "../model/avatar";

const FRAME = 224;
/** Sharp on a 3x screen at the largest size the app shows. */
const SAVED_SIDE = 192;

function CropFrame({
  image,
  crop,
  onChange,
}: {
  image: HTMLImageElement;
  crop: AvatarCrop;
  onChange: (crop: AvatarCrop) => void;
}) {
  const gt = useGT();
  const size = { width: image.naturalWidth, height: image.naturalHeight };
  const { left, top, side } = cropSquare(size, crop);
  const scale = FRAME / side;
  const move = (x: number, y: number) =>
    onChange(
      clampCrop(size, {
        ...crop,
        centerX: crop.centerX - x / scale / size.width,
        centerY: crop.centerY - y / scale / size.height,
      }),
    );
  return (
    <>
      <div
        role="group"
        tabIndex={0}
        aria-label={gt`Drag to position the picture`}
        className="relative cursor-grab touch-none overflow-hidden rounded-2xl bg-muted outline-none select-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset active:cursor-grabbing"
        style={{ width: FRAME, height: FRAME }}
        onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            move(event.movementX, event.movementY);
          }
        }}
        onWheel={(event) =>
          onChange(clampCrop(size, { ...crop, zoom: crop.zoom * (event.deltaY < 0 ? 1.08 : 0.93) }))
        }
        onKeyDown={(event) => {
          const step = {
            ArrowLeft: [8, 0],
            ArrowRight: [-8, 0],
            ArrowUp: [0, 8],
            ArrowDown: [0, -8],
          }[event.key];
          if (step === undefined) return;
          event.preventDefault();
          move(step[0]!, step[1]!);
        }}
      >
        <img
          src={image.src}
          alt=""
          draggable={false}
          className="absolute max-w-none"
          style={{ width: size.width * scale, left: -left * scale, top: -top * scale }}
        />
      </div>
      <input
        type="range"
        aria-label={gt`Zoom`}
        min={1}
        max={MAX_AVATAR_ZOOM}
        step={0.01}
        value={crop.zoom}
        onChange={(event) =>
          onChange(clampCrop(size, { ...crop, zoom: Number(event.target.value) }))
        }
        className="accent-primary"
        style={{ width: FRAME }}
      />
    </>
  );
}

function drawn(image: HTMLImageElement, crop: AvatarCrop): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = SAVED_SIDE;
  canvas.height = SAVED_SIDE;
  const context = canvas.getContext("2d");
  if (context === null) return null;
  const { left, top, side } = cropSquare(
    { width: image.naturalWidth, height: image.naturalHeight },
    crop,
  );
  context.imageSmoothingQuality = "high";
  context.drawImage(image, left, top, side, side, 0, 0, SAVED_SIDE, SAVED_SIDE);
  return canvas.toDataURL("image/webp", 0.9);
}

/** Null for a drawing without a size of its own, which cannot be cropped. */
async function decodePicture(file: File): Promise<HTMLImageElement | null> {
  const picture = new Image();
  picture.src = await readFileAsDataUrl(file);
  await picture.decode();
  return picture.naturalWidth === 0 ? null : picture;
}

function AvatarForm({ owner }: { owner: AvatarOwner }) {
  const gt = useGT();
  const saved = useAvatarPicture(owner);
  const inputRef = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [crop, setCrop] = useState(INITIAL_CROP);
  const [dropping, setDropping] = useState(false);
  const close = () => editAvatar(null);

  const open = async (file: File | undefined) => {
    if (file === undefined) return;
    const picture = await decodePicture(file).catch(() => null);
    if (picture === null) {
      toastManager.add({ type: "error", title: gt`This file cannot be used as a picture` });
      return;
    }
    setImage(picture);
    setCrop(INITIAL_CROP);
  };
  const save = (picture: string | null) => {
    if (saveAvatarPicture(owner, picture)) close();
    else {
      toastManager.add({
        type: "error",
        title: gt`Could not save the picture`,
        description: gt`This device has no storage left for the app.`,
      });
    }
  };
  const drop = {
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setDropping(true);
    },
    onDragLeave: () => setDropping(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setDropping(false);
      void open(event.dataTransfer.files[0]);
    },
  };

  return (
    <div {...drop} className="flex min-h-0 flex-col">
      <DialogHeader>
        <DialogTitle>
          {owner.kind === "me" ? <T>Your picture</T> : gt`Picture of ${{ name: owner.name }}`}
        </DialogTitle>
        <DialogDescription>
          {owner.kind === "agent" ? (
            <T>Shown wherever this agent speaks. Saved on this device only.</T>
          ) : (
            <T>Saved on this device only.</T>
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col items-center gap-4">
          {image === null ? (
            <button
              type="button"
              aria-label={gt`Choose a picture`}
              onClick={() => inputRef.current?.click()}
              style={{ width: FRAME, height: FRAME }}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-2xl border border-dashed text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                saved !== undefined && "border-solid",
                dropping && "border-primary bg-accent",
              )}
            >
              {saved === undefined ? (
                <>
                  <ImagePlusIcon className="size-7" />
                  <span className="kupa-label">
                    <T>Click to choose, or drop a picture here</T>
                  </span>
                </>
              ) : (
                <img src={saved} alt="" className="size-full object-cover" />
              )}
            </button>
          ) : (
            <CropFrame image={image} crop={crop} onChange={setCrop} />
          )}
          <div className="flex flex-wrap justify-center gap-2">
            <Button size="sm" variant="outline" onClick={() => inputRef.current?.click()}>
              <ImagePlusIcon />
              {image === null && saved === undefined ? (
                <T>Choose a picture</T>
              ) : (
                <T>Choose another</T>
              )}
            </Button>
            {owner.kind === "group" ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  close();
                  openGroupDialog(owner.id, "rename");
                }}
              >
                <SmilePlusIcon />
                <T>Use an icon or emoji</T>
              </Button>
            ) : null}
          </div>
          <input
            ref={inputRef}
            type="file"
            hidden
            accept="image/*"
            aria-label={gt`Choose a picture`}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              void open(file);
            }}
          />
        </div>
      </DialogPanel>
      <DialogFooter>
        {saved === undefined ? null : (
          <Button variant="ghost" onClick={() => save(null)}>
            <T>Restore default</T>
          </Button>
        )}
        <Button variant="outline" onClick={close}>
          <T>Cancel</T>
        </Button>
        <Button disabled={image === null} onClick={() => image && save(drawn(image, crop))}>
          <T>Save</T>
        </Button>
      </DialogFooter>
    </div>
  );
}

/** Mounted once at the root: pictures are changed from the rail, the chat, and settings alike. */
export function AvatarDialogHost() {
  const owner = useEditedAvatar();
  if (owner === null) return null;
  return (
    <Dialog open onOpenChange={(open) => !open && editAvatar(null)}>
      <DialogPopup className="sm:max-w-sm">
        <AvatarForm owner={owner} />
      </DialogPopup>
    </Dialog>
  );
}
