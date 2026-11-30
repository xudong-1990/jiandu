const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(n, ok, d) { if (ok) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + (d ? ' :: ' + d : '')); } }

app.whenReady().then(async () => {
  await wait(1200);
  const win = BrowserWindow.getAllWindows()[0];
  const js = (c) => win.webContents.executeJavaScript(c);
  check('窗口就绪', !!win);

  const r = await js(`(async () => {
    window.__ed.setContent('| A | B | C |\\n| --- | --- | --- |\\n| 1 | 2 | 3 |');
    await new Promise(r => setTimeout(r, 120));
    const block = document.querySelector('#editor .md-block[data-table="1"]');
    const cell = block.querySelector('tbody td');
    const host = block; host.focus();
    const range = document.createRange(); range.selectNodeContents(cell); range.collapse(true);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);

    // 对齐方式
    window.__ed.tableCommand('align_center');
    await new Promise(r => setTimeout(r, 80));
    const alignStyle = block.querySelector('tbody td').getAttribute('style') || '';
    const srcAfterAlign = window.__ed.getContent();

    // 列宽：模拟拖拽结束后的宽度样式并同步
    block.querySelectorAll('tr').forEach(tr => { const c = tr.cells[0]; c.style.width = '180px'; c.style.minWidth = '180px'; });
    window.__ed._syncBlock(block, false);
    const srcWithWidth = window.__ed.getContent();
    const widthComment = /<!-- jiandu-table-widths: 180,0,0 -->/.test(srcWithWidth);
    // 重新解析验证往返
    window.__ed.setContent(srcWithWidth);
    await new Promise(r => setTimeout(r, 120));
    const reparsed = document.querySelector('#editor .md-block[data-table="1"] tbody td');
    const widthBack = reparsed ? reparsed.style.width : '';

    // CSV 粘贴
    const b2 = document.querySelector('#editor .md-block[data-table="1"]');
    const first = b2.querySelector('tbody td');
    b2.focus();
    const r2 = document.createRange(); r2.selectNodeContents(first); r2.collapse(true);
    const s2 = window.getSelection(); s2.removeAllRanges(); s2.addRange(r2);
    const dt = new DataTransfer(); dt.setData('text/plain', 'X,Y\\nZ,W');
    const pe = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
    first.dispatchEvent(pe);
    await new Promise(r => setTimeout(r, 120));
    const rows = Array.from(document.querySelectorAll('#editor .md-block[data-table="1"] tbody tr'))
      .map(tr => Array.from(tr.cells).map(c => c.textContent.trim()));

    return { alignStyle, srcAfterAlign, widthComment, widthBack, rows,
      menus: {
        top: window.__menuDebug.menu.find(m => m.label === '段落').items.find(i => i.label === '表格').submenu.map(x => x.label),
        context: Array.from(document.querySelectorAll('#table-context-menu .menu-item')).map(x => x.dataset.key)
      } };
  })()`).catch((e) => ({ error: String(e && e.stack || e) }));
  console.log('详情: ' + JSON.stringify(r).slice(0, 900));
  if (r.error) check('无运行错误', false, r.error);
  else {
    check('列居中对齐生效', /text-align:\s*center/.test(r.alignStyle) && /:---:/.test(r.srcAfterAlign), JSON.stringify({ s: r.alignStyle, src: r.srcAfterAlign.slice(0, 90) }));
    check('列宽写入源码注释', r.widthComment === true, r.srcAfterAlign.slice(0, 120));
    check('列宽往返保留', r.widthBack === '180px', String(r.widthBack));
    check('CSV 粘贴填充表格', JSON.stringify(r.rows.slice(0, 2)) === JSON.stringify([['X', 'Y', '3'], ['Z', 'W', '']]), JSON.stringify(r.rows));
    check('对齐菜单项齐全', ['左对齐', '居中对齐', '右对齐'].every(x => r.menus.top.indexOf(x) > -1)
      && ['align_left', 'align_center', 'align_right'].every(x => r.menus.context.indexOf(x) > -1), JSON.stringify(r.menus));
  }
  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
