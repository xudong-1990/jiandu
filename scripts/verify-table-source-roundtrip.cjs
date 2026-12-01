/**
 * 验证 Markdown 文档「预览 → 源码 → 预览」往返不破坏表格与原文写法。
 *
 * 覆盖：
 *   1) 多表格、段落紧接列表、hr、行内标记、代码块的文档往返后源码逐字一致
 *   2) 表格数量与渲染保持
 *   3) 编辑表格单元格后切源码，修改写入 Markdown 且表格语法仍在
 *
 * 运行：
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-table-source-roundtrip.cjs
 */
const { app, BrowserWindow } = require('electron');
const USER_DATA = 'D:/Projects/jiandu/.verify-userdata-roundtrip';
app.setPath('userData', USER_DATA);

const fs = require('fs');
const path = require('path');
fs.rmSync(USER_DATA, { recursive: true, force: true });

const DOC = [
  '# 起始段落',
  '紧接列表不空行',
  '- 第一项 `code`',
  '- 第二项 **加粗**',
  '',
  '> 引用段落',
  '',
  '---',
  '',
  '| 表 | 字段 | 说明 |',
  '|---|---|---|',
  '| `user` | `phone` | 手机号 |',
  '',
  '```sql',
  'SELECT 1;',
  '```',
  '',
  '| 优先级 | 范围 |',
  '|---|---|',
  '| P0 | 手机号 |',
  '| P1 | 金额 |'
].join('\n') + '\n';

const docPath = path.join(USER_DATA, 'roundtrip.md');
fs.mkdirSync(USER_DATA, { recursive: true });
fs.writeFileSync(docPath, DOC, 'utf-8');

require('../src/main/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

app.whenReady().then(async () => {
  await wait(1400);
  const win = BrowserWindow.getAllWindows()[0];
  check('窗口就绪', !!win);
  if (!win) { app.exit(1); return; }
  const js = (c) => win.webContents.executeJavaScript(c);

  await js(`window.__openFilePath(${JSON.stringify(docPath)})`);
  await wait(900);
  const initial = await js(`window.__ed.source`);
  const initialTables = await js(`document.querySelectorAll('#editor table').length`);
  check('打开后源码与原文一致', initial === DOC, 'len=' + initial.length);
  check('打开后两张表均渲染', initialTables === 2, 'tables=' + initialTables);

  await js(`document.getElementById('btn-mode').click(); true`);
  await wait(250);
  const sourceValue = await js(`document.getElementById('source-view').value`);
  check('切到源码后内容逐字不变', sourceValue === DOC, 'len=' + sourceValue.length);
  check('源码视图保留表格标记', (sourceValue.match(/^\|/gm) || []).length >= 7, 'rows=' + (sourceValue.match(/^\|/gm) || []).length);

  await js(`document.getElementById('btn-mode').click(); true`);
  await wait(450);
  const back = await js(`({ source: window.__ed.source, tables: document.querySelectorAll('#editor table').length })`);
  check('切回预览源码不变', back.source === DOC, 'len=' + back.source.length);
  check('切回预览两张表仍渲染', back.tables === 2, 'tables=' + back.tables);

  await js(`(() => {
    const cell = document.querySelector('#editor table td');
    cell.focus();
    cell.textContent = '已修改';
    cell.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await wait(350);
  await js(`document.getElementById('btn-mode').click(); true`);
  await wait(250);
  const edited = await js(`document.getElementById('source-view').value`);
  check('表格编辑写入源码', /已修改/.test(edited), edited.slice(0, 300));
  check('编辑后表格语法保留', /^\| 表 \| 字段/m.test(edited) && /^\|---/m.test(edited));

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
