# 简牍 Jiandu

一个所见即所得（WYSIWYG）的 Markdown 编辑器，独立编写的桌面与 Web 双端实现。

所有代码均为本项目独立编写。项目的目标是学习并实现 Markdown 编辑器的核心交互与渲染机制。

## 快速开始

需要 Node.js 22+。

```bash
npm install
npm start
```

> 在某些集成终端中，如果继承了 `ELECTRON_RUN_AS_NODE=1`，需要先清除该变量再启动：
> ```bash
> env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS npm start
> ```

## 界面预览

编辑区按块原位渲染，标题、列表、公式、表格均可直接编辑，无需在源码与预览之间来回切换。

![主界面与大纲](docs/screenshots/01-main.png)

数学公式（行内与独立块）：

![数学公式](docs/screenshots/02-math.png)

代码块与表格渲染：

![代码块与表格](docs/screenshots/03-table-code.png)

内置主题，可跟随系统明暗：

![暗色主题](docs/screenshots/04-dark-theme.png)

偏好设置（常规页含语言切换：跟随系统 / 简体中文 / English）：

![偏好设置](docs/screenshots/05-preferences.png)

左下角按钮或 `Ctrl+/` 切换到源码模式：

![源码模式](docs/screenshots/06-source-mode.png)

> 以上截图由 `scripts/capture-screenshots.cjs` 从应用实际界面生成，使用内置示例文档，不含任何本机路径或个人数据。

## 交付方式

同一份渲染层源码可以通过两条构建路径交付：

| 场景 | 命令 | 产物 | 说明 |
| --- | --- | --- | --- |
| Electron 桌面版 | `npm start` / `npm run dev` | 直接运行源码 | Node/IPC 完整行为 |
| Web 开发版 | `npm run dev:web` | Vite 开发服务器 | 浏览器里调试，不需要 Electron |
| Web 构建版 | `npm run build:web` | `dist/` | 静态文件，可部署到任意静态站点或嵌入 iframe |
| Web 预览 | `npm run preview:web` | `http://127.0.0.1:4173/` | 预览 `dist/` |
| 桌面安装包 | `npm run dist:win` / `dist:mac` / `dist:linux` | `../md-editor-release/` | NSIS / DMG / AppImage |

> **打包说明**：`build.electronDist` 指向 `node_modules/electron/dist`，即 `npm install` 时安装的 Electron，因此只要先执行过 `npm install` 即可打包，无需预先下载 Electron 主包。打包二进制的下载走 `dist:*` 脚本注入的 npmmirror 镜像；在其他网络环境下可改为 electron-builder 的官方源。输出目录设在项目外的 `../md-editor-release/`，避免某些文件监控软件锁定项目内的 `.asar` 文件导致构建失败。

#### macOS 签名与公证

`dist:mac:universal` 会同时产出 x64 与 arm64 的 DMG，构建配置已开启 `hardenedRuntime`。正式对外分发前的签名/公证需要在 macOS 上准备 Apple Developer 证书，并设置以下环境变量后再执行打包：

- `CSC_LINK`：开发者 ID 应用证书（`.p12`）路径或 base64 内容
- `CSC_KEY_PASSWORD`：证书密码
- `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID`：用于 electron-builder 公证

未配置证书时仍可打包出自用版 DMG，但首次打开会被 Gatekeeper 拦截；不要把它当作正式发布包分发。

Web 版通过 `src/platform/browser/` 下的兼容层把 `electron` / `fs` / `os` / `path` 映射到浏览器 API：

- `ipcRenderer.invoke` → File System Access API / localStorage / `postMessage`
- `clipboard` → `navigator.clipboard`，截图粘贴优先读取 `paste` 事件里的图片
- `require('path')` → 轻量路径兼容层，同时兼容 POSIX 与 Windows 风格输入
- `finder-worker.js` → `finder-worker-web.js`，由宿主通过虚拟文件列表驱动
- MathJax / Mermaid 由 Vite 中间件提供 `/vendor/...`，构建后复制到 `dist/vendor/`

Web 版保留 `window.__ed`、`window.__finder`、`window.__setCurrentFile` 等调试入口。宿主页面若要接管文件读写或图片上传，可提供 `window.mdHostApi.uploadImage({ file, command, bytes })`。

> `src/renderer/index.web.html` 是构建时自动生成的 Web 单入口，请勿手动编辑；Electron 加载的是 `src/renderer/index.html`。

## 应用图标

图标为项目自绘的矢量稿：深墨底、四片竹简、两道编绳与一枚朱印；`16/24/32` 像素使用简化稿以保证小尺寸可辨。

- 矢量源：`build/icon.svg`、`build/icon-small.svg`
- 生成命令：`npm run build:icons`（需要 `sharp`），产出 `build/icon.png`、`build/icon.ico` 及 Web 端 `src/renderer/icon.svg` / `favicon.ico`

