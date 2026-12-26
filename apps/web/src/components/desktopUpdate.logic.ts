import { desktopTrackMismatchText } from "@t3tools/client-runtime/state/server";
import type {
  DesktopBridge,
  DesktopUpdateActionResult,
  DesktopUpdateState,
} from "@t3tools/contracts";
import { CLI_RELEASES_PAGE_URL, desktopUpdateChannelOf } from "@t3tools/shared/cliRelease";
import { mSource, msg } from "gt-react";

import type { MessageResolver } from "../i18n/messages";
import { channelSwitchLabel } from "./sidebar/updateEverything.logic";

export type DesktopUpdateButtonAction = "download" | "install" | "none";

/** The download RPC can beat the updater's downloadedVersion event; fall back to the requested version. */
export function getDesktopUpdateDownloadedVersion(
  state: Pick<DesktopUpdateState, "availableVersion" | "downloadedVersion">,
): string | null {
  return state.downloadedVersion ?? state.availableVersion;
}

export function getDesktopUpdateReleaseUrl(version: string | null): string | null {
  const normalizedVersion = version?.trim();
  if (!normalizedVersion) return null;
  return `${CLI_RELEASES_PAGE_URL}/tag/v${encodeURIComponent(normalizedVersion)}`;
}

export function resolveDesktopUpdateButtonAction(
  state: DesktopUpdateState,
): DesktopUpdateButtonAction {
  if (
    state.downloadedVersion &&
    (state.status === "downloaded" ||
      (state.status === "error" &&
        (state.errorContext === null || state.errorContext === "install")))
  ) {
    return "install";
  }
  if (state.status === "available") {
    return "download";
  }
  if (state.status === "error") {
    if (state.errorContext === "download" && state.availableVersion) {
      return "download";
    }
  }
  return "none";
}

export function shouldShowArm64IntelBuildWarning(state: DesktopUpdateState | null): boolean {
  return state?.hostArch === "arm64" && state.appArch === "x64";
}

export function isDesktopUpdateButtonDisabled(state: DesktopUpdateState | null): boolean {
  return state?.status === "downloading";
}

export function getArm64IntelBuildWarningDescription(
  state: DesktopUpdateState,
  resolve: MessageResolver = mSource,
): string {
  if (!shouldShowArm64IntelBuildWarning(state)) {
    return resolve(msg("This install is using the correct architecture."));
  }

  const action = resolveDesktopUpdateButtonAction(state);
  if (action === "download") {
    return resolve(
      msg(
        "This Mac has Apple Silicon, but Kupa Code is still running the Intel build under Rosetta. Download the available update to switch to the native Apple Silicon build.",
      ),
    );
  }
  if (action === "install") {
    return resolve(
      msg(
        "This Mac has Apple Silicon, but Kupa Code is still running the Intel build under Rosetta. Restart to install the downloaded Apple Silicon build.",
      ),
    );
  }
  return resolve(
    msg(
      "This Mac has Apple Silicon, but Kupa Code is still running the Intel build under Rosetta. The next app update will replace it with the native Apple Silicon build.",
    ),
  );
}

export const manualUpdateGuidance = msg(
  "This copy can’t install updates. Run the AppImage directly or install the .deb on Ubuntu or Debian.",
);

export function getDesktopUpdateButtonTooltip(
  state: DesktopUpdateState,
  resolve: MessageResolver = mSource,
): string {
  if (
    state.notAppliedVersion !== undefined &&
    (state.status === "available" || state.status === "downloaded") &&
    getDesktopUpdateDownloadedVersion(state) === state.notAppliedVersion
  ) {
    return resolve(
      msg`Update ${{ version: state.notAppliedVersion }} did not apply. Click to retry.`,
    );
  }
  if (
    (state.status === "available" || state.status === "error") &&
    state.errorContext === "download" &&
    state.availableVersion
  ) {
    return resolve(
      msg`Download failed for ${{ version: state.availableVersion }}. Click to retry.`,
    );
  }
  if (state.status === "available") {
    return state.availableVersion === null
      ? resolve(msg("Update available ready to download"))
      : resolve(msg`Update ${{ version: state.availableVersion }} ready to download`);
  }
  if (state.status === "downloading") {
    return typeof state.downloadPercent === "number"
      ? resolve(msg`Downloading update (${{ percent: Math.floor(state.downloadPercent) }}%)`)
      : resolve(msg("Downloading update"));
  }
  if (state.status === "downloaded") {
    if (state.errorContext === "install" && state.downloadedVersion) {
      return resolve(
        msg`Install failed for ${{ version: state.downloadedVersion }}. Click to retry.`,
      );
    }
    const version = state.downloadedVersion ?? state.availableVersion;
    return version === null
      ? resolve(msg("Update ready downloaded. Click to restart and install."))
      : resolve(msg`Update ${{ version }} downloaded. Click to restart and install.`);
  }
  if (state.status === "error") {
    if (state.errorContext === "install" && state.downloadedVersion) {
      return resolve(
        msg`Install failed for ${{ version: state.downloadedVersion }}. Click to retry.`,
      );
    }
    if (state.downloadedVersion) {
      return resolve(
        msg`Update ${{ version: state.downloadedVersion }} downloaded. Click to restart and install.`,
      );
    }
    if (state.trackMismatch !== undefined) {
      return resolve(
        desktopTrackMismatchText({
          buildChannel: state.trackMismatch.buildChannel,
          savedChannel: state.channel,
        }),
      );
    }
    return state.message ?? resolve(msg("Update failed"));
  }
  if (state.status === "manual") return resolve(msg("Manual update required"));
  const disabledReason = getDesktopUpdateDisabledReason(state, undefined, resolve);
  if (disabledReason) {
    return disabledReason;
  }
  // Automatic installs need a reviewed switch. Manual notices already follow the saved track.
  const buildChannel = desktopUpdateChannelOf(state.currentVersion);
  if (state.enabled && state.status === "up-to-date" && buildChannel !== state.channel) {
    return resolve(
      msg`This ${{ build: channelSwitchLabel(buildChannel, resolve) }} build ignores ${{ track: channelSwitchLabel(state.channel, resolve) }} releases. Review the update track in Settings to finish the switch.`,
    );
  }
  return resolve(msg("Up to date"));
}

