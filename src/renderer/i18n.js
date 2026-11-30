/**
 * i18n.js — 简牍多语言（中文 / 英文 + 跟随系统）
 *
 * 设计要点（参照 Typora 的 Language / System Language）：
 *  - 语言选项：system / zh-CN / en-US，存于 settings.language。
 *  - 中文原文即字典 key；中文模式原样返回，英文模式查 EN，未翻译回退中文。
 *  - 系统语言：Electron 用 navigator.language（渲染进程已能拿到），Web 同理；
 *    zh 开头归 zh-CN，其余归 en-US。
 *  - 静态 DOM 用 data-i18n / data-i18n-title / data-i18n-placeholder / data-i18n-html
 *    标记，值为中文原文；切换语言时统一重绘。
 *  - 通过 subscribe 通知各模块重绘动态文本（菜单、右键菜单、状态栏等）。
 */
'use strict';

const { EN, lookup } = require('./i18n-dict');

let currentLang = 'zh-CN';       // 实际生效语言：zh-CN / en-US
let languageSetting = 'system';  // 用户设置：system / zh-CN / en-US
let systemLang = 'zh-CN';
let changed = false;             // 上次 t() 是否发生了翻译（用于验证/调试）
const listeners = [];

function normalizeLocale(raw) {
  const s = String(raw || '').toLowerCase().replace(/_/g, '-');
  if (s.indexOf('zh') === 0) return 'zh-CN';
  return 'en-US';
}

/** 优先使用主进程传入的系统语言，其次 navigator.language */
function detectSystemLang() {
  let raw = '';
  try { raw = globalThis.__JIANDU_SYSTEM_LOCALE__ || ''; } catch (_) {}
  if (!raw) {
    try { raw = (typeof navigator !== 'undefined' && (navigator.language || navigator.languages && navigator.languages[0])) || ''; } catch (_) {}
  }
  systemLang = normalizeLocale(raw || 'zh-CN');
  return systemLang;
}

function resolveLang(setting) {
  languageSetting = setting === 'zh-CN' || setting === 'en-US' ? setting : 'system';
  currentLang = languageSetting === 'system' ? systemLang : languageSetting;
  return currentLang;
}

/** 翻译：ns 用于消歧（如菜单「文件」与侧栏「文件」） */
function t(text, ns) {
  if (typeof text !== 'string') return text;
  if (currentLang === 'en-US') {
    const out = lookup(text, ns);
    changed = out !== text;
    return out;
  }
  changed = false;
  return text;
}

/** 带参数的翻译：模板中的 {name} 用 params 替换 */
function tf(text, params, ns) {
  let out = t(text, ns);
  if (params && typeof params === 'object') {
    Object.keys(params).forEach((k) => {
      out = out.replace(new RegExp('\\{' + k + '\\}', 'g'), String(params[k]));
    });
  }
  return out;
}

/** 静态 DOM 重绘：属性值是中文原文 */
function applyStatic(root) {
  const scope = root || (typeof document !== 'undefined' ? document : null);
  if (!scope) return 0;
  let n = 0;
  const setText = (list, prop) => {
    list.forEach((el) => {
      const key = el.getAttribute('data-i18n' + (prop === 'textContent' ? '' : '-' + prop));
      if (key == null) return;
      const ns = el.getAttribute('data-i18n-ns') || undefined;
      const value = t(key, ns);
      if (el[prop] !== value) { el[prop] = value; n += 1; }
    });
  };
  setText(scope.querySelectorAll('[data-i18n]'), 'textContent');
  setText(scope.querySelectorAll('[data-i18n-title]'), 'title');
  setText(scope.querySelectorAll('[data-i18n-placeholder]'), 'placeholder');
  scope.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria');
    if (key == null) return;
    const ns = el.getAttribute('data-i18n-ns') || undefined;
    const value = t(key, ns);
    if (el.getAttribute('aria-label') !== value) { el.setAttribute('aria-label', value); n += 1; }
  });
  scope.querySelectorAll('[data-i18n-html]').forEach((el) => {
    const key = el.getAttribute('data-i18n-html');
    if (key == null) return;
    const ns = el.getAttribute('data-i18n-ns') || undefined;
    const value = t(key, ns);
    if (el.innerHTML !== value) { el.innerHTML = value; n += 1; }
  });
  try { if (scope.documentElement) scope.documentElement.setAttribute('lang', currentLang); } catch (_) {}
  try { if (scope.title && scope.title.__i18nKey) scope.title = t(scope.title.__i18nKey); } catch (_) {}
  return n;
}

function subscribe(fn) {
  if (typeof fn === 'function') listeners.push(fn);
  return () => {
    const i = listeners.indexOf(fn);
    if (i >= 0) listeners.splice(i, 1);
  };
}

/** 设置语言并即时生效 */
function setLanguage(setting, opts) {
  const prev = currentLang;
  detectSystemLang();
  resolveLang(setting);
  if (currentLang !== prev || (opts && opts.force)) {
    applyStatic();
    listeners.slice().forEach((fn) => {
      try { fn(currentLang, languageSetting); } catch (e) { console.error('[i18n] listener error', e); }
    });
  }
  return currentLang;
}

/** 从设置初始化（不触发订阅，由调用方决定何时 applyStatic） */
function init(setting, sysLocale) {
  if (sysLocale) {
    systemLang = normalizeLocale(sysLocale);
    globalThis.__JIANDU_SYSTEM_LOCALE__ = sysLocale;
  } else {
    detectSystemLang();
  }
  resolveLang(setting);
  applyStatic();
  return currentLang;
}

/** 用主进程 app.getLocale 校正系统语言；若当前为 system 模式则即时重绘 */
function setSystemLocale(raw, opts) {
  globalThis.__JIANDU_SYSTEM_LOCALE__ = raw || '';
  systemLang = normalizeLocale(raw || 'zh-CN');
  if (languageSetting === 'system') {
    const prev = currentLang;
    currentLang = systemLang;
    if (currentLang !== prev || (opts && opts.force)) {
      applyStatic();
      listeners.slice().forEach((fn) => {
        try { fn(currentLang, languageSetting); } catch (e) { console.error('[i18n] listener error', e); }
      });
    }
  }
  return systemLang;
}

function getLanguage() { return languageSetting; }
function getLocale() { return currentLang; }
function getSystemLocale() { return systemLang; }
function isEnglish() { return currentLang === 'en-US'; }
function lastChanged() { const v = changed; changed = false; return v; }
function dictionary() { return EN; }

module.exports = {
  t, tf, applyStatic, subscribe, setLanguage, setSystemLocale, init,
  getLanguage, getLocale, getSystemLocale, isEnglish, lastChanged, dictionary,
  detectSystemLang, normalizeLocale
};
