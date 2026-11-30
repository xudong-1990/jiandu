const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');
const fs = require('fs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 待测文档由命令行参数或环境变量指定，避免把本机路径写进仓库。
// 用法：electron.exe scripts/verify-open-file.cjs <markdown 文件路径>
const FILE = process.env.JIANDU_VERIFY_FILE
  || process.argv.slice(1).find((a) => /\.md$/i.test(a) && fs.existsSync(a));

app.whenReady().then(async () => {
  if (!FILE) {
    console.error('请指定待测 Markdown 文件：作为命令行参数传入，或设置环境变量 JIANDU_VERIFY_FILE');
    app.exit(2);
    return;
  }
  const win0 = BrowserWindow.getAllWindows()[0];
  if (win0) {
    win0.webContents.on('console-message', (e, level, message) => console.log('RENDER_CONSOLE[' + level + ']=' + message));
    win0.webContents.on('render-process-gone', (e, d) => console.log('RENDER_GONE=' + JSON.stringify(d)));
  }
  await wait(2500);
  const wins = BrowserWindow.getAllWindows();
  console.log('WINDOWS=' + wins.length);
  const win = wins[0];
  if (!win) { app.exit(1); return; }
  const result = await win.webContents.executeJavaScript(`(function () {
    try {
      const items = Array.from(document.querySelectorAll('#outline .outline-item')).map(function (e) { return e.textContent; });
      const blocks = window.__ed.blocks.map(function (b) { return { type: b.type, level: b.level, text: b.headingText, srcLen: String(b.src || '').length, src: String(b.src || '').slice(0, 80) }; });
      return { title: document.title, items, blocks, sourceLen: String(window.__ed.source || '').length };
    } catch (e) { return { error: String(e && e.stack || e) }; }
  })()`);
  if (result.error) { console.error('RENDERER_ERROR=' + result.error); app.exit(1); return; }
  const src = fs.readFileSync(FILE, 'utf8');
  const lines = src.split(/\r?\n/);
  let inFence = false;
  const expected = [];
  lines.forEach((l) => {
    if (/^\s*(```|~~~)/.test(l)) { inFence = !inFence; return; }
    if (!inFence && /^#{1,6}\s+/.test(l)) expected.push(l.replace(/^#{1,6}\s+/, '').trim());
  });
  console.log('TITLE=' + result.title);
  console.log('SOURCE_LEN=' + result.sourceLen);
  console.log('BLOCK_COUNT=' + result.blocks.length);
  console.log('SOURCE_HEADINGS=' + expected.length);
  console.log('OUTLINE_ITEMS=' + result.items.length);
  console.log('OUTLINE_MATCH=' + (JSON.stringify(expected) === JSON.stringify(result.items)));
  console.log('SOURCE_HEADINGS_LIST=' + JSON.stringify(expected));
  console.log('OUTLINE_LIST=' + JSON.stringify(result.items));
  console.log('HEADING_BLOCKS=' + JSON.stringify(result.blocks.filter((b) => b.type === 'heading_open')));
  console.log('BLOCK_LEN_SUM=' + result.blocks.reduce((a, b) => a + b.srcLen, 0));
  console.log('LONGEST_BLOCKS=' + JSON.stringify(result.blocks.slice().sort((a, b) => b.srcLen - a.srcLen).slice(0, 8).map((b) => ({ type: b.type, len: b.srcLen, src: b.src }))));
  app.exit(0);
});
