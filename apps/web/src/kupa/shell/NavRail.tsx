import { APP_BASE_NAME } from "~/branding";
import { useAtomValue } from "@effect/atom-react";
import {
  nativeLanguageName,
  resolveLocale,
  SYSTEM_LANGUAGE,
} from "@t3tools/client-runtime/locales";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  ChartNoAxesColumnIcon,
  CircleGaugeIcon,
  FolderIcon,
  InboxIcon,
  LanguagesIcon,
  MessageSquareIcon,
  MoonIcon,
  SettingsIcon,
  SunIcon,
} from "lucide-react";
import type { ReactElement, ReactNode } from "react";

import { isElectron } from "~/env";
import { useHiddenNavigationEntries } from "~/hooks/useHiddenNavigationEntries";
import { useClientSettingsHydrated } from "~/hooks/useSettings";
import { useTheme } from "~/hooks/useTheme";
import { DEFAULT_LANGUAGE, DEFAULT_LOCALE, SUPPORTED_LOCALES } from "~/i18n/locales";
import { useLanguageChoice } from "~/i18n/useLanguageChoice";
import { cn } from "~/lib/utils";
import { hasMcpFailuresAtom } from "~/state/presentation";
import { isAppModalPage, isSidebarUtilityPage } from "~/components/sidebar/mainAppLocation";
import { notifyThemeSaveFailure } from "~/components/CommandPaletteThemeItems";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useSidebar } from "~/components/ui/sidebar";
import { OwnAvatar } from "~/kupa/design/Avatar";
import { useTrackAway } from "~/kupa/gateway/awayStore";
import { useRunningTaskNames } from "~/kupa/gateway/runningTasks";
import { useInboxCounts } from "~/kupa/gateway/useInbox";
import { RailUpdateItem } from "~/kupa/shell/AppUpdate";
import {
  setShowingRunStatus,
  showWorkbenchView,
  useWorkbenchStore,
  type WorkbenchView,
} from "~/kupa/shell/workbenchStore";

const ITEM =
  "kupa-corner kupa-press relative flex size-10 cursor-pointer items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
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

/** Red is kept for what waits on the user; replies they have not read are quieter. */
function RailCount({ count, urgent }: { count: number; urgent: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-3xs font-medium tabular-nums",
        urgent ? "bg-destructive text-white" : "bg-primary text-primary-foreground",
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/** Shows the mode in use and switches to the other. Following the system is chosen in Settings. */
function AppearanceToggle() {
  const gt = useGT();
  const m = useMessages();
  const { resolvedTheme, setAppearanceMode } = useTheme();
  const dark = resolvedTheme === "dark";
  const label = dark ? gt`Switch to light mode` : gt`Switch to dark mode`;
  const Icon = dark ? MoonIcon : SunIcon;
  return (
    <RailItem
      label={label}
      render={
        <button
          type="button"
          aria-label={label}
          className={cn(ITEM, IDLE_ITEM)}
          onClick={() => {
            if (!setAppearanceMode(dark ? "light" : "dark")) notifyThemeSaveFailure(m);
          }}
        />
      }
    >
      <Icon key={resolvedTheme} className="kupa-swap size-5.5" />
    </RailItem>
  );
}

/** What every agent is doing now. The dot is work on this computer that quitting would cut off. */
function RunStatusItem() {
  const gt = useGT();
  const busy = useRunningTaskNames().length > 0;
  const label = gt`What is running`;
  return (
    <RailItem
      label={label}
      render={
        <button
          type="button"
          aria-label={label}
          className={cn(ITEM, IDLE_ITEM)}
          onClick={() => setShowingRunStatus(true)}
        />
      }
    >
      <CircleGaugeIcon className="size-5.5" />
      {busy ? (
        <span aria-hidden className="absolute top-1.5 right-1.5 size-2 rounded-full bg-info" />
      ) : null}
    </RailItem>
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
        // Pull requests and issues belong to the project view, so the other lists leave them.
        if (view !== "projects" && !onChat) void navigate({ to: "/groups" });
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
  useTrackAway();
  const { waiting, unread } = useInboxCounts();
  const lists = [
    { view: "chats" as const, label: gt`Chat`, Icon: MessageSquareIcon, count: unread },
    { view: "inbox" as const, label: gt`To do`, Icon: InboxIcon, count: waiting },
    { view: "projects" as const, label: gt`Projects`, Icon: FolderIcon, count: 0 },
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
      <div className="mb-2">
        <OwnAvatar />
      </div>
      {lists.map(({ view: list, label, Icon, count }) => {
        const shown = view === "threads" ? "projects" : view;
        const active = !onAppPage && shown === list;
        return (
          <RailItem
            key={list}
            label={label}
            render={
              <button
                type="button"
                aria-label={count > 0 ? `${label} (${count})` : label}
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
            {count > 0 ? <RailCount count={count} urgent={list === "inbox"} /> : null}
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
      <RunStatusItem />
      <AppearanceToggle />
      <RailUpdateItem className={cn(ITEM, IDLE_ITEM)} />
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
