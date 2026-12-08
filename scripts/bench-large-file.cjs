/**
 * bench-large-file.cjs — 大文档打开/大纲/源码往返性能基准
 *
 * 生成约 1 MB、10000 个小节的 Markdown，在隔离 userData 的 Electron 窗口里测量：
 *   - editor.setContent()：块解析与渲染耗时
 *   - editor._rebuildOutline()：大纲重建耗时
 *   - editor.getContent()：DOM → Markdown 往返耗时
 *
 * 运行：
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/bench-large-file.cjs
 */
const { app, BrowserWindow } = require('electron');

const USER_DATA = 'D:/Projects/jiandu/.verify-userdata-bench';
app.setPath('userData', USER_DATA);
const fs = require('fs');
fs.rmSync(USER_DATA, { recursive: true, force: true });
require('../src/main/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 基线（2026-12-08，约 1.1MB / 10000 节）：渲染 ~900ms、大纲 ~55ms、往返 ~15ms。
// 阈值留出足够余量，只在明显退化时报警，避免 CI 机器性能波动造成误报。
const LIMITS = { render: 5000, outline: 1000, roundtrip: 2000 };

function buildMarkdown() {
  const parts = ['# 性能基准文档\n'];
  for (let i = 1; i <= 10000; i++) {
    parts.push('## 第 ' + i + ' 节\n\n');
    parts.push('这是第 ' + i + ' 节的正文，用于测量块级 Markdown 编辑器在大文档下的响应表现。');
    parts.push('包含 **粗体**、`代码` 与 [链接](https://example.com)。\n\n');
    if (i % 5 === 0) {
      parts.push('| 列 A | 列 B |\n| --- | --- |\n| ' + i + ' | ' + (i * 2) + ' |\n\n');
    }
  }
  return parts.join('');
}

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + ' :: ' + detail); }
  else { fail++; console.log('FAIL ' + name + ' :: ' + detail); }
}

app.whenReady().then(async () => {
  await wait(1200);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { console.error('窗口未就绪'); app.exit(1); return; }
  const js = (code) => win.webContents.executeJavaScript(code);
  const md = buildMarkdown();

  const result = await js(`(() => {
    const md = ${JSON.stringify(md)};
    const t0 = performance.now();
    window.__ed.setContent(md);
    const t1 = performance.now();
    window.__ed._rebuildOutline();
    const t2 = performance.now();
    const source = window.__ed.getContent();
    const t3 = performance.now();
    return {
      bytes: md.length,
      renderMs: Math.round(t1 - t0),
      outlineMs: Math.round(t2 - t1),
      roundtripMs: Math.round(t3 - t2),
      blocks: window.__ed.blocks.length,
      outlineItems: document.querySelectorAll('.outline-item').length,
      sourceBytes: source.length
    };
  })()`);

  console.log('基准结果: ' + JSON.stringify(result));
  check('渲染耗时在阈值内', result.renderMs <= LIMITS.render, result.renderMs + 'ms <= ' + LIMITS.render + 'ms');
  check('大纲重建在阈值内', result.outlineMs <= LIMITS.outline, result.outlineMs + 'ms <= ' + LIMITS.outline + 'ms');
  check('源码往返在阈值内', result.roundtripMs <= LIMITS.roundtrip, result.roundtripMs + 'ms <= ' + LIMITS.roundtrip + 'ms');
  check('大纲条目数量正确', result.outlineItems >= 10000, result.outlineItems + ' 条');

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
}).catch((e) => { console.error(e); app.exit(1); });
