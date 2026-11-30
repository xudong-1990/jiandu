/**
 * 验证：截图粘贴与表格 CSV 粘贴互不干扰
 *  - 系统剪贴板残留图片时，文本/CSV 粘贴仍按文本处理
 *  - 携带 image/* 数据的粘贴事件仍走截图落盘逻辑
 */
const { app, BrowserWindow, clipboard, nativeImage } = require('electron');
require('../src/main/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

// 1×1 有效 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
  'base64'
);

app.whenReady().then(async () => {
  await wait(1200);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { check('窗口就绪', false); app.exit(1); return; }
  check('窗口就绪', true);
  const js = (code) => win.webContents.executeJavaScript(code);

  clipboard.writeImage(nativeImage.createFromBuffer(PNG));
  check('系统剪贴板含图片', !clipboard.readImage().isEmpty());

  const csv = await js(`(async () => {
    window.__ed.setContent('| A | B |\\n| --- | --- |\\n| 1 | 2 |');
    await new Promise(r => setTimeout(r, 150));
    const block = document.querySelector('#editor .md-block[data-table="1"]');
    const cell = block.querySelector('tbody td');
    block.focus();
    const range = document.createRange(); range.selectNodeContents(cell); range.collapse(true);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    const dt = new DataTransfer(); dt.setData('text/plain', 'X,Y\\nZ,W');
    cell.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
    await new Promise(r => setTimeout(r, 200));
    return Array.from(document.querySelectorAll('#editor .md-block[data-table="1"] tbody tr'))
      .map(tr => Array.from(tr.cells).map(c => c.textContent.trim()));
  })()`).catch((e) => ({ error: String(e && e.message || e) }));
  check('剪贴板有图片时 CSV 粘贴仍生效',
    JSON.stringify(csv) === JSON.stringify([['X', 'Y'], ['Z', 'W']]), JSON.stringify(csv));

  const image = await js(`(async () => {
    window.__ed.setContent('截图粘贴');
    await new Promise(r => setTimeout(r, 150));
    const el = document.querySelector('#editor .md-block:last-child');
    el.focus();
    const range = document.createRange(); range.selectNodeContents(el); range.collapse(false);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(${JSON.stringify(Array.from(PNG))})], 'shot.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
    await new Promise(r => setTimeout(r, 900));
    return window.__ed.getContent();
  })()`).catch((e) => ({ error: String(e && e.message || e) }));
  check('图片粘贴仍生成 Markdown 引用', /!\[[^\]]*\]\([^)]*\.png\)/.test(String(image)), String(image).slice(0, 200));

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
