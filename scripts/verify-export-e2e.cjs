/** 端到端验证：真实编辑器内容 -> Word/图片导出 -> 检查产物 */
const { app, BrowserWindow, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
require('../src/main/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(n, ok, d) { if (ok) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + (d ? ' :: ' + d : '')); } }
function unzipEntry(buf, name) {
  let off = 0;
  while (off < buf.length - 4) {
    if (buf.readUInt32LE(off) !== 0x04034b50) { off++; continue; }
    const method = buf.readUInt16LE(off + 8), csize = buf.readUInt32LE(off + 18), nlen = buf.readUInt16LE(off + 26);
    const nm = buf.toString('utf8', off + 30, off + 30 + nlen), ds = off + 30 + nlen;
    if (nm === name) { const raw = buf.slice(ds, ds + csize); return method === 8 ? zlib.inflateRawSync(raw).toString('utf8') : raw.toString('utf8'); }
    off = ds + csize;
  }
  return '';
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(label + ' 超时')), ms))
  ]);
}

app.whenReady().then(async () => {
  await wait(1200);
  const win = BrowserWindow.getAllWindows()[0];
  check('窗口就绪', !!win);
  if (!win) { console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL'); app.exit(1); return; }
  const md = [
    '# 导出测试文档', '',
    '行内公式 $E=mc^2$，块级公式：', '',
    '$$', '\\int_0^1 x^2 dx = \\frac{1}{3}', '$$', '',
    '**粗体** 与 `行内代码`。', '',
    '| 列 A | 列 B |', '| --- | --- |', '| 1 | 2 |', '',
    '- [x] 已完成任务', '- [ ] 未完成任务', '',
    '```js', 'const a = 1;', '```'
  ].join('\n');
  const injected = await withTimeout(
    win.webContents.executeJavaScript('window.__ed.setContent(' + JSON.stringify(md) + ')'),
    10000, '注入测试内容'
  ).then(() => true).catch((e) => ({ error: e.message }));
  check('测试内容注入成功', injected === true, JSON.stringify(injected));
  await wait(1200);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jiandu-e2e-'));
  const docxPath = path.join(tmpDir, 'out.docx');
  const pngPath = path.join(tmpDir, 'out.png');

  // ---- Word：单次调用，dialog 固定返回路径 ----
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: docxPath });
  const r1 = await withTimeout(
    win.webContents.executeJavaScript('window.__menuDebug.handlers.exportDOCX()'), 20000, 'Word 导出'
  ).catch((e) => ({ error: e.message }));
  check('Word 导出成功', r1 === true || r1 === undefined, JSON.stringify(r1));
  check('Word 文件已生成', fs.existsSync(docxPath) && fs.statSync(docxPath).size > 500);
  if (fs.existsSync(docxPath)) {
    const xml = unzipEntry(fs.readFileSync(docxPath), 'word/document.xml');
    check('Word 无 HTML 标签字面量', !xml.includes('&lt;span') && !xml.includes('&lt;div') && !xml.includes('hljs-keyword'));
    // 公式现在由 MathJax SVG 转 PNG 嵌入，不再以 TeX 文本出现
    check('Word 含公式图片', xml.includes('<w:drawing>'));
    check('Word 含表格', xml.includes('<w:tbl>'));
    check('Word 含任务前缀', xml.includes('☑') || xml.includes('[x]'));
  }

  // ---- 图片：重新包装 dialog 指向 PNG 路径 ----
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: pngPath });
  const r2 = await withTimeout(
    win.webContents.executeJavaScript('window.__menuDebug.handlers.exportImage()'), 20000, '图片导出'
  ).catch((e) => ({ error: e.message }));
  check('图片导出成功', r2 === true || r2 === undefined, JSON.stringify(r2));
  check('PNG 文件已生成', fs.existsSync(pngPath) && fs.statSync(pngPath).size > 3000,
    fs.existsSync(pngPath) ? String(fs.statSync(pngPath).size) : 'missing');
  if (fs.existsSync(pngPath)) {
    const buf = fs.readFileSync(pngPath);
    check('PNG 文件头有效', buf.slice(1, 4).toString() === 'PNG');
  }

  console.log('临时产物: ' + tmpDir);
  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
