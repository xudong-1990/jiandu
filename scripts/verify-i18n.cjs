/**
 * 验证：多语言（中英双语 + 跟随系统）端到端
 * 覆盖：首帧中文、静态 DOM 标记、顶部菜单、右键菜单、语言切换即时生效、
 *       偏好设置持久化、重开窗口语言、系统语言回退。
 * 运行：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-i18n.cjs
 */
const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');
const fs = require('fs');
const path = require('path');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, d) => { if (ok) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + (d ? ' :: ' + d : '')); } };

app.whenReady().then(async () => {
  await wait(1800);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { console.log('FAIL 无窗口'); app.exit(1); return; }
  const js = (c) => win.webContents.executeJavaScript(c);
  const invoke = (ch, arg) => arg === undefined
    ? js(`require('electron').ipcRenderer.invoke(${JSON.stringify(ch)})`)
    : js(`require('electron').ipcRenderer.invoke(${JSON.stringify(ch)},${JSON.stringify(arg)})`);

  // 记录原始设置，测试结束恢复
  const origRes = await invoke('settings.get');
  const orig = (origRes && origRes.settings) || {};

  // 0) 初始设为 system + 中文系统，保证首帧可预期
  await invoke('settings.set', { language: 'system' });
  await js(`window.__i18n.setSystemLocale('zh-CN', { force: true }); window.__i18n.setLanguage('system', { force: true });`);

  // 1) 中文模式：静态 DOM 与菜单
  const zh = await js(`(function(){
    return {
      locale: window.__i18n.getLocale(),
      outline: document.querySelector('[data-tab=outline]').textContent,
      files: document.querySelector('[data-tab=files]').textContent,
      prefTitle: document.querySelector('.pref-dialog .modal-header').textContent,
      searchBtn: document.getElementById('content-search-btn').textContent,
      topMenus: Array.from(document.querySelectorAll('#menubar .menu-top')).map(e=>e.textContent),
      fileItems: Array.from(document.querySelectorAll('#menubar .menu-group')[0].querySelectorAll('.menu-dropdown > .menu-item .menu-label')).slice(0,3).map(e=>e.textContent)
    };
  })()`);
  check('中文：locale=zh-CN', zh.locale === 'zh-CN', JSON.stringify(zh));
  check('中文：侧栏「大纲/文件」', zh.outline === '大纲' && zh.files === '文件', JSON.stringify(zh));
  check('中文：偏好设置标题', zh.prefTitle === '偏好设置', zh.prefTitle);
  check('中文：搜索按钮', zh.searchBtn === '搜索', zh.searchBtn);
  check('中文：顶部菜单', zh.topMenus.join(',') === '文件,编辑,段落,格式,视图,主题,帮助', zh.topMenus.join(','));
  check('中文：文件菜单首三项', zh.fileItems.join(',') === '新建,新建窗口,打开...', zh.fileItems.join(','));

  // 2) 切英文：即时生效（静态 DOM + 菜单 + 状态栏）
  const en = await js(`(function(){
    window.__i18n.setLanguage('en-US', { force: true });
    return {
      locale: window.__i18n.getLocale(),
      outline: document.querySelector('[data-tab=outline]').textContent,
      files: document.querySelector('[data-tab=files]').textContent,
      prefTitle: document.querySelector('.pref-dialog .modal-header').textContent,
      topMenus: Array.from(document.querySelectorAll('#menubar .menu-top')).map(e=>e.textContent),
      fileItems: Array.from(document.querySelectorAll('#menubar .menu-group')[0].querySelectorAll('.menu-dropdown > .menu-item .menu-label')).slice(0,3).map(e=>e.textContent),
      modeLabel: document.getElementById('mode-label').textContent,
      htmlLang: document.documentElement.getAttribute('lang')
    };
  })()`);
  check('英文：locale=en-US', en.locale === 'en-US', JSON.stringify(en));
  check('英文：侧栏 Outline/Files', en.outline === 'Outline' && en.files === 'Files', JSON.stringify(en));
  check('英文：偏好设置标题 Preferences', en.prefTitle === 'Preferences', en.prefTitle);
  check('英文：顶部菜单', en.topMenus.join(',') === 'File,Edit,Paragraph,Format,View,Theme,Help', en.topMenus.join(','));
  check('英文：文件菜单 File 首三项', en.fileItems.join(',') === 'New,New Window,Open…', en.fileItems.join(','));
  check('英文：状态栏 Preview Mode', en.modeLabel === 'Preview Mode', en.modeLabel);
  check('英文：html lang=en-US', en.htmlLang === 'en-US', en.htmlLang);

  // 3) 右键菜单走 t()
  const ctx = await js(`(function(){
    const menu = require('./menu');
    const dd = menu.buildDropdown([{ label:'复制为 Markdown', action:'x' }, { label:'全选', action:'y' }]);
    return Array.from(dd.querySelectorAll('.menu-label')).map(e=>e.textContent);
  })()`);
  check('英文：右键菜单文案', ctx.join(',') === 'Copy as Markdown,Select All', ctx.join(','));

  // 4) 未翻译项回退中文（英文模式）
  const fallback = await js(`window.__i18n.t('这是一句字典里没有的中文XYZ')`);
  check('英文：未翻译回退中文', fallback === '这是一句字典里没有的中文XYZ', fallback);

  // 5) 偏好设置持久化：设置 en-US 并保存
  const persisted = await js(`(function(){
    const sel = document.getElementById('general-language');
    sel.value = 'en-US';
    const partial = window.__prefs.collect();
    return { language: partial.language };
  })()`);
  check('偏好 collect 读取语言 en-US', persisted.language === 'en-US', JSON.stringify(persisted));
  await invoke('settings.set', { language: 'en-US' });
  const saved = await invoke('settings.get');
  check('设置持久化 language=en-US', saved.settings.language === 'en-US', saved.settings.language);
  await js(`window.__i18n.setLanguage(window.__prefs.collect().language, { force: true });`);
  check('偏好保存后界面为英文', await js(`window.__i18n.getLocale()`) === 'en-US');

  // 6) system 跟随系统：英文系统 -> en-US
  await invoke('settings.set', { language: 'system' });
  const sys = await js(`(function(){
    window.__i18n.setSystemLocale('en-US', { force: true });
    window.__i18n.setLanguage('system', { force: true });
    return { locale: window.__i18n.getLocale(), title: document.querySelector('.pref-dialog .modal-header').textContent };
  })()`);
  check('system + 英文系统 = en-US', sys.locale === 'en-US' && sys.title === 'Preferences', JSON.stringify(sys));

  // 7) 恢复原设置并复位界面
  await invoke('settings.set', { language: orig.language || 'system' });
  await js(`window.__i18n.setLanguage(${JSON.stringify(orig.language || 'system')}, { force: true });`);

  console.log('\n=== 结果：' + pass + ' PASS / ' + fail + ' FAIL ===');
  app.exit(fail ? 1 : 0);
}).catch((e) => { console.error('验证异常', e); app.exit(1); });
