import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Electron from "electron";
import { getLocale, msg } from "gt-i18n";

import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronTheme from "../electron/ElectronTheme.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { m } from "../i18n/messages.ts";

const ORIGIN = "https://resume-prompt.invalid";
const WIDTH = 448;
const MIN_HEIGHT = 200;

const copy = () => ({
  title: m(msg("Resume Kupa Code?")),
  detail: m(
    msg(
      "You requested a pause. Starting the app may reconnect agents and continue queued tasks. Check interrupted commands before running them again.",
    ),
  ),
  stay: m(msg("Stay paused and quit")),
  resume: m(msg("Resume")),
});

const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The page of the app is not up yet, so this repeats the look of its dialogs without scripts. */
function promptHtml(): string {
  const { title, detail, stay, resume } = copy();
  return `<!doctype html><html lang="${getLocale()}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action ${ORIGIN}">
<title>${escapeHtml(title)}</title><style>
:root { color-scheme: light dark; font: 14px/1.5 -apple-system, "SF Pro Text", "PingFang SC", "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif; }
body { margin: 0; color: light-dark(#191919, #e3e3e3); background: light-dark(#fff, #292929); -webkit-app-region: drag; user-select: none; }
main { padding: 24px 24px 20px; }
h1 { margin: 0; font-size: 18px; line-height: 1.4; font-weight: 600; }
p { margin: 6px 0 0; color: light-dark(#636363, #a8a8a8); }
form { display: flex; flex-wrap: wrap; justify-content: end; gap: 8px; padding: 14px 24px; border-top: 1px solid light-dark(#dadada, #ffffff17); background: light-dark(#f7f7f7, #242424); -webkit-app-region: no-drag; }
button { min-height: 34px; padding: 6px 14px; border: 1px solid light-dark(#cfcfcf, #ffffff29); border-radius: 8px; color: inherit; background: light-dark(#fff, #383838); font: inherit; font-weight: 500; cursor: pointer; }
button:hover { background: light-dark(#f0f0f0, #424242); }
button.primary { border-color: transparent; color: #06210f; background: #07c160; }
button.primary:hover { background: light-dark(#06ae56, #20cb70); }
button:focus-visible { outline: 2px solid light-dark(#06803a, #07c160); outline-offset: 2px; }
</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p></main>
<form action="${ORIGIN}/"><button autofocus formaction="${ORIGIN}/stay">${escapeHtml(stay)}</button><button class="primary" formaction="${ORIGIN}/resume">${escapeHtml(resume)}</button></form>
</body></html>`;
}

const askInWindow = Effect.fn("DesktopResumePrompt.askInWindow")(
  function* () {
    const windows = yield* ElectronWindow.ElectronWindow;
    const electronApp = yield* ElectronApp.ElectronApp;
    const isDark = yield* (yield* ElectronTheme.ElectronTheme).shouldUseDarkColors;
    const prompt = yield* windows.create(
      {
        width: WIDTH,
        height: MIN_HEIGHT,
        useContentSize: true,
        frame: false,
        resizable: false,
        maximizable: false,
        fullscreenable: false,
        center: true,
        show: false,
        title: copy().title,
        backgroundColor: isDark ? "#292929" : "#ffffff",
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          javascript: false,
          enablePreferredSizeMode: true,
        },
      },
      { auxiliary: true },
    );
    // The app quits once no window is left, so this one only hides until the next one exists.
    yield* electronApp.on(
      "browser-window-created",
      (_event: Electron.Event, window: Electron.BrowserWindow) => {
        if (window !== prompt && !prompt.isDestroyed()) prompt.destroy();
      },
    );
    return yield* Effect.callback<Option.Option<boolean>>((resume) => {
      let isAnswered = false;
      const settle = (answer: Option.Option<boolean>) => {
        if (isAnswered) return;
        isAnswered = true;
        if (!prompt.isDestroyed()) prompt.hide();
        resume(Effect.succeed(answer));
      };
      const lost = () => settle(Option.none());
      prompt.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      prompt.webContents.on("will-navigate", (event, url) => {
        event.preventDefault();
        const target = URL.parse(url);
        if (target?.origin !== ORIGIN) return;
        settle(Option.some(target.pathname === "/resume"));
      });
      prompt.webContents.on("before-input-event", (_, input) => {
        if (input.key === "Escape") settle(Option.some(false));
      });
      prompt.webContents.on("preferred-size-changed", (_, size) => {
        if (prompt.isDestroyed()) return;
        prompt.setContentSize(WIDTH, Math.max(MIN_HEIGHT, Math.min(size.height, 480)));
        prompt.center();
      });
      prompt.webContents.once("render-process-gone", lost);
      prompt.on("close", (event) => {
        if (isAnswered) return;
        event.preventDefault();
        settle(Option.some(false));
      });
      prompt.once("closed", lost);
      prompt.once("ready-to-show", () => {
        if (!prompt.isDestroyed() && !isAnswered) prompt.show();
      });
      prompt
        .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(promptHtml())}`)
        .catch(lost);
    });
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Could not show the resume window", cause).pipe(
      Effect.as(Option.none<boolean>()),
    ),
  ),
);

/** Asks before anything connects. Every way out except the button keeps the pause. */
export const confirm = Effect.gen(function* () {
  const answer = yield* askInWindow();
  if (Option.isSome(answer)) return answer.value;
  const { title, detail, stay, resume } = copy();
  const { response } = yield* (yield* ElectronDialog.ElectronDialog).showMessageBox({
    type: "question",
    message: title,
    detail,
    buttons: [stay, resume],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  return response === 1;
}).pipe(Effect.withSpan("DesktopResumePrompt.confirm"));
