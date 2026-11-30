/**
 * finder-worker.js — 学习用重建版
 *
 * 依据 REA 静态分析证据重建：
 *  - 源文件：Typora 1.14.17 app\resources\appsrc\finder-worker.js
 *  - SHA256: f896e4daae8aae4ec1eebb75fd5837f70f50db25850230c98267d85e4075bda8
 *
 * 保留行为：
 *  - API: listAllFiles / quickFind / nodeInit / setSupportTextBundle / setDefaultExtension
 *  - 支持扩展名白名单、隐藏文件/node_modules/.asar/>1000KB 忽略规则
 *  - Windows 使用 fs.watch recursive，回退 chokidar
 *  - 上限 _MAX_COUNT=600 / _MAX_ITER=4000 / _MAX_QUERY_HIT=100
 *  - postMessage 协议: initFileCache / addInitFiles / removeInitFiles / queryMatch / queryEnd
 */
// 捕获 Worker 启动期错误并发回主线程，便于诊断
if (typeof self !== 'undefined') {
  self.addEventListener('error', (ev) => {
    try { self.postMessage({ type: 'workerError', detail: [String(ev.message), ev.filename, ev.lineno] }); } catch (e) {}
  });
}

let path, fs, chokidar;
try {
  path = require('path');
  fs = require('fs');
  chokidar = require('chokidar');
} catch (e) {
  if (typeof self !== 'undefined') self.postMessage({ type: 'workerError', detail: ['require failed: ' + e.message] });
  throw e;
}

let supportTextBundle = false;
let supportTextPack = false;
let defaultExtension = 'md';

const _MAX_COUNT = 600;
const _MAX_ITER = 4000;
const _MAX_QUERY_HIT = 100;

let fsWatcher;
let handledList = [];
let clearHandledListTimer;
let curQueryKey_;
let workspace_;

function scheduleClear() {
  clearTimeout(clearHandledListTimer);
  clearHandledListTimer = setTimeout(() => { handledList = []; }, 100);
}

function unwatch() {
  if (fsWatcher) {
    fsWatcher.close();
    fsWatcher._handle = null;
    fsWatcher = null;
  }
}

function watchFolder(folder) {
  unwatch();
  if (!folder) return;
  if (process.platform === 'win32') watchFolderForWin(folder);
  else watchFolderForLinux(folder);
}

function watchFolderForWin(folder) {
  try {
    fsWatcher = fs.watch(folder, { persistent: false, recursive: true });
    fsWatcher.on('error', () => { unwatch(); watchFolderForLinux(); });
    fsWatcher.on('change', async (eventType, filename) => {
      if (eventType === 'change') return;
      const filepath = path.join(folder, filename);
      if (/(^|\/)\.[^\.]+$/.exec(filepath)) return;
      if (!canOpenByTypora(path.basename(filepath))) return;
      let attr;
      try { attr = statsToAttr(filepath, await fs.promises.stat(filepath)); } catch (e) { /* ignore */ }
      if (!attr || attr.shouldIgnore) {
        self.postMessage({ type: 'removeInitFiles', detail: [filepath] });
      } else {
        addFileOrFolder(filepath, attr);
        scheduleClear();
      }
    });
  } catch (e) {
    console.warn('fs.watch recursive unavailable, fallback to chokidar:', e.message);
    watchFolderForLinux(folder);
  }
}

