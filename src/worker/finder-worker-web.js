/**
 * 浏览器端 finder worker：不依赖 Node，只处理主线程 ingestFiles 进来的虚拟文件列表。
 * 消息协议与 finder-worker.js 保持一致，file-manager.js 无需区分环境。
 */
'use strict';

const SUPPORTED = ['md', 'markdown', 'mmd', 'mkd', 'mdwn', 'mdown', 'mdx', '', 'mdtxt', 'mdtext', 'apib', 'rmarkdown', 'rmd', 'qmd', 'txt', 'text'];
const MAX_COUNT = 600;
const MAX_QUERY_HIT = 100;

let files = [];
let queryKey;
let supportTextBundle = false;
let supportTextPack = false;
let defaultExtension = 'md';

function extOf(name) {
  const i = String(name || '').lastIndexOf('.');
  return i <= 0 ? '' : String(name).slice(i + 1).toLowerCase();
}

function supported(name) {
  const ext = extOf(name);
  return SUPPORTED.indexOf(ext) > -1 || (!ext && defaultExtension === 'md');
}

function ingestFiles(list) {
  files = Array.isArray(list) ? list.filter((f) => f && f.path && supported(f.name)) : [];
}

function listAllFiles(root) {
  const list = root ? files.filter((f) => String(f.path).indexOf(String(root)) === 0) : [];
  const paths = [], names = [], mtimes = [];
  list.slice(0, MAX_COUNT).forEach((f) => {
    paths.push(f.path);
    names.push(f.name || f.path.split('/').pop());
    mtimes.push(f.mtime || new Date());
  });
  self.postMessage({
    type: 'initFileCache',
    detail: [paths, names, mtimes, list.length > MAX_COUNT ? list.length : list.length, []]
  });
}

function quickFind(root, key) {
  if (!key) return;
  queryKey = key;
  const escaped = key.replace(/[*]/g, ' ').replace(/[\-\[\]\/\{\}\(\)\*\+\?\.\\\^\$\|]/g, '\\$&').split(/\s+/).join('.*');
  const reg = new RegExp(escaped, 'i');
  let hit = 0;
  const pool = root ? files.filter((f) => String(f.path).indexOf(String(root)) === 0) : files;
  for (const f of pool) {
    if (queryKey !== key) return;
    const name = f.name || f.path.split('/').pop();
    if (!supported(name) || !reg.exec(name)) continue;
    hit++;
    if (hit > MAX_QUERY_HIT) break;
    self.postMessage({ type: 'queryMatch', detail: [[f.path]] });
  }
  if (queryKey === key) self.postMessage({ type: 'queryEnd' });
}

function stopQuery() { queryKey = undefined; }
function nodeInit() { /* Web 下无需初始化 */ }

const api = {
  ingestFiles,
  listAllFiles,
  quickFind,
  stopQuery,
  nodeInit,
  setSupportTextBundle: (v, p) => { supportTextBundle = v; supportTextPack = p; },
  setDefaultExtension: (v) => { defaultExtension = v; if (SUPPORTED.indexOf(v) === -1) SUPPORTED.push(v); }
};

self.onmessage = (e) => {
  const cmd = e.data && e.data[0];
  const args = (e.data || []).slice(1);
  if (api[cmd]) api[cmd].apply(null, args);
};
