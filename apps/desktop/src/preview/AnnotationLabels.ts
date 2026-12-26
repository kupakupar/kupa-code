import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";

/**
 * The words in the annotation tools. They are drawn inside the previewed page, which has no
 * catalog, so each session is started with them.
 */
export const annotationLabels = () => ({
  select: m(msg("Select")),
  selectHint: m(msg("Select elements (V)")),
  region: m(msg("Region")),
  regionHint: m(msg("Draw a region or marquee-select elements (R)")),
  draw: m(msg("Draw")),
  drawHint: m(msg("Draw freehand (D)")),
  erase: m(msg("Erase")),
  eraseHint: m(msg("Remove an annotation target (E)")),
  comment: m(msg("Describe the change…")),
  attach: m(msg("Attach")),
  attachHint: m(msg("Attach annotation and screenshot (Enter)")),
  attachOrSendHint: m(msg("Attach annotation and screenshot (Enter). Send with Cmd/Ctrl+Enter.")),
  capturing: m(msg("Capturing…")),
  expand: m(msg("Expand annotation editor")),
  collapse: m(msg("Collapse annotation editor")),
  drag: m(msg("Drag annotation editor")),
  voiceStart: m(msg("Start voice input")),
  voiceStop: m(msg("Stop voice input")),
  voiceBusy: m(msg("Voice input is busy")),
  voiceSettings: m(msg("Open voice settings")),
  voiceSkip: m(msg("Skip")),
  voiceSkipHint: m(msg("Skip transcript cleanup")),
  voiceDismiss: m(msg("Dismiss voice input error")),
  font: m(msg("Font")),
  fontSize: m(msg("Font size")),
  fontWeight: m(msg("Font weight")),
  lineHeight: m(msg("Line height")),
  textColor: m(msg("Text color")),
  background: m(msg("Background")),
  opacity: m(msg("Opacity")),
  radius: m(msg("Radius")),
  borderColor: m(msg("Border color")),
  borderWidth: m(msg("Border width")),
  width: m(msg("Width")),
  height: m(msg("Height")),
  aspectLock: m(msg("Lock aspect ratio")),
  padding: m(msg("Padding")),
  margin: m(msg("Margin")),
  gap: m(msg("Gap")),
});

export type AnnotationLabels = ReturnType<typeof annotationLabels>;
