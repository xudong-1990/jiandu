# 更新日志

> 本文件记录已推送到 GitHub 的变更，按时间倒序排列。
> 每次修改经确认后，由 WorkBuddy 自动追加一条并随代码一同提交。

## 2026-12-24 · 发布 v0.3.5（Typora 标题标记两态对齐版）

- **提交**：`7d0af71`（版本递增）；修复提交 `77c4571`。
- **变更**：按 SemVer 从 `0.3.4` 递增 patch 至 `0.3.5`，同步 `package.json` 与 `package-lock.json` 根版本两处。定版依据：本版仅含标题标记视觉与交互对齐（不挤占正文宽度、`h3` 徽标态与 `###` 语法态切换、标题开头退格降级），无新增功能模块。
- **验证**：沿用 `77c4571` 的全量回归结果（标题标记 20/20、拖选 11/11、HTML 粘贴 11/11、中文标点强调 13/13、复制 24/24、粘贴 8/8、P0 18/18、P1 15/15、查找 6/6、导出 3/3、导出端到端 11/11、关闭提醒 16/16、表格往返 9/9、启动空白 7/7、在线更新 13/13、i18n 核心 21/21、覆盖缺失 0），`npm run build:web` 成功；解压 asar 确认版本号 `0.3.5` 与本轮 `data-badge` / `data-heading-syntax` / `_demoteHeadingAtStart` 修复均已打入。
- **发布**：Windows x64 安装包 `Jiandu-0.3.5.exe`（78,546,423 字节），SHA-256：`fd611ac4b9ce458371e54c0a6a8492215e217a08838e55a0edcd56e89592774c`，与 GitHub 资产 digest 一致。
  - Release 页面：https://github.com/xudong-1990/jiandu/releases/tag/v0.3.5

## 2026-12-24 · 对齐 Typora 标题标记两态与标题开头退格降级

- **提交**：`77c4571`（已随 v0.3.5 发布）。
- **背景**：标题的 `###` 语法标记此前用 `display:inline` 常驻占位，聚焦时把标题正文向右挤；同时简牍缺少 Typora 的「失焦/再点击显示 `h3` 徽标」和「标题正文开头退格移除标题样式」行为。
- **变更**：
  - `styles.css`：标题 `::before` 绝对定位到左侧留白（`--editor-pad-x: 56px` 内），常态显示 `h1~h6` 小徽标；由 `### + 空格` 触发且未离开编辑块时显示浅灰 `###`，只用 `content`/`opacity` 切换，不触发行内重排；打印时隐藏标记。
  - `editor.js`：标题渲染补 `data-badge`；触发标题时给块加 `data-heading-syntax`，`focusout` 离开块后清除；新增 `_demoteHeadingAtStart()`，光标在标题正文开头按 `Backspace` 仅剥掉行首 `#` 语法并降级为段落，正文首字符与光标位置保持不变，重新输入 `### + 空格` 再次升级。
  - 新增 `scripts/verify-heading-marker.cjs`：覆盖两态切换、正文不位移、退格降级与重建、隐藏源码偏好，共 20 项。
- **验证**：新增标题标记 20/20；回归拖选 11/11、HTML 粘贴 11/11、中文标点强调 13/13、复制 24/24、粘贴 8/8、P0 18/18、P1 15/15、查找 6/6、导出 3/3、导出端到端 11/11、关闭提醒 16/16、表格往返 9/9、启动空白 7/7、在线更新 13/13、i18n 核心 21/21、覆盖缺失 0；`npm run build:web` 成功。

## 2026-12-24 · 发布 v0.3.4（富文本粘贴与中文加粗渲染修复版）

- **提交**：`efde417`（版本递增）；修复提交 `a4560f7`。
- **变更**：按 SemVer 从 `0.3.3` 递增 patch 至 `0.3.4`，同步 `package.json` 与 `package-lock.json` 根版本两处。定版依据：本版仅含两项 bug 修复（HTML-only 富文本粘贴丢失导致源码空白、中文全角标点后闭合 `**` 不渲染加粗），无新增功能。
- **验证**：沿用 `a4560f7` 的全量回归结果（中文标点强调 13/13、HTML 粘贴 11/11、粘贴 Markdown 8/8、复制 24/24、拖选 11/11、P0 18/18、P1 15/15、查找 6/6、导出 3/3、导出端到端 11/11、关闭提醒 16/16、表格往返 9/9、启动空白 7/7、在线更新 13/13、i18n 核心 21/21、覆盖缺失 0、英文残留 0），`npm run build:web` 成功；解压 asar 确认版本号 `0.3.4` 与本轮 `isCjkPunctCode` / `htmlToMarkdown` 修复均已打入。
- **发布**：Windows x64 安装包 `Jiandu-0.3.4.exe`（78,546,458 字节），SHA-256：`a0b03818d64e7f07e2f1e7d6db07660e2d40554e821778b5dc2847e3762299b0`，与 GitHub 资产 digest 一致。
  - Release 页面：https://github.com/xudong-1990/jiandu/releases/tag/v0.3.4

