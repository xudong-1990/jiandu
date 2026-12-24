/**
 * 浏览器端 electron 兼容层。
 * 把 ipcRenderer/clipboard 映射到浏览器 API，让渲染层源码无需改动即可被 Vite 打包到 Web。
 */
'use strict';

const fsShim = require('./fs');
const path = require('./path');
const { createDocx } = require('../../main/docx.js');

/** Word 导出用的图片解析：data URI 与 Web 虚拟文件系统 */
function resolveBrowserImage(src) {
  if (!src) return null;
  const m = /^data:image\/([\w+-]+);base64,([\s\S]+)$/i.exec(src);
  if (m) {
    const bin = atob(m[2].replace(/\s/g, ''));
    const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i) & 255;
    return { ext: m[1] === 'jpg' ? 'jpeg' : m[1], data };
  }
  const bytes = fsShim.getVirtualFile(src);
  if (bytes) return { ext: (src.split('.').pop() || 'png').toLowerCase(), data: bytes };
  return null;
}

const SETTINGS_KEY = 'jiandu/settings';
const DEFAULTS = {
  image_save_location: '',
  custom_image_save_location: './${filename}',
  no_image_move_for_local: false,
  apply_image_move_for_web: false,
  use_relative_path_for_img: false,
  allow_image_upload: true,
  autoEscapeImageURL: false,
  image_uploader: '',
  customImageUploader: ''
};

let seq = 0;
const saveHandles = new Map();
const listeners = new Map();
let clipboardPng = null;

const channel = 'jiandu-web';
const bc = (typeof BroadcastChannel !== 'undefined') ? new BroadcastChannel(channel) : null;
if (bc) {
  bc.onmessage = (e) => {
    const m = e.data || {};
    if (!m.channel) return;
    (listeners.get(m.channel) || []).forEach((cb) => cb(null, ...(m.args || [])));
  };
}

function emitLocal(target, ...args) {
  (listeners.get(target) || []).forEach((cb) => cb(null, ...args));
}

function pickFiles({ directory = false, accept = '' } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = !directory;
    if (directory) input.setAttribute('webkitdirectory', '');
    if (accept) input.accept = accept;
    input.style.display = 'none';
    document.body.appendChild(input);
    let settled = false;
    const done = (files) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => done(Array.from(input.files || [])));
    input.addEventListener('cancel', () => done([]));
    window.addEventListener('focus', function check() {
      setTimeout(() => { if (!settled && !input.files.length) done([]); window.removeEventListener('focus', check); }, 600);
    });
    input.click();
  });
}

function acceptFromFilters(filters) {
  if (!Array.isArray(filters) || !filters.length) return '';
  const exts = [];
  filters.forEach((f) => (f.extensions || []).forEach((x) => exts.push('.' + x)));
  return exts.join(',');
}

function virtualPath(file, rootName) {
  const name = file.name || ('file-' + (++seq));
  const rel = file.webkitRelativePath || name;
  if (rootName) return 'webdir:///' + rootName + '/' + rel.split('/').slice(1).join('/');
  return 'webfile:///' + (++seq) + '/' + name;
}

function storeFiles(files, rootName) {
  return files.map((file) => {
    const p = virtualPath(file, rootName);
    const meta = { name: file.name, type: file.type, size: file.size, lastModified: file.lastModified, file };
    fsShim.setMeta(p, meta);
    if (/\.(md|markdown|mmd|mkd|mdwn|mdown|mdx|txt|text)$/i.test(file.name)) {
      file.text().then((text) => fsShim.setVirtualFile(p, text, meta)).catch(() => {});
    } else {
      file.arrayBuffer().then((buf) => fsShim.setVirtualFile(p, new Uint8Array(buf), meta)).catch(() => {});
    }
    return p;
  });
}

function readSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return Object.assign({}, DEFAULTS, raw ? JSON.parse(raw) : {});
  } catch (e) { return Object.assign({}, DEFAULTS); }
}

function writeSettings(partial) {
  const next = Object.assign(readSettings(), partial || {});
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  if (bc) bc.postMessage({ channel: 'settings.changed', args: [next] });
  else emitLocal('settings.changed', next);
  return next;
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name || 'download';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function download(pathValue, suggestedName) {
  const bytes = fsShim.getVirtualFile(pathValue);
  if (!bytes) return;
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName || path.basename(pathValue) || 'download';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function showSaveDialog(options) {
  const opts = options || {};
  const defaultName = opts.defaultPath || '未命名.md';
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: defaultName,
        types: (opts.filters || []).filter((f) => (f.extensions || []).length).map((f) => ({
          description: f.name,
          accept: { ['application/' + (f.extensions[0] || 'octet-stream')]: f.extensions.map((e) => '.' + e) }
        }))
      });
      const p = 'websave:///' + (++seq) + '/' + handle.name;
      saveHandles.set(p, handle);
      return { filePath: p, canceled: false };
    } catch (e) {
      if (e && e.name === 'AbortError') return { canceled: true };
    }
  }
  const name = window.prompt('保存为', defaultName);
  if (!name) return { canceled: true };
  return { filePath: 'webdownload:///' + (++seq) + '/' + name, canceled: false };
}

