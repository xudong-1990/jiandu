/**
 * prefs.js — 偏好设置的「常规 / 编辑器 / Markdown / 导出」四页
 *
 * 与 image-settings.js 协作：image-settings 负责弹窗与图像页；本模块提供
 * fill(settings) 与 collect() 供其在打开/保存时调用，统一写入 settings。
 */
'use strict';

const { ipcRenderer } = require('electron');
const { t } = require('./i18n');

const DEFAULTS = {
  language: 'system',            // system / zh-CN / en-US
  fontSize: 14,
  readingSpeed: 300,
  autoSave: true,
  autoSaveInterval: 30,
  saveOnSwitch: true,
  recoverDrafts: true,
  autoCheckUpdate: true,
  onLaunch: 'new',               // new / restore
  defaultTab: 'files',           // outline / files
  defaultLineEnding: 'auto',
  defaultEncoding: 'utf-8',
  theme: 'github',
  themeLight: 'github',
  themeDark: 'dark',
  themeFollowSystem: false,
  userCss: '',
  spellCheck: false,
  typewriterMode: false,
  showStatusbar: true,
  showSourceOnFocus: true,
  emojiAutocomplete: false,
  autoPair: true,
  autoPairMd: true,
  indentSize: 2,
  copyAsSource: false,
  smartPunctuation: false,
  mdCodeLineNumbers: false,
  mdCodeWrap: true,
  mdMathNumbering: false,
  mdInlineMath: true,
  mdSubscript: true,
  mdSuperscript: true,
  mdHighlight: true,
  mdDiagrams: true,
  exportDefaultFormat: 'html',
  exportIncludeStyle: true,
  exportImageFormat: 'png',
  exportPdfMargin: 12
};

function el(id) { return document.getElementById(id); }
function setVal(id, v) { const e = el(id); if (e) e.value = v; }
function setCheck(id, v) { const e = el(id); if (e) e.checked = !!v; }

function fill(settings) {
  const s = Object.assign({}, DEFAULTS, settings || {});
  setVal('general-language', ['system', 'zh-CN', 'en-US'].indexOf(s.language) >= 0 ? s.language : 'system');
  setVal('general-font-size', s.fontSize);
  setVal('general-reading-speed', s.readingSpeed);
  setCheck('general-auto-save', s.autoSave);
  setVal('general-auto-save-interval', s.autoSaveInterval);
  setCheck('general-save-on-switch', s.saveOnSwitch !== false);
  setCheck('general-recover-drafts', s.recoverDrafts);
  setCheck('general-auto-update', s.autoCheckUpdate !== false);
  setVal('general-on-launch', s.onLaunch || 'new');
  setVal('general-default-tab', s.defaultTab || 'files');
  setVal('general-encoding', s.defaultEncoding);
  setVal('general-line-ending', s.defaultLineEnding);
  setCheck('editor-spell-check', s.spellCheck);
  setCheck('editor-typewriter', s.typewriterMode);
  setCheck('editor-statusbar', s.showStatusbar);
  setCheck('editor-show-source-on-focus', s.showSourceOnFocus !== false);
  setCheck('editor-emoji-autocomplete', s.emojiAutocomplete);
  setCheck('editor-auto-pair', s.autoPair);
  setCheck('editor-auto-pair-md', s.autoPairMd !== false);
  setVal('editor-indent-size', s.indentSize || 2);
  setCheck('editor-copy-md-source', s.copyAsSource);
  setCheck('editor-smart-punct', s.smartPunctuation);
  setCheck('md-code-lineno', s.mdCodeLineNumbers);
  setCheck('md-code-wrap', s.mdCodeWrap !== false);
  setCheck('md-math-numbering', s.mdMathNumbering);
  setCheck('md-inline-math', s.mdInlineMath);
  setCheck('md-subscript', s.mdSubscript);
  setCheck('md-superscript', s.mdSuperscript);
  setCheck('md-highlight', s.mdHighlight);
  setCheck('md-diagrams', s.mdDiagrams);
  setVal('export-default-format', s.exportDefaultFormat);
  setCheck('export-include-style', s.exportIncludeStyle);
  setVal('export-image-format', s.exportImageFormat);
  setVal('export-pdf-margin', s.exportPdfMargin);
  setVal('appearance-theme', s.theme);
  setCheck('appearance-follow-system', s.themeFollowSystem);
  setVal('appearance-theme-light', s.themeLight);
  setVal('appearance-theme-dark', s.themeDark);
  const css = el('appearance-user-css'); if (css) css.value = s.userCss || '';
  refreshThemeOptions(s);
}

/** 把已导入主题追加到三个主题下拉框 */
async function refreshThemeOptions(settings) {
  try {
    const res = await ipcRenderer.invoke('theme.list');
    const names = (res && res.ok && res.themes) || [];
    ['appearance-theme', 'appearance-theme-light', 'appearance-theme-dark'].forEach((id) => {
      const sel = el(id);
      if (!sel) return;
      sel.querySelectorAll('option[data-custom]').forEach((o) => o.remove());
      names.forEach((n) => {
        const opt = document.createElement('option');
        opt.value = n; opt.textContent = n; opt.dataset.custom = '1';
        sel.appendChild(opt);
      });
    });
    const s = Object.assign({}, DEFAULTS, settings || {});
    setVal('appearance-theme', s.theme);
    setVal('appearance-theme-light', s.themeLight);
    setVal('appearance-theme-dark', s.themeDark);
    if (typeof window.__refreshThemes === 'function') window.__refreshThemes();
    else if (typeof window.__refreshDynamicMenus === 'function') window.__refreshDynamicMenus();
  } catch (e) { /* Web 端没有主题文件目录时忽略 */ }
}