/** The hover card prints the version on its own line, so the plain titles leave it out. */
export function getDesktopUpdateCardTitle(
  state: DesktopUpdateState,
  resolve: MessageResolver = mSource,
): string {
  if (
    state.errorContext === null &&
    state.notAppliedVersion !== getDesktopUpdateDownloadedVersion(state)
  ) {
    if (state.status === "available") return resolve(msg("Update ready to download"));
    if (state.status === "downloaded") return resolve(msg("Update ready to install"));
  }
  return getDesktopUpdateButtonTooltip(state, resolve);
}

export function getDesktopUpdateInstallConfirmationMessage(
  state: Pick<DesktopUpdateState, "availableVersion" | "downloadedVersion">,
  resolve: MessageResolver = mSource,
): string {
  return resolve(
    msg`Install Kupa Code ${{ version: getDesktopUpdateDownloadedVersion(state) ?? "" }} and restart?

Your conversations are kept. The app closes for about a minute.`,
  );
}

type DesktopUpdateHold = NonNullable<DesktopUpdateState["installHold"]>;

/**
 * Why a downloaded update cannot be installed yet. Running tasks are read live, so the wait shows
 * before the first attempt and goes away when they finish.
 */
export function getDesktopUpdateHold(
  state: DesktopUpdateState,
  runningTasks: ReadonlyArray<string>,
): DesktopUpdateHold | null {
  if (resolveDesktopUpdateButtonAction(state) !== "install") return null;
  const hold = state.installHold;
  if (hold && hold.reason !== "active-work") return hold;
  if (runningTasks.length > 0) {
    return { reason: "active-work", taskCount: runningTasks.length, tasks: runningTasks };
  }
  // A counted hold came from the live list, which is now empty.
  return hold && (state.installWhenIdle || !hold.taskCount) ? { reason: "active-work" } : null;
}

export function getDesktopUpdateHoldText(
  hold: DesktopUpdateHold,
  resolve: MessageResolver = mSource,
): string {
  switch (hold.reason) {
    case "active-work":
      return hold.tasks?.length
        ? resolve(msg("Installing restarts the app, so it waits for these tasks to finish:"))
        : resolve(
            msg(
              "Installing restarts the app, so it waits for unfinished work, such as queued messages or questions that need your answer.",
            ),
          );
    case "backup-failed":
      return resolve(
        msg("Nothing was installed because your conversations could not be backed up. Try again."),
      );
    case "disk-space":
      return resolve(
        msg(
          "Nothing was installed because there is not enough free disk space for the backup and the new version.",
        ),
      );
    case "backend-unreachable":
      return resolve(
        msg(
          "Nothing was installed because running tasks could not be checked. Restart Kupa Code and try again.",
        ),
      );
  }
}

/** How the last install ended, which the app only learns when it opens again. */
export function getLastInstallText(
  last: NonNullable<DesktopUpdateState["lastInstall"]>,
  resolve: MessageResolver = mSource,
): string {
  const { fromVersion: current, toVersion: next } = last;
  if (last.outcome === "applied") {
    return resolve(msg`Updated from ${{ previous: current }} to ${{ current: next }}.`);
  }
  switch (last.reason) {
    case "in-use":
      return resolve(
        msg`Version ${{ next }} was not installed because another program was using a file in the install folder. ${{ current }} was kept. Close that program and try again.`,
      );
    case "unpack":
      return resolve(
        msg`Version ${{ next }} was not installed because it did not unpack completely. ${{ current }} was kept. Check your free disk space and try again.`,
      );
    default:
      return resolve(msg`Version ${{ next }} was not installed. ${{ current }} was kept.`);
  }
}