## 2026-12-24 · 修复中文标点紧跟闭合 ** 时加粗不渲染

- **提交**：`a4560f7`（已随 v0.3.4 发布）。
- **背景**：从 PingCode / Typora 等来源粘贴或打开 `**对接系统：**PingCode` 这类内容时，简牍按源码原样显示，不渲染为加粗。源码本身正确，根因是 markdown-it 14 的 CommonMark 严格定界符规则：闭合 `**` 左侧为标点（如全角冒号 `：`）、右侧紧跟正文时不允许闭合。
- **变更**：
  - `render-engine.js` 覆盖 `md.inline.State.prototype.scanDelims`，仅对 `*` 标记放宽：左侧为中日韩/全角标点（`：，。、；！？（）【】《》` 等）且右侧非空白时允许闭合；ASCII 标点与 `_` 标记仍遵循 CommonMark 原规则，不误伤 `2 * 3 * 4`、`**bold!**text`。
  - 新增 `scripts/verify-cjk-emphasis.cjs`：验证中文标点加粗渲染、DOM→源码往返、HTML-only 粘贴渲染与 CommonMark 非回归，共 13 项。
- **验证**：新增中文标点强调 13/13；回归 HTML 粘贴 11/11、粘贴 Markdown 8/8、复制 24/24、拖选 11/11、P0 18/18、P1 15/15、查找 6/6、导出 3/3、导出端到端 11/11、关闭提醒 16/16、表格往返 9/9、启动空白 7/7、在线更新 13/13、i18n 核心 21/21、覆盖缺失 0、英文残留 0；`npm run build:web` 成功。

## 2026-12-24 · 修复 HTML-only 富文本粘贴丢失与源码空白

- **提交**：`a4560f7`（已随 v0.3.4 发布）。
- **背景**：将 PingCode 等富文本来源内容粘贴到简牍后，保存正常但切换源码/预览时内容消失。根因是 Ctrl+V 与 paste 事件都只读取 `text/plain`：HTML-only 剪贴板在快捷键路径被直接丢弃，右键粘贴路径则由浏览器默认插入 HTML 污染块模型。
- **变更**：
  - `editor.js` 新增 `htmlToMarkdown()` 清洗并转换外部 HTML（移除 script/style/注释/编辑器 UI 元素），`text/plain` 缺失时兜底；补充 `execCommand` 返回 false 或「插入 DOM 未同步源码」时的 Range 插入与显式块同步；`_looksLikeMarkdownPaste()` 识别空行分段。
  - `app.js` 的图片/文本优先级修正为文本优先，避免图文并存时只粘图片；菜单粘贴路径补 HTML 回退。
  - `browser/electron.js` 的 Web 兼容层补 `readHTML()`。
  - 新增 `scripts/verify-paste-html.cjs`：验证 HTML-only 两条路径、纯文本优先、图文优先级与 HTML 安全清洗，共 11 项。
- **验证**：新增 HTML-only 粘贴 11/11；回归粘贴 Markdown 8/8、复制 24/24、拖选 11/11、P0 18/18、P1 15/15 等全量套件与 `npm run build:web` 均通过。

## 2026-12-23 · 发布 v0.3.3（PlantUML 代码块复制修复版）

- **提交**：`45203af`（版本递增）；修复提交 `a3e0f60`。
- **变更**：按 SemVer 从 `0.3.2` 递增 patch 至 `0.3.3`，同步 `package.json` 与 `package-lock.json` 根版本两处。定版依据：本版仅含一项 bug 修复（复制 PlantUML 等代码块内部分选区时多出反斜杠），无新增功能；PlantUML 渲染功能本期不做。
- **验证**：复制 Markdown 24/24、拖选 11/11、P0 18/18、P1 15/15、查找 6/6、导出 3/3、导出端到端 11/11、关闭提醒 16/16、表格往返 9/9、跨块删除 12/12、启动空白 7/7、在线更新 13/13、i18n 核心 21/21、i18n 覆盖缺失 0、英文残留 0；`npm run build:web` 成功；解压 asar 确认版本号 `0.3.3` 与本轮代码宿主修复（`pre > code, pre.md-yaml, code`）均已打入。
- **发布**：Windows x64 安装包 `Jiandu-0.3.3.exe`（78,546,735 字节），SHA-256：`bb6840806c289ce948b9a7bd15c88a33b4a9de3ac6a9c38084d4b2697ccbc3c4`，与 GitHub 资产 digest 一致。
  - Release 页面：https://github.com/xudong-1990/jiandu/releases/tag/v0.3.3

## 2026-12-23 · 修复 PlantUML 等代码块部分选区复制多出反斜杠

