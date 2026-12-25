import { useFormattingLocale } from "~/i18n/I18nProvider";

/** Joins names the way the reader's language lists them. */
export function useNameList() {
  const list = new Intl.ListFormat(useFormattingLocale(), { type: "conjunction" });
  return (names: ReadonlyArray<string>) => list.format(names);
}
