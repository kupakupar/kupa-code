# Terminal

Kupa Code includes integrated terminals running on the environment's host machine, with persistent scrollback across reconnects.

## Links that open a browser

When a command in a terminal on a Linux host opens a web page, such as `gh auth login --web` or a dev server's `--open`:

- **Desktop app on that host**: the page follows **Open links in** (**Settings → Browser**), which picks your default browser (the default) or a new tab in the thread's built-in browser.
- **Other hosts**, such as a server started with `kupa` on a headless or remote machine: the page opens as a new tab in the thread's built-in browser.

Pages that aren't `http` or `https`, such as local files, open in the host's default browser. Kupa Code also prints the URL in the terminal, unless the command hides that output, so you can open it yourself if no page appears.

A `BROWSER` you set is kept, even an empty one. You can set it in your shell profile, in the environment that launches Kupa Code, or in a provider instance's environment. If a provider instance removes `BROWSER`, it stays removed. Not available on Windows or macOS, or when the Kupa Code data folder path has spaces or quotes. There, commands open pages as before.

## Scrollback and navigation

Each terminal retains up to **5,000 lines** and **8 MiB** of scrollback on the server.

| Action                     | Windows / Linux                              | macOS                              |
| -------------------------- | -------------------------------------------- | ---------------------------------- |
| Scroll page up/down        | `Shift+PageUp` / `Shift+PageDown`            | `Shift+PageUp` / `Shift+PageDown`  |
| Jump to start / latest     | `Ctrl+Shift+Home` / `Ctrl+Shift+End`         | `Cmd+Shift+Home` / `Cmd+Shift+End` |
| Select all retained output | `Ctrl+Shift+A` (`Ctrl+A` stays shell home)   | `Cmd+A`                            |
| Paste                      | `Ctrl+V` on Windows, `Ctrl+Shift+V` on Linux | `Cmd+V`                            |
| Next / previous terminal   | `Ctrl+Alt+]` / `Ctrl+Alt+[`                  | `Cmd+Shift+]` / `Cmd+Shift+[`      |

## fish shell

Kupa Code launches `fish` with `no-query-term` to avoid startup delays, which overrides universal `fish_features`. To keep custom flags or re-enable `query-term`, export `fish_features` in the environment that launches Kupa Code.
