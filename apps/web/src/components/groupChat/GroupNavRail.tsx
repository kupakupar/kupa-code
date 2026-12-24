import { APP_BASE_NAME } from "../../branding";
import { useAtomValue } from "@effect/atom-react";
import {
  nativeLanguageName,
  resolveLocale,
  SYSTEM_LANGUAGE,
} from "@t3tools/client-runtime/locales";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ChartNoAxesColumnIcon,
  FolderIcon,
  LanguagesIcon,
  MessageSquareIcon,
  SettingsIcon,
} from "lucide-react";
import type { ReactElement, ReactNode } from "react";

import { isElectron } from "~/env";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { useClientSettingsHydrated } from "../../hooks/useSettings";
import { useTheme } from "../../hooks/useTheme";
import { DEFAULT_LANGUAGE, DEFAULT_LOCALE, SUPPORTED_LOCALES } from "../../i18n/locales";
import { useLanguageChoice } from "../../i18n/useLanguageChoice";
import { cn } from "../../lib/utils";
import { hasMcpFailuresAtom } from "../../state/presentation";
import { isAppModalPage, isSidebarUtilityPage } from "../sidebar/mainAppLocation";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebar } from "../ui/sidebar";
import { showWorkbenchView, useWorkbenchStore, type WorkbenchView } from "../workbench/workbenchStore";

const ITEM =
  "relative flex size-10 cursor-pointer items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const IDLE_ITEM = "text-muted-foreground hover:bg-accent hover:text-foreground";
const ACTIVE_ITEM = "bg-accent text-(--group-nav-active)";

function RailItem({
  label,
  render,
  children,
}: {
  label: string;
  render: ReactElement;
  children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger render={render} label={label} side="right">
      {children}
    </SharedTooltipTrigger>
  );
}