- **提交**：`a3e0f60`（已随 v0.3.3 发布）。
- **背景**：复制 ```plantuml 代码块内部分文本时，`*` 变成 `\*`、`\n` 变成 `\\n`（如 `entity "chm_account\\n账号管理"`、`\* id : bigint <<PK>>`），与 Typora 复制结果不一致。根因是单块部分选区仍走 `_selectionViaTurndown()`，turndown 默认 escape 对代码字面文本做了 Markdown 转义；此前只放行了 `_`，未覆盖 `*` 与 `\`。
- **变更**：
  - `editor.js`：`_selectionViaTurndown()` 新增代码宿主判断——当选区起止同处 `pre > code`、`pre.md-yaml` 或行内 `code` 时，直接返回 `range.toString()` 字面文本，彻底跳过 Markdown 转义；普通文本选区仍保留 turndown 默认转义（含 `*`），避免误伤。
  - `scripts/verify-copy-markdown.cjs` 新增 4 项 PlantUML 断言（不出现 `\*`、不出现 `\\n`、等于字面原文、保留 `* id : bigint <<PK>>`），共 24 项。
- **验证**：复制 Markdown 24/24；回归拖选 11/11、P0 18/18、P1 15/15、查找 6/6、导出 3/3、导出端到端 11/11、关闭提醒 16/16、表格往返 9/9、跨块删除 12/12、启动空白 7/7、在线更新 13/13、i18n 核心 21/21 且缺失/英文残留均为 0；`npm run build:web` 成功。

## 2026-12-23 · 发布 v0.3.2（复制与选区体验修复版）

- **提交**：`edcfe00`（版本递增）；修复提交 `4a59d84`、`9a9f353`。
- **变更**：按 SemVer 从 `0.3.1` 递增 patch 至 `0.3.2`，同步 `package.json` 与 `package-lock.json` 根版本两处。定版依据：本版仅含两项 bug 修复（部分选区复制标识符多出反斜杠、多块文档无法鼠标拖选跨块复制），无新增功能。
- **验证**：沿用 `4a59d84` 与 `9a9f353` 的全量回归结果（拖选 11/11、复制 20/20、P0 18/18、P1 15/15、导出端到端 11/11、i18n 21/21 等），`npm run build:web` 成功；解压 asar 确认版本号 `0.3.2` 与本轮修复代码（`contenteditable="true"`、标题标记 `opacity` 显隐、`td.escape`）均已打入。
- **发布**：Windows x64 安装包 `Jiandu-0.3.2.exe`（78,546,736 字节），SHA-256：`55932b58337b3583366a2c48db11b07781452da997cd8d79077eaf666b14598d`，与 GitHub 资产 digest 一致。
  - Release 页面：https://github.com/xudong-1990/jiandu/releases/tag/v0.3.2

## 2026-12-23 · 修复多块文档无法用鼠标拖选跨块复制

- **提交**：`9a9f353`（已随 v0.3.2 发布）。
- **背景**：除 `Ctrl+A` 全选外，鼠标无法在多个块之间拖动建立跨块选区。根因有两层：`#editor` 只是普通 `div`、各 `.md-block` 各自 `contenteditable="true"`，在 Chromium 中互为独立编辑宿主，拖出起始块时选区被裁剪；此外标题的 `::before` 语法标记在 `:focus` 时从 `display:none` 切到 `display:inline`，行内重排破坏选区锚点，导致从标题起点的拖选也无法建立。
- **变更**：
  - `index.html`、`index.web.html`：`#editor` 加 `contenteditable="true"`，保持块级可编辑的嵌套结构，使浏览器允许跨块拖选；`Ctrl+A` 与块外留白点击逻辑不变。
  - `styles.css`：标题 `::before` 语法标记改为常驻占位 + `opacity` 显隐，消除焦点切换时的重排与选区锚点破坏。
  - 新增 `scripts/verify-drag-selection.cjs`：用真实鼠标事件验证正向/反向跨块拖选、单块内拖选、全选源码一致与无 UI 文字混入，共 11 项。
- **验证**：新增拖选验收 11/11；复制 Markdown 20/20（含剪贴板双格式）；回归 i18n 核心 21/21、覆盖缺失 0、英文残留 0、查找 6/6、导出 3/3、导出端到端 11/11、关闭提醒 16/16、表格往返 9/9、跨块删除 12/12、启动空白 7/7、在线更新 13/13、P0 18/18、P1 15/15；`npm run build:web` 成功。

## 2026-12-23 · 修复部分选区复制标识符时多出反斜杠（wx\_openid）

- **提交**：`4a59d84`（已随 v0.3.2 发布）。
- **背景**：从 `` `wx_openid`：varchar(64)，唯一索引 `` 中只选中反引号内的 `wx_openid` 单独复制，会得到 `wx\_openid`，多出反斜杠。根因是单块部分选区走 `_selectionViaTurndown()` 时，`range.cloneContents()` 脱离 `<code>` 上下文，turndown 默认 escape 把 `_` 保守转义为 `\_`。
- **变更**：
  - `editor.js` 覆盖 `td.escape`：复用默认转义规则后仅去掉 `_` 的转义（简牍行内强调用 `*`，`_` 在 `wx_openid` / `user_id` 这类标识符里是字面字符），其余字符转义保持不变。
  - `scripts/verify-copy-markdown.cjs` 新增 4 项断言（行内代码内部选区、普通文本下划线选区、整块反引号、星号转义保留）；系统剪贴板双格式断言改为「环境可写时才执行」，避免无头会话误报。
