/**
 * 验证：剪贴板只有 text/html（PingCode 等富文本来源）时，粘贴不应丢失。
 * 同时回归 text/plain 优先、图片+文本优先级与 HTML 安全清洗。
 *
 * 运行：
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-paste-html.cjs
 */
const { app, BrowserWindow, clipboard } = require('electron');
const USER_DATA = 'D:/Projects/jiandu/.verify-userdata-pastehtml';
app.setPath('userData', USER_DATA);
require('fs').rmSync(USER_DATA, { recursive: true, force: true });
require('../src/main/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + JSON.stringify(detail) : '')); }
}

const HTML = '<p>第一段 <strong>加粗一</strong></p><p>第二段 <b>加粗二</b></p>';

app.whenReady().then(async () => {
  await wait(1400);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { check('窗口就绪', false); app.exit(1); return; }
  const js = (code) => win.webContents.executeJavaScript(code);
  check('窗口就绪', true);

  const originals = {
    readText: clipboard.readText,
    readHTML: clipboard.readHTML,
    readImage: clipboard.readImage
  };

  try {
    // 1) 真实 paste 事件：只有 text/html
    const r1 = await js(`(async () => {
      window.__ed.setContent('');
      await new Promise(r => setTimeout(r, 150));
      const block = document.querySelector('#editor .md-block');
      block.focus();
      const dt = new DataTransfer();
      dt.setData('text/html', ${JSON.stringify(HTML)});
      block.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
      await new Promise(r => setTimeout(r, 500));
      return {
        source: window.__ed.getContent(),
        bold: document.querySelectorAll('#editor strong, #editor b').length
      };
    })()`).catch((e) => ({ error: String(e && e.message || e) }));

    if (r1.error) check('HTML-only paste 事件无异常', false, r1.error);
    else {
      check('HTML-only paste 写入源码', /加粗一/.test(r1.source) && /加粗二/.test(r1.source), r1.source);
      check('HTML-only paste 保留加粗标记', /\*\*加粗一\*\*/.test(r1.source) && /\*\*加粗二\*\*/.test(r1.source), r1.source);
      check('HTML-only paste 预览渲染加粗', r1.bold >= 2, 'bold=' + r1.bold);
    }

    // 2) Ctrl+V / 菜单路径：readText 为空，readHTML 有值
    const r2 = await js(`(async () => {
      const { clipboard } = require('electron');
      clipboard.readText = () => '';
      clipboard.readHTML = () => ${JSON.stringify(HTML)};
      clipboard.readImage = () => ({ isEmpty: () => true });
      window.__ed.setContent('');
      await new Promise(r => setTimeout(r, 150));
      const block = document.querySelector('#editor .md-block');
      block.focus();
      const range = document.createRange(); range.selectNodeContents(block); range.collapse(true);
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      await window.__menuHandlers.editPaste();
      await new Promise(r => setTimeout(r, 500));
      return {
        source: window.__ed.getContent(),
        bold: document.querySelectorAll('#editor strong, #editor b').length
      };
    })()`).catch((e) => ({ error: String(e && e.message || e) }));

    if (r2.error) check('HTML-only editPaste 无异常', false, r2.error);
    else {
      check('HTML-only editPaste 写入源码', /\*\*加粗一\*\*/.test(r2.source) && /\*\*加粗二\*\*/.test(r2.source), r2.source);
      check('HTML-only editPaste 预览渲染加粗', r2.bold >= 2, 'bold=' + r2.bold);
    }

    // 3) text/plain 优先于 text/html
    const r3 = await js(`(async () => {
      const { clipboard } = require('electron');
      clipboard.readText = () => '**纯文本优先**';
      clipboard.readHTML = () => '<strong>HTML 不应出现</strong>';
      clipboard.readImage = () => ({ isEmpty: () => true });
      window.__ed.setContent('');
      await new Promise(r => setTimeout(r, 150));
      const block = document.querySelector('#editor .md-block');
      block.focus();
      const range = document.createRange(); range.selectNodeContents(block); range.collapse(true);
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      await window.__menuHandlers.editPaste();
      await new Promise(r => setTimeout(r, 350));
      return { source: window.__ed.getContent(), read: require('electron').clipboard.readText(), type: typeof window.__menuHandlers.editPaste };
    })()`).catch((e) => ({ error: String(e && e.message || e) }));

    if (r3.error) check('纯文本优先路径无异常', false, r3.error);
    else {
      check('text/plain 优先于 HTML', /纯文本优先/.test(r3.source) && !/HTML 不应出现/.test(r3.source), r3);
    }

    // 4) 图片与文本同时存在时仍优先文本
    const r4 = await js(`(async () => {
      const { clipboard } = require('electron');
      clipboard.readText = () => '**文本胜过图片**';
      clipboard.readHTML = () => '';
      clipboard.readImage = () => ({ isEmpty: () => false });
      window.__ed.setContent('');
      await new Promise(r => setTimeout(r, 150));
      const block = document.querySelector('#editor .md-block');
      block.focus();
      const range = document.createRange(); range.selectNodeContents(block); range.collapse(true);
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      await window.__menuHandlers.editPaste();
      await new Promise(r => setTimeout(r, 350));
      return window.__ed.getContent();
    })()`).catch((e) => ({ error: String(e && e.message || e) }));

    if (r4.error) check('图片+文本路径无异常', false, r4.error);
    else check('图片+文本时优先插入文本', /文本胜过图片/.test(r4), r4);

    // 5) HTML 清洗：script/style/注释不进入 Markdown
    const r5 = await js(`(() => {
      const html = '<script>alert(1)</script><style>.x{color:red}</style><!-- comment --><p><strong>安全内容</strong></p>';
      return window.__ed.htmlToMarkdown(html);
    })()`).catch((e) => ({ error: String(e && e.message || e) }));

    if (r5.error) check('HTML 清洗无异常', false, r5.error);
    else {
      check('HTML 清洗移除脚本样式注释', !/alert|color:red|comment/.test(r5), r5);
      check('HTML 清洗保留正文', /\*\*安全内容\*\*/.test(r5), r5);
    }

    // 6) 普通纯文本 paste 事件回归
    const r6 = await js(`(async () => {
      window.__ed.setContent('');
      await new Promise(r => setTimeout(r, 150));
      const block = document.querySelector('#editor .md-block');
      block.focus();
      const range = document.createRange(); range.selectNodeContents(block); range.collapse(true);
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      const dt = new DataTransfer(); dt.setData('text/plain', '普通文本回归');
      window._fb = null;
      const origFb = window.__ed._insertTextAtSelection.bind(window.__ed);
      window.__ed._insertTextAtSelection = (text) => { const r = origFb(text); window._fb = { r, text }; return r; };
      const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
      block.dispatchEvent(ev);
      await new Promise(r => setTimeout(r, 250));
      return { source: window.__ed.getContent(), fb: window._fb, prevented: ev.defaultPrevented, block: block.outerHTML, anchor: window.getSelection().anchorNode && window.getSelection().anchorNode.nodeName };
    })()`).catch((e) => ({ error: String(e && e.message || e) }));

    if (r6.error) check('纯文本 paste 回归无异常', false, r6.error);
    else check('普通纯文本粘贴保持正常', /普通文本回归/.test(r6.source), r6);
  } finally {
    clipboard.readText = originals.readText;
    clipboard.readHTML = originals.readHTML;
    clipboard.readImage = originals.readImage;
  }

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
