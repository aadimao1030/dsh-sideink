# SideInk 发布与收录指南

更新日期：2026-12-28。索引收录规则以各索引维护方当时的说明为准。

## 名字和定位

- **产品名**：SideInk（侧墨）
- **中文副标题**：Markdown 实时编辑器
- **英文副标题**：Markdown Live Editor
- **npm 包名**：`dsh-sideink`（已发布 [`2.0.1`](https://www.npmjs.com/package/dsh-sideink)）
- **检索词**：DSH、Markdown、实时编辑、Obsidian 风格、侧栏、批注、公式、KaTeX、图片、自动保存

选择它而不是继续用 `MD Live Editor`：`MD` 既可能被理解为医学缩写，也不利于中文用户搜索；`dsh-markdown-editor`、`markdown-live-editor`、`dsh-live-markdown` 等直白名字在 npm 已经有人使用。SideInk 短、能形成品牌记忆，同时显示标题、描述、npm 关键词仍完整包含“Markdown / Live Editor / 实时编辑器 / 批注”，搜索功能词时不会丢失。

## DSH 的「商店」到底是什么

DSH 当前没有内置的官方商店，也不默认附带任何插件索引源。`插件 → 发现` 是实验性的 **自定义插件索引**：用户自己添加一个 `https://…/index.json`，发现页读取其中的插件、版本、图标和安装源。索引文件可放在任意静态主机；JSON 格式、版本字段和校验规则见 [DSH 插件索引文档](https://deepseek-harness.github.io/deepseek-harness/guide/plugin-market.md)。

因此收录分三层：

1. **让插件可安装**：发布到公共 npm，或使用公开 Git 仓库的固定提交。
2. **进入别人已经添加的索引**：向社区索引提交收录；用户不需要输入你的包名，在发现页搜索即可安装。
3. **给自己的索引源（可选）**：私有团队、个人站点或还没有被公共索引收录时，发布一个 format 1 的 JSON，让用户手动添加 URL。

本机 Desktop profile 已经启用了“自定义插件索引”；不需要改 DSH 的官方目录。

当前公开收录状态：`dsh-sideink@2.0.1` 已在 npm 和 GitHub 公开；已向[开放插件市场](https://dshopen.org/zh/)提交收录申请 [polang233/dsh-plugin-index#1392](https://github.com/polang233/dsh-plugin-index/issues/1392)，目前为 OPEN，等待维护方审核和索引重建。其他社区索引可按各自流程继续提交。

## 推荐路径：进入开放插件市场

[开放插件市场 dshopen.org](https://dshopen.org/zh/) 是独立社区索引，不是 DeepSeek 官方商店。它的索引地址是 `https://dshopen.org/index.json`，在 DSH 的「发现 → 添加索引源」中可直接添加。其 [README](https://github.com/polang233/dsh-plugin-index) 要求的收录条件包括：公开源码、可安装的 npm 版本、明确的许可证；有自己的 Logo、完善描述和真实截图的插件优先审核。

### 发布前

- [x] 在 GitHub 建立公开仓库 [`aadimao1030/dsh-sideink`](https://github.com/aadimao1030/dsh-sideink)，推送本目录，保留 MIT `LICENSE`。
- [x] 在 `package.json` 填入真实的 `author`、`repository.url`、`homepage`。`name` 已是 `dsh-sideink`，`private` 已移除，`publishConfig.access` 为 `public`。
- [x] 发布 `dsh-sideink@2.0.0` 到 npm，确认 `latest` 指向 `2.0.0`，并从 registry 全新安装验证。
- [x] 发布 `dsh-sideink@2.0.1`，同步 AI 协作文案与 900×1096 高清动图；确认 `latest` 指向 `2.0.1`，registry 全新安装包含新版介绍和动图。
- [x] 准备真实使用动图：`docs/usage.gif`（900×1096 原生右栏分辨率，9 帧）和静态预览 `docs/usage-poster.png`，同时演示两条主线：像 Obsidian 一样直接编辑并自动保存；选中 AI 给出的段落添加批注、保存高亮、在批注面板查看并一键整批发给 AI。只包含右侧栏和公开示例文件，没有私人会话内容。
- [x] 建 Git tag `v2.0.0` / `v2.0.1` 并发布 GitHub Release。

### 发布 npm（当前版本已完成；以下用于后续版本）

```sh
cd dsh-sideink
npm run check
npm pack --dry-run
npm login
npm publish --access public
npm view dsh-sideink version dist-tags
```

`dsh-sideink` 没有运行时 npm 依赖，CodeMirror、KaTeX、Marked 已打进 `lib/client.js`；请保留构建产物一起发布。`prepublishOnly` 会在发布前重新构建、类型检查并运行测试。GitHub 仓库和 npm `2.0.1` 已经公开；后续版本发布和社区索引提交仍需由账号所有者完成。

### 提交社区索引

打开 [插件收录表单](https://github.com/polang233/dsh-plugin-index/issues/new?template=plugin-add.yml)，标题保留 `[plugin-add]`，按下面内容填写：

- **插件地址**：`dsh-sideink`（源码：https://github.com/aadimao1030/dsh-sideink）
- **简短说明**：SideInk 让与 AI 一起修改 Markdown 更方便：直接打开 AI 给出的 Markdown 文档，选中需要修改的段落逐条添加行级批注，再一次发给 AI，让它按批注统一修改文档；也可以像 Obsidian 一样直接编辑，Markdown、公式、表格和本地图片实时渲染，修改自动保存。原生 DSH 右侧栏标签、主题与本地化，无需 MCP。
- **插件实际效果**：`docs/usage.gif` 是真实 DSH 操作动图；可附 GitHub raw 链接，或从中截取 1–6 张关键帧上传。
- **补充信息**：MIT；测试环境 DSH 0.4.0-rc.1 / Desktop macOS；源码仓库和 npm 版本链接；支持 `*.md` / `*.markdown`。

表单是人工审核，不保证一定收录或排序。被收录后，可继续：

- 核对详情页的标题、图标、作者、版本与截图；
- 为插件增加首页/README 徽章和安装说明；
- 每次发版后在对应索引更新版本或等待自动同步；
- 关注 [开放插件市场提交说明](https://github.com/polang233/dsh-plugin-index#%E6%8F%90%E4%BA%A4%E6%8F%92%E4%BB%B6) 的最新要求。

## 其他分发渠道

- **awesome-dsh-plugins**：`tw93/awesome-dsh-plugins` 维护开放式 DSH 插件数据登记。先阅读其最新提交说明，再按仓库流程提供 npm 包名、公开源码和安装证据。
- **团队/个人索引**：下面是一个可放在 GitHub Pages、对象存储或内部静态站点的 format 1 示例。`publishTimestamp` 使用 Unix 秒；正式发布后把示例时间替换为 npm 发布的真实时间。若索引由工具生成，以生成器结果为准。

```json
{
  "format": 1,
  "title": { "en": "SideInk plugins", "zh": "SideInk 插件" },
  "plugins": [
    {
      "name": "dsh-sideink",
      "title": {
        "en": "SideInk — Markdown Live Editor",
        "zh": "SideInk · Markdown 实时编辑器"
      },
      "description": {
        "en": "Obsidian-style live Markdown editing in the DSH right sidebar, with comments sent to chat, math and local images.",
        "zh": "DSH 右侧栏的 Obsidian 风格 Markdown 实时编辑器，支持行级批注发送给助手、公式和本地图片。"
      },
      "icon": "icon.svg",
      "author": "Xiaodi Li (aadimao1030)",
      "homepage": "https://github.com/aadimao1030/dsh-sideink#readme",
      "repository": {
        "url": "https://github.com/aadimao1030/dsh-sideink"
      },
      "versions": [
        {
          "version": "2.0.1",
          "publishTimestamp": 1798452449,
          "source": { "type": "npm" },
          "engines": { "dsh": "^0.4.0-rc.1" }
        }
      ]
    }
  ]
}
```

把 `index.json` 和 `icon.svg` 放在同一静态目录，确保索引以 HTTPS、2xx、无重定向返回，然后在「发现 → 添加索引源」输入该 URL 验证。`icon` 也可以内联成不超过 32 KiB 的 base64 data URL。

## 本次已准备 / 尚未执行

已准备：

- 品牌名和包名改为 SideInk / `dsh-sideink`
- 去掉 `private`，加入 npm 检索关键词、MIT 许可证和发布文件清单
- 图标、双语元数据、安装与使用文档、真实 UI 测试
- 公开 GitHub 仓库、仓库/主页/作者元数据、npm 检索关键词与发布前自动检查
- 已公开发布 `dsh-sideink@2.0.0` 与 `2.0.1`，registry `latest` 已确认指向 `2.0.1`，自动生成的 `0.0.0-stage` 占位版本已标记弃用
- 真实使用动图 `docs/usage.gif`、静态预览和演示文档 `docs/demo.md` / `docs/demo.svg`
- 已向开放插件市场提交收录申请：[#1392](https://github.com/polang233/dsh-plugin-index/issues/1392)（OPEN，等待审核）

尚未执行（需要你的账号或明确授权）：

- 尚未收到开放插件市场的审核结果，也没有提交其他社区索引
- 本次首次发布使用了带 Bypass 2FA 的临时 Granular Access Token；发布完成后应立即在 npm token 页面撤销该 token，并清理本机临时凭据