function num(id, dflt) {
  const e = el(id);
  const n = e ? parseInt(e.value, 10) : NaN;
  return Number.isFinite(n) ? n : dflt;
}
function val(id, dflt) { const e = el(id); return e ? e.value : dflt; }
function chk(id, dflt) { const e = el(id); return e ? !!e.checked : dflt; }

/** 读取四页表单值，返回要写入 settings 的部分 */
function collect() {
  return {
    language: ['system', 'zh-CN', 'en-US'].indexOf(val('general-language', 'system')) >= 0 ? val('general-language', 'system') : 'system',
    fontSize: Math.max(12, Math.min(28, num('general-font-size', 14))),
    readingSpeed: Math.max(50, Math.min(2000, num('general-reading-speed', 300))),
    autoSave: chk('general-auto-save', true),
    autoSaveInterval: Math.max(5, Math.min(600, num('general-auto-save-interval', 30))),
    saveOnSwitch: chk('general-save-on-switch', true),
    recoverDrafts: chk('general-recover-drafts', true),
    autoCheckUpdate: chk('general-auto-update', true),
    onLaunch: ['new', 'restore'].indexOf(val('general-on-launch', 'new')) >= 0 ? val('general-on-launch', 'new') : 'new',
    defaultTab: ['outline', 'files'].indexOf(val('general-default-tab', 'files')) >= 0 ? val('general-default-tab', 'files') : 'files',
    defaultEncoding: ['utf-8', 'utf-8-bom', 'gb18030', 'utf-16le', 'utf-16be', 'big5'].indexOf(val('general-encoding', 'utf-8')) >= 0 ? val('general-encoding', 'utf-8') : 'utf-8',
    defaultLineEnding: ['auto', 'lf', 'crlf'].indexOf(val('general-line-ending', 'auto')) >= 0 ? val('general-line-ending', 'auto') : 'auto',
    spellCheck: chk('editor-spell-check', false),
    typewriterMode: chk('editor-typewriter', false),
    showStatusbar: chk('editor-statusbar', true),
    showSourceOnFocus: chk('editor-show-source-on-focus', true),
    emojiAutocomplete: chk('editor-emoji-autocomplete', false),
    autoPair: chk('editor-auto-pair', true),
    autoPairMd: chk('editor-auto-pair-md', true),
    indentSize: Math.max(1, Math.min(8, num('editor-indent-size', 2))),
    copyAsSource: chk('editor-copy-md-source', false),
    smartPunctuation: chk('editor-smart-punct', false),
    mdCodeLineNumbers: chk('md-code-lineno', false),
    mdCodeWrap: chk('md-code-wrap', true),
    mdMathNumbering: chk('md-math-numbering', false),
    mdInlineMath: chk('md-inline-math', true),
    mdSubscript: chk('md-subscript', true),
    mdSuperscript: chk('md-superscript', true),
    mdHighlight: chk('md-highlight', true),
    mdDiagrams: chk('md-diagrams', true),
    exportDefaultFormat: ['html', 'pdf', 'md'].indexOf(val('export-default-format', 'html')) >= 0 ? val('export-default-format', 'html') : 'html',
    exportIncludeStyle: chk('export-include-style', true),
    exportImageFormat: ['png', 'jpeg'].indexOf(val('export-image-format', 'png')) >= 0 ? val('export-image-format', 'png') : 'png',
    exportPdfMargin: Math.max(0, Math.min(50, num('export-pdf-margin', 12))),
    theme: val('appearance-theme', 'github'),
    themeLight: val('appearance-theme-light', 'github'),
    themeDark: val('appearance-theme-dark', 'dark'),
    themeFollowSystem: chk('appearance-follow-system', false),
    userCss: (el('appearance-user-css') || {}).value || ''
  };
}

function initPrefs(hooks) {
  const importBtn = el('appearance-import-theme');
  if (importBtn && !importBtn._bound) {
    importBtn._bound = true;
    importBtn.addEventListener('click', async () => {
      const res = await ipcRenderer.invoke('theme.import');
      const status = el('appearance-theme-status');
      if (res && res.canceled) return;
      if (res && res.ok) {
        await refreshThemeOptions();
        if (status) status.textContent = t('已导入：') + res.name;
      } else if (status) status.textContent = t('导入失败：') + ((res && res.error) || t('未知错误'));
    });
  }
  const deleteBtn = el('appearance-delete-theme');
  if (deleteBtn && !deleteBtn._bound) {
    deleteBtn._bound = true;
    deleteBtn.addEventListener('click', async () => {
      const name = val('appearance-theme', '');
      const status = el('appearance-theme-status');
      if (!name || ['github', 'dark', 'light'].indexOf(name) >= 0) {
        if (status) status.textContent = t('内置主题不能删除');
        return;
      }
      const res = await ipcRenderer.invoke('theme.delete', name);
      if (res && res.ok) {
        await refreshThemeOptions();
        if (status) status.textContent = t('已删除：') + name;
      } else if (status) status.textContent = t('删除失败：') + ((res && res.error) || t('未知错误'));
    });
  }
  // 由 app.js 注入：设置变化后应用到界面/功能
  return {
    fill,
    collect,
    refreshThemeOptions,
    defaults: Object.assign({}, DEFAULTS),
    apply: (settings) => { if (hooks && typeof hooks.onApply === 'function') hooks.onApply(settings); }
  };
}

module.exports = { initPrefs, fill, collect, DEFAULTS };
