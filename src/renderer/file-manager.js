/**
 * file-manager.js — 学习用重建版文件管理
 *
 * 依据 REA 证据重建：
 *  - frame.js: new Worker("appsrc/finder-worker.js")，initWorker 处理
 *    initFileCache / addInitFiles / removeInitFiles / queryMatch / queryEnd
 *  - frame.js: cacheFolder(e){ worker.postMessage(["listAllFiles", e]) }
 *  - frame.js: quickFind -> worker.postMessage(["quickFind", mountFolder, key])
 *  - window.html: JSBridge.invoke("dialog.showOpenDialog"/"app.openFileOrFolder")
 */
const { ipcRenderer } = require('electron');
const { t } = require('./i18n');
const path = require('path');

// 文件树图标：与右键菜单一致的线性 SVG，currentColor 自动适配明暗主题。
const TREE_ICONS = {
  folder: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 5.2c0-.7.5-1.2 1.2-1.2h4c.4 0 .7.2 1 .5l1 1.3h6.7c.7 0 1.2.5 1.2 1.2v7.9c0 .7-.5 1.2-1.2 1.2H3.7c-.7 0-1.2-.5-1.2-1.2V5.2Z"/></svg>',
  file: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 2.6h6.2l3.3 3.3v10.7c0 .4-.4.8-.8.8H5.5c-.4 0-.8-.4-.8-.8V3.4c0-.4.4-.8.8-.8Z"/><path d="M11.6 2.8v3.4h3.4"/><path d="M7.4 10.3h5.2M7.4 13.1h5.2"/></svg>'
};

function treeIcon(isDir) {
  const wrap = document.createElement('span');
  wrap.className = 'tree-icon';
  wrap.innerHTML = isDir ? TREE_ICONS.folder : TREE_ICONS.file;
  return wrap;
}

class FileManager {
  constructor({ treeEl, quickInputEl, quickResultsEl, onOpenFile }) {
    this.treeEl = treeEl;
    this.quickInputEl = quickInputEl;
    this.quickResultsEl = quickResultsEl;
    this.onOpenFile = onOpenFile;
    this.mountFolder = null;
    this.cache = []; // [{path,name,mtime}]
    this.queryKey = undefined;

    const workerPath = path.join(__dirname, '..', 'worker', 'finder-worker.js').replace(/\\/g, '/');
    // Electron 仍用带 Node 的 finder-worker；Web 构建由兼容层提供打包后的 worker URL
    const workerUrl = (window.mdBrowser && window.mdBrowser.workerUrl) || ('file:///' + workerPath);
    this.worker = new Worker(workerUrl);
    this.worker.onmessage = (e) => this._onWorkerMessage(e.data);
    this.worker.postMessage(['nodeInit', __dirname]);

    this._bindQuickOpen();
    this._bindIPC();
    this._renderTree(); // 启动即显示引导，侧边栏不再空白
  }

  _bindIPC() {
    // 对应 frame.js listenIpc(): ipcRenderer.on("updateQuickOpenCache", ...)
    ipcRenderer.on('updateQuickOpenCache', (event, data) => {
      if (data && data.toDel) data.toDel.forEach((p) => this._removeFromCache(p));
      if (data && data.toAdd) data.toAdd.forEach((item) => this._addToCache(item));
      this._renderTree();
    });
  }

  _onWorkerMessage(data) {
    switch (data.type) {
      case 'initFileCache': {
        const [paths, names, mtimes, , isDirs] = data.detail;
        this.cache = paths.map((p, i) => ({ path: p, name: names[i], mtime: mtimes[i], isDir: !!(isDirs && isDirs[i]) }));
        this._expanded = this._expanded || new Set();
        this._renderTree();
        break;
      }
      case 'addInitFiles': {
        const [paths, names, mtimes, isDirs] = data.detail;
        paths.forEach((p, i) => this._addToCache({ path: p, name: names[i], mtime: mtimes[i], isDir: !!(isDirs && isDirs[i]) }));
        this._renderTree();
        break;
      }
      case 'removeInitFiles': {
        data.detail.forEach((p) => this._removeFromCache(p));
        this._renderTree();
        break;
      }
      case 'queryMatch': {
        const [filePaths] = data.detail;
        filePaths.forEach((p) => this._appendQuickResult(p));
        break;
      }
      case 'queryEnd':
        break;
    }
  }

  _addToCache(item) {
    if (!this.cache.some((x) => x.path === item.path)) this.cache.push(item);
  }

  _removeFromCache(filePath) {
    this.cache = this.cache.filter((x) => x.path !== filePath);
  }

  _norm(p) {
    return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  }

