/**
 * verify-i18n-no-chinese.cjs
 * 端到端：英文模式下扫描真实 UI DOM，列出所有残留中文。
 * 覆盖顶部菜单（含子菜单）、偏好设置弹窗、侧栏、状态栏、静态 i18n 属性。
 * 不扫描编辑器正文（用户文档内容不属于界面文案）。
 *
 * 运行：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-i18n-no-chinese.cjs
 */
const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  await wait(1800);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { console.log('FAIL 无窗口'); app.exit(1); return; }
  const js = (c) => win.webContents.executeJavaScript(c);
  const invoke = (ch, arg) => arg === undefined
    ? js(`require('electron').ipcRenderer.invoke(${JSON.stringify(ch)})`)
    : js(`require('electron').ipcRenderer.invoke(${JSON.stringify(ch)},${JSON.stringify(arg)})`);

  // 记录并恢复原设置
  const origRes = await invoke('settings.get');
  const orig = (origRes && origRes.settings) || {};
  await invoke('settings.set', { language: 'en-US' });
  await js(`window.__i18n.setLanguage('en-US', { force: true });`);
  await wait(300);

  const result = await js(`(function(){
    const CJK = /[\\u4e00-\\u9fff]/;
    const bad = [];
    const add = (where, text) => {
      const t = String(text == null ? '' : text).trim();
      if (t && CJK.test(t)) bad.push({ where, text: t.slice(0, 90) });
    };

    // 1) 顶部菜单：所有顶层与下拉/子菜单项（含隐藏节点，避免漏检）
    document.querySelectorAll('#menubar .menu-top, #menubar .menu-label').forEach((el) => {
      add('menu', el.textContent);
      if (el.title) add('menu[title]', el.title);
    });

    // 2) 偏好设置弹窗：所有元素的直接文本节点 + 常用属性
    const pref = document.querySelector('.pref-dialog');
    if (pref) {
      pref.querySelectorAll('*').forEach((el) => {
        for (const n of el.childNodes) {
          if (n.nodeType === 3) add('pref:text', n.textContent);
        }
        ['title', 'placeholder', 'aria-label'].forEach((a) => {
          if (el.getAttribute(a)) add('pref[' + a + ']', el.getAttribute(a));
        });
        if (el.tagName === 'OPTION') add('pref:option', el.textContent);
      });
    }

    // 3) 侧栏 / 状态栏 / 其它静态 UI 容器。
    //    侧栏只查界面元素：大纲列表来自用户文档、文件树节点是用户文件名，均不属于界面文案。
    ['#statusbar', '#focus-exit', '#sidebar .sidebar-tab', '#sidebar .tree-empty',
     '#sidebar .tree-section-title', '#sidebar .quick-open', '#sidebar .content-search'].forEach((sel) => {
      document.querySelectorAll(sel + ', ' + sel + ' *').forEach((el) => {
        for (const n of el.childNodes) {
          if (n.nodeType === 3) add(sel, n.textContent);
        }
        ['title', 'placeholder', 'aria-label'].forEach((a) => {
          if (el.getAttribute(a)) add(sel + '[' + a + ']', el.getAttribute(a));
        });
      });
    });

    // 4) data-i18n 标记元素：只看直接文本节点（容器 textContent 会含子元素，造成误报）
    document.querySelectorAll('[data-i18n],[data-i18n-title],[data-i18n-placeholder],[data-i18n-aria]').forEach((el) => {
      for (const n of el.childNodes) {
        if (n.nodeType === 3) add('i18n:text', n.textContent);
      }
      ['title', 'placeholder', 'aria-label'].forEach((a) => {
        if (el.getAttribute(a)) add('i18n:' + a, el.getAttribute(a));
      });
    });

    return { locale: window.__i18n.getLocale(), bad };
  })()`);

  // 针对用户反馈的两处做精确断言
  const spot = await js(`(function(){
    const labels = Array.from(document.querySelectorAll('#menubar .menu-label')).map((e) => e.textContent.trim());
    return { labels, bom: labels.indexOf('UTF-8 (with BOM)') >= 0, image: labels.indexOf('Image') >= 0 };
  })()`);
  console.log(`locale=${result.locale}`);
  console.log(`残留中文条目数: ${result.bad.length}`);
  const seen = new Set();
  for (const item of result.bad) {
    const k = item.where + '|' + item.text;
    if (seen.has(k)) continue;
    seen.add(k);
    console.log(`  [${item.where}] ${item.text}`);
  }
  const okBom = spot.bom && spot.labels.indexOf('UTF-8 (含 BOM)') < 0;
  const okImage = spot.image && spot.labels.indexOf('图片') < 0;
  console.log(`${okBom ? 'PASS' : 'FAIL'} 编码子菜单 UTF-8 (with BOM)`);
  console.log(`${okImage ? 'PASS' : 'FAIL'} 格式菜单 Image`);

  await invoke('settings.set', { language: orig.language === undefined ? 'system' : orig.language });
  app.exit(result.bad.length === 0 && okBom && okImage ? 0 : 1);
}).catch((e) => { console.error(e); app.exit(2); });