async function handle(channelName, ...args) {
  switch (channelName) {
    case 'settings.get': {
      const settings = readSettings();
      return { settings, userImageDir: 'web-images', file: null };
    }
    case 'settings.set': return writeSettings(args[0]);

    // Web 端：主题包用 localStorage 保存的 CSS 文本模拟
    case 'theme.list': {
      let names = [];
      try { names = JSON.parse(localStorage.getItem('jiandu-themes') || '[]').map((x) => x.name); } catch (_) {}
      return { ok: true, themes: names, builtin: ['github', 'whitey', 'newsprint', 'pixyll', 'night', 'dark', 'light'] };
    }
    case 'theme.get': {
      try {
        const all = JSON.parse(localStorage.getItem('jiandu-themes') || '[]');
        const hit = all.find((x) => x.name === args[0]);
        return hit ? { ok: true, css: hit.css } : { ok: false };
      } catch (_) { return { ok: false }; }
    }
    case 'theme.import': {
      return { canceled: true, error: 'Web 环境请改用下方 CSS 片段' };
    }
    case 'theme.delete': {
      try {
        const all = JSON.parse(localStorage.getItem('jiandu-themes') || '[]');
        localStorage.setItem('jiandu-themes', JSON.stringify(all.filter((x) => x.name !== args[0])));
        return { ok: true };
      } catch (_) { return { ok: false }; }
    }

    case 'fs.readFile': {
      const p = args[0];
      if (!fsShim.hasVirtualFile(p)) return { ok: false, error: 'Web 环境中文件不可用：' + p };
      let content;
      const meta = fsShim.getMeta(p);
      if (meta && meta.type && !/text|json|javascript|markdown/.test(meta.type)) {
        content = fsShim.getVirtualFile(p);
      } else {
        content = fsShim.readText(p);
      }
      return {
        ok: true, content, encoding: 'utf-8',
        lineEnding: /\r\n/.test(content) ? 'crlf' : (/\n/.test(content) ? 'lf' : 'auto')
      };
    }
    case 'fs.writeFile': {
      const [p, rawContent, opts] = args;
      let content = String(rawContent);
      if (opts && opts.lineEnding === 'crlf') content = content.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
      if (opts && opts.lineEnding === 'lf') content = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      fsShim.setVirtualFile(p, content);
      const handle = saveHandles.get(p);
      if (handle) {
        try {
          const writable = await handle.createWritable();
          await writable.write(fsShim.getVirtualFile(p));
          await writable.close();
        } catch (e) { return { ok: false, error: e.message }; }
      }
      if (String(p).indexOf('webdownload:///') === 0) download(p);
      return { ok: true };
    }

    case 'fs.create': {
      const p = args && args.path;
      if (!p) return { ok: false, error: '缺少路径' };
      const isDir = !!(args && args.isDir);
      if (isDir) return { ok: true, path: p, isDir: true };
      fsShim.setVirtualFile(p, (args && args.content) || '');
      if (String(p).indexOf('webdownload:///') === 0) download(p);
      return { ok: true, path: p, isDir: false };
    }
    case 'fs.rename': return { ok: false, error: 'Web 端不支持重命名本地文件' };
    case 'fs.moveToTrash': return { ok: false, error: 'Web 端不支持删除本地文件' };
    case 'fs.listDir': {
      const files = (typeof fsShim.listFiles === 'function') ? fsShim.listFiles(args[0]) : [];
      return { ok: true, items: files.map((f) => ({ name: path.basename(f), path: f, isDir: false })) };
    }
    case 'recent.list': {
      try { return { ok: true, files: JSON.parse(localStorage.getItem('jiandu-recent') || '[]') }; }
      catch (e) { return { ok: true, files: [] }; }
    }
    case 'recent.add': {
      try {
        const files = JSON.parse(localStorage.getItem('jiandu-recent') || '[]')
          .filter((f) => f !== args[0]);
        files.unshift(args[0]);
        localStorage.setItem('jiandu-recent', JSON.stringify(files.slice(0, 50)));
        return { ok: true };
      } catch (e) { return { ok: false, error: e.message }; }
    }
    case 'recent.clear': { localStorage.removeItem('jiandu-recent'); return { ok: true }; }

    case 'dialog.showOpenDialog': {
      const opts = args[0] || {};
      const directory = (opts.properties || []).indexOf('openDirectory') > -1;
      const files = await pickFiles({ directory, accept: acceptFromFilters(opts.filters) });
      if (!files.length) return { canceled: true, filePaths: [] };
      const rootName = directory ? (files[0].webkitRelativePath || files[0].name).split('/')[0] : '';
      return { canceled: false, filePaths: storeFiles(files, rootName) };
    }
    case 'dialog.showSaveDialog': return showSaveDialog(args[0]);
    case 'dialog.selectFolder': {
      const files = await pickFiles({ directory: true });
      if (!files.length) return { canceled: true, filePaths: [] };
      const rootName = (files[0].webkitRelativePath || files[0].name).split('/')[0];
      return { canceled: false, filePaths: ['webdir:///' + rootName] };
    }

    case 'image.saveClipboard': {
      const { dir, filename } = args[0] || {};
      if (!clipboardPng) {
        const bytes = await readClipboardImage();
        if (!bytes) return { ok: false, error: '剪贴板中没有图片' };
        clipboardPng = bytes;
      }
      const p = path.join(dir || 'web-images', filename || ('image-' + Date.now() + '.png'));
      fsShim.setVirtualFile(p, clipboardPng, { type: 'image/png', name: filename });
      return { ok: true, path: p };
    }
    case 'image.saveLocalFile': {
      const { source, dir, filename, move } = args[0] || {};
      const bytes = fsShim.getVirtualFile(source);
      if (!bytes) return { ok: false, error: '源图片不可用' };
      const p = path.join(dir || 'web-images', filename || path.basename(source));
      fsShim.setVirtualFile(p, bytes, { type: fsShim.getMeta(source).type || 'image/png', name: filename });
      if (move) fsShim.promises.unlink(source).catch(() => {});
      return { ok: true, path: p };
    }
    case 'image.download': {
      const { url, dir, filename } = args[0] || {};
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const p = path.join(dir || 'web-images', filename || 'image.png');
        fsShim.setVirtualFile(p, bytes, { type: res.headers.get('content-type') || 'image/png', name: filename });
        return { ok: true, path: p };
      } catch (e) { return { ok: false, error: e.message }; }
    }
    case 'image.upload': {
      const uploader = window.mdHostApi && window.mdHostApi.uploadImage;
      if (typeof uploader !== 'function') {
        return { ok: false, error: 'Web 环境不支持自定义命令上传；可由宿主页面提供 mdHostApi.uploadImage' };
      }
      try {
        const { file, command } = args[0] || {};
        const url = await uploader({ file, command, bytes: fsShim.getVirtualFile(file) });
        return { ok: true, url, output: '' };
      } catch (e) { return { ok: false, error: e.message }; }
    }

    case 'window.new': {
      const url = new URL(location.href);
      url.searchParams.set('blank', '1');
      window.open(url.toString(), '_blank');
      return { ok: true, id: ++seq };
    }
    case 'window.newWithContent': {
      localStorage.setItem('md-web-pending-content', String(args[0] || ''));
      const url = new URL(location.href);
      url.searchParams.set('blank', '1');
      window.open(url.toString(), '_blank');
      return { ok: true, id: ++seq };
    }
    case 'window.saveAll': {
      if (bc) bc.postMessage({ channel: 'app.save', args: [] });
      else emitLocal('app.save');
      return { ok: true, count: 1 };
    }
    case 'window.close': { window.close(); return { ok: true }; }
    case 'window.toggleDevTools': return { ok: true };
    case 'app.print': { window.print(); return { ok: true }; }
    case 'export.pdf': { window.print(); return { ok: true }; }
    case 'export.docx': {
      // Web 端复用桌面端的 OOXML 转换器，生成真正的 .docx（不再把 HTML 标签写进正文）
      const html = args && args.html ? args.html : '<html><body></body></html>';
      const title = (args && args.title) ? args.title : 'document';
      const bytes = createDocx(html, title, { resolveImage: resolveBrowserImage });
      downloadBlob(new Blob([bytes], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      }), title + '.docx');
      return { ok: true };
    }
    case 'export.image': {
      // Web 端暂无离屏渲染能力，退化为打印（用户可另存为 PDF/图片）
      window.print();
      return { ok: true };
    }
    case 'app.openExternal': {
      window.open(String(args[0] || ''), '_blank', 'noopener');
      return { ok: true };
    }
    case 'update.check':
    case 'update.download':
    case 'update.install': {
      return { ok: false, unsupported: true };
    }
    default: return { ok: false, error: 'Web 兼容层未实现：' + channelName };
  }
}

