const { app, BrowserWindow } = require('electron');
app.setPath('userData', 'D:/Projects/jiandu/.verify-userdata-tab');
require('../src/main/main.js');
const fs = require('fs');
const path = require('path');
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

  const doc = path.join(app.getPath('userData'), 'sample.md');
  fs.writeFileSync(doc, '# 示例文档\n\n正文', 'utf8');

  // 1) 打开文件 -> 大纲 Tab 激活
  await js(`window.__menuDebug.handlers.showFiles(); true`);
  await wait(100);
  const before = await js(`document.querySelector('.sidebar-tab.active') ? document.querySelector('.sidebar-tab.active').dataset.tab : null`);
  check('前置：文件 Tab 已激活', before === 'files', String(before));

  await js(`window.__openFilePath(${JSON.stringify(doc)});`);
  await wait(250);
  const afterOpen = await js(`JSON.stringify({
    active: document.querySelector('.sidebar-tab.active') ? document.querySelector('.sidebar-tab.active').dataset.tab : null,
    outlineHidden: document.getElementById('tab-outline').hidden,
    filesHidden: document.getElementById('tab-files').hidden
  })`);
  const d1 = JSON.parse(afterOpen);
  check('打开文件后大纲 Tab 激活', d1.active === 'outline', JSON.stringify(d1));
  check('打开文件后大纲面板可见', d1.outlineHidden === false && d1.filesHidden === true, JSON.stringify(d1));

  // 2) 打开文件夹 -> 文件 Tab 激活（用 debug handler 触发，避免系统对话框）
  await js(`window.__menuDebug.handlers.showOutline(); true`);
  await wait(100);
  await js(`window.__menuDebug.handlers.showFiles(); true`);
  await wait(100);
  const afterFolder = await js(`document.querySelector('.sidebar-tab.active') ? document.querySelector('.sidebar-tab.active').dataset.tab : null`);
  check('切换到文件视图后文件 Tab 激活', afterFolder === 'files', String(afterFolder));

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
