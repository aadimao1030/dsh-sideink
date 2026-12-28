# SideInk — Markdown Live Editor for DeepSeek Harness

**SideInk makes working with AI on Markdown much easier.** Open the Markdown document the AI just produced in the DSH right sidebar, select the passages that need work, leave precise line-anchored comments, then send all of them to the AI in one batch to revise the document. You can also edit it directly, Obsidian-style: Markdown, math, tables and local images render live while every change auto-saves.

It is a native port of the Antigravity `md-live-editor` plugin, rebuilt for DSH rather than wrapped in an MCP server. The public package name is `dsh-sideink`.

Source, issues and releases: [github.com/aadimao1030/dsh-sideink](https://github.com/aadimao1030/dsh-sideink). Published package: [`dsh-sideink@2.0.0`](https://www.npmjs.com/package/dsh-sideink).

![SideInk usage demo: open the editor, select text to comment, save the annotation, and review it in the comments drawer](docs/usage.gif)

_Real DSH capture in full 900 px sidebar resolution: first edit the document directly and watch it auto-save; then select a passage, add a comment, review it in the comments drawer, and send the whole batch to the AI's composer in one click._

## Why this is a DSH plugin, not an MCP bridge

| Antigravity plugin | DSH port |
| --- | --- |
| MCP stdio server process | Host plugin in the DSH process; one native `open_markdown` tool |
| MCP App resource and a self-contained HTML page | Native right-sidebar tab registered through `ctx.slots` |
| Antigravity `aux_pane` / `file` entrypoints | `ctx.sidebarRightTabs` resource handler at extension priority |
| MCP tool calls for every read, save, comment and image | Authenticated same-origin Host API; images use HTTP caching |
| Host-provided iframe theme variables | DSH `--dsw-alias-*` theme tokens; no iframe |
| Comments attached to Antigravity's model context | Comments inserted into DSH's real chat composer through `inputActions` |
| One global window and DOM IDs | One component per DSH resource tab, with native deduplication, Session scope and tab lifetime |

## Use it

1. Open a Markdown link in DSH chat, click a `.md` file in the Files panel, or choose **Live Markdown editor** from the right-sidebar guide. The file opens in the right sidebar. Each file is a separate DSH resource tab; opening an already-open file reveals that tab instead of creating a duplicate.
2. Edit directly in the rendered document. Markdown markers reveal around the caret, math is rendered by KaTeX, tables render inline, and local images load lazily. Press `Mod-S` to save immediately. A focused image opens the viewer with `Enter` or `Space`; its zoom controls are keyboard reachable.
3. Edits auto-save. If the file changes on disk while the editor has unsaved text, a conflict banner offers **Load latest** or **Keep mine**.
4. The **Outline** button opens a heading list for jumping within the document. The **Comments** button opens a keyboard-accessible comment list with jump, edit and delete actions. The **Switch file** button opens recent files and a searchable Markdown file list.
5. Drag the sidebar wider or use its fullscreen control for a comfortable writing view. The layout collapses labels on narrow panes.

### Line-anchored comments

Select text in the editor to show **Comment**, or press `Mod-Shift-M`. Write a comment and save it. A highlight and a small annotation survive edits while the editor maps their anchors. Click a highlight to edit or delete its comment, or use the **Comments** drawer for the same actions without a pointer. Typed comment text is kept if you click elsewhere; only an explicit Save, Enter, Cancel or Delete commits or discards it.

Open **Comments** and choose **Send to chat**. It inserts a localized prompt into the current Session's composer, naming the file, each line range, the quoted text and the comment, and asking the agent to reread the file from disk first. Review and send the draft yourself; the plugin never submits a message automatically. Comments stay saved after insertion, so clearing the draft cannot silently destroy your review notes. Clear them explicitly with **Clear all** (a two-step confirmation), by deleting individual comments, or with the model tool's `clearComments: true`.

### Model tool

`open_markdown({ path?, workspace?, clearComments? })` opens an existing local Markdown file in the right sidebar of the calling Session.

- `path` accepts an absolute path, a path relative to `workspace`, or a `file://` URI. Omit it to reopen the most recent Markdown file or the newest one in the workspace.
- `workspace` resolves relative paths and is the directory searched when `path` is omitted.
- `clearComments: true` clears saved draft annotations after the model has addressed them.

Ordinary Markdown links already open in this editor because it claims `*.md` and `*.markdown` resources. The model does not need to call `open_markdown` after delivering a file link; the tool is for an explicit request to open or switch the editor.

## Integration with DSH

- **Right sidebar:** registers implementation id `dsh-sideink`, kind `md-live-editor`, guide order 35. It claims local Markdown file resources before the built-in preview. Resources on a remote execution host are deliberately left to the built-in viewer.
- **Tabs:** `keepMounted: true` keeps an open document's surface across tab switches. Auto-save and scroll position persist per file.
- **Chat:** comments use the Session's own `inputActions`, so the user sees and can edit them in the normal DSH composer.
- **Host:** API routes under `/sideink/api` use `auth: "required"` and also check for the owner principal. The browser tool wake-up stream uses Server-Sent Events and opens the matching DSH resource tab through `ctx.sidebarRight.openResourceIn`.
- **Localization:** editor copy, image chrome and the generated chat prompt follow the DSH locale (Chinese and English dictionaries are included).
- **No network services:** file contents, comments, scroll positions and settings stay on this machine.

## Files and data

- Markdown files are read and written in place. Saves use an atomic temporary-file rename.
- Draft comments, recent files and reading positions live in `$DSH_PROFILE_DIR/plugin-data/sideink/state.json` (normally `~/.dsh/profiles/desktop/plugin-data/sideink/state.json`).
- If that state file does not exist yet, the plugin looks for the Antigravity plugin's `~/.gemini/config/plugin-data/md-live-editor/state.json` once and imports recents, comments and scroll positions. It never writes to the Antigravity directory.
- On macOS, large PNG/JPEG previews are resized through the system `sips` tool and cached under the plugin data directory's `imgcache` folder. Originals are never modified.
- The plugin contains no configuration fields.

## Security and limits

- Only regular `.md` and `.markdown` files up to 12 MB can be read or written. Images are limited to 15 MB and supported local image extensions.
- The local Host profile can edit local files only. Editing a resource on a remote execution host is not supported yet.
- Read APIs are owner-only and marked no-store. Image responses are private, revalidatable and carry `nosniff`.
- The provider process, MCP protocol and Antigravity host APIs are gone. There is no MCP server to configure or restart.
- Auto-save is debounced at 700 ms. External changes are polled every 2.5 seconds while the tab is visible. Unsaved edits always win until the user resolves the conflict.
- Comment anchors are best-effort positions maintained by CodeMirror's change mapping. Deleting or heavily rewriting a quoted passage can leave an annotation out of place.
- Requires DeepSeek Harness `0.4.0-rc.1` or a compatible `0.4.x` release.

## Publishing and discovery

DSH has no built-in official store and ships no index source. Its optional **Discover** tab reads third-party JSON indexes that the user adds explicitly. `dsh-sideink@2.0.0` is now published on npm and its source is public on GitHub. Inclusion in [Open Plugin Market](https://dshopen.org/zh/) has been requested in [issue #1392](https://github.com/polang233/dsh-plugin-index/issues/1392) and is awaiting maintainer review. See [PUBLISHING.md](PUBLISHING.md) for the submission text and an example index entry.

## Install and develop

Install the published package with the DSH plugin manager using `dsh-sideink` as the package spec, or install this directory as a local bundle with **Plugins → Add plugin → local directory**. The manifest declares one Host row and a `dsh.client` browser half.

```sh
npm install
npm run check       # type-check, build lib/client.js, run Host/API tests
npm test
npm run build
```

The runtime Host half is ESM under `src/host/`. There are no runtime npm dependencies: CodeMirror, KaTeX, Marked and the styles are bundled into `lib/client.js`; React is provided by DSH.

```text
src/host/index.js      tool registration, browser wake-up, route ownership
src/host/service.js    file/state service, conflict checks, image resolution
src/host/http.js       owner-only HTTP API
src/host/events.js     replayable Server-Sent Events hub
src/client/index.tsx   tab type, guide entry, styles, Host wake-up listener
src/client/Editor.tsx  native rightbar editor component and overlays
src/client/livePreview.ts  Markdown / math / image widgets
src/client/style.css   DSH-theme-only, .mdle-root-scoped styles
```
