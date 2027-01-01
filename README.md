# OpenCode theme for Orca

An unofficial plugin that gives [Orca](https://github.com/stablyai/orca) the look of [OpenCode](https://github.com/anomalyco/opencode)'s **opencode-classic** dark theme. The app, the terminal and the code editor get its colors. Agent chats are laid out like OpenCode's console too: flat prompts with a line on the left, square panels for commands and diffs, and one text size throughout.

![A prompt, a diff, a command and a reply in Orca, in OpenCode's style](screenshots/chat-sample.png)

Tested with Orca 1.4.326 on Windows 10. The chat look works only on Windows.

> [!WARNING]
> Orca has no theme setting for most of this, so the plugin edits two of Orca's own page files and runs with your full user rights. It keeps the originals and can put them back. See [Access](#access) and [If Orca does not open](#if-orca-does-not-open).

## Look

| Chat element | Style |
| --- | --- |
| Your prompt | Full width on `#1e1e1e`, the shade OpenCode uses under the pointer; `#3c70b8` line on the left |
| Message box | `#1e1e1e`, the same line |
| Headings, table headers | `#9d7cd8`, bold; first-level headings are underlined |
| Bold | `#f5a742` |
| Italic, quotes | `#e5c07b`, italic |
| Inline code | `#7fd88f`, no background |
| Links | `#56b6c2` |
| List dashes and numbers | `#fab283` |
| Dividers | `#eeeeee`; those with a label are `#808080` and full width |
| Code blocks | OpenCode's syntax colors, no panel; the buttons show on hover |
| Commands | `$` before the command, output in `#808080` |
| Diffs | OpenCode's line, number and sign colors |

These are the default colors. The app background is `#0a0a0a`, panels are `#141414`, text is `#eeeeee` and the accent is `#fab283`. Headings, code, tables, commands and diffs use the chat's text size from Orca's settings.

## Change the colors

![The color panel with a dark blue background picked](screenshots/color-panel.png)

Open **OpenCode colors** in Orca's right sidebar (the gear icon) and click a color. The app, code editor, terminal and chat change as you drag; nothing needs a reload. Your colors stay after restarts and plugin updates.

- **Move panels with the background** shifts panels, prompts and borders along with the background. A color you set yourself stays put.
- Secondary text and comments get lighter by themselves when the background would make them hard to read.
- The arrow beside a color resets it; **Reset all** brings OpenCode's colors back.
- Orca refuses text that is hard to read on its background and paints its own colors there. The panel warns you about such pairs. The theme is dark, so a light background needs dark text too.
- The first change selects this theme for the app, code editor and terminal, switches Orca to dark mode and clears any terminal colors you set by hand in Orca's settings for dark mode.

## Install

1. Clone or download this repository.
2. In Orca, open **Plugins → Add plugin → From a folder…**.
3. Enter the path of the `plugin` folder inside the repository, not of the repository itself. Press **Install**, then confirm that you trust the folder.
4. Press **Enable plugin**. Orca switches to the OpenCode app and terminal themes. To choose them yourself later, use **Use now** on the plugin's page.
5. In **Settings → Appearance**, in the chat options, make sure **Match terminal interface** is off. While it is on, chat takes its look from the terminal and the chat colors do not apply.
6. When the status bar shows **Reload for OpenCode colors**, press `Ctrl+Shift+R`.

## Update the plugin

Orca works from its own copy of the folder. After pulling a new version, repeat steps 2 and 3, then press `Ctrl+Shift+R`. Version 2.3.0 asks for two new permissions, to store your colors and to change Orca's.

## After an Orca update

An update replaces the edited pages. The plugin puts its colors back when Orca starts, but the first window has usually opened by then. When the status bar shows **Reload for OpenCode colors**, press `Ctrl+Shift+R` once.

If the new pages are not what the plugin expects, it leaves them alone and shows **OpenCode colors off**. Orca works normally, and the plugin needs an update.

## Undo

Do any one of these, then press `Ctrl+Shift+R`:

- On the plugin's page, turn off **Markdown colors in chat**.
- Run **OpenCode Theme: Remove chat colors from Orca** from the command palette.
- Disable or remove the plugin.

Each restores Orca's original pages. The first two keep the app and terminal themes.

## If Orca does not open

1. Close Orca.
2. Press `Win+R`, enter `%LOCALAPPDATA%\orca-opencode-theme` and double-click **Restore Orca.cmd**.
3. Open Orca.

The file does not need Orca or the plugin. It restores the original pages and stops the plugin from editing them again until you click **OpenCode colors paused** in the status bar. If it reports a problem, install Orca again over the top; that replaces its pages.

There is an automatic safeguard too. If a window with the edited page stays blank, the plugin restores the originals and pauses itself.

## How it works

The app and terminal colors are ordinary Orca themes. The color panel publishes new versions of them through Orca's own appearance API, and the chat styles take their colors from the same theme. For the look of chat, a small background worker adds one marked `<style>` block to `index.html` and `web-index.html`, the two Orca pages that show chat.

**The page must keep its size.** Orca's archive, `app.asar`, records the size of each page, and Electron serves only that many bytes. A longer page loses its end, including the element the app is drawn in, and the window stays black. The plugin therefore makes room for its block by leaving out some `modulepreload` hints: 57 of 107 in `index.html`, 58 of 66 in `web-index.html`. They only tell the browser what to fetch early. Over seven starts each way, the time to the first paint did not change measurably.

**Before it writes**, the worker checks that:

- each page is the one this Orca version shipped, by its hash in `app.asar`, or that page with the plugin's own block;
- the result has exactly the recorded size and still holds the root element, scripts and stylesheets;
- Orca does not enforce its file hashes, because an edited page would then be refused;
- the originals and the recovery file are saved in `%LOCALAPPDATA%\orca-opencode-theme`.

A saved original belongs to one page version and is never put into another.

## Access

Orca shows a full access warning for this plugin, and it is accurate: the worker is an ordinary program with your user rights. What it does with them:

- edits `index.html` and `web-index.html` in Orca's install folder;
- reads `app.asar`, `Orca.exe` and Orca's local log;
- keeps the originals, its state and the recovery file in `%LOCALAPPDATA%\orca-opencode-theme`;
- reads and changes its own plugin settings;
- stores the colors you pick in Orca's storage for the plugin, and sets Orca's app, editor and terminal colors when you change them.

It makes no network requests.

## Known limits

- Code inside diffs keeps Orca's own syntax colors, because the diff is drawn where page styles cannot reach. OpenCode's side-by-side diff is not reproduced either.
- Syntax colors in chat are translated from Orca's, which tell fewer things apart. For example, `true` is purple rather than red, and operators are white rather than cyan.
- Orca's icons, spacing between lines and wording of tool rows stay.
- The line beside prompts is one color, by default that of OpenCode's Build agent; it does not follow the agent.
- `web-index.html` has room for only about 700 more bytes of styles. If a new Orca version has far fewer hints, the plugin shows **OpenCode colors off**.
- Orca's separate chat code size has no effect while the theme is active.
- Bare URLs in chat have the same color as named links.
- Secondary text is `#8f8f8f` instead of OpenCode's `#808080`, which is hard to read on Orca's panels.
- If you close Orca within a second or two of a reload, the next start needs one more `Ctrl+Shift+R`.
- If you disable the plugin within five seconds of starting Orca, the block can stay in the pages. It does nothing without the theme, and **Restore Orca.cmd** removes it.
- Not tested: an update by Orca's own installer (it was simulated by replacing the files), and the look of chat in a paired browser.

## Development

The [Orca CLI](https://github.com/stablyai/orca) runs the tests. They use throwaway folders and never touch an installed Orca.

```sh
orca plugin validate plugin
orca plugin test plugin
```

To change a default color, edit it in `plugin/themes/opencode.json`, `plugin/terminal-themes/opencode.json` and the list in `plugin/src/palette.mjs`, which finds each color in the themes by its default value. Then run the two commands above and install the folder again as in [Update the plugin](#update-the-plugin).

The stylesheet, `plugin/styles/opencode-chat.css`, recognizes the theme by `--tab-active-indicator`, a token Orca accepts but does not use. Keep its value the same in both files.

## Credits

The palette comes from [OpenCode](https://github.com/anomalyco/opencode), which is released under the MIT license. This project is not affiliated with or endorsed by OpenCode or Orca.
