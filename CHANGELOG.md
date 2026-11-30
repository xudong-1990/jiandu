# 更新日志

> 本文件记录已推送到 GitHub 的变更，按时间倒序排列。
> 每次修改经确认后，由 WorkBuddy 自动追加一条并随代码一同提交。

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
