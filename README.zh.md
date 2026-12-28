# SideInk · Markdown 实时编辑器 for DeepSeek Harness

**SideInk 让与 AI 一起修改 Markdown 更方便。** 直接打开 AI 给出的 Markdown 文档，在右侧栏选中需要修改的段落逐条添加行级批注，再一次发给 AI，让它按批注统一修改文档；也可以像 Obsidian 一样直接编辑，Markdown、公式、表格和本地图片实时渲染，修改自动保存。

它是 Antigravity `md-live-editor` 的原生移植版，按 DSH 的插件模型重新实现，而不是简单包一层 MCP。公开发布的 npm 包名是 `dsh-sideink`。

源码、问题反馈与版本发布：[github.com/aadimao1030/dsh-sideink](https://github.com/aadimao1030/dsh-sideink)。已发布 npm 包：[`dsh-sideink@2.0.1`](https://www.npmjs.com/package/dsh-sideink)。

![SideInk 使用演示：打开编辑器、选中文字添加批注、保存批注，并在批注面板中查看和发送](docs/usage.gif)

_真实 DSH 界面录制，保留完整 900 像素右栏宽度：先像 Obsidian 一样直接编辑并自动保存；再选中段落添加批注、在批注面板查看，并一键整批发给 AI 修改。_

## 与原版的关键区别

| Antigravity 原版 | DSH 原生版 |
| --- | --- |
| 独立 MCP stdio 服务进程 | 运行在 DSH Host 中的插件，只注册一个原生 `open_markdown` 工具 |
| MCP App 资源 + 自包含 HTML | 通过 `ctx.slots` 注册的原生右侧栏标签页面 |
| `aux_pane` / `file` 入口 | `ctx.sidebarRightTabs` 的扩展文件处理器，优先级高于内置预览 |
| 每次读文件、保存、批注、图片都走 MCP 调用 | 同源且要求 owner 鉴权的 Host API；图片走 HTTP 缓存 |
| iframe 内套 Antigravity 主题变量 | 只使用 DSH 的 `--dsw-alias-*` 主题令牌，无 iframe |
| 批注挂到 Antigravity 的模型上下文 | 通过 DSH 真实输入框的 `inputActions` 写入对话草稿 |
| 一个全局窗口和重复 DOM id | 每个 DSH 文件标签一个组件，复用原生去重、Session 归属和标签生命周期 |

## 使用方式

1. 直接点击对话里的 Markdown 链接，或在 DSH 文件面板点击 `.md` 文件，或在右侧栏引导页选择 **Markdown 实时编辑**。文档会以独立的右侧栏标签打开；重复打开同一路径会定位到已有标签，而不是多开标签。
2. 在渲染后的文档中直接修改。光标所在的 Markdown 标记会展开，公式由 KaTeX 渲染，表格就地显示，本地图片按需加载。按 `Mod-S` 可立即保存。聚焦图片后按 `Enter` 或空格可打开查看器，缩放按钮也支持键盘操作。
3. 编辑会自动保存。如果磁盘文件被外部修改而编辑器还有未保存内容，会显示冲突横幅，可选择 **加载磁盘版（丢弃我的修改）** 或 **用我的版本覆盖磁盘**。
4. 工具栏的 **目录** 会展开标题列表并跳转到对应位置；**批注** 打开可用键盘操作的批注面板，可跳转、编辑、删除和发送；**切换文件** 打开最近文件和可筛选的 Markdown 文件列表。通过“切换文件”打开会保留当前标签，再开一个新标签。
5. 在右侧栏较窄时，按钮文字会自动收起；需要宽屏写作时可拖宽右侧栏或使用其全屏按钮。

### 行级批注，直接进入 DSH 对话

在编辑器中选中一段文字，会出现 **添加批注**，也可以按 `Mod-Shift-M`。写下内容并保存后，文字会保持高亮；继续编辑时，CodeMirror 会映射批注锚点。点击高亮可查看、编辑或删除。

点击工具栏的 **批注** 打开批注面板，即可看到所有已保存批注的列表；每条都能用键盘跳转、编辑或删除。点击 **发给助手** 后，插件会把文件路径、行号范围、原文引用和批注整理成一段跟随界面语言的提示词，插入当前 Session 的真实输入框，并要求助手先重新读取磁盘上的最新内容再修改。**插件不会自动发送消息**，你可以检查或补充草稿后再发送。

插入草稿后批注仍保留，不会因为清空输入框或切换会话就丢失；确认处理后，可在批注面板用两步确认的 **清除全部** 显式清除，或让助手调用 `open_markdown(..., clearComments: true)`。编写批注时点击别处不会丢弃已输入文字，只有明确的保存、取消或删除才会提交或丢弃。批注保存失败会在面板内提示。

### 模型工具

`open_markdown({ path?, workspace?, clearComments? })`

- `path`：已存在的本地 `.md` / `.markdown` 文件，支持绝对路径、相对 `workspace` 的路径、`file://` 或 `~/`。省略时打开最近文件；没有最近文件则在工作区中找最新的 Markdown。
- `workspace`：解析相对路径，以及省略 `path` 时扫描的目录。
- `clearComments: true`：助手处理完批注后清空该文件保存的批注和高亮。

由于插件已经接管本地 Markdown 文件资源，模型交付文件时可以只给正常的 DSH 文件链接，不需要在每次更新文档后额外调用 `open_markdown`。这个工具用于用户明确要求“打开编辑器 / 切换文档”的场景。

## 针对 DSH 做的集成和优化

- **原生文件类型接管**：注册 id `dsh-sideink`、kind `md-live-editor`、引导页顺序 35。只接管本地 Markdown 资源，远程执行主机上的文件仍由内置预览器处理，避免误报“不支持”。
- **原生标签**：`keepMounted: true` 在切换标签时保留编辑现场；文件、批注和滚动位置按路径持久化。
- **原生输入框**：批注不是私有弹窗或隐藏上下文，而是进入 DSH 的输入框，用户能看见、能改、能自己发送。批注只在你明确清除时删除，输入框草稿丢失不会连带丢失原始批注。
- **本地化**：编辑器文案、图片操作提示和生成的对话提示词都跟随 DSH 语言（内置中文和英文）。
- **Host 唤醒浏览器**：工具调用后通过带鉴权的 SSE 通知已打开的 DSH 页面，再由客户端调用 `ctx.sidebarRight.openResourceIn`。因此复用 DSH 的标签去重、Session 归属和资源生命周期。
- **原生主题**：颜色全部来自 DSH 的 `--dsw-alias-*` / 状态令牌，所有应用样式都限定在 `.mdle-root` 下；不使用 iframe，也不引入 DSH Client 内部组件包。
- **图片缓存**：本地图片通过私有 HTTP 资源返回，使用 ETag 重新验证，不再把大图反复塞进 RPC 的 base64 数据。macOS 上大图会经系统 `sips` 生成预览缓存，原文件不变。
- **更可靠的保存**：Host 状态写入和保存队列串行化；客户端用编辑版本号区分“保存过程中又发生了新编辑”，不会把新编辑误标为已保存。保存采用原子替换并保留冲突分支。
- **标签可见性**：只在前台可见的编辑标签上轮询磁盘更新；后台标签暂停轮询，切走或关闭时保存滚动位置和未保存内容。

## 数据与迁移

- Markdown 文件原地读写，保存时先写临时文件再原子重命名。
- 最近文件、批注草稿、阅读位置保存在 `$DSH_PROFILE_DIR/plugin-data/sideink/state.json`，桌面版通常在 `~/.dsh/profiles/desktop/plugin-data/sideink/state.json`。
- 如果新状态文件尚不存在，会尝试一次性读取 Antigravity 原插件的 `~/.gemini/config/plugin-data/md-live-editor/state.json`，迁移最近文件、批注和滚动位置。不会写入 `.gemini` 目录。
- macOS 的大图预览缓存位于同一插件数据目录的 `imgcache/`。
- 插件没有需要填写的配置项，也不产生任何网络服务或远程上传。

## 权限、安全与限制

- 只读写普通 `.md` / `.markdown` 文件，文档上限 12 MB；本地图片上限 15 MB，只接受常见图片扩展名。
- 只操作本机文件系统，暂不支持直接编辑远程执行主机上的资源。
- API 路由使用 DSH 的 `auth: "required"`，处理函数再次检查 owner 身份；读取类响应为 `no-store`，图片为私有缓存、支持 ETag，并带 `nosniff`。
- 不再有 MCP 子进程、协议握手或 Antigravity App 资源，不需要另行配置 MCP。
- 自动保存防抖 700 ms；标签可见时每 2.5 秒检查磁盘变化。有未保存编辑时绝不会静默覆盖，必须由用户选择冲突处理。
- 批注锚点依赖 CodeMirror 的位置映射，是尽力而为的定位；大幅改写或删除被引用段落可能让高亮偏移。
- 适配 DSH `0.4.0-rc.1`，`engines.dsh` 为 `^0.4.0-rc.1`。

## 发布、收录与命名

DSH 没有内置的官方商店，也不自带索引源；实验性的 **自定义插件索引** 让「发现」页读取用户自行添加的第三方 JSON 索引。`dsh-sideink@2.0.1` 已经发布到 npm，源码也已在 GitHub 公开。已向 [开放插件市场](https://dshopen.org/zh/) 提交收录申请：[#1392](https://github.com/polang233/dsh-plugin-index/issues/1392)，目前等待维护方审核和索引更新。[PUBLISHING.md](PUBLISHING.md) 保留了提交文案和索引条目示例。

## 安装与开发

在 DSH 插件管理器中使用 `dsh-sideink` 作为包 spec 安装已发布的 npm 包，或在 **插件 → 添加插件** 中选择本目录作为本地插件目录进行开发安装。安装后它只声明一个 Host 行和 `dsh.client` 浏览器半边。

```sh
npm install
npm run check       # 类型检查、构建 lib/client.js、运行 Host/API 测试
npm test
npm run build
```

Host 端是 `src/host/` 下的原生 ESM。运行时没有 npm 依赖：CodeMirror、KaTeX、Marked 和样式都打进 `lib/client.js`，React 由 DSH 提供。

```text
src/host/index.js             工具注册、浏览器唤醒、路由生命周期
src/host/service.js           文件/状态服务、冲突检测、图片解析
src/host/http.js              仅 owner 可用的 HTTP API
src/host/events.js            可重放的 Server-Sent Events 集线器
src/client/index.tsx          文件类型、引导入口、样式、Host 唤醒监听
src/client/Editor.tsx         原生右侧栏编辑器组件与浮层
src/client/livePreview.ts     Markdown / 公式 / 图片装饰器
src/client/style.css          仅 DSH 主题令牌、限定在 .mdle-root 下的样式
src/client/locales.ts         中文 / 英文界面文案
tests/                        Host 服务与 HTTP/SSE 集成测试
```
