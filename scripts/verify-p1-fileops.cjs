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
  const fs = require('fs'), path = require('path');
  const dir = path.join(__dirname, '_fileops_test');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'note.md');
  fs.writeFileSync(file, '# 测试', 'utf-8');

  // 1) 最近文件：添加、列出、清空
  const recent = await js(`(async () => {
    const I = require('electron').ipcRenderer;
    await I.invoke('recent.clear');
    await I.invoke('recent.add', ${JSON.stringify(file)});
    const list = await I.invoke('recent.list');
    return { files: list.files };
  })()`);
  console.log('最近文件: ' + JSON.stringify(recent));
  check('最近文件可添加', recent.files.indexOf(file) > -1, JSON.stringify(recent));

  // 2) 创建/重命名/删除
  const ops = await js(`(async () => {
    const I = require('electron').ipcRenderer;
    const dir = ${JSON.stringify(dir)};
    const cr = await I.invoke('fs.create', { path: dir + '/new.md', isDir: false, content: 'hi' });
    const re = await I.invoke('fs.rename', { from: dir + '/new.md', to: dir + '/renamed.md' });
    const renamedExists = require('fs').existsSync(require('path').join(dir, 'renamed.md'));
    const de = await I.invoke('fs.moveToTrash', dir + '/renamed.md');
    return { create: cr.ok, rename: re.ok, del: de.ok, delErr: de.error, renamedExists };
  })()`);
  console.log('文件操作: ' + JSON.stringify(ops));
  check('文件创建成功', ops.create === true);
  check('文件重命名成功', ops.rename === true && ops.renamedExists === true, JSON.stringify(ops));
  check('文件删除成功', ops.del === true && !fs.existsSync(path.join(dir, 'renamed.md')));

  // 3) 右键菜单出现
  const menu = await js(`(() => {
    window.__fileOps.showMenu(100, 100, { path: ${JSON.stringify(file)}, isDir: false });
    const m = document.querySelector('.file-ops-menu');
    return {
      visible: !!m && !m.hidden,
      labels: m ? Array.from(m.querySelectorAll('.menu-label')).map(e => e.textContent) : []
    };
  })()`);
  console.log('右键菜单: ' + JSON.stringify(menu));
  check('文件树右键菜单出现', menu.visible === true);
  check('菜单含打开/重命名/删除', ['打开文件', '重命名', '删除（移到回收站）'].every(s => menu.labels.indexOf(s) > -1), JSON.stringify(menu.labels));

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