## 功能特性

### 编辑体验

- **同页所见即所得**：单个编辑区，Markdown 按块原位渲染，编辑即预览，无源码/预览双栏
- 块内富文本直接编辑，turndown 反解回 Markdown 源；块语义变化时整体重渲染并恢复光标
- **边输入边识别**：行首键入 `## ` / `- ` / `> ` / `1. ` / ` ``` ` 立即转换块类型；完整的 `**粗体**` / `` `代码` `` / `$公式$` / `[链接]()` 即时渲染
- **就地块转换**：行首键入 `## ` 时直接把当前块 DOM 从 `<p>` 换成 `<h2>`，不经过 markdown-it 重新解析，空标题也能即时渲染
- 块语法识别用原始文本而非 turndown 反解结果，避免行首 `#` 被转义成 `\#` 而识别失败
- 结构化块按类型拼接 Markdown 源，不依赖 turndown 对空块的不可靠反解
- 尾部空白节点清理：构建块 DOM 时去掉尾部 `\n`，让"光标是否在块末尾"判断准确
- 全角标点归一化：中文输入法下的全角 `＃＞－＊＋`、全角空格、全角数字归一化为半角，保证即时转换
- **IME 组合期不改写 DOM**：组合期间不读 DOM、不做块转换；`compositionend` 后延迟同步，避免中文输入法字符重复或首字母残留
- 空块光标放在 `<br>` 之前，避免输入法选字后首字母残留在块外
- 块外点击留白时自动插入空段落并聚焦；连续点击不会累积空行，误插的空行可用 Backspace/Delete 删除
- 左下角状态栏切换「源码 / 预览」：源码模式直接编辑 Markdown，切回预览重新渲染
- **复制即 Markdown**：`Ctrl+C` 按 Typora 方式写入剪贴板双格式，`text/plain` 是原始 Markdown 源码（保留标题标记、列表、代码围栏与软换行），`text/html` 是剔除代码块语言标签等编辑器 UI 后的富文本；粘贴到 PingCode、语雀等支持 Markdown 的编辑器可正确还原格式。偏好「纯文本复制时复制 Markdown 源码」可切换为只写源码

### 语法与渲染

- markdown-it 块解析 + highlight.js 代码高亮
- 代码块：输入时防抖实时着色并保留光标；多行粘贴用 Range 按行插入真实换行；块内回车写入真实换行；语言标签可点击修改并同步源码；兼容 ` ```js ` 与 ` ```{js .numberLines startFrom=N} ` 写法
- 数学公式：MathJax 4 SVG 输出、手动 typeset；行内公式可直接编辑；支持 `\(...\)` / `\[...\]` 定界符
- 独立数学块：点击块进入 LaTeX 源码编辑态，回车 / Ctrl+Enter / 失焦提交并重新渲染
- 上标/下标只匹配不含空格的短词，避免吞掉数学区间内的 `^` / `~`
- Mermaid 图表预览
- `[TOC]` 生成可点击目录并随标题变化更新；`[^label]` 脚注引用与定义真实渲染
- 图表/表格块的渲染产物无法忠实反解，双击编辑其 Markdown 源码

### 界面与操作

- **可收缩侧边栏**：「大纲」Tab 从标题生成层级目录并可跳转；「文件」Tab 提供文件树与快速打开
- 状态栏按钮（`Ctrl+Shift+L`）切换侧边栏显隐；分隔条可拖动调整宽度，拖到最窄自动收起，宽度与显隐状态持久化
- **菜单栏**：文件 / 编辑 / 段落 / 格式 / 视图 / 主题 / 帮助，所有菜单项均绑定真实功能；支持主题、缩放、全屏、专注模式、打字机模式
- **偏好设置**：常规 / 编辑器 / Markdown / 导出 / 外观五页，字号、阅读速度、自动保存、行尾、编码、拼写、语法开关、导出默认项、主题与 CSS 片段即时生效并持久化
- **语言**：跟随系统 / 简体中文 / English，切换即时生效
- **在线更新**（桌面版）：「帮助 → 检查更新」从本项目 GitHub Releases 获取版本信息，确认后下载 Windows 安装包并启动升级；偏好设置可开启启动时自动检查
- 常用快捷键：`Ctrl+N/O/S/Shift+S/P/Shift+O/W`（新建/打开/保存/另存为/快速打开/打开文件夹/关闭）、`Ctrl+K`（超链接）、`Ctrl+T`（插入表格）、`Ctrl+1~6`（标题）、`Ctrl+Shift+K/M/Q`（代码块/公式块/引用）、`Ctrl+Shift+[/]`（有序/无序列表）、`Ctrl+/`（源码模式）、`Ctrl+Shift+L`（侧边栏）、`Ctrl+Shift+F`（专注模式）、`F11`（全屏）

### 文件与数据

