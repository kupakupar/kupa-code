import { msg, useMessages } from "gt-react";

import { SETTINGS_SECTION_LABELS } from "./settingsSearch";

const SETTINGS_PAGE_TITLES: Readonly<Record<string, string>> = {
  ...SETTINGS_SECTION_LABELS,
  "/settings/diagnostics": msg("Diagnostics"),
  "/settings/open-source-licenses": msg("Open source licenses"),
};

/** The open page's name; the navigation beside it already shows where the page sits. */
export function SettingsPageTitle({ pathname }: { pathname: string }) {
  const m = useMessages();
  return (
    <h1 className="min-w-0 truncate px-2 text-base font-medium">
      {m(SETTINGS_PAGE_TITLES[pathname.replace(/\/+$/, "")] ?? msg("Settings"))}
    </h1>
  );
}
