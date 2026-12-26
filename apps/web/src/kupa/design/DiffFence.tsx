import { FileDiff } from "@pierre/diffs/react";
import type { ReactNode } from "react";

import {
  DIFF_SURFACE_THEME_UNSAFE_CSS,
  getRenderablePatch,
  resolveFileDiffPath,
  useDiffThemeName,
} from "~/lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";

/**
 * A diff from a reply, with the line numbers it states. It shares the chat's own highlighter: the
 * diff panel's workers would cost a chat with one small diff tens of megabytes.
 */
export default function DiffFence({
  patch,
  theme,
  wrapped,
  fallback,
}: {
  patch: string;
  theme: "light" | "dark";
  wrapped: boolean;
  fallback: ReactNode;
}) {
  const themeName = useDiffThemeName(theme);
  const renderable = getRenderablePatch(patch, "chat-fence");
  if (renderable?.kind !== "files") return fallback;
  return renderable.files.map((file) => (
    <FileDiff
      key={resolveFileDiffPath(file)}
      fileDiff={file}
      options={{
        diffStyle: "unified",
        disableFileHeader: renderable.files.length === 1,
        overflow: wrapped ? "wrap" : "scroll",
        theme: themeName,
        themeType: theme,
        preferredHighlighter: PREFERRED_HIGHLIGHTER,
        unsafeCSS: DIFF_SURFACE_THEME_UNSAFE_CSS,
      }}
    />
  ));
}