- **验证**：复制 Markdown 18/18（剪贴板双格式 2 项因当前无头环境系统剪贴板不可写跳过）；回归 i18n 核心 21/21、覆盖缺失 0、英文残留 0、查找 6/6、导出 3/3、导出端到端 11/11、关闭提醒 16/16、表格往返 9/9、跨块删除 12/12、启动空白 7/7、在线更新 13/13、P0 18/18、P1 15/15；`npm run build:web` 成功。

## 2026-12-18 · 发布 v0.3.1（复制链路修复版）

- **提交**：`4371e19`（版本递增）；修复提交 `79dd363`。
- **变更**：
  - 按 SemVer 从 `0.3.0` 递增 patch 至 `0.3.1`，同步 `package.json` 与 `package-lock.json` 根版本两处。定版依据：本版仅含复制链路 bug 修复（从简牍复制到 PingCode 等外部编辑器丢失 Markdown 格式），无新增功能。
  - 发布 `79dd363` 的全部复制链路修复（详见下一条记录）。
- **验证**：修复提交 `79dd363` 的验证结果为复制 Markdown 16/16、P0 加固 18/18、P1 增强 15/15、导出端到端 11/11、关闭提醒 16/16、表格往返 9/9、跨块删除通过、启动空白 7/7、在线更新 13/13、导出 3/3、i18n 英文残留 0；`npm run build:web` 成功。`verify-p1-search` 首轮出现 1 次偶发 FAIL，单独重跑 6/6 通过，属无头 Electron 时序问题。
- **发布**：Windows x64 安装包 `Jiandu-0.3.1.exe`（78,544,728 字节），SHA-256：`a0e42bae4a7e7c7aba124a10359037362e26d36531629b6c1b32c74ab22da3ab`；解压 asar 确认版本号 `0.3.1` 与复制链路新代码（`selectionToHTML`、`__menuHandlers`、`clipboard.write`）均已打入。
  - Release 页面：https://github.com/xudong-1990/jiandu/releases/tag/v0.3.1

## 2026-12-18 · 修复从简牍复制 Markdown 到 PingCode 等编辑器丢格式

- **提交**：`79dd363`（已随 v0.3.1 发布）。
- **背景**：同一份文档从 Typora 复制粘贴到 PingCode 能正确解析 Markdown，从简牍复制则丢标题/列表/围栏标记、软换行被合并，并混入 `select a language`、`sql` 等编辑器 UI 文字。根因是原 `editCopy` 默认走 `window.getSelection().toString()`（渲染后纯文本），而 `selectionToMarkdown` 走 turndown 反解 DOM，会折叠 softbreak 并把语言标签当正文。
- **变更**：
  - `editor.js` 重写 `selectionToMarkdown()`：全选直接返回与保存一致的源码；跨块选区按块 `b.src` 与 `b.sep` 拼接；单块精确选区保留 turndown 兜底，并剔除 UI 元素、用哨兵保护 softbreak。新增 `selectionToHTML()` 供剪贴板富文本通道，剔除语言标签/行号/目录等 UI 元素。
  - `app.js` 的 `editCopy()` 改为 Typora 式双格式写入：text/plain 放 Markdown 源码、text/html 放富文本；偏好「纯文本复制时复制 Markdown 源码」开启时仍只写源码。新增 `window.__menuHandlers` 调试入口。
  - `browser/electron.js` 为 Web 版 clipboard 补 `write({text,html})`，优先用 Async Clipboard API 写多格式，不支持时退化为纯文本。
  - `styles.css` 给代码块语言标签加 `user-select:none`，从选区层面杜绝 UI 文字混入。
  - 新增验证脚本 `scripts/verify-copy-markdown.cjs`（16 项）；README 同步复制行为说明。
- **验证**：复制 Markdown 16/16；回归 P0 加固 18/18、P1 增强 15/15、导出端到端 11/11、关闭提醒 16/16、表格往返 9/9、跨块删除通过、启动空白 7/7、在线更新 13/13、导出 3/3、i18n 英文残留 0；`npm run build:web` 成功。`verify-p1-search` 首轮出现 1 次全词匹配偶发 FAIL，单独重跑 6/6 通过，属无头 Electron 时序问题，非本轮改动引入。

## 2026-12-08 · 发布 v0.3.0（P0/P1 稳定性与效率版）

- **提交**：`d7228f3`（版本递增）；功能提交 `8d11978`。
- **变更**：
  - 按 SemVer 从 `0.2.1` 递增 minor 至 `0.3.0`，同步 `package.json` 与 `package-lock.json` 根版本两处。定版依据：本版包含原子保存、导出图片内嵌、正则捕获组替换、图片多选、macOS 通用包配置等新增能力，属于向后兼容的新功能。
  - 发布 `8d11978` 的全部 P0/P1 改动（详见下一条记录）。