- Web Worker 文件索引，含扩展名白名单、隐藏文件/`node_modules`/`.asar` 忽略规则与体积上限
- 文件树 UI + 快速打开；新建文件/文件夹、重命名、移动到回收站、右键菜单；最近文件列表
- 打开 `.md` 等文件：拖放到图标、双击已关联文档、或直接拖入窗口；已在其他窗口打开的文件会被复用并聚焦
- 自动保存与草稿恢复：定时把编辑内容写入 userData，非正常退出后提示恢复；手动保存后清除草稿
- **原子保存**：文档、草稿与导出文件先写同目录临时文件再 rename 覆盖，写入中断不会留下半截文件；编码与行尾在覆盖后保持不变
- 编码与行尾：支持 UTF-8/BOM、UTF-16LE/BE、GB18030/GBK、Big5、Shift-JIS、EUC-JP/KR、Windows-1252；可切换 CRLF/LF，保存时沿用原编码与原行尾
- 图片粘贴与路径编辑：截图后 `Ctrl+V` 落盘并插入引用，点击图片可编辑路径、说明与标题；保存位置可配置（当前文件夹、`${filename}.assets`、自定义目录、上传命令）；支持一次插入多张本地图片，文件名中的空格/方括号会正确转义

### 导出与主题

- 导出：HTML（带样式/无样式）、PDF（页边距可配置）、Word `.docx`、PNG/JPEG 图片、Markdown 副本；HTML/Word/图片导出会把本地图片内嵌为 data URL，导出文件脱离原目录仍可显示
- 主题系统：内置 7 套主题，用 CSS 变量统一驱动界面各区域；支持导入 CSS 主题包、明暗独立主题、跟随系统明暗、用户 CSS 片段
- 源码模式语法高亮层；智能标点与括号/引号/Markdown 定界符自动配对；英文拼写检查可切换
- 查找替换：区分大小写、全词匹配、正则模式与 `$1` / `$&` 捕获组替换，支持逐个替换与全部替换
- 表格：列对齐、列宽拖拽、CSV/TSV 粘贴自动填充；右键菜单与快捷键支持行列增删移动
- **多窗口**：「新建」打开独立空白窗口；「新建窗口」在当前文档另开一份

## 目录结构

```
src/main/main.js            Electron 主进程 + IPC（openFile/dialog/fs）
src/renderer/
  index.html                UI 骨架
  app.js                    入口，串联编辑器、菜单与文件管理
  menu.js                   菜单栏（含动态主题菜单）
  context-menu.js           编辑器内右键菜单
  table-context.js          表格右键菜单
  editor.js                 单页块级 WYSIWYG 编辑 + 大纲
  render-engine.js          markdown-it + MathJax + Mermaid 渲染引擎
  file-manager.js           Worker 通信 + 文件树 + 快速打开
  i18n.js / i18n-dict.js    界面语言（中英双语 + 跟随系统）
  stats.js                  字数 / 字符 / 行数 / 阅读时间
  autosave.js               草稿自动保存与恢复
  prefs.js                  偏好设置页
  theme.js                  内置主题 + 自定义 CSS 主题 + 跟随系统
  source-highlight.js       源码模式语法高亮层
  smart-typing.js           智能标点与自动配对
  file-ops.js               文件树操作与最近文件
  find-replace.js           查找替换（全词 / 正则）
  docx.js (src/main/)       无依赖 DOCX 生成器
  styles.css                样式
src/worker/finder-worker.js 文件索引 Worker
vendor/mathjax/              MathJax 4（Apache-2.0）
vendor/mermaid/              Mermaid（MIT）
```

## 验证

项目提供了一系列自动化验证脚本，位于 `scripts/`，覆盖编辑器交互、菜单、文件操作、导出、多语言等。运行方式：

```bash
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe scripts/verify-i18n.cjs
```

部分脚本需要指定测试文件或通过环境变量提供输入，具体用法见各脚本头部注释。

- 多语言：核心字典与回退逻辑 21 项、端到端界面 19 项、界面残留中文扫描通过
- 在线更新：本地模拟 GitHub Releases 接口，覆盖版本检查、发现新版本、下载、安装与无更新分支（13 项）
- 编辑器交互：块转换、IME 输入、列表回车、表格、图片编辑、右键菜单等均有对应回归脚本
- P0 稳定性：原子保存（含编码/行尾与临时文件清理）、撤销/重做、IME 组合期历史保护 18 项验证
- P1 增强：图片路径转义与多图插入、正则捕获组替换、导出图片内嵌、macOS 通用包配置 15 项验证
- 性能基准：`scripts/bench-large-file.cjs` 对约 1.1 MB / 10000 节文档测量渲染、大纲与源码往返耗时
- 导出：Word/HTML/PDF/图片端到端回归通过
- 构建：`npm run build:web` 与各平台打包脚本可正常产出

## 许可证

本项目采用 [MIT 许可证](LICENSE)。第三方组件的许可证声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
