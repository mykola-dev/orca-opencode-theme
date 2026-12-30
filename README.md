# Orca OpenCode theme

An [Orca](https://github.com/stablyai/orca) plugin that gives Orca the look of OpenCode's default dark theme: the app, the terminal palette, and the Markdown colors in agent chat replies.

![A sample reply in the OpenCode colors](screenshots/chat-sample.png)

Built for and checked against Orca 1.4.321 on Windows.

## How it works

Orca themes can set the app and terminal colors, and in chat only the bold and inline code colors. Headings, italics, quotes, list markers, rules and link text have no theme setting, so the plugin adds one small `<style>` block to the two Orca pages that show chat, `index.html` and `web-index.html`.

An Orca update replaces those pages. The plugin runs a small background worker that checks them each time it starts, and puts the block back if it is gone.

- The block sits between `<!-- opencode-theme:begin … -->` and `<!-- opencode-theme:end -->`. Everything outside it stays byte for byte as Orca shipped it.
- Each page is replaced in one step, so Orca never sees a half-written file.
- If a page does not look as expected, no page is changed, and the status bar shows **OpenCode colors off**. Hover over it for the reason.
- The colors apply only while this theme paints the chat. With another theme, or with chat set to match the terminal, the block does nothing.

## Install

1. In Orca, open **Settings → Plugins → Add plugin → From a folder…**.
2. Enter the path of the `plugin` folder in this repository (not the repository itself) and press **Install**.
3. Review the access and enable the plugin.
4. On the plugin's page, under **Use now**, pick the app theme and the terminal theme.
5. When the status bar shows **Reload for OpenCode colors**, press `Ctrl+Shift+R`.

Orca copies the folder when it installs it. After changing files here, install it again.

## After an Orca update

The first window will probably open before the worker has restored the block. Chat then has the plain theme colors, and the status bar shows **Reload for OpenCode colors**. Press `Ctrl+Shift+R` once. The message is hidden in windows that already have the colors.

## Undo

1. On the plugin's page, turn off **Markdown colors in chat**, or run **OpenCode Theme: Remove chat colors from Orca** from the command palette. This restores Orca's original pages.
2. Press `Ctrl+Shift+R`.
3. Choose another theme and remove the plugin.

If the plugin is removed without step 1, the block stays in the pages, does nothing without the theme, and disappears with the next Orca update.

## Access

The plugin asks Orca only for its own settings. Its worker is an ordinary program running under your account, which is why Orca shows a full access warning. It reads and writes the two pages above and makes no network requests.

## Limits

- Chat code blocks keep Orca's own syntax colors. The OpenCode syntax colors apply in Orca's code editor.
- Bare URLs in chat use the link text color, `#56b6c2`. CSS cannot tell them from named links. `#fab283` is the link color in the rest of the app.
- Secondary text is `#8f8f8f` instead of OpenCode's `#808080`, which is too dim on Orca's raised surfaces.

## Development

```sh
orca plugin validate plugin
orca plugin check plugin
orca plugin test plugin
node dev/real-runtime-check.mjs
```

The last command runs the worker in a temporary copy of the installed Orca's own runtime and pages. It only reads the installation.
