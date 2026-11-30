/**
 * 验证：多行 Markdown 文本粘贴后应被解析成块（标题/表格/代码块），而不是塞进一个纯文本段落。
 *
 * 运行：
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-paste-markdown.cjs
 */
const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

const MD = [
  '# 一级标题',
  '',
  '正文段落，含 **粗体** 与 `代码`。',
  '',
  '## 二级标题',
  '',
  '- 列表项一',
  '- 列表项二',
  '',
  '| 列A | 列B |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '```js',
  'console.log("hi");',
  '```',
  '',
  '$$',
  'x^2 + y^2 = z^2',
  '$$'
].join('\n');

app.whenReady().then(async () => {
  await wait(1400);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { check('窗口就绪', false); app.exit(1); return; }
  const js = (code) => win.webContents.executeJavaScript(code);
  check('窗口就绪', true);

  const r = await js(`(async () => {
    window.__ed.setContent('');
    await new Promise(r => setTimeout(r, 150));
    const block = document.querySelector('#editor .md-block');
    block.focus();
    const range = document.createRange(); range.selectNodeContents(block); range.collapse(true);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(MD)});
    block.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
    await new Promise(r => setTimeout(r, 700));
    return {
      blockCount: document.querySelectorAll('#editor .md-block').length,
      h1: document.querySelectorAll('#editor .md-block h1').length,
      h2: document.querySelectorAll('#editor .md-block h2').length,
      listItems: document.querySelectorAll('#editor .md-block li').length,
      tables: document.querySelectorAll('#editor .md-block[data-table="1"]').length,
      fences: document.querySelectorAll('#editor .md-block[data-type="fence"]').length,
      source: window.__ed.getContent()
    };
  })()`).catch((e) => ({ error: String(e && e.message || e) }));

  if (r.error) { check('粘贴执行无异常', false, r.error); }
  else {
    console.log('块数=' + r.blockCount + ' h1=' + r.h1 + ' h2=' + r.h2 + ' li=' + r.listItems + ' table=' + r.tables + ' fence=' + r.fences);
    check('生成多个块（非单一段落）', r.blockCount >= 5, 'blockCount=' + r.blockCount);
    check('标题被解析', r.h1 >= 1 && r.h2 >= 1, 'h1=' + r.h1 + ' h2=' + r.h2);
    check('列表被解析', r.listItems >= 2, 'li=' + r.listItems);
    check('表格被解析', r.tables >= 1, 'table=' + r.tables);
    check('代码块被解析', r.fences >= 1, 'fence=' + r.fences);
    check('源码保留标题标记', /^# 一级标题/m.test(r.source), r.source.slice(0, 80));
  }

  // 回归：普通单行文本粘贴仍应正常插入
  const plain = await js(`(async () => {
    window.__ed.setContent('');
    await new Promise(r => setTimeout(r, 120));
    const block = document.querySelector('#editor .md-block');
    block.focus();
    const dt = new DataTransfer(); dt.setData('text/plain', '普通文本');
    block.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
    await new Promise(r => setTimeout(r, 200));
    return window.__ed.getContent();
  })()`).catch((e) => ({ error: String(e && e.message || e) }));
  check('单行普通文本仍正常插入', String(plain).indexOf('普通文本') > -1, String(plain).slice(0, 80));

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
