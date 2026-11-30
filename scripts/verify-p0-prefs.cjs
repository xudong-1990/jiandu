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

  // 打开偏好设置，遍历 5 个分类
  const nav = await js(`(() => {
    document.querySelector('[data-action="preferences"]') || null;
    window.__imageSettings.openPreferences();
    const modal = document.getElementById('preferences-modal');
    const navs = Array.from(modal.querySelectorAll('[data-pref-nav]')).map(b => b.dataset.prefNav);
    return { open: !modal.hidden, navs };
  })()`);
  console.log('导航: ' + JSON.stringify(nav));
  check('偏好设置可打开', nav.open === true);
  check('包含 5 个分类', ['general', 'editor', 'markdown', 'image', 'export'].every(k => nav.navs.indexOf(k) > -1), JSON.stringify(nav.navs));

  // 每个分类都有真实控件，不再有「暂未实现」
  const panels = await js(`(() => {
    const modal = document.getElementById('preferences-modal');
    const out = {};
    modal.querySelectorAll('[data-pref-panel]').forEach(p => {
      out[p.dataset.prefPanel] = p.querySelectorAll('input,select').length;
    });
    return { counts: out, notice: document.getElementById('pref-nav-notice').textContent };
  })()`);
  console.log('面板控件: ' + JSON.stringify(panels));
  check('常规页有控件', panels.counts.general >= 6, JSON.stringify(panels.counts));
  check('编辑器页有控件', panels.counts.editor >= 4, JSON.stringify(panels.counts));
  check('Markdown 页有控件', panels.counts.markdown >= 5, JSON.stringify(panels.counts));
  check('导出页有控件', panels.counts.export >= 4, JSON.stringify(panels.counts));
  check('无「暂未实现」提示', !/暂未实现/.test(panels.notice), panels.notice);

  // 切换分类并填写保存
  const saved = await js(`(async () => {
    const modal = document.getElementById('preferences-modal');
    modal.querySelector('[data-pref-nav="general"]').click();
    document.getElementById('general-font-size').value = '16';
    document.getElementById('general-reading-speed').value = '400';
    document.getElementById('general-auto-save').checked = false;
    document.getElementById('general-auto-save-interval').value = '10';
    document.getElementById('general-line-ending').value = 'lf';
    modal.querySelector('[data-pref-nav="editor"]').click();
    document.getElementById('editor-spell-check').checked = true;
    document.getElementById('editor-smart-punct').checked = true;
    modal.querySelector('.modal-btn.primary').click();
    await new Promise(r => setTimeout(r, 200));
    const res = await require('electron').ipcRenderer.invoke('settings.get');
    return { settings: res.settings, modalHidden: modal.hidden };
  })()`);
  console.log('保存后设置: ' + JSON.stringify({ fontSize: saved.settings.fontSize, readingSpeed: saved.settings.readingSpeed, autoSave: saved.settings.autoSave, lineEnding: saved.settings.defaultLineEnding, spell: saved.settings.spellCheck, smart: saved.settings.smartPunctuation }));
  check('字号已保存', saved.settings.fontSize === 16, JSON.stringify(saved.settings.fontSize));
  check('阅读速度已保存', saved.settings.readingSpeed === 400, JSON.stringify(saved.settings.readingSpeed));
  check('自动保存开关已保存', saved.settings.autoSave === false, JSON.stringify(saved.settings.autoSave));
  check('行尾设置已保存', saved.settings.defaultLineEnding === 'lf', JSON.stringify(saved.settings.defaultLineEnding));
  check('拼写与智能标点已保存', saved.settings.spellCheck === true && saved.settings.smartPunctuation === true);
  check('保存后弹窗关闭', saved.modalHidden === true);

  // 应用效果
  const applied = await js(`(() => ({
    fontSize: getComputedStyle(document.getElementById('editor')).fontSize,
    spell: document.getElementById('editor').getAttribute('spellcheck'),
    autoSaveEnabled: window.__autoSave.enabled
  }))()`);
  console.log('应用效果: ' + JSON.stringify(applied));
  check('字号应用到编辑区', applied.fontSize === '16px', JSON.stringify(applied));
  check('拼写检查应用', applied.spell === 'true', JSON.stringify(applied));
  check('自动保存配置应用', applied.autoSaveEnabled === false, JSON.stringify(applied));

  // 恢复默认设置，避免影响后续验证
  await js(`(async () => {
    const r = await require('electron').ipcRenderer.invoke('settings.set', { fontSize: 14, readingSpeed: 300, autoSave: true, autoSaveInterval: 30, defaultLineEnding: 'auto', spellCheck: false, smartPunctuation: false, showStatusbar: true });
    if (window.__prefs && window.__prefs.apply) window.__prefs.apply(r.settings);
  })()`);

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
