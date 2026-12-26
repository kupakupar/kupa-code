import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { DatabaseMigrationProgress, DesktopQuitAnswer } from "@t3tools/contracts";

import type { BackendStartupFailure } from "../backend/DesktopBackendManager.ts";

/** Startup health of the primary local backend, read by the startup recovery window. */
export type PrimaryBackendStartup =
  | { readonly _tag: "Starting" }
  | { readonly _tag: "Ready" }
  | ({ readonly _tag: "Failing" } & BackendStartupFailure);

interface OpenQuitDialog {
  readonly answer: (input: DesktopQuitAnswer) => boolean;
  readonly close: () => void;
}

export class DesktopState extends Context.Service<
  DesktopState,
  {
    readonly backendReady: Ref.Ref<boolean>;
    readonly quitting: Ref.Ref<boolean>;
    readonly confirmedPause: Ref.Ref<(() => boolean) | undefined>;
    /** Set while the main window shows a stage of a quit. An answer to any other stage is refused. */
    readonly quitDialog: Ref.Ref<OpenQuitDialog | undefined>;
    // A plain quit destroyed every window and waits on shutdown; no restart or install owns the exit.
    readonly quitClosedWindows: Ref.Ref<boolean>;
    /** Names of the tasks this machine is running, as the page last reported them. */
    readonly runningTasks: Ref.Ref<ReadonlyArray<string>>;
    // Set by DesktopUpdates.configure, which runs before the first backend start.
    readonly canInstallUpdates: Ref.Ref<boolean>;
    readonly primaryBackendStartup: SubscriptionRef.SubscriptionRef<PrimaryBackendStartup>;
    readonly databaseMigrationProgress: Ref.Ref<DatabaseMigrationProgress | null>;
  }
>()("@t3tools/desktop/app/DesktopState") {}

const make = Effect.all({
  backendReady: Ref.make(false),
  quitting: Ref.make(false),
  confirmedPause: Ref.make<(() => boolean) | undefined>(undefined),
  quitDialog: Ref.make<OpenQuitDialog | undefined>(undefined),
  quitClosedWindows: Ref.make(false),
  runningTasks: Ref.make<ReadonlyArray<string>>([]),
  canInstallUpdates: Ref.make(false),
  primaryBackendStartup: SubscriptionRef.make<PrimaryBackendStartup>({ _tag: "Starting" }),
  databaseMigrationProgress: Ref.make<DatabaseMigrationProgress | null>(null),
});

export const layer = Layer.effect(DesktopState, make);

// A renderer can lag or disconnect while an owned CLI is still running.
export function needsQuitConfirmation(state: DesktopState["Service"], platform: NodeJS.Platform) {
  return (
    !Ref.getUnsafe(state.quitting) &&
    (Ref.getUnsafe(state.runningTasks).length > 0 ||
      (platform === "win32" &&
        SubscriptionRef.getUnsafe(state.primaryBackendStartup)._tag === "Ready"))
  );
}