/** One line for where this app's own update stands. Null leaves the default description. */
export function getDesktopUpdateStatusText(
  state: DesktopUpdateState,
  checkedAt: string | null,
  resolve: MessageResolver = mSource,
): string | null {
  const version = getDesktopUpdateDownloadedVersion(state) ?? "";
  switch (state.status) {
    case "checking":
      return resolve(msg("Checking for updates…"));
    case "available":
      return state.errorContext === "download"
        ? resolve(msg`The download of ${{ version }} failed.`)
        : resolve(msg`Version ${{ version }} is available.`);
    case "downloading": {
      const percent = Math.floor(state.downloadPercent ?? 0);
      return percent >= 100
        ? resolve(msg`Checking the installer of ${{ version }}…`)
        : resolve(msg`Downloading ${{ version }} (${{ percent }}%)`);
    }
    case "downloaded":
      return state.errorContext === "install"
        ? resolve(
            msg`Version ${{ version }} could not be installed. Your current version was kept.`,
          )
        : resolve(msg`Version ${{ version }} is ready to install.`);
    case "error":
      if (state.errorContext === "download") {
        return resolve(msg`The download of ${{ version }} failed.`);
      }
      return state.downloadedVersion
        ? resolve(
            msg`Version ${{ version }} could not be installed. Your current version was kept.`,
          )
        : resolve(msg("Could not check for updates."));
    case "up-to-date":
      return checkedAt === null
        ? resolve(msg("You have the latest version."))
        : resolve(msg`You have the latest version. Checked ${{ time: checkedAt }}.`);
    default:
      return null;
  }
}

export function getDesktopUpdateActionError(
  result: DesktopUpdateActionResult,
  expectedVersion?: string,
  resolve: MessageResolver = mSource,
): string | null {
  if (!result.accepted) {
    if (result.state.installHold)
      return getDesktopUpdateHoldText(result.state.installHold, resolve);
    return expectedVersion !== undefined && result.state.downloadedVersion !== expectedVersion
      ? getDesktopUpdateButtonTooltip(result.state, resolve)
      : null;
  }
  if (result.completed) return null;
  if (typeof result.state.message !== "string") return null;
  const message = result.state.message.trim();
  return message.length > 0 ? message : null;
}

/**
 * macOS can refuse the restart after installUpdate resolves; the desktop then reports it as a
 * later state with errorContext "install". Success quits the app, so this never resolves then.
 */
export async function installDesktopUpdate(
  bridge: Pick<DesktopBridge, "installUpdate" | "onUpdateState">,
  expectedVersion?: string,
): Promise<DesktopUpdateActionResult> {
  let awaitingFailure = false;
  let reportFailure: (state: DesktopUpdateState) => void = () => {};
  const failure = new Promise<DesktopUpdateState>((resolve) => {
    reportFailure = resolve;
  });
  const unsubscribe = bridge.onUpdateState((state) => {
    if (awaitingFailure && state.errorContext === "install") reportFailure(state);
  });
  try {
    const result = await bridge.installUpdate(expectedVersion, { whenIdle: true });
    if (!result.accepted || result.completed || getDesktopUpdateActionError(result) !== null) {
      return result;
    }
    awaitingFailure = true;
    return { ...result, state: await failure };
  } finally {
    unsubscribe();
  }
}

export function canCheckForUpdate(state: DesktopUpdateState | null): boolean {
  if (!state) return false;
  return (
    state.status !== "checking" && state.status !== "downloading" && state.status !== "disabled"
  );
}

/** `managedDenial` is this machine's policy refusing updates (`managedUpdatesDenial`); it wins. */
export function getDesktopUpdateDisabledReason(
  state: Pick<DesktopUpdateState, "enabled" | "status" | "message"> | null,
  managedDenial?: string,
  resolve: MessageResolver = mSource,
): string | null {
  if (managedDenial !== undefined) return managedDenial;
  if (!state || state.status !== "disabled") return null;
  return (
    state.message?.trim() || resolve(msg("Automatic updates are not available in this build."))
  );
}

export function getDesktopUpdateIdleTooltip(
  state: DesktopUpdateState | null,
  managedDenial?: string,
  resolve: MessageResolver = mSource,
) {
  const disabledReason = getDesktopUpdateDisabledReason(state, managedDenial, resolve);
  if (disabledReason) {
    return { title: resolve(msg("Updates unavailable")), detail: disabledReason };
  }
  return {
    title: resolve(msg("Check for updates")),
    // A failed check leaves no offer to show, so the idle button says why.
    detail: state?.status === "error" ? getDesktopUpdateButtonTooltip(state, resolve) : null,
  };
}