function watchFolderForLinux(folder) {
  fsWatcher = chokidar.watch(folder, {
    ignored: (filepath, stats) => {
      if (/(^|\/)\.[^\.]+($|\/)/.exec(filepath.substr(folder.length))) return true;
      if (!stats) return false;
      const attr = statsToAttr(filepath, stats);
      return !attr || attr.shouldIgnore;
    },
    ignoreInitial: true,
    binaryInterval: 30000,
    interval: 500,
    depth: 4,
    ignorePermissionErrors: true,
    followSymlinks: false
  });
  fsWatcher.on('add', async (filepath, stats) => {
    if (/(^|\/)\.[^\.]+$/.exec(filepath)) return;
    if (!canOpenByTypora(path.basename(filepath))) return;
    if (!stats) { try { stats = await fs.promises.stat(filepath); } catch (e) { return; } }
    const attr = statsToAttr(filepath, stats);
    if (!attr || attr.shouldIgnore || attr.isDir) return;
    addFileOrFolder(filepath, attr);
    scheduleClear();
  }).on('unlink', (filepath) => {
    self.postMessage({ type: 'removeInitFiles', detail: [filepath] });
  }).on('addDir', async (folder, stats) => {
    if (/(^|\/)\.[^\.]+$/.exec(folder)) return;
    if (!stats) { try { stats = await fs.promises.stat(folder); } catch (e) { return; } }
    const attr = statsToAttr(folder, stats);
    if (!attr || attr.shouldIgnore) return;
    addFileOrFolder(folder, attr);
    scheduleClear();
  }).on('unlinkDir', (filepath) => {
    self.postMessage({ type: 'removeInitFiles', detail: [filepath] });
  });
}

function addFileOrFolder(filepath, attr) {
  if (!attr || attr.shouldIgnore) return;
  if (supportTextBundle && /\.textbundle[\/\\]/.exec(filepath)) {
    filepath = filepath.replace(/(\.textbundle[\/\\]).+/, '$1');
  }
  if (attr.isFile) {
    if (handledList.indexOf(filepath) > -1) return;
    self.postMessage({
      type: 'addInitFiles',
      detail: [[filepath], [path.basename(filepath)], [attr.mtime]]
    });
  }
  if (attr.isDir) {
    const pathArray = [], fileArray = [], modifiedDateArray = [];
    if (handledList.indexOf(filepath) > -1) return;
    walk(filepath, (p, name, a) => {
      pathArray.push(p); fileArray.push(name); modifiedDateArray.push(a.mtime);
    }).then(() => {
      self.postMessage({ type: 'addInitFiles', detail: [pathArray, fileArray, modifiedDateArray] });
    });
  }
}

function statsToAttr(filepath, stats) {
  if (!stats) return null;
  const attr = {};
  attr.isDir = stats.isDirectory();
  attr.isFile = stats.isFile();
  attr.mtime = stats.mtime;
  attr.birthtime = stats.birthtime;
  attr.size = Number(stats.size) / 1000;
  const name = path.basename(filepath);
  if (/\.asar[/\\]*$/i.exec(name)) {
    attr.isFile = true; attr.isDir = false; attr.shouldIgnore = true;
  }
  if (attr.isDir) {
    attr.shouldIgnore = (name === 'node_modules');
  } else if (attr.isFile) {
    attr.shouldIgnore = attr.shouldIgnore || !canOpenByTypora(name) || attr.size > 1000;
  }
  if (supportTextBundle && /\.textbundle$/i.exec(name)) {
    attr.isDir = false; attr.isFile = true; attr.shouldIgnore = false;
  }
  return attr;
}

function statWrapper(f, filepath, callback) {
  const attr = {};
  const name = path.basename(filepath);
  if (name && name[0] === '.') { attr.shouldIgnore = true; return callback(attr); }
  f.stat(filepath, (error, stats) => {
    if (error || !stats) return callback(null);
    callback(statsToAttr(filepath, stats));
  });
}

let SupportedFiles = ['md', 'markdown', 'mmd', 'mkd', 'mdwn', 'mdown', 'mdx', '', 'mdtxt', 'mdtext', 'apib', 'rmarkdown', 'rmd', 'qmd', 'txt', 'text'];
if (supportTextBundle) SupportedFiles.push('textbundle');
if (supportTextPack) SupportedFiles.push('textpack');

function canOpenByTypora(filename) {
  if (!filename || filename[0] === '.') return false;
  const ext = path.extname(filename).replace(/^\./, '');
  return SupportedFiles.indexOf(ext.toLowerCase()) > -1;
}

