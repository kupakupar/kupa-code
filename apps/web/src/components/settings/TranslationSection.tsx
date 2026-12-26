import type { ProcessTranslationStatus } from "@t3tools/contracts";
import { T, useGT, useLocale } from "gt-react";
import { useEffect, useState } from "react";

import {
  canTranslate,
  changeTranslationSettings,
  readTranslationStatus,
  useTranslationStore,
} from "~/kupa/gateway/processTranslation";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection, SettingsUnavailableGroup } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

function EngineState({ state }: { state: ProcessTranslationStatus["state"] }) {
  switch (state) {
    case "running":
      return <T>In use now. It is closed again when nothing needs translating.</T>;
    case "ready":
      return <T>Ready. It starts when there is something to translate.</T>;
    case "disabled":
      return <T>Off.</T>;
    case "lowMemory":
      return <T>Waiting: it needs 3 GB of free memory.</T>;
    case "missing":
      return (
        <T>
          Not found on this computer. It comes with Kupa CN Toolkit for Antigravity, so install that
          first. The originals are shown until then. Kupa Code does not download it.
        </T>
      );
    case "unverified":
      return (
        <T>The files on this computer are not the version that was checked, so it stays off.</T>
      );
    case "unsupported":
      return (
        <T>This computer cannot run it. It needs Windows on a 64-bit Intel or AMD processor.</T>
      );
    case "failed":
      return <T>It did not start. The originals are shown, and it is tried again later.</T>;
  }
}

/** Translation of what agents say while they work, by a small model on this computer. */
export function TranslationSection() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const { enabled, view, threads } = useTranslationStore();
  const isChinese = useLocale() === "zh";
  const available = canTranslate();
  const [status, setStatus] = useState<ProcessTranslationStatus | null>(null);

  const readStatus = () => {
    void readTranslationStatus()?.then(setStatus, () => {});
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the engine's state from the desktop app
  useEffect(readStatus, []);
  const change = (next: Parameters<typeof changeTranslationSettings>[0]) => {
    void changeTranslationSettings(next).then(readStatus);
  };

  return (
    <SettingsSection id="translation" title={gt`Translate`}>
      <SettingsUnavailableGroup
        message={
          !available
            ? gt`Only available in the desktop app.`
            : !isChinese
              ? gt`Translates into Chinese, so it is only used while the app is in Chinese.`
              : undefined
        }
      >
        <SettingsRow
          {...setting("translate-process")}
          devicePreference
          description={gt`Reads the thoughts and progress an agent shows you in English and puts them into Chinese, on this computer. Code, commands, paths, names and error messages stay as they are. It uses none of your plan, and agents never see the translation.`}
          control={
            <Switch
              checked={enabled}
              disabled={!available}
              onCheckedChange={(checked) => change({ enabled: Boolean(checked) })}
              aria-label={gt`Translate agents' progress`}
            />
          }
        />
        <SettingsRow
          {...setting("translation-view")}
          devicePreference
          description={gt`Either way, the original is one click away under each message.`}
          control={
            <Select
              value={view}
              disabled={!available || !enabled}
              onValueChange={(value) => {
                if (value === "translated" || value === "both") change({ view: value });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-auto min-w-0"
                aria-label={gt`Show translations as`}
              >
                <SelectValue>
                  {view === "both" ? gt`Original and translation` : gt`Translation`}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="translated">
                  <T>Translation</T>
                </SelectItem>
                <SelectItem value="both">
                  <T>Original and translation</T>
                </SelectItem>
              </SelectPopup>
            </Select>
          }
        />
        <SettingsRow
          {...setting("translation-threads")}
          devicePreference
          description={
            <>
              <T>
                Runs on the processor only and leaves the graphics card alone. One thread is slower
                but lighter.
              </T>
              {status === null ? null : (
                <span className="mt-1 block">
                  {status.model} ({status.modelLicense}) · {status.engine} ({status.engineLicense})
                  · <EngineState state={status.state} />
                </span>
              )}
            </>
          }
          control={
            <Select
              value={String(threads)}
              disabled={!available || !enabled}
              onValueChange={(value) => change({ threads: value === "1" ? 1 : 2 })}
            >
              <SelectTrigger
                size="sm"
                className="w-auto min-w-0"
                aria-label={gt`Processor use for translation`}
              >
                <SelectValue>{threads === 1 ? gt`1 thread` : gt`2 threads`}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="1">
                  <T>1 thread</T>
                </SelectItem>
                <SelectItem value="2">
                  <T>2 threads</T>
                </SelectItem>
              </SelectPopup>
            </Select>
          }
        />
      </SettingsUnavailableGroup>
    </SettingsSection>
  );
}