async function readClipboardImage() {
  if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') return null;
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find((t) => t.indexOf('image/') === 0);
      if (!type) continue;
      const blob = await item.getType(type);
      return new Uint8Array(await blob.arrayBuffer());
    }
  } catch (e) { /* 权限未授予 */ }
  return null;
}

const ipcRenderer = {
  on(target, cb) {
    if (!listeners.has(target)) listeners.set(target, []);
    listeners.get(target).push(cb);
    return this;
  },
  once(target, cb) {
    const wrap = (...a) => { this.removeListener(target, wrap); cb(...a); };
    return this.on(target, wrap);
  },
  removeListener(target, cb) {
    const list = listeners.get(target) || [];
    const i = list.indexOf(cb);
    if (i > -1) list.splice(i, 1);
    return this;
  },
  invoke: handle,
  send(target, ...args) { if (bc) bc.postMessage({ channel: target, args }); else emitLocal(target, ...args); }
};

document.addEventListener('paste', async (e) => {
  const items = (e.clipboardData && e.clipboardData.items) || [];
  for (const item of items) {
    if (item.type && item.type.indexOf('image/') === 0) {
      const file = item.getAsFile();
      if (file) clipboardPng = new Uint8Array(await file.arrayBuffer());
    }
  }
}, true);

const clipboard = {
  readText() {
    if (!navigator.clipboard || !navigator.clipboard.readText) return '';
    return navigator.clipboard.readText().catch(() => '');
  },
  readHTML() {
    if (!navigator.clipboard || !navigator.clipboard.read || typeof ClipboardItem === 'undefined') return '';
    return navigator.clipboard.read().then((items) => {
      for (const item of items || []) {
        if (item.types && item.types.indexOf('text/html') !== -1) {
          return item.getType('text/html').then((blob) => blob.text()).catch(() => '');
        }
      }
      return '';
    }).catch(() => '');
  },
  writeText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).catch(() => {});
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    ta.remove();
    return Promise.resolve();
  },
  /** 双格式写入：text/plain 放 Markdown 源码，text/html 放富文本（对齐 Electron clipboard.write） */
  write(data) {
    const text = (data && typeof data.text === 'string') ? data.text : '';
    const html = data && typeof data.html === 'string' ? data.html : '';
    if (!html) return clipboard.writeText(text);
    // 优先用 Async Clipboard API 写多格式；不支持时退化为只写纯文本源码
    try {
      if (navigator.clipboard && typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
        const item = new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' })
        });
        return navigator.clipboard.write([item]).catch(() => clipboard.writeText(text));
      }
    } catch (e) { /* ignore */ }
    return clipboard.writeText(text);
  },
  readImage() {
    const wrapper = {
      isEmpty: () => !clipboardPng,
      toPNG: () => clipboardPng
    };
    if (!clipboardPng) {
      readClipboardImage().then((bytes) => { if (bytes) clipboardPng = bytes; });
    }
    return wrapper;
  }
};