function LanguageAndAppearanceMenu() {
  const gt = useGT();
  const { language, chooseLanguage } = useLanguageChoice();
  const { appearanceMode, setAppearanceMode } = useTheme();
  const languageLabel = gt`Language`;
  const systemLabel = gt`System`;
  return (
    <Menu>
      <MenuTrigger
        aria-label={languageLabel}
        title={languageLabel}
        variant="navRail"
      >
        <LanguagesIcon className="size-5.5" />
      </MenuTrigger>
      <MenuPopup side="right" align="end">
        <MenuGroup>
          <MenuGroupLabel>{languageLabel}</MenuGroupLabel>
          <MenuRadioGroup value={language} onValueChange={(value: string) => chooseLanguage(value)}>
            <MenuRadioItem value={DEFAULT_LANGUAGE}>
              {nativeLanguageName(DEFAULT_LANGUAGE)}
            </MenuRadioItem>
            <MenuRadioItem value={DEFAULT_LOCALE}>
              {nativeLanguageName(DEFAULT_LOCALE)}
            </MenuRadioItem>
            <MenuRadioItem value={SYSTEM_LANGUAGE}>{systemLabel}</MenuRadioItem>
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>{gt`Appearance mode`}</MenuGroupLabel>
          <MenuRadioGroup
            value={appearanceMode}
            onValueChange={(value: typeof appearanceMode) => setAppearanceMode(value)}
          >
            <MenuRadioItem value="system">{systemLabel}</MenuRadioItem>
            <MenuRadioItem value="light">{gt`Light`}</MenuRadioItem>
            <MenuRadioItem value="dark">{gt`Dark`}</MenuRadioItem>
          </MenuRadioGroup>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

/** Asks once on a Chinese system whose saved English may only be the old default. */
function LanguageSuggestion() {
  const gt = useGT();
  const hydrated = useClientSettingsHydrated();
  const { language, isExplicit, chooseLanguage } = useLanguageChoice();
  if (!hydrated || isExplicit || language !== DEFAULT_LOCALE) return null;
  const systemLocales = window.desktopBridge?.getPreferredSystemLanguages() ?? [];
  const systemLocale = resolveLocale(
    SYSTEM_LANGUAGE,
    systemLocales.length > 0 ? systemLocales : navigator.languages,
    SUPPORTED_LOCALES,
    DEFAULT_LOCALE,
  );
  if (systemLocale !== DEFAULT_LANGUAGE) return null;
  return (
    <div
      role="group"
      aria-label={gt`Language`}
      className="fixed bottom-3 left-[calc(var(--app-rail-width)+0.75rem)] z-40 flex items-center gap-2 rounded-lg border bg-popover p-2 text-popover-foreground shadow-lg/10"
    >
      <LanguagesIcon className="size-4 text-muted-foreground" />
      <Button size="sm" onClick={() => chooseLanguage(DEFAULT_LANGUAGE)}>
        {nativeLanguageName(DEFAULT_LANGUAGE)}
      </Button>
      <Button size="sm" variant="outline" onClick={() => chooseLanguage(DEFAULT_LOCALE)}>
        {nativeLanguageName(DEFAULT_LOCALE)}
      </Button>
    </div>
  );
}

/** The rail in the app shell, where choosing a list also opens the column that holds it. */
export function ShellNavRail() {
  const { open, setOpen } = useSidebar();
  const navigate = useNavigate();
  const onChat = useLocation({
    select: ({ pathname }) => /^\/groups\/?$/.test(pathname) || !isSidebarUtilityPage(pathname),
  });
  return (
    <AppNavRail
      onShowList={(view) => {
        if (!open) setOpen(true);
        // Pull requests and issues belong to the project view, so only Chat leaves them.
        if (view === "chats" && !onChat) void navigate({ to: "/groups" });
      }}
    />
  );
}

/** The app's far-left column. It lists only places the app really has. */
export function AppNavRail({ onShowList }: { onShowList: (view: WorkbenchView) => void }) {
  const gt = useGT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const view = useWorkbenchStore((state) => state.view);
  const hasMcpFailures = useAtomValue(hasMcpFailuresAtom);
  const [hiddenEntries] = useHiddenNavigationEntries();
  const usageLabel = gt`Usage`;
  const settingsLabel = gt`Settings`;
  const onAppPage = isAppModalPage(pathname);
  const onSettings = /^\/settings(\/|$)/.test(pathname);
  const onUsage = onAppPage && !onSettings;
  const lists = [
    { view: "chats" as const, label: gt`Chat`, Icon: MessageSquareIcon },
    { view: "projects" as const, label: gt`Projects`, Icon: FolderIcon },
  ];
  return (
    // Above the sidebar, which slides out behind the rail when it closes.
    <nav
      aria-label={APP_BASE_NAME}
      className="relative z-20 hidden w-(--app-rail-width) shrink-0 flex-col items-center gap-1.5 border-r bg-(--group-nav) pb-3 text-foreground md:flex"
    >
      {/* The app's floating sidebar toggle sits here. */}
      <div
        className={cn("h-(--workspace-topbar-height) w-full shrink-0", isElectron && "drag-region")}
      />
      <img
        src="/kupa-logo.png"
        alt={APP_BASE_NAME}
        className="mb-2 size-9 shrink-0 rounded-lg object-cover"
      />
      {lists.map(({ view: list, label, Icon }) => {
        const active = !onAppPage && view === list;
        return (
          <RailItem
            key={list}
            label={label}
            render={
              <button
                type="button"
                aria-label={label}
                aria-current={active ? "page" : undefined}
                className={cn(ITEM, active ? ACTIVE_ITEM : IDLE_ITEM)}
                onClick={() => {
                  showWorkbenchView(list);
                  onShowList(list);
                }}
              />
            }
          >
            <Icon className="size-5.5" />
          </RailItem>
        );
      })}
      {hiddenEntries.includes("usage") ? null : (
        <RailItem
          label={usageLabel}
          render={
            <Link
              to="/usage"
              replace={onAppPage}
              aria-label={usageLabel}
              className={cn(ITEM, onUsage ? ACTIVE_ITEM : IDLE_ITEM)}
            />
          }
        >
          <ChartNoAxesColumnIcon className="size-5.5" />
        </RailItem>
      )}
      <div className={cn("w-full flex-1", isElectron && "drag-region")} />
      <LanguageAndAppearanceMenu />
      <RailItem
        label={settingsLabel}
        render={
          <button
            type="button"
            aria-label={settingsLabel}
            aria-current={onSettings ? "page" : undefined}
            className={cn(ITEM, onSettings ? ACTIVE_ITEM : IDLE_ITEM)}
            onClick={() => {
              if (!onSettings) void navigate({ to: "/settings", replace: onAppPage });
            }}
          />
        }
      >
        <SettingsIcon className="size-5.5" />
        {hasMcpFailures ? (
          <span aria-hidden className="absolute top-1.5 right-1.5 size-2 rounded-full bg-warning" />
        ) : null}
      </RailItem>
      <LanguageSuggestion />
    </nav>
  );
}
