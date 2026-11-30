/**
 * 浏览器端 fs 兼容层：用内存 Map + localStorage 保存虚拟文件。
 * 只覆盖渲染层实际使用的几个方法。
 */
'use strict';

const STORE_KEY = 'jiandu/web-files';
const store = new Map();

function toBytes(data) {
  if (data == null) return new Uint8Array(0);
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (Array.isArray(data)) return new Uint8Array(data);
  if (typeof data === 'string') return new TextEncoder().encode(data);
  return new Uint8Array(0);
}

function bytesToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(text) {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function persist() {
  try {
    const obj = {};
    store.forEach((v, k) => { obj[k] = bytesToBase64(v); });
    localStorage.setItem(STORE_KEY, JSON.stringify(obj));
  } catch (e) { /* 存储超限时保留内存副本 */ }
}

(function restore() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const obj = JSON.parse(raw);
    Object.keys(obj).forEach((k) => store.set(k, base64ToBytes(obj[k])));
  } catch (e) { /* 忽略损坏的缓存 */ }
})();

function key(p) { return String(p || ''); }

function setVirtualFile(p, data, meta) {
  const k = key(p);
  store.set(k, toBytes(data));
  if (meta) fileMeta.set(k, meta);
  persist();
  return k;
}

function getVirtualFile(p) { return store.get(key(p)); }
function getVirtualKeys() { return Array.from(store.keys()); }
function hasVirtualFile(p) { return store.has(key(p)); }

const fileMeta = new Map();
function setMeta(p, meta) { fileMeta.set(key(p), meta || {}); }
function getMeta(p) { return fileMeta.get(key(p)) || {}; }

function readText(p) {
  const bytes = getVirtualFile(p);
  return bytes ? new TextDecoder().decode(bytes) : '';
}

function existsSync(p) { return store.has(key(p)); }

function readFileSync(p) {
  const bytes = getVirtualFile(p);
  if (!bytes) {
    const err = new Error('ENOENT: ' + key(p));
    err.code = 'ENOENT';
    throw err;
  }
  return bytes;
}

function writeFileSync(p, data) { setVirtualFile(p, data); }

const fs = {
  existsSync,
  readFileSync,
  writeFileSync,
  promises: {
    async readFile(p) { return readFileSync(p); },
    async writeFile(p, data) { writeFileSync(p, data); },
    async unlink(p) { store.delete(key(p)); fileMeta.delete(key(p)); persist(); },
    async stat(p) {
      const bytes = getVirtualFile(p);
      if (!bytes) throw new Error('ENOENT: ' + key(p));
      return {
        isFile: () => true,
        isDirectory: () => false,
        size: bytes.length,
        mtime: new Date()
      };
    }
  }
};

module.exports = fs;
module.exports.setVirtualFile = setVirtualFile;
module.exports.getVirtualFile = getVirtualFile;
module.exports.getVirtualKeys = getVirtualKeys;
module.exports.hasVirtualFile = hasVirtualFile;
module.exports.setMeta = setMeta;
module.exports.getMeta = getMeta;
module.exports.readText = readText;
module.exports.toBytes = toBytes;
