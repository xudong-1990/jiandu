/**
 * 验证用户反馈的三个导出问题：
 *  1) 图片导出中 $$...$$ 块公式/svg 正常排版（replace 的 $$ 不再被吞）
 *  2) PDF 页边距传数字，不再报 margins.top must be a number
 *  3) Word 导出无 <li>/&amp;quot; 字面量，公式转 PNG 嵌入 drawing
 */
const { app, BrowserWindow, dialog } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
require('../src/main/main.js');
const { buildMathExportHTML } = require('../src/main/export-image.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}
function withTimeout(p, ms, label) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' 超时')), ms))]);
}
function unzip(buf, name) {
  let off = 0;
  while (off < buf.length - 4) {
    if (buf.readUInt32LE(off) !== 0x04034b50) { off++; continue; }
    const method = buf.readUInt16LE(off + 8), csize = buf.readUInt32LE(off + 18);
    const nlen = buf.readUInt16LE(off + 26), nm = buf.toString('utf8', off + 30, off + 30 + nlen);
    const ds = off + 30 + nlen;
    if (nm === name) {
      const raw = buf.slice(ds, ds + csize);
      return (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
    }
    off = ds + csize;
  }
  return '';
}

const MD = [
  '# 欢迎', '',
  '这是一个**学习用途**的 Markdown 编辑器重建版。', '',
  '## 已复现的核心行为', '',
  '- 同页块级所见即所得渲染（含行内数学，可直接编辑）',
  '- 左侧大纲目录（点击标题跳转）', '',
  '```js', 'console.log("hello");', '```', '',
  '### 数学示例', '',
  '行内公式 $E = mc^2$ 可以直接在预览里编辑；独立公式块也可编辑。', '',
  '$$', '\\int_0^1 x^2 dx = \\frac{1}{3}', '$$'
].join('\n');

app.whenReady().then(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jiandu-export-reg-'));
  const win = BrowserWindow.getAllWindows()[0];
  check('窗口就绪', !!win);
  if (!win) { console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL'); app.exit(1); return; }
  const js = (code) => withTimeout(win.webContents.executeJavaScript(code), 20000, '页面脚本');

  // 1) 图片导出的 MathJax 配置必须保留 $$ 定界符
  const config = buildMathExportHTML('<html><head></head><body>x</body></html>');
  check('MathJax displayMath 保留 $$', /displayMath:\[\["\$\$","\$\$"\]/.test(config));
  const shot = new BrowserWindow({ width: 900, height: 600, show: false, webPreferences: { offscreen: true, webSecurity: false } });
  const htmlPath = path.join(tmp, 'image.html');
  fs.writeFileSync(htmlPath, buildMathExportHTML('<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>'
    + '<p>行内 $E=mc^2$</p><p>$$\\int_0^1 x^2 dx = \\frac{1}{3}$$</p></body></html>'), 'utf8');
  await shot.loadFile(htmlPath);
  await wait(2200);
  const math = await shot.webContents.executeJavaScript('({n:document.querySelectorAll("mjx-container").length, display:document.querySelectorAll("mjx-container[display=true]").length})');
  check('图片导出公式已排版（行内+块级）', math.n === 2 && math.display >= 1, JSON.stringify(math));
  shot.destroy();

  await js('window.__ed.setContent(' + JSON.stringify(MD) + ')');
  await wait(1800);

  // 2) PDF 边距为字符串时也能导出
  const pdfPath = path.join(tmp, 'out.pdf');
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: pdfPath });
  await js('window.__prefsValues=Object.assign({},window.__prefsValues,{exportPdfMargin:"10"})');
  const pdf = await js('window.__menuDebug.handlers.exportPDF()').catch((e) => ({ error: e.message }));
  check('PDF 导出成功（字符串页边距）', pdf === true, JSON.stringify(pdf));
  check('PDF 文件已生成', fs.existsSync(pdfPath) && fs.statSync(pdfPath).size > 1000);

  // 3) Word 导出：无标签字面量、无双重转义、公式为图片
  const docxPath = path.join(tmp, 'out.docx');
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: docxPath });
  const word = await js('window.__menuDebug.handlers.exportDOCX()').catch((e) => ({ error: e.message }));
  check('Word 导出成功', word === true, JSON.stringify(word));
  if (fs.existsSync(docxPath)) {
    const xml = unzip(fs.readFileSync(docxPath), 'word/document.xml');
    check('Word 无 <li> 字面量', !xml.includes('&lt;li'));
    check('Word 无 &amp;quot; 双重转义', !xml.includes('&amp;quot;'));
    check('Word 公式以图片嵌入', xml.includes('<w:drawing>'));
    check('Word 无原始 TeX 公式', !xml.includes('$E = mc^2$') && !xml.includes('int_0^1'));
    check('Word 保留列表项目符号', xml.includes('• '));
  } else check('Word 文件已生成', false);

  console.log('临时产物: ' + tmp);
  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