function walk(rootPath, onFile, onDir) {
  const fsPlus = {
    stat: (p, cb) => fs.stat(p, cb),
    readdir: (p, cb) => fs.readdir(p, cb)
  };
  let shouldBreak;
  function walkNode(filename, parent) {
    return new Promise((resolve) => {
      if (filename[0] === '.' || filename === 'node_modules' || shouldBreak) return resolve();
      const childPath = path.join(parent, filename);
      statWrapper(fsPlus, childPath, (attr) => {
        if (!attr || attr.shouldIgnore) return resolve();
        if (attr.isDir) {
          if (onDir && onDir(childPath, filename, attr) === false) { shouldBreak = true; return resolve(); }
          walkFolder(childPath).then(resolve);
          return;
        }
        if (attr.isFile && onFile && onFile(childPath, filename, attr) === false) shouldBreak = true;
        return resolve();
      });
    });
  }
  function walkFolder(folder) {
    return new Promise((resolve) => {
      fsPlus.readdir(folder, (err, files) => {
        if (err) return resolve();
        Promise.all(files.map((f) => walkNode(f, folder))).then(resolve);
      });
    });
  }
  return new Promise((resolve) => {
    if (!rootPath) return resolve();
    walkFolder(rootPath).then(resolve);
  });
}

function listAllFiles(rootPath) {
  workspace_ = rootPath;
  const pathArray = [], fileArray = [], modifiedDateArray = [], isDirArray = [];
  let fetchedCount = 0, iterCount = 0, needBackEndQuery = false;
  watchFolder(rootPath);
  if (!rootPath) {
    self.postMessage({ type: 'initFileCache', detail: [pathArray, fileArray, modifiedDateArray, 0, isDirArray] });
    return;
  }
  const collect = (filepath, filename, attr, isDir) => {
    iterCount++;
    pathArray.push(filepath); fileArray.push(filename); modifiedDateArray.push(attr.mtime); isDirArray.push(!!isDir);
    fetchedCount++;
    if (fetchedCount > _MAX_COUNT || iterCount > _MAX_ITER) { needBackEndQuery = true; return false; }
  };
  walk(rootPath,
    (filepath, filename, attr) => collect(filepath, filename, attr, false),
    (dirpath, dirname, attr) => collect(dirpath, dirname, attr, true)
  ).then(() => {
    self.postMessage({
      type: 'initFileCache',
      detail: [pathArray, fileArray, modifiedDateArray, needBackEndQuery ? fetchedCount + 2 : fetchedCount, isDirArray]
    });
  });
}

function quickFind(rootPath, key) {
  if (!rootPath) return;
  curQueryKey_ = key;
  let hitCount = 0;
  const escaped = key.replace(/[*]/g, ' ').replace(/[\-\[\]\/\{\}\(\)\*\+\?\.\\\^\$\|]/g, '\\$&').split(/\s+/).join('.*');
  const reg = new RegExp(escaped, 'i');
  walk(rootPath, (filepath, filename) => {
    if (!curQueryKey_ || curQueryKey_ !== key) return false;
    if (canOpenByTypora(filename) && reg.exec(filename)) {
      hitCount++;
      if (hitCount > _MAX_QUERY_HIT) return false;
      self.postMessage({ type: 'queryMatch', detail: [[filepath]] });
    }
  }, () => {
    if (!curQueryKey_ || curQueryKey_ !== key) return false;
  }).then(() => {
    if (curQueryKey_ === key) self.postMessage({ type: 'queryEnd' });
  });
}

function stopQuery() { curQueryKey_ = undefined; }

function nodeInit(dirname) {
  // 重建版中依赖由 Node 直接解析，此函数保留 API 兼容性
  void dirname;
}

const api = {
  listAllFiles, quickFind, stopQuery, nodeInit,
  setSupportTextBundle: (v, p) => { supportTextBundle = v; supportTextPack = p; },
  setDefaultExtension: (v) => { if (SupportedFiles.indexOf(v) === -1) SupportedFiles.push(v); }
};

// 在 Electron/浏览器 Worker 中显式绑定到 self，避免全局作用域差异
if (typeof self !== 'undefined') {
  self.onmessage = (e) => {
    const command = e.data[0];
    const args = e.data.slice(1);
    if (api[command]) api[command].apply(null, args);
  };
}
