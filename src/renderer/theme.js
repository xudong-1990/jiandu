/**
 * theme.js — 主题系统（P2-1）
 *
 * 内置 github / whitey / newsprint / pixyll / night / dark / light；
 * 用户主题为 userData/jiandu/themes/*.css。
 * 支持明暗独立主题、跟随系统、用户 CSS 片段注入。
 */

const BUILTIN = ['github', 'whitey', 'newsprint', 'pixyll', 'night', 'dark', 'light'];
const { ipcRenderer } = require('electron');
let _settings = {};
let _customStyle = null;
let _userStyle = null;
let _media = null;
let _onChange = null;
let _customThemes = [];

function ensureStyles() {
  if (!_customStyle) {
    _customStyle = document.createElement('style');
    _customStyle.id = 'custom-theme-css';
    document.head.appendChild(_customStyle);
  }
  if (!_userStyle) {
    _userStyle = document.createElement('style');
    _userStyle.id = 'user-css';
    document.head.appendChild(_userStyle);
  }
}

function effectiveName() {
  if (_settings.themeFollowSystem) {
    const dark = !!(_media && _media.matches);
    return (dark ? (_settings.themeDark || 'dark') : (_settings.themeLight || 'github'));
  }
  return _settings.theme || 'github';
}

function isBuiltin(name) {
  return BUILTIN.indexOf(name) >= 0;
}

/** 应用主题：body[data-theme] 驱动内置样式，自定义主题注入 CSS 文件 */
function apply() {
  ensureStyles();
  const name = effectiveName();
  document.body.dataset.theme = name;
  _userStyle.textContent = _settings.userCss || '';
  if (isBuiltin(name)) {
    _customStyle.textContent = '';
  } else {
    ipcRenderer.invoke('theme.get', name).then((res) => {
      if (document.body.dataset.theme !== name) return; // 期间又切换了主题
      _customStyle.textContent = (res && res.ok && res.css) || '';
    }).catch(() => { _customStyle.textContent = ''; });
  }
  if (typeof _onChange === 'function') _onChange(name);
  return name;
}

/** 供「主题」菜单动态列出已导入主题 */
function getThemeItems() {
  return _customThemes.map((name) => ({
    label: name,
    action: 'theme:' + name,
    stateKey: 'theme:' + name
  }));
}

async function refreshThemes() {
  try {
    const res = await ipcRenderer.invoke('theme.list');
    if (res && res.ok) _customThemes = res.themes || [];
    else _customThemes = [];
  } catch (e) { _customThemes = []; }
  if (typeof window.__refreshDynamicMenus === 'function') window.__refreshDynamicMenus();
}

function initThemes(settings, onChange) {
  _settings = Object.assign({}, settings || {});
  _onChange = onChange || null;
  if (window.matchMedia) {
    _media = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => apply();
    if (_media.addEventListener) _media.addEventListener('change', handler);
    else if (_media.addListener) _media.addListener(handler);
  }
  refreshThemes();
  apply();
}

function updateSettings(partial) {
  _settings = Object.assign({}, _settings, partial || {});
  apply();
}

function listThemes() { return _customThemes.slice(); }

module.exports = {
  BUILTIN, initThemes, apply, updateSettings, effectiveName, isBuiltin,
  getThemeItems, refreshThemes, listThemes
};
