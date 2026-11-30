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
  const menu = await js(`(() => {
    const items = window.__menuDebug.menu.find(m => m.label === '文件').items;
    const exp = items.find(i => i.label === '导出');
    return { labels: exp.submenu.map(i => i.label) };
  })()`);
  console.log('导出菜单: ' + JSON.stringify(menu));
  check('导出菜单含全部格式', ['HTML 文件...', 'HTML（无样式）...', 'PDF 文件...', 'Word (.docx)...', '图片 (PNG/JPEG)...', 'Markdown 副本...'].every(s => menu.labels.indexOf(s) > -1), JSON.stringify(menu.labels));
  const fn = await js(`(() => ({
    docx: typeof window.__menuDebug.handlers.exportDOCX === 'function',
    image: typeof window.__menuDebug.handlers.exportImage === 'function',
    htmlPlain: typeof window.__menuDebug.handlers.exportHTMLPlain === 'function'
  }))()`);
  check('导出处理函数已绑定', fn.docx && fn.image && fn.htmlPlain, JSON.stringify(fn));
  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
