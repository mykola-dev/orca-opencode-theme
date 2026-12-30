# Orca OpenCode theme

An [Orca](https://github.com/stablyai/orca) plugin that gives Orca the look of OpenCode's default dark theme: the app, the terminal palette, and chat Markdown in one text size with OpenCode's colors.

![A sample reply in the OpenCode colors](screenshots/chat-sample.png)

Built for and checked against Orca 1.4.321 on Windows.

## How it works

Orca themes can set the app and terminal colors, and in chat only the bold and inline code colors. Headings, italics, quotes, list markers, rules, link text and text sizes have no theme setting, so the plugin adds one small `<style>` block to the two Orca pages that show chat, `index.html` and `web-index.html`.

An Orca update replaces those pages. The plugin runs a small background worker that checks them each time it starts, and puts the block back if it is gone.

- **Same length.** Orca serves a page only up to the size recorded in its `app.asar`, so a longer page loses its end and the window stays black. The edited page is always exactly the recorded size. To make room, the last preload hints are left out (21 of 89 in `index.html` for Orca 1.4.321). They only tell the browser what to fetch early; startup time did not change measurably.
- **Checked before writing.** The page must still be the one this Orca shipped, by its hash in `app.asar`, and the result must keep the root element, scripts and stylesheets. Otherwise no page is changed, and the status bar shows **OpenCode colors off**. The same happens if Orca ever starts to enforce its file hashes.
- **Originals kept.** Before the first change, the original pages and the recovery file are saved in `%LOCALAPPDATA%\orca-opencode-theme`. Each original is tied to its page version, and an older one is never put into a newer Orca.
- **Safeguard.** If a window with the edited page does not come up, the originals return and the status bar shows **OpenCode colors paused**. The next start is unedited.
- **One text size.** Headings, inline code, tables and code blocks in messages, and Markdown in the message box, use the chat's text size from Orca's settings. Orca's separate chat code size has no effect there. Labels and cards keep their sizes.
- Colors and sizes apply only while this theme paints the chat. With another theme, or with chat set to match the terminal, the block does nothing.

## Install

1. In Orca, open **Plugins → Add plugin → From a folder…**.
2. Enter the path of the `plugin` folder in this repository (not the repository itself) and press **Install**. Confirm that you trust the folder.
3. Press **Enable plugin**. Orca switches to the app and terminal themes and offers **Switch back**. If you installed from the command line, choose the theme yourself on the plugin's page.
4. When the status bar shows **Reload for OpenCode colors**, press `Ctrl+Shift+R`.

Orca copies the folder when it installs it. After changing files here, install it again. App and terminal colors change at once; chat colors need `Ctrl+Shift+R`.

## After an Orca update

The first window opens before the worker has restored the block. Chat then has the plain theme colors, and the status bar shows **Reload for OpenCode colors**. Press `Ctrl+Shift+R` once. The message is hidden in windows that already have the colors.

## Undo

Any one of these restores Orca's original pages:

- turn off **Markdown colors in chat** on the plugin's page;
- run **OpenCode Theme: Remove chat colors from Orca** from the command palette;
- disable or remove the plugin.

Then press `Ctrl+Shift+R`. If you disable the plugin within five seconds of starting Orca, the pages may keep the block; it does nothing without the theme.

## If Orca does not open

1. Close Orca.
2. Press `Win+R`, enter `%LOCALAPPDATA%\orca-opencode-theme` and double-click **Restore Orca.cmd**.
3. Open Orca.

The file works without Orca. It restores the original pages and keeps the plugin from editing them until you click **OpenCode colors paused** in the status bar. If it reports a problem, install Orca again over the top; that replaces the pages and keeps your data.

## Access

The plugin asks Orca only for its own settings. Its worker is an ordinary program running under your account, which is why Orca shows a full access warning. It edits only the two pages above. It reads `app.asar`, `Orca.exe` and Orca's local log, keeps its files in `%LOCALAPPDATA%\orca-opencode-theme`, and makes no network requests.

## Limits

- Chat code blocks keep Orca's own syntax colors. The OpenCode syntax colors apply in Orca's code editor.
- Bare URLs in chat use the link text color, `#56b6c2`. CSS cannot tell them from named links. `#fab283` is the link color in the rest of the app.
- Secondary text is `#8f8f8f` instead of OpenCode's `#808080`, which is too dim on Orca's raised surfaces.

## Development

```sh
orca plugin validate plugin
orca plugin check plugin
orca plugin test plugin
```

The tests use throwaway copies of an Orca folder and never touch an installed one.