- **验证**：功能提交 `8d11978` 的验证结果为 P0 18/18、P1 15/15、性能基准 4/4；回归 i18n 21/21、覆盖缺失 0、英文残留 0、查找 6/6、导出 3/3、导出端到端 11/11、关闭提醒 16/16、表格往返 9/9、跨块删除 12/12、启动空白 7/7、在线更新 13/13；`npm run build:web` 成功。
- **发布**：Windows x64 安装包 `Jiandu-0.3.0.exe`（78,543,962 字节），SHA-256：`68a7832609702ea8086400200558b1e8ec4979ec9e0473ca7ee874d29444de9d`，与 GitHub 资产 digest 一致；asar 内已确认包含版本号 `0.3.0`、`atomicWriteFile`、`export.inlineImages`、`__history`、`expandReplacement`、`multiSelections`。
  - Release 页面公开可见：[v0.3.0](https://github.com/xudong-1990/jiandu/releases/tag/v0.3.0)，标签 `v0.3.0` 指向 `d7228f3`。

## 2026-12-08 · P0/P1 开发计划落地（原子保存、历史加固、导出与查找增强）

- **提交**：本轮改动（尚未发版，版本号维持 `0.2.1`；正式发版时按 SemVer 递增 minor）。
- **变更**：
  - **P0 原子保存**：新增 `src/main/fs-utils.js`，文档、草稿及 PDF/Word/图片导出统一先写同目录临时文件再 `rename` 覆盖，失败时清理临时文件且保留原文件；保留编码/行尾与文件权限。
  - **P0 历史稳定性**：撤销栈在输入法组合期不再记录 preedit，`compositionend` 后补记历史；新增 `window.__history` 调试入口，撤销/重做与菜单共用同一套状态。
  - **P1 图片**：本地图片支持一次多选插入并避免重名覆盖；图片链接文本中的 `[]\` 与空格/括号路径正确转义；网络图片上传时 alt 与文件名不再取两次时间戳。
  - **P1 导出**：新增 `export.inlineImages` IPC，HTML/Word/图片导出把本地图片内嵌为 data URL（>20MB 跳过），远程图片保持原样；HTML 标题转义，避免文件名里的特殊字符破坏结构。
  - **P1 查找替换**：正则模式支持 `$1`、`$&`、`` $` ``、`$'`、`$<name>` 捕获组替换，并显示命中数量。
  - **P1 平台与性能**：macOS 构建配置开启 `hardenedRuntime`，新增 `dist:mac:universal` 同时产出 x64/arm64 DMG，README 补充签名/公证环境变量说明；新增 `scripts/bench-large-file.cjs` 大文档性能基准。
  - 新增验证脚本：`verify-p0-hardening.cjs`（18 项）、`verify-p1-enhancements.cjs`（15 项）；README 功能与验证章节同步。
- **验证**：P0 加固 18/18、P1 增强 15/15；大文档基准（约 1.1MB / 10000 节）渲染 898ms、大纲 54ms、源码往返 15ms，4/4 通过；回归 i18n 核心 21/21、覆盖缺失 0、英文残留 0、查找替换 6/6、导出 3/3、导出端到端 11/11、关闭提醒 16/16、表格往返 9/9、跨块删除 12/12、启动空白 7/7、在线更新 13/13；`npm run build:web` 成功。

## 2026-12-01 · 发布 v0.2.1 修复版（在线升级 EACCES）

- **提交**：`b3cd6f1`。
- **变更**：
  - 按 SemVer 将版本号从 `0.2.0` 递增 patch 至 `0.2.1`，同步 `package.json` 与 `package-lock.json`；本版仅含问题修复，无新增功能。
  - 修复「下载并升级」弹「A JavaScript error occurred in the main process / spawn ... EACCES」：安装包是 `perMachine` NSIS（带 UAC 提权清单），原 `spawn()` 走 CreateProcess 不触发 UAC，报 `ERROR_ELEVATION_REQUIRED`（Node 映射 EACCES）；该错误是异步 `'error'` 事件，try/catch 抓不到，导致主进程未捕获异常弹窗，界面却误显「安装程序已启动」。
  - `updater.installUpdate` 改为 async，统一用 `shell.openPath()`（ShellExecute，会弹 UAC 授权）启动安装包；系统返回错误或异常都转成 `{ ok:false, error }`，不再向外抛错。
  - 主进程 `update.install` IPC 同步 `await` 并加兜底捕获；渲染层失败提示改为「启动安装程序失败：…」并补英文译文，避免假装成功后退出。
  - 新增 `scripts/verify-update-install.cjs`：mock `electron.shell` 覆盖 dryRun、文件不存在、成功启动、系统错误/异常返回与译文，7 项断言。
- **验证**：安装启动 7/7；在线更新端到端 13/13；i18n 核心 21/21、端到端 19/19、英文残留中文 0；`npm run build:web` 成功。
  - Windows x64 安装包 `Jiandu-0.2.1.exe`（78,541,807 字节），SHA-256：`ae2f79825c9edf1dfbcfa7a20a3442dd694cb16c0e5d531b49bc05c5faa17b0c`，与 GitHub 资产 digest 一致；asar 内已确认包含 `shell.openPath` 与修复译文。
  - Release 页面公开可见：[v0.2.1](https://github.com/xudong-1990/jiandu/releases/tag/v0.2.1)，标签 `v0.2.1` 与主分支同指向 `8d3d4d8`。由于 HTTPS 推送被代理拦截，本轮通过 GitHub API Git Data 同步，本地已重建等效提交对象，与远端 SHA 完全一致、无分叉。

## 2026-12-01 · 发布 v0.2.0（在线检查更新）

- **提交**：`b338393`。
- **变更**：
  - 按 SemVer 将版本号从 `0.1.2` 递增 minor 至 `0.2.0`，同步 `package.json` 与 `package-lock.json`；本版新增「在线检查更新」功能。
  - 新增 `src/main/updater.js`：只从本项目公开 GitHub Releases API（`https://api.github.com/repos/xudong-1990/jiandu/releases/latest`）读取最新版本信息，做语义版本比较，流式下载安装包并启动安装；不上传任何用户文档或本地数据。
  - `main.js` 新增 `update.check` / `update.download` / `update.install` IPC；已安装版启动后按偏好静默检查并推送结果；修复开发/测试环境 `app.getVersion()` 返回 Electron 版本导致误判的问题，统一读取 `package.json` 版本。
  - 「关于」弹窗新增版本信息、检查更新按钮、状态与「查看发行说明」链接；「帮助」菜单新增「检查更新」；偏好设置 → 常规新增「启动时自动检查更新」（默认开启，仅桌面已安装版生效）。Web 版走兼容降级，提示不支持在线升级。
  - 新增 29 条中英文案同步 `i18n-dict.js`；新增 `scripts/verify-update.cjs`；更新 README 功能与验证章节。
- **验证**：在线更新端到端 13/13（发现新版本、下载、安装、已是最新、英文译文）；i18n 核心 21/21、端到端 19/19、英文残留中文 0；回归启动空白 7/7、关闭提醒 16/16、表格源码往返 9/9、偏好 17/17；`npm run build:web` 成功。
  - Windows x64 安装包 `Jiandu-0.2.0.exe`（78,543,396 字节），SHA-256：`817c8c5457078686655a02bc9dd7e92e28ee19dee15ea675989e459dd43aaa80`，与 GitHub 资产 digest 一致；asar 内已确认包含更新 IPC 与版本号 `0.2.0`。
  - Release 页面公开可见：[v0.2.0](https://github.com/xudong-1990/jiandu/releases/tag/v0.2.0)，标签 `v0.2.0` 与主分支同指向 `eef6c3b`。

## 2026-12-01 · 发布 v0.1.2 修复版

- **提交**：`2ebc48e`（含此前功能修复 `df431fc` 之后的全部本轮改动）。
- **变更**：
  - 按 SemVer 将版本号从 `0.1.1` 递增 patch 至 `0.1.2`，同步 `package.json` 与 `package-lock.json`；本版仅含问题修复与配套验证，无新增功能。
  - 启动不再加载欢迎示例文档，所有窗口直接打开空白页；主进程自动清理旧版遗留的欢迎草稿，真实未保存草稿不受影响；偏好设置「打开新文件（欢迎页）」更名为「打开新文件」，英文同步为 `Open a new file`。
  - 修复表格「预览 → 源码 → 预览」后退化为普通文本：`getContent()` 改为只读同步，仅对用户输入过的块重新反解，保留原始块间分隔与文件末尾换行。用用户提供的 `111.md` 验证，往返后源码逐字一致（7103 字符），7 张表格全部保留。
  - 修复全选或选中包含块后按 Delete 删不掉：新增边界块定位，兼容 Range 端点落在编辑容器上的场景；删除后按原分隔拼接，不留多余空块。
- **验证**：新增 `verify-no-welcome.cjs` 7/7、`verify-table-source-roundtrip.cjs` 9/9；扩展后的 `verify-block-delete.cjs` 12/12；回归表格 10/10、表格操作 6/6、Markdown 粘贴 8/8、导出 11/11、关闭提醒 16/16、侧栏 5/5；i18n 核心 21/21、端到端 19/19、英文残留 0；`111.md` 打开后大纲 10/10；`npm run build:web` 成功。
  - Windows x64 安装包 `Jiandu-0.1.2.exe`（78,539,183 字节），SHA-256：`7481f9c87f00f6f1bf20ae80edf5f05b6d2ae5bd129bc75014d3d1177fbae229`，与 GitHub 资产 digest 一致；asar 内已确认包含本轮修复代码与版本号 `0.1.2`。
  - Release 页面公开可见：[v0.1.2](https://github.com/xudong-1990/jiandu/releases/tag/v0.1.2)，标签 `v0.1.2` 与主分支同指向 `ce1b7d0`。

## 2026-12-01 · 侧栏默认 Tab、跨块删除与表格交互优化

- **提交**：`df431fc`。
- **变更**：
  - 侧栏默认 Tab：`app.js` 的 `openFilePath()` 打开文件后默认切到「大纲」Tab（原先打开文件夹已默认切「文件」Tab），只切换激活面板、不强制展开侧栏，尊重用户折叠状态。
  - 跨块删除：`editor.js` 在 keydown 拦截跨多块的 Backspace/Delete，新增 `_deleteBlockRange` / `_deleteBlockRangeByOffset`，在源码层一次性合并首尾块、删除中间块后整体重渲染，避免浏览器原生跨块删除导致块残留与逐块同步卡死。
  - 标题删除：`_structuredSource()` 对标题内容为空时返回空源码，`_syncBlock` 据此判定为段落并重渲染，`#` 语法标记随块类型一起消失（对齐 Typora）。
  - 表格末行回车：`_tableEnter()` 在最后一行回车时跳到表外新增普通段落（中间行仍插入新表格行），并可继续用 Tab / Ctrl+Enter 在表内加行。
  - 表格格式化：`reformat_table` 先剥离列宽注释前缀再渲染，避免产生多余 HTML 注释节点。
  - 新增验证脚本：`verify-sidebar-tab.cjs`（5/5）、`verify-block-delete.cjs`（7/7）、`verify-table-ux.cjs`（10/10）。
- **验证**：新增脚本共 22/22 通过；核心回归 70/70（粘贴 8、粘贴隔离 4、大纲脚注 10、表格 6、主题 9、偏好 17、关闭提醒 16）；i18n 覆盖 417 条缺失 0、英文残留 0。
- **说明**：诊断阶段多次遇到的脚本卡死系草稿恢复 `confirm` 模态框阻塞渲染进程，验证脚本改用独立 `userData` 目录后消失，非产品缺陷。

## 2026-12-01 · 关闭窗口前提醒保存未保存修改

- **提交**：本轮改动。
- **变更**：
  - 根因：应用此前只有 `autoSave.dirty`（草稿是否落盘），没有「用户文档相对上次打开/保存是否修改」的脏状态；且两条关闭路径（点窗口 X、菜单/Ctrl+W 走 IPC）都会触发 `close` 事件但没有拦截，直接关闭导致修改丢失。
  - `app.js` 新增文档级 `savedBaseline` 基线：`markSaved()` 在初始内容、`load-content`、打开文件、按编码重开、保存成功后记录；`isDocDirty()` 对比当前 Markdown 与基线，暴露 `__docState` / `__isDocDirty` / `__saveForClose` 供主进程调用。
  - `main.js` 新增 `installCloseGuard(win)` 统一拦截 `close` 事件：脏时弹原生三按钮框（保存 / 不保存 / 取消）；取消保持窗口、不保存直接关闭、保存调用 `__saveForClose` 写盘后再关闭（另存为取消则不关）。用 `closingApproved` 标记放行、`__closeGuardBusy` 防重入。
  - Web 端无主进程拦截，新增 `beforeunload` 提醒（仅非 Electron 环境注册）。
  - `i18n-dict.js` 补 3 条译文（关闭提醒、修改丢失提示、不保存），主进程新增 `mtf()` 支持 `{name}` 占位符替换。
  - 新增 `scripts/verify-close-unsaved.cjs`：模拟三个按钮与无修改场景，16 项断言。
- **验证**：`verify-close-unsaved` 16/16 通过；回归 `verify-paste-markdown` 8/8、`verify-paste-isolation` 4/4、`verify-p0-toc-footnote` 10/10、`verify-p2-table` 6/6、`verify-p0-prefs` 17/17；i18n core 21/21、覆盖 417 条缺失 0、英文残留 0。

## 2026-12-01 · 发布 v0.1.1 修复版

- **提交**：`c2b873c`（版本递增）。
- **变更**：
  - 按 SemVer 将版本号从 `0.1.0` 递增 patch 至 `0.1.1`，同步 `package.json` 与 `package-lock.json`。本版仅含问题修复与配套文档，无新增功能。
  - 一并发布此前完成的两项改动：多行 Markdown 粘贴自动解析（`954aa17`，修复从 Typora 等来源复制的标题/表格/代码块粘贴后不渲染）、README 界面截图与可复用截图脚本（6 张图）。
  - 重新构建 Windows x64 安装包并创建 GitHub Release。
- **验证**：粘贴渲染 8/8、中文长文档（标题+表格+SQL 代码块+引用）实测 10 块正确渲染；粘贴隔离 4/4、大纲脚注 10/10、表格 6/6、偏好设置 17/17 通过。
  - 安装包 `Jiandu-0.1.1.exe`（82,381,817 字节），SHA-256：`0a2b5cd3997008498f5e583ab6bf44863ec7e071ad786be3d927ef280a8690db`，与 GitHub 资产 digest 一致；asar 内已确认包含 `_looksLikeMarkdownPaste` / `_insertMarkdownPaste` 修复代码。
  - Release 页面公开可见：[v0.1.1](https://github.com/xudong-1990/jiandu/releases/tag/v0.1.1)，标签 `v0.1.1` 已推送。

## 2026-11-30 · 修复多行 Markdown 粘贴不渲染

- **提交**：本轮改动。
- **变更**：
  - 根因：`insertPastedText` 对任何纯文本都走 `execCommand('insertText')`，把整段 Markdown 塞进当前块、换行全丢，源码粘成一行（如 `# # 一级标题正文段落...`），因此标题/表格/代码块都不渲染。
  - `editor.js` 新增 `_looksLikeMarkdownPaste`（标题/围栏/公式/表格分隔行任一即判定，列表/引用需两行）与 `_insertMarkdownPaste`（作为文档源插入并 `renderAll` 重新解析）。代码块、公式块、表格 CSV 等既有粘贴路径优先，不受影响。
  - 新增 `scripts/verify-paste-markdown.cjs`：覆盖标题/列表/表格/代码块/源码保留/单行文本回归，8 项断言。
- **验证**：`verify-paste-markdown` 8/8 通过；中文长文档（标题+表格+代码块+引用+粗体）粘贴后 10 块正确渲染、大纲 2 项；`verify-paste-isolation` 4/4、`verify-p0-toc-footnote` 10/10、`verify-p2-table` 6/6、`verify-p0-prefs` 17/17 通过。

## 2026-11-30 · README 增加界面截图

- **提交**：本轮改动（将与提交一同推送）。
- **变更**：
  - 新增 `scripts/capture-screenshots.cjs`：用内置示例文档驱动 Electron 应用，自动生成 README 用截图，不读取本机文件。
  - 新增 `docs/screenshots/` 六张界面图：主界面与大纲、数学公式、代码块与表格、暗色主题、偏好设置、源码模式。
  - README 在「快速开始」后增加「界面预览」章节，逐张说明并标注截图来源。
- **验证**：截图脚本 6/6 输出成功；逐张目检确认渲染正确、无本机路径或个人数据。

## 2026-11-30 · 发布 v0.1.0 Windows 安装包

- **提交**：基于标签 `v0.1.0`（`a3fe41a`）发布。
- **变更**：
  - GitHub 仓库 `xudong-1990/jiandu` 改为 Public，公众可访问源码与下载安装包。
  - 创建 Release「简牍 Jiandu v0.1.0（Windows 安装包）」，上传 `Jiandu-0.1.0.exe`（78,534,848 字节）。
  - 安装包 SHA-256：`eabd04a3310443fb74e991f7f8f0e2f4b1955af22c4749508f39fa037f77aacf`，与 GitHub 资产 digest 一致。
- **验证**：不带 Token 的公开 API 返回 `private: false`；Release 页面公开可见；资产状态 `uploaded`，大小与哈希均一致。
- **地址**：https://github.com/xudong-1990/jiandu/releases/tag/v0.1.0

## 2026-11-30 · 建立「确认后提交」工作流

- **提交**：本条即建立工作流的提交（`docs: add Chinese CHANGELOG and post-confirmation commit workflow`）
- **变更**：
  - 新增本文件，作为累积式中文更新日志。
  - 约定后续每次修改经用户确认后：自动生成/追加本日志 → `git add` → `git commit` → `git push` 到 SSH 远端 → 回复提交哈希与摘要。
  - 补充历史提交 `3faaa97`、`20bce4d` 作为基线记录。
- **验证**：工作区干净、远端 `origin/main` 可推送、本次提交与日志内容一致。

## 2026-11-30 · 宽屏下正文显示宽度对齐参考主题

- **提交**：`20bce4d`
- **变更**：
  - `src/renderer/themes.css` 增加宽屏响应式断点：github/light 860→1024→1200、whitey 960→1100、pixyll 914→1100→1200、night 914→1024→1200、newsprint 860→914。
  - 新增 `scripts/verify-editor-width.cjs`（29 项断言）。
- **验证**：`node scripts/verify-editor-width.cjs` 29/29 通过。

## 2026-11-30 · 初始提交：简牍 Markdown 编辑器

- **提交**：`3faaa97`
- **变更**：
  - Electron + Vite 的所见即所得 Markdown 编辑器，桌面与 Web 双端交付。
  - 包含大纲导航、文件树、查找替换、表格、数学公式、Mermaid、代码高亮、主题、导出、中英双语与跟随系统等能力。
  - 开源准备：MIT LICENSE、第三方声明、中性化 README、忽略规则与图标资源。
- **验证**：Web 构建与 Windows NSIS 安装包打包通过；多语言、安装语言、文件打开等回归脚本通过。
