/**
 * 浏览器端 path 兼容层。
 * 只实现渲染层实际用到的 API，同时兼容 POSIX 与 Windows 风格的输入路径。
 */
'use strict';

function slash(p) { return String(p == null ? '' : p).replace(/\\/g, '/'); }

function isWinAbsolute(p) {
  const s = slash(p);
  return /^[a-zA-Z]:\//.test(s);
}

function isAbsolute(p) {
  const s = slash(p);
  return s.charAt(0) === '/' || isWinAbsolute(s);
}

function normalize(p) {
  const s = slash(p);
  const win = isWinAbsolute(s);
  const prefix = win ? s.slice(0, 3) : (s.charAt(0) === '/' ? '/' : '');
  const body = win ? s.slice(3) : (prefix ? s.slice(1) : s);
  const parts = [];
  body.split('/').forEach((seg) => {
    if (!seg || seg === '.') return;
    if (seg === '..') {
      if (parts.length && parts[parts.length - 1] !== '..') parts.pop();
      else if (!prefix) parts.push('..');
      return;
    }
    parts.push(seg);
  });
  return prefix + parts.join('/');
}

function join(...args) {
  const parts = args.filter((x) => x !== null && x !== undefined && String(x) !== '');
  if (!parts.length) return '.';
  return normalize(parts.map(slash).join('/'));
}

function resolve(...args) {
  const parts = args.filter((x) => x !== null && x !== undefined && String(x) !== '');
  let base = '/__web__';
  let start = 0;
  if (parts.length && isAbsolute(parts[0])) {
    base = slash(parts[0]);
    start = 1;
  }
  return normalize([base].concat(parts.slice(start).map(slash)).join('/'));
}

function dirname(p) {
  const s = normalize(p);
  if (!s || s === '/' || /^[a-zA-Z]:\/?$/.test(s)) return s || '.';
  const i = s.lastIndexOf('/');
  if (i < 0) return '.';
  if (i === 0) return '/';
  if (i === 2 && /^[a-zA-Z]:/.test(s)) return s.slice(0, 3);
  return s.slice(0, i);
}

function basename(p, ext) {
  const s = normalize(p);
  if (!s || s === '/') return '';
  const name = s.slice(s.lastIndexOf('/') + 1);
  if (!name) return '';
  if (ext && name.endsWith(ext)) return name.slice(0, -ext.length);
  return name;
}

function extname(p) {
  const name = basename(p);
  const i = name.lastIndexOf('.');
  if (i <= 0) return '';
  return name.slice(i);
}

function relative(from, to) {
  const a = normalize(resolve(from)).split('/').filter(Boolean);
  const b = normalize(resolve(to)).split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const up = a.slice(i).map(() => '..');
  return up.concat(b.slice(i)).join('/') || '.';
}

const path = {
  sep: '/',
  delimiter: ':',
  normalize,
  join,
  resolve,
  relative,
  dirname,
  basename,
  extname,
  isAbsolute,
  slash
};

module.exports = path;
