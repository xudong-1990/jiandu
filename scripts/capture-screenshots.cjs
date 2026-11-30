/**
 * 生成 README 用的界面截图。
 *
 * 运行：
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe scripts/capture-screenshots.cjs
 *
 * 输出：docs/screenshots/*.png
 * 所有内容均为内置示例，不读取本机文件，不写入敏感路径。
 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
require('../src/main/main.js');

const OUT = path.join(__dirname, '..', 'docs', 'screenshots');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const DEMO = [
  '# 简牍 · 所见即所得 Markdown 编辑器',
  '',
  '在编辑区直接输入 Markdown，标题、列表、公式会**就地渲染**——无需在源码与预览之间反复切换。',
  '',
  '## 写作体验',
  '',
  '- 边输入边识别：行首输入 `## `、`- `、`> ` 立即转换块类型',
  '- 块内富文本直接编辑，自动反解回 Markdown 源',
  '- 智能标点与括号、引号、Markdown 定界符自动配对',
  '- 中文输入法组合期不改写 DOM，避免字符重复',
  '',
  '## 数学公式',
  '',
  '行内公式 $E = mc^2$ 可直接编辑；独立公式块也支持点击修改：',
  '',
  '$$',
  '\\int_0^1 x^2 \\, dx = \\frac{1}{3}',
  '$$',
  '',
  '## 代码块',
  '',
  '```js',
  'function greet(name) {',
  '  console.log(`Hello, ${name}!`);',
  '}',
  "greet('简牍');",
  '```',
  '',
  '## 表格',
  '',
  '| 功能 | 快捷键 | 说明 |',
  '| --- | --- | --- |',
  '| 快速打开 | `Ctrl+P` | 模糊搜索文件 |',
  '| 源码模式 | `Ctrl+/` | 切换 Markdown 源码 |',
  '| 侧边栏 | `Ctrl+Shift+L` | 大纲 / 文件树 |',
  '',
  '## 导出与主题',
  '',
  '支持导出 HTML、PDF、Word、图片；内置 7 套主题，可跟随系统明暗。'
].join('\n');

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  await wait(1500);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { console.error('未找到窗口'); app.exit(1); return; }
  win.setSize(1440, 900);
  win.center();
  await wait(400);

  const js = (code) => win.webContents.executeJavaScript(code);
  const shot = async (name) => {
    await wait(350);
    const img = await win.webContents.capturePage();
    const file = path.join(OUT, name);
    fs.writeFileSync(file, img.toPNG());
    console.log('已保存 ' + file + ' (' + img.getSize().width + 'x' + img.getSize().height + ')');
  };

  // 注入示例内容并应用亮色主题；Mermaid 脚本异步加载，需等待后主动 refresh
  await js(`(function () {
    window.__ed.setContent(${JSON.stringify(DEMO)});
    window.__menuDebug.handlers.applyTheme('github');
    return true;
  })()`);
  await wait(2500); // 等待 Mermaid 脚本加载完成
  await js(`(function () { window.__ed.refresh(); return true; })()`);
  await wait(1500); // 等待 Mermaid / MathJax 渲染结束

  // 1) 主界面：大纲侧栏
  await js(`(function () {
    window.__menuDebug.handlers.showOutline();
    document.activeElement && document.activeElement.blur();
    return true;
  })()`);
  await shot('01-main.png');

  // 2) 数学公式特写：滚动到公式区域
  await js(`(function () {
    var el = document.querySelector('#editor .md-math, #editor mjx-container');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center' });
    return !!el;
  })()`);
  await shot('02-math.png');

  // 3) 表格与代码块：滚动到表格区域
  await js(`(function () {
    window.__menuDebug.handlers.showOutline();
    var el = document.querySelector('#editor table');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center' });
    return !!el;
  })()`);
  await shot('03-table-code.png');

  // 4) 暗色主题
  await js(`(function () {
    window.__menuDebug.handlers.applyTheme('night');
    document.querySelector('#content').scrollTop = 0;
    return true;
  })()`);
  await wait(600);
  await shot('04-dark-theme.png');

  // 5) 偏好设置：常规页（语言选项）
  await js(`(function () {
    window.__menuDebug.handlers.applyTheme('github');
    window.__menuDebug.handlers.preferences();
    var btn = document.querySelector('[data-pref-nav="general"]');
    if (btn) btn.click();
    return true;
  })()`);
  await wait(500);
  await shot('05-preferences.png');

  // 6) 源码模式：关闭偏好面板后切换
  await js(`(function () {
    var cancel = document.getElementById('pref-cancel');
    if (cancel) cancel.click();
    window.__menuDebug.handlers.toggleMode();
    return true;
  })()`);
  await wait(500);
  await shot('06-source-mode.png');

  console.log('截图完成');
  app.exit(0);
});
