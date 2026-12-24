import * as Schema from "effect/Schema";

import { useLocalStorage } from "../hooks/useLocalStorage";
import { updateClientSettings, useClientSettings } from "../hooks/useSettings";

/**
 * Saved settings always contain a language, so a saved "en" can be an old default. `isExplicit`
 * is true once someone picked a language on this device.
 */
export function useLanguageChoice() {
  const language = useClientSettings((settings) => settings.language);
  const [isExplicit, setExplicit] = useLocalStorage("kupa:language-chosen", false, Schema.Boolean);
  const chooseLanguage = (next: string) => {
    setExplicit(true);
    void updateClientSettings({ language: next });
  };
  return { language, isExplicit, chooseLanguage };
}