function webFiles(folder) {
  if (!folder) return [];
  const prefix = String(folder).replace(/\/$/, '') + '/';
  const out = [];
  fsShim.getVirtualKeys().forEach((p) => {
    if (String(p).indexOf(prefix) !== 0) return;
    const meta = fsShim.getMeta(p);
    out.push({
      path: p,
      name: meta.name || path.basename(p),
      mtime: meta.lastModified ? new Date(meta.lastModified) : new Date(),
      size: meta.size || 0,
      isDir: false
    });
  });
  return out;
}

window.mdBrowser = {
  isWeb: true,
  mathjaxUrl: '/vendor/mathjax/tex-svg-full.js',
  mermaidUrl: '/vendor/mermaid/mermaid.min.js',
  workerUrl: new URL('../../worker/finder-worker-web.js', import.meta.url).href,
  getFiles: webFiles
};

if (new URLSearchParams(location.search).get('blank') === '1') {
  const pending = localStorage.getItem('md-web-pending-content');
  if (pending) {
    localStorage.removeItem('md-web-pending-content');
    setTimeout(() => {
      if (bc) bc.postMessage({ channel: 'load-content', args: [pending] });
      else emitLocal('load-content', pending);
    }, 300);
  }
}

const BufferShim = {
  from(value, encoding) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (Array.isArray(value)) return new Uint8Array(value);
    if (typeof value === 'string') {
      if (encoding === 'base64') {
        const bin = atob(value);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
      }
      return new TextEncoder().encode(value);
    }
    return new Uint8Array(0);
  }
};
if (typeof globalThis.Buffer === 'undefined') globalThis.Buffer = BufferShim;

module.exports = { ipcRenderer, clipboard };