  _renderTree() {
    if (!this.treeEl) return;
    this.treeEl.innerHTML = '';
    if (!this.mountFolder) {
      const emptyHint = '尚未打开文件夹<br>通过菜单「文件 → 打开文件夹」加载目录树<br>上方搜索框可按文件名快速查找';
      this.treeEl.innerHTML = '<div class="tree-empty" data-i18n-html="' + emptyHint + '">' + t(emptyHint) + '</div>';
      return;
    }
    // 默认全部折叠；只绘制用户手动点开的目录及其祖先。
    this._expanded = this._expanded || new Set();

    // 按路径把扁平缓存还原成目录树：目录可展开/折叠，文件点击打开。
    const rootKey = this._norm(this.mountFolder);
    const nodes = new Map();
    const root = { path: this.mountFolder, name: this.mountFolder, isDir: true, children: [] };
    nodes.set(rootKey, root);

    const items = this.cache.slice(0, 600).slice().sort((a, b) =>
      this._norm(a.path).split('/').length - this._norm(b.path).split('/').length
    );
    items.forEach((item) => {
      const key = this._norm(item.path);
      if (key === rootKey) return;
      const parentKey = key.split('/').slice(0, -1).join('/');
      const parent = nodes.get(parentKey);
      if (!parent) return; // 父级未缓存（超出上限），跳过孤立节点
      const node = { path: item.path, name: item.name, isDir: !!item.isDir, children: [] };
      parent.children.push(node);
      nodes.set(key, node);
    });
    const sortChildren = (n) => {
      n.children.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return String(a.name).localeCompare(String(b.name), 'zh-CN');
      });
      n.children.forEach(sortChildren);
    };
    sortChildren(root);

    const header = document.createElement('div');
    header.className = 'tree-root';
    header.appendChild(treeIcon(true));
    const headerName = document.createElement('span');
    headerName.className = 'tree-name';
    headerName.textContent = this.mountFolder;
    header.appendChild(headerName);
    header.dataset.path = this.mountFolder;
    header.dataset.isDir = '1';
    this.treeEl.appendChild(header);

    const draw = (node, depth) => {
      if (node !== root) {
        const div = document.createElement('div');
        div.className = 'tree-node' + (node.isDir ? ' tree-dir' : '');
        const expanded = node.isDir && this._expanded.has(this._norm(node.path));
        // 保留原有 ▸/▾ + 文件名的 textContent 结构，图标仅作为额外子节点。
        const caret = document.createElement('span');
        caret.className = 'tree-caret';
        caret.textContent = node.isDir ? (expanded ? '▾ ' : '▸ ') : '';
        div.appendChild(caret);
        div.appendChild(treeIcon(node.isDir));
        const nameSpan = document.createElement('span');
        nameSpan.className = 'tree-name';
        nameSpan.textContent = node.name;
        div.appendChild(nameSpan);
        div.dataset.path = node.path;
        if (node.isDir) div.dataset.isDir = '1';
        div.title = node.path;
        div.style.paddingLeft = (24 + depth * 16) + 'px';
        if (node.isDir) {
          div.onclick = () => {
            const key = this._norm(node.path);
            if (this._expanded.has(key)) this._expanded.delete(key);
            else this._expanded.add(key);
            this._renderTree();
          };
        } else {
          div.onclick = () => this.onOpenFile && this.onOpenFile(node.path);
        }
        this.treeEl.appendChild(div);
      }
      if (node.isDir && this._expanded.has(this._norm(node.path))) {
        node.children.forEach((c) => draw(c, depth + 1));
      }
    };
    root.children.forEach((c) => draw(c, 0));
  }

  async cacheFolder(folder) {
    if (!folder) return;
    this.mountFolder = folder;
    if (window.mdBrowser && window.mdBrowser.isWeb && typeof window.mdBrowser.getFiles === 'function') {
      this.worker.postMessage(['ingestFiles', window.mdBrowser.getFiles(folder)]);
    }
    this.worker.postMessage(['listAllFiles', folder]);
  }

  _bindQuickOpen() {
    if (!this.quickInputEl) return;
    this.quickInputEl.addEventListener('input', (e) => {
      clearTimeout(this._quickTimer);
      const key = e.target.value.trim();
      this.queryKey = key;
      this.quickResultsEl.innerHTML = '';
      if (key && this.mountFolder) {
        this._quickTimer = setTimeout(() => {
          this.worker.postMessage(['quickFind', this.mountFolder, key]);
        }, 150);
      }
    });
  }

  _appendQuickResult(filePath) {
    if (this.queryKey === undefined) return;
    const div = document.createElement('div');
    div.className = 'quick-result';
    div.textContent = path.basename(filePath);
    div.title = filePath;
    div.onclick = () => this.onOpenFile && this.onOpenFile(filePath);
    this.quickResultsEl.appendChild(div);
  }

  stopQuery() {
    this.queryKey = undefined;
    this.worker.postMessage(['stopQuery']);
  }

  /** 跨文件全文搜索：在已缓存文件中查找关键词，返回 [{path,name,line,text}] */
  async searchContent(keyword, onProgress) {
    const q = String(keyword || '').trim();
    if (!q) return [];
    const results = [];
    const files = this.cache.filter((item) => !item.isDir && /\.(md|markdown|txt|text)$/i.test(item.name));
    for (let i = 0; i < files.length; i++) {
      try {
        const res = await ipcRenderer.invoke('fs.readFile', files[i].path);
        if (res.ok && res.content) {
          const lines = res.content.split(/\r?\n/);
          lines.forEach((text, idx) => {
            if (text.toLowerCase().indexOf(q.toLowerCase()) > -1) {
              results.push({ path: files[i].path, name: files[i].name, line: idx + 1, text: text.trim().slice(0, 120) });
            }
          });
        }
      } catch (e) { /* 忽略读取失败的文件 */ }
      if (onProgress && i % 20 === 0) onProgress(i + 1, files.length);
    }
    return results;
  }

}

module.exports = { FileManager };
