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

  const before = await js(`(() => ({
    button: !!document.getElementById('btn-spell'),
    editor: document.getElementById('editor').getAttribute('spellcheck'),
    source: document.getElementById('source-view').getAttribute('spellcheck'),
    active: document.getElementById('btn-spell').classList.contains('active')
  }))()`);
  check('状态栏拼写按钮存在', before.button === true, JSON.stringify(before));

  const after = await js(`(async () => {
    document.getElementById('btn-spell').click();
    await new Promise(r => setTimeout(r, 200));
    return {
      editor: document.getElementById('editor').getAttribute('spellcheck'),
      source: document.getElementById('source-view').getAttribute('spellcheck'),
      active: document.getElementById('btn-spell').classList.contains('active'),
      pref: document.getElementById('editor-spell-check').checked,
      menuState: window.__menuDebug.context.getMenuState('spellCheck'),
      saved: (await require('electron').ipcRenderer.invoke('settings.get')).settings.spellCheck
    };
  })()`);
  console.log('切换后: ' + JSON.stringify(after));
  check('拼写检查可开启并持久化', after.editor === 'true' && after.source === 'true'
    && after.active === true && after.pref === true && after.menuState === true && after.saved === true, JSON.stringify(after));

  const off = await js(`(async () => {
    window.__menuDebug.handlers.toggleSpellCheck();
    await new Promise(r => setTimeout(r, 200));
    return { editor: document.getElementById('editor').getAttribute('spellcheck'), active: document.getElementById('btn-spell').classList.contains('active') };
  })()`);
  check('可再次关闭', off.editor === 'false' && off.active === false, JSON.stringify(off));

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
