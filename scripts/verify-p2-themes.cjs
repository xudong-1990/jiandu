const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');
const fs = require('fs');
const path = require('path');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(n, ok, d) { if (ok) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + (d ? ' :: ' + d : '')); } }

app.whenReady().then(async () => {
  await wait(1200);
  const win = BrowserWindow.getAllWindows()[0];
  const js = (c) => win.webContents.executeJavaScript(c);
  check('窗口就绪', !!win);

  // 1) 主题目录/列表
  const themesDir = path.join(app.getPath('userData'), 'jiandu', 'themes');
  fs.mkdirSync(themesDir, { recursive: true });
  const css = '#editor { background: rgb(1, 2, 3); }';
  fs.writeFileSync(path.join(themesDir, 'verify-theme.css'), css, 'utf-8');
  const list = await js(`(async () => await require('electron').ipcRenderer.invoke('theme.list'))()`);
  console.log('主题列表: ' + JSON.stringify(list));
  check('列出自定义主题', list.ok && list.themes.indexOf('verify-theme') > -1 && list.builtin.length === 7 && ['whitey', 'newsprint', 'pixyll', 'night'].every((n) => list.builtin.indexOf(n) > -1), JSON.stringify(list));

  // 2) 切换到自定义主题：CSS 注入 + body data-theme
  await js(`(async () => { window.__refreshThemes(); await new Promise(r => setTimeout(r, 200)); })()`);
  const custom = await js(`(async () => {
    window.__menuDebug.handlers.applyTheme('verify-theme');
    await new Promise(r => setTimeout(r, 250));
    return {
      theme: document.body.dataset.theme,
      css: document.getElementById('custom-theme-css').textContent,
      checked: document.querySelector('.menu-item[data-state-key="theme:verify-theme"]') !== null
    };
  })()`);
  console.log('自定义主题: ' + JSON.stringify(custom).slice(0, 200));
  check('自定义主题生效', custom.theme === 'verify-theme' && /rgb\(1, 2, 3\)/.test(custom.css) && custom.checked, JSON.stringify(custom).slice(0, 200));

  // 3) 跟随系统明暗：当前为非 dark 系统时选中 themeLight
  const follow = await js(`(async () => {
        window.__menuDebug.handlers.themeFollowSystem();
    await new Promise(r => setTimeout(r, 200));
    const result = {
      effective: (() => {
        const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        return dark ? window.__themeSettings().themeDark : window.__themeSettings().themeLight;
      })(),
      body: document.body.dataset.theme
    };
    window.__menuDebug.handlers.themeFollowSystem(); // 关闭
    await new Promise(r => setTimeout(r, 100));
    return result;
  })()`).catch((e) => ({ error: String(e) }));
  console.log('跟随系统: ' + JSON.stringify(follow));
  check('跟随系统使用明暗独立主题', follow && follow.effective && follow.body === follow.effective, JSON.stringify(follow));

  // 4) 用户 CSS 片段注入
  const userCss = await js(`(async () => {
    const s = Object.assign({}, window.__themeSettings(), { userCss: '#editor { letter-spacing: 2px; }' });
    window.__prefs.apply(Object.assign({}, s));
    await new Promise(r => setTimeout(r, 100));
    return document.getElementById('user-css').textContent;
  })()`);
  check('CSS 片段注入', /letter-spacing: 2px/.test(userCss || ''), String(userCss).slice(0, 120));

  // 5) 偏好面板与主题菜单项
  const ui = await js(`(() => ({
    nav: !!document.querySelector('[data-pref-nav="appearance"]'),
    panel: !!document.querySelector('[data-pref-panel="appearance"]'),
    themeMenu: window.__menuDebug.menu.find(m => m.label === '主题').items.map(i => i.label),
    dynamic: document.querySelectorAll('.submenu[data-dynamic="themes"] .menu-item').length, customCount: window.__menuDebug.context.getThemeItems().length
  }))()`);
  console.log('界面: ' + JSON.stringify(ui));
  check('外观面板与主题菜单存在', ui.nav && ui.panel && ui.themeMenu.indexOf('管理主题...') > -1 && ui.customCount >= 1 && ui.dynamic >= 1, JSON.stringify(ui));

  // 6) Typora 风格内置主题：配色变量、排版与界面选项
  const builtins = await js(`(async () => {
    const cases = [
      { name: 'github', bg: 'rgb(255, 255, 255)', align: 'left' },
      { name: 'whitey', bg: 'rgb(254, 254, 254)', align: 'center' },
      { name: 'newsprint', bg: 'rgb(243, 242, 238)', align: 'left' },
      { name: 'pixyll', bg: 'rgb(255, 255, 255)', align: 'left' },
      { name: 'night', bg: 'rgb(54, 59, 64)', align: 'left' },
      { name: 'dark', bg: 'rgb(30, 30, 30)', align: 'left' }
    ];
    window.__ed.setContent('# 标题\\n\\n正文 $x^2$。');
    const out = [];
    for (const c of cases) {
      window.__menuDebug.handlers.applyTheme(c.name);
      await new Promise(r => setTimeout(r, 120));
      const h1 = document.querySelector('#editor h1');
      out.push({
        name: c.name,
        body: document.body.dataset.theme,
        bg: getComputedStyle(document.querySelector('#content')).backgroundColor,
        accent: getComputedStyle(document.body).getPropertyValue('--accent').trim(),
        align: h1 ? getComputedStyle(h1).textAlign : '',
        marker: getComputedStyle(document.body).getPropertyValue('--marker-fg').trim()
      });
    }
    window.__menuDebug.handlers.applyTheme('github');
    return out;
  })()`);
  const expectedBg = { github: 'rgb(255, 255, 255)', whitey: 'rgb(254, 254, 254)', newsprint: 'rgb(243, 242, 238)', pixyll: 'rgb(255, 255, 255)', night: 'rgb(54, 59, 64)', dark: 'rgb(30, 30, 30)' };
  const themeOk = builtins.length === 6 && builtins.every((x) =>
    x.body === x.name && x.bg === expectedBg[x.name] && x.accent && x.marker && x.align);
  check('内置主题切换生效', themeOk && builtins.find((x) => x.name === 'whitey').align === 'center', JSON.stringify(builtins).slice(0, 500));
  const options = await js(`(() => ({
    current: Array.from(document.querySelectorAll('#appearance-theme option')).map(o => o.value),
    light: Array.from(document.querySelectorAll('#appearance-theme-light option')).map(o => o.value),
    dark: Array.from(document.querySelectorAll('#appearance-theme-dark option')).map(o => o.value),
    menu: window.__menuDebug.menu.find(m => m.label === '主题').items.map(i => i.label)
  }))()`);
  check('偏好页与菜单列出新主题', ['whitey','newsprint','pixyll','night','dark'].every((n) => options.current.indexOf(n) > -1)
    && ['whitey','newsprint','pixyll'].every((n) => options.light.indexOf(n) > -1)
    && options.dark.indexOf('night') > -1 && options.menu.indexOf('夜间 Night') > -1, JSON.stringify(options).slice(0, 300));

  // 7) 删除主题
  const del = await js(`(async () => await require('electron').ipcRenderer.invoke('theme.delete', 'verify-theme'))()`);
  check('删除自定义主题', del.ok === true && !fs.existsSync(path.join(themesDir, 'verify-theme.css')), JSON.stringify(del));

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
