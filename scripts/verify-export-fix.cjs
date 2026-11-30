/**
 * verify-export-fix.cjs — 验证导出修复：
 *  1) Word：HTML 标签不再进入 document.xml；表格 / 代码 / 任务列表 / 图片保留
 *  2) 图片：离屏页面注入 MathJax，公式排版为 <mjx-container><svg>
 */
const { app, BrowserWindow } = require('electron');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createDocx, htmlToWordBody } = require('../src/main/docx.js');
const { buildMathExportHTML } = require('../src/main/export-image.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(n, ok, d) { if (ok) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + (d ? ' :: ' + d : '')); } }

function unzipEntry(buf, name) {
  let off = 0;
  while (off < buf.length - 4) {
    if (buf.readUInt32LE(off) !== 0x04034b50) { off++; continue; }
    const method = buf.readUInt16LE(off + 8);
    const csize = buf.readUInt32LE(off + 18);
    const nlen = buf.readUInt16LE(off + 26);
    const entryName = buf.toString('utf8', off + 30, off + 30 + nlen);
    const ds = off + 30 + nlen;
    if (entryName === name) {
      const raw = buf.slice(ds, ds + csize);
      return method === 8 ? zlib.inflateRawSync(raw).toString('utf8') : raw.toString('utf8');
    }
    off = ds + csize;
  }
  return '';
}

app.whenReady().then(async () => {
  // ---- Word ----
  const sample = [
    '<h1>标题 &amp; 测试</h1>',
    '<p>数学公式 <span class="math">$$x^2$$</span>，<strong>粗体</strong> <em>斜体</em> <code>code</code> <sup>2</sup></p>',
    '<p>行内 <span class="x">普通 span 文本</span> 与 <a href="https://example.com">链接</a></p>',
    '<blockquote><p>引用文字</p></blockquote>',
    '<pre><code class="hljs"><span class="hljs-keyword">const</span> a = 1;</code></pre>',
    '<ul><li><input type="checkbox" checked><span>完成项</span></li><li>普通项</li></ul>',
    '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
    '<div class="md-footnote-def"><span>[^1]</span> 脚注说明</div>',
    '<p><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AF+gPH1AAAAAElFTkSuQmCC" alt="图"></p>'
  ].join('\n');
  const body = htmlToWordBody(sample);
  check('Word 无转义 HTML 标签残留', !/&lt;\/?[a-zA-Z][^&]*&gt;/.test(body));
  check('Word 保留标题文字', body.includes('标题 &amp; 测试'));
  check('Word 未知标签只取文本', body.includes('普通 span 文本') && !body.includes('<span'));
  const buf = createDocx(sample, '测试', { resolveImage: (src) => {
    const m = /^data:image\/(\w+);base64,(.+)$/.exec(src);
    return m ? { ext: m[1], data: Buffer.from(m[2], 'base64') } : null;
  } });
  const xml = unzipEntry(buf, 'word/document.xml');
  check('Word 保留 w:tbl 表格', xml.includes('<w:tbl>'));
  check('Word 保留 w:drawing 图片', xml.includes('<w:drawing>'));
  check('Word 保留代码块文本', xml.includes('const a = 1;'));
  check('Word 包含 heading 样式', xml.includes('Heading1'));

  // ---- 图片公式渲染 ----
  const tex = String.raw`$$\int_0^1 x^2 dx = \frac{1}{3}$$`;
  const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font:16px sans-serif}</style></head><body>'
    + '<h1>公式测试</h1><p>行内 $x^2$，块级：</p><p>' + tex + '</p></body></html>';
  const injected = buildMathExportHTML(html);
  check('导出 HTML 注入 MathJax bundle', injected.includes('window.MathJax') && injected.includes('MathJax'));
  const tmp = path.join(os.tmpdir(), 'jiandu-math-' + Date.now() + '.html');
  fs.writeFileSync(tmp, injected, 'utf8');
  const shot = new BrowserWindow({ width: 900, height: 600, show: false, webPreferences: { offscreen: true, nodeIntegration: false, contextIsolation: true, webSecurity: false } });
  await shot.loadFile(tmp);
  await wait(1500);
  // 与 export.image 主流程一致：等待 MathJax ready 后主动 typeset 一次
  await shot.webContents.executeJavaScript('MathJax.whenReady().then(function(){return MathJax.typesetPromise();}).catch(function(){})');
  await wait(500);
  const r = await shot.webContents.executeJavaScript('({done: !!(window.MathJax && MathJax.startup && MathJax.startup.document), mjx: document.querySelectorAll("mjx-container").length, svg: document.querySelectorAll("mjx-container svg").length})');
  console.log('渲染结果: ' + JSON.stringify(r));
  check('MathJax 已就绪', r.done === true);
  check('公式生成 mjx-container', r.mjx >= 2, JSON.stringify(r));
  check('公式生成 SVG', r.svg >= 2, JSON.stringify(r));
  shot.destroy();
  try { fs.unlinkSync(tmp); } catch (_) {}

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
