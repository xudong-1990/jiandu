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

  // 禁用自动恢复弹窗避免干扰（confirm 在自动化里返回 true）
  const api = await js(`(() => ({ hasAutoSave: !!window.__autoSave }))()`);
  check('自动保存模块已初始化', api.hasAutoSave === true);

  // 保存草稿
  const saved = await js(`(async () => {
    window.__ed.setContent('# 草稿测试\\n\\n这是自动保存的内容。');
    window.__setCurrentFile('D:/_jiandu_test_draft.md');
    const r = await window.__autoSave.saveNow(true);
    return r;
  })()`);
  check('草稿写入成功', saved === true, JSON.stringify(saved));

  const loaded = await js(`(async () => {
    const r = await require('electron').ipcRenderer.invoke('draft.load', 'D:/_jiandu_test_draft.md');
    return r;
  })()`);
  console.log('草稿读取: ' + JSON.stringify({ ok: loaded.ok, content: loaded.draft && loaded.draft.content }));
  check('草稿内容正确', loaded.ok === true && /草稿测试/.test(loaded.draft.content), JSON.stringify(loaded));

  // 清除草稿
  const cleared = await js(`(async () => {
    await window.__autoSave.clearDraft();
    const r = await require('electron').ipcRenderer.invoke('draft.load', 'D:/_jiandu_test_draft.md');
    return r;
  })()`);
  check('草稿清除成功', cleared.notFound === true, JSON.stringify(cleared));

  // 启用配置
  const configured = await js(`(() => {
    window.__autoSave.configure(true, 5);
    return { enabled: window.__autoSave.enabled };
  })()`);
  check('自动保存可配置', configured.enabled === true, JSON.stringify(configured));

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
