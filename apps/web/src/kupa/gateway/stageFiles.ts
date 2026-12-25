import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { attachmentUploadError } from "@t3tools/client-runtime/state/attachment-uploads";
import {
  deletePendingAttachmentUpload,
  runAttachmentUploadCycle,
} from "@t3tools/client-runtime/state/attachments";
import { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { composerFileAttachmentMimeType } from "~/components/chat/composerAttachmentFiles";
import { uploadBytes } from "~/lib/attachmentUploadQueue";
import { randomUUID } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { attachmentEnvironment } from "~/state/attachments";
import { readPreparedConnection } from "~/state/session";
import { type DraftFile, updateDraft, useChatStore } from "./chatStore";

/** The bytes of files in a draft, for another try. They do not outlive the window. */
const originals = new Map<string, File>();

async function uploadTo(environmentId: EnvironmentId, file: File, mimeType: string) {
  const result = await Effect.runPromise(
    runAttachmentUploadCycle({
      registry: appAtomRegistry,
      createUploadUrl: attachmentEnvironment.createUploadUrl,
      remove: attachmentEnvironment.remove,
      environmentId,
      upload: { type: "file", name: file.name.trim() || "file", mimeType, sizeBytes: file.size },
      resolveUploadUrl: (relativeUrl) => {
        const connection = readPreparedConnection(environmentId);
        return connection ? resolveAssetUrl(connection.httpBaseUrl, relativeUrl) : null;
      },
      transport: (url) =>
        Effect.tryPromise({
          try: (signal) =>
            uploadBytes({
              url,
              file,
              mimeType,
              signal,
              onProgress: () => {},
              onTransportFailure: () => {},
            }),
          catch: attachmentUploadError,
        }),
    }),
  );
  return result.status === "uploaded" ? result.attachmentId : null;
}

function deleteUploads(ids: DraftFile["ids"]) {
  for (const [environmentId, attachmentId] of Object.entries(ids)) {
    deletePendingAttachmentUpload({
      registry: appAtomRegistry,
      remove: attachmentEnvironment.remove,
      environmentId: EnvironmentId.make(environmentId),
      attachmentId,
    });
  }
}

const change = (groupId: string, key: string, next: Partial<DraftFile>) =>
  updateDraft(groupId, (draft) => ({
    ...draft,
    files: draft.files.map((file) => (file.key === key ? { ...file, ...next } : file)),
  }));

async function upload(
  groupId: string,
  key: string,
  environmentIds: ReadonlyArray<EnvironmentId>,
): Promise<boolean> {
  const file = originals.get(key);
  if (file === undefined) return false;
  change(groupId, key, { state: "uploading" });
  const mimeType = composerFileAttachmentMimeType(file);
  const uploads = await Promise.all(
    environmentIds.map(async (id) => [id, await uploadTo(id, file, mimeType)] as const),
  );
  const ids = Object.fromEntries(
    uploads.filter((entry): entry is [EnvironmentId, string] => entry[1] !== null),
  );
  // Taken out of the draft while it was still on its way, so there is no failure to report.
  if (!originals.has(key)) {
    deleteUploads(ids);
    return true;
  }
  const complete = uploads.every(([, id]) => id !== null);
  change(groupId, key, { ids, state: complete ? "ready" : "failed" });
  return complete;
}

/** Adds files to the group's draft and uploads them to every server a member runs on. */
export function stageFiles(
  groupId: string,
  files: ReadonlyArray<File>,
  environmentIds: ReadonlyArray<EnvironmentId>,
): Promise<ReadonlyArray<boolean>> {
  const staged = files.map((file): DraftFile => {
    const key = randomUUID();
    originals.set(key, file);
    return {
      key,
      name: file.name.trim() || "file",
      mimeType: composerFileAttachmentMimeType(file),
      sizeBytes: file.size,
      ids: {},
      state: "uploading",
    };
  });
  updateDraft(groupId, (draft) => ({ ...draft, files: [...draft.files, ...staged] }));
  return Promise.all(staged.map(({ key }) => upload(groupId, key, environmentIds)));
}

export const retryStagedFile = upload;

/** Lets go of the bytes once the message that carries the files has left the draft. */
export function releaseStagedFiles(files: ReadonlyArray<DraftFile>) {
  for (const { key } of files) originals.delete(key);
}

/** Takes a file out of the draft, and its unsent copies off the servers. */
export function dropStagedFile(groupId: string, key: string) {
  originals.delete(key);
  const dropped = useChatStore.getState().drafts[groupId]?.files.find((file) => file.key === key);
  deleteUploads(dropped?.ids ?? {});
  updateDraft(groupId, (draft) => ({
    ...draft,
    files: draft.files.filter((file) => file.key !== key),
  }));
}
