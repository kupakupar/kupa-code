import { T, useGT } from "gt-react";
import { LanguagesIcon } from "lucide-react";
import { type ReactNode, useRef } from "react";

import {
  changeTranslationSettings,
  retryTranslation,
  showTranslation,
  type TranslationTrouble,
  useProcessTranslation,
} from "../gateway/processTranslation";

const noteButton =
  "cursor-pointer rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

function TroubleText({ trouble }: { trouble: TranslationTrouble }) {
  switch (trouble) {
    case "lowMemory":
      return <T>Not enough free memory to translate</T>;
    case "missing":
      return <T>Not translated: the model from Kupa CN Toolkit is not on this computer</T>;
    case "unverified":
      return <T>Not translated: the model on this computer is not the version that was checked</T>;
    case "unsupported":
      return <T>This computer cannot run the translation model</T>;
    case "failed":
      return <T>The translation model did not start</T>;
  }
}

/**
 * What an agent said while working, in the reader's language. The original is always one press
 * away, and stays wherever there is no translation it could be replaced by.
 */
export function ProcessText({
  id,
  text,
  isStreaming = false,
  automatic = true,
  children,
}: {
  /** Remembers which version the user chose to read. */
  id: string;
  text: string;
  isStreaming?: boolean;
  /** Otherwise the original is shown until the user asks for the translation. */
  automatic?: boolean;
  children: (text: string, isTranslated: boolean) => ReactNode;
}) {
  const gt = useGT();
  const element = useRef<HTMLDivElement>(null);
  const translation = useProcessTranslation({ id, text, isStreaming, automatic, element });
  return (
    <div ref={element}>
      {children(translation?.text ?? text, translation?.isTranslated ?? false)}
      {translation === null ? null : (
        <p
          className="kupa-meta mt-1 flex flex-wrap items-center gap-x-1.5 text-muted-foreground select-none"
          data-process-translation={translation.shown}
        >
          <LanguagesIcon aria-hidden className="size-3" />
          {translation.trouble !== null ? (
            <>
              <TroubleText trouble={translation.trouble} />
              <button type="button" className={noteButton} onClick={retryTranslation}>
                <T>Try again</T>
              </button>
              <button
                type="button"
                className={noteButton}
                onClick={() => void changeTranslationSettings({ enabled: false })}
              >
                <T>Turn off translation</T>
              </button>
            </>
          ) : translation.shown === "original" ? (
            <button
              type="button"
              className={noteButton}
              onClick={() => showTranslation(id, "translated")}
            >
              <T>Show translation</T>
            </button>
          ) : (
            <>
              {translation.isWaiting ? (
                <T>Translating on this computer…</T>
              ) : translation.isTranslated ? (
                <T>Translated on this computer</T>
              ) : (
                <T>Could not be translated</T>
              )}
              {translation.isTranslated ? (
                <button
                  type="button"
                  className={noteButton}
                  aria-label={gt`Show the original text`}
                  onClick={() => showTranslation(id, "original")}
                >
                  <T>Show original</T>
                </button>
              ) : null}
            </>
          )}
        </p>
      )}
    </div>
  );
}
