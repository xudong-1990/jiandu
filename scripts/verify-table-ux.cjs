const { app, BrowserWindow } = require('electron');
app.setPath('userData', 'D:/Projects/jiandu/.verify-userdata-tableux');
require('../src/main/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
function check(n, ok, d) {
  if (ok) { pass++; console.log('PASS ' + n); }
  else { fail++; console.log('FAIL ' + n + (d ? ' :: ' + d : '')); }
}

app.whenReady().then(async () => {
  await wait(1400);
  const win = BrowserWindow.getAllWindows()[0];
  const js = (c) => win.webContents.executeJavaScript(c);
  check('窗口就绪', !!win);
  if (!win) { app.exit(1); return; }

  // 1) 表格最后一行回车 -> 跳到表外普通段落
  await js(`window.__ed.setContent('| A | B |\\n| --- | --- |\\n| 1 | 2 |'); true`);
  await wait(150);
  const lastRow = await js(`(function(){
    const b = document.querySelector('#editor .md-block[data-table="1"]');
    const cells = b.querySelectorAll('tbody tr:last-child td');
    window.__ed._tableEnter(b, cells[cells.length-1]);
    return true;
  })()`);
  await wait(200);
  const r1 = await js(`JSON.stringify({
    blocks: Array.from(document.querySelectorAll('#editor .md-block')).map(b=>b.dataset.type),
    src: window.__ed.getContent()
  })`);
  const d1 = JSON.parse(r1);
  check('末行回车在表外新增普通段落', d1.blocks.length === 2 && d1.blocks[1] === 'paragraph_open', JSON.stringify(d1));
  check('末行回车后表格保持单行数据', /\|\s*1\s*\|\s*2\s*\|/.test(d1.src), d1.src);

  // 2) 表格中间行回车 -> 插入新行（不跳表外）
  await js(`window.__ed.setContent('| A | B |\\n| --- | --- |\\n| 1 | 2 |\\n| 3 | 4 |'); true`);
  await wait(150);
  const midRow = await js(`(function(){
    const b = document.querySelector('#editor .md-block[data-table="1"]');
    const firstRowCell = b.querySelector('tbody tr:first-child td');
    window.__ed._tableEnter(b, firstRowCell);
    return b.querySelectorAll('tbody tr').length;
  })()`);
  await wait(150);
  check('中间行回车插入新表格行', midRow === 3, 'rows=' + midRow);

  // 3) 格式化命令后源码往返正常（列宽注释前缀被剥离）
  await js(`window.__ed.setContent('| A | B |\\n| --- | --- |\\n| 1 | 2 |'); true`);
  await wait(150);
  await js(`(function(){
    const b = document.querySelector('#editor .md-block[data-table="1"]');
    b.querySelectorAll('tr').forEach(tr => { const c = tr.cells[0]; c.style.width='180px'; c.style.minWidth='180px'; });
    window.__ed._syncBlock(b, false);
    const cell = b.querySelector('tbody td');
    const r = document.createRange(); r.selectNodeContents(cell); r.collapse(true);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    window.__ed.tableCommand('reformat_table');
    return true;
  })()`);
  await wait(250);
  const r3 = await js(`JSON.stringify({
    tables: document.querySelectorAll('#editor .md-block[data-table="1"]').length,
    src: window.__ed.getContent(),
    hasCommentNode: Array.from(document.querySelector('#editor .md-block[data-table="1"]').childNodes).some(n=>n.nodeType===8)
  })`);
  const d3 = JSON.parse(r3);
  check('格式化后仍是单个表格块', d3.tables === 1, JSON.stringify(d3));
  check('格式化后无残留 HTML 注释节点', d3.hasCommentNode === false, String(d3.hasCommentNode));
  check('格式化后源码为纯表格', /^\| A \| B \|/.test(d3.src) && d3.src.indexOf('<!--') < 0, d3.src.slice(0,100));

  // 4) 编辑单元格 -> 切源码 -> 切预览 -> 表格仍渲染
  await js(`window.__ed.setContent('| A | B |\\n| --- | --- |\\n| 1 | 2 |'); true`);
  await wait(150);
  await js(`(function(){
    const b = document.querySelector('#editor .md-block[data-table="1"]');
    const cell = b.querySelector('tbody td');
    b.focus();
    const r = document.createRange(); r.selectNodeContents(cell); r.collapse(false);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    document.execCommand('insertText', false, 'X');
    return true;
  })()`);
  await wait(250);
  await js(`document.getElementById('btn-mode').click(); true`);
  await wait(120);
  const srcVal = await js(`document.getElementById('source-view').value`);
  check('源码视图包含编辑后的表格', /\| 1X \| 2 \|/.test(srcVal), JSON.stringify(srcVal));
  await js(`document.getElementById('btn-mode').click(); true`);
  await wait(250);
  const back = await js(`JSON.stringify({
    tables: document.querySelectorAll('#editor .md-block[data-table="1"]').length,
    cell: document.querySelector('#editor .md-block[data-table="1"] tbody td') ? document.querySelector('#editor .md-block[data-table="1"] tbody td').textContent : null
  })`);
  const d4 = JSON.parse(back);
  check('源码切回预览表格仍渲染', d4.tables === 1, JSON.stringify(d4));
  check('往返后编辑内容保留', d4.cell === '1X', JSON.stringify(d4));

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
