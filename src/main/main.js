/**
 * main.js — 学习用重建版 Electron 主进程
 *
 * 依据 REA 证据重建：
 *  - frame.js 中出现 JSBridge.invoke("app.openFileOrFolder"), ("app.openFolder"),
 *    ("dialog.showOpenDialog"), ("dialog.showSaveDialog")
 *  - window.html L322-350: 通过 --tyopt= 传入 dirname，并注入 node_modules.asar
 *  - frame.js listenIpc(): ipcRenderer.on("updateQuickOpenCache", ...)
 */
const { app, BrowserWindow, ipcMain, dialog, Menu, clipboard, nativeImage, shell } = require('electron');
const fs = require('fs');
const fsExtra = require('fs-extra');
const path = require('path');
const iconv = require('iconv-lite');
const { fileURLToPath } = require('url');
const { exec } = require('child_process');
const APP_VERSION = require('../../package.json').version;
const updater = require('./updater');
const { atomicWriteFile } = require('./fs-utils');
// 复用渲染进程的文案字典：主进程对话框标题/过滤器也随界面语言切换
const { lookup } = require('../renderer/i18n-dict');

// Windows 下 Chromium 的 GPU 合成器在窗口尺寸切换（最大化/还原/新窗口打开）时，
// 偶尔会提交一帧未初始化的后台缓冲，表现为窗口内容区瞬间变黑约 1-2 帧，
// 而标题栏/边框由 DWM 绘制不受影响——这正是录屏里看到的现象。
// 关闭 GPU 合成、改用软件合成可消除这类黑帧；再配合窗口背景色与后台节流开关，
// 避免窗口在尺寸变化/遮挡状态切换时暂停绘制。必须在 app ready 之前设置。
if (process.platform === 'win32') {
  // 关键：关闭 GPU 合成，改用软件合成，消除尺寸切换时的未初始化黑帧。
  app.commandLine.appendSwitch('disable-gpu-compositing');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
}

// Typora 使用自绘菜单，隐藏 Electron 默认的原生英文菜单栏（File/Edit/View/...）
Menu.setApplicationMenu(null);

// 多窗口管理：每个新建文档是独立窗口，互不覆盖
const windows = new Set();
// 文档路径 -> 所在窗口。同一文档再次打开时只显示原窗口，不重复开实例
const fileWindows = new Map();

function fileKey(filePath) {
  const full = path.resolve(String(filePath || ''));
  return (process.platform === 'win32' || process.platform === 'darwin') ? full.toLowerCase() : full;
}

function untrackWindow(win) {
  for (const [key, owner] of fileWindows) {
    if (owner === win) fileWindows.delete(key);
  }
}

function trackWindowFile(win, filePath) {
  if (!win || !filePath) return;
  const key = fileKey(filePath);
  for (const [existingKey, owner] of fileWindows) {
    if (owner === win && existingKey !== key) fileWindows.delete(existingKey);
  }
  fileWindows.set(key, win);
}

/** 若文档已在某个窗口打开，恢复并显示该窗口；返回命中的窗口 */
function revealWindowForFile(filePath) {
  const key = fileKey(filePath);
  const win = fileWindows.get(key);
  if (!win || win.isDestroyed()) {
    fileWindows.delete(key);
    return null;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return win;
}

function createWindow(options = {}) {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    icon: path.join(__dirname, '..', '..', 'build', 'icon.ico'),
    // 窗口背景与页面背景保持一致：Windows 下 DWM 在窗口尺寸变化/首次显示时
    // 会先用窗口背景色填充新区域，默认是白色。若页面是暗色主题，首帧会白闪。
    backgroundColor: '#ffffff',
    webPreferences: {
      nodeIntegration: true,      // 学习版简化；原版通过 preload + bridge 隔离
      nodeIntegrationInWorker: true, // Worker 中启用 Node（finder-worker 需要 require('fs'/'path')）
      sandbox: false,             // Electron 20+ 默认 sandbox:true 会禁用上面的 nodeIntegration
      contextIsolation: false,
      webSecurity: false
    }
  });

  // 拖放文档到窗口时，Chromium 默认会直接导航到 file:// 纯文本页面：
  // 菜单与所见即所得渲染都会丢失。这里拦截这类导航，改由应用自己打开。
  win.webContents.on('will-navigate', (event, targetUrl) => {
    guardDocumentNavigation(event, targetUrl);
  });
  win.webContents.on('will-frame-navigate', (event, details, targetUrl) => {
    guardDocumentNavigation(event, targetUrl);
  });
  win.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    const dropped = filePathFromUrl(targetUrl);
    if (dropped) openFilePathInNewWindow(dropped);
    else if (/^https?:\/\//i.test(String(targetUrl || ''))) {
      shell.openExternal(targetUrl).catch(() => {});
    }
    return { action: 'deny' };
  });

  // 所有窗口启动都是空白文档；blank=1 仅作为自动化识别窗口的标记。
  const query = options.blank ? { blank: '1' } : {};
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), { query });

  windows.add(win);
  win.on('closed', () => { windows.delete(win); untrackWindow(win); });
  installCloseGuard(win);
  return win;
}

// ---- 关闭窗口前的未保存提醒 ----
// 两条关闭路径（点窗口 X、菜单/Ctrl+W 走 IPC 再 win.close()）都会触发 'close' 事件，
// 因此在这里统一拦截。确认通过后用 closingApproved 标记放行，避免递归拦截。
const closingApproved = new WeakSet();

function installCloseGuard(win) {
  win.on('close', (event) => {
    if (closingApproved.has(win)) return;
    if (win.__closeGuardBusy) { event.preventDefault(); return; }
    event.preventDefault();
    win.__closeGuardBusy = true;

    (async () => {
      let dirty = false, file = '';
      try {
        // 第二个参数为 userGesture；executeJavaScript 返回的代码若本身是 Promise 会自动 await。
        const state = await win.webContents.executeJavaScript(
          'window.__docState ? window.__docState() : { dirty: false, file: "" }', true);
        dirty = !!(state && state.dirty);
        file = (state && state.file) || '';
      } catch (_) { /* 页面已无响应时按无改动处理，避免卡死关闭 */ }

      const approve = () => {
        closingApproved.add(win);
        win.close();
      };

      if (!dirty) { approve(); return; }

      const label = file ? path.basename(file) : mt('未命名');
      const message = mtf('文档「{name}」有未保存的修改，是否保存？', { name: label });
      const detail = mt('如果不保存，你的修改将会丢失。');
      let res;
      try {
        res = await dialog.showMessageBox(win, {
          type: 'question',
          buttons: [mt('保存'), mt('不保存'), mt('取消')],
          defaultId: 0,
          cancelId: 2,
          noLink: true,
          message,
          detail
        });
      } catch (_) { return; } // 对话框异常：保持窗口打开，交由用户重试

      const choice = res && typeof res.response === 'number' ? res.response : 2;
      if (choice === 2) return; // 取消：不关闭
      if (choice === 0) {
        // 保存：新文档会弹「另存为」，用户取消则 saveForClose 返回 false，保持窗口打开
        let saved = false;
        try {
          saved = await win.webContents.executeJavaScript(
            'window.__saveForClose ? window.__saveForClose() : false', true);
        } catch (_) {}
        if (!saved) return;
      }
      // 「不保存」或保存成功 → 关闭
      approve();
    })().catch(() => {}).finally(() => { win.__closeGuardBusy = false; });
  });
}

// ---- 拖放 md 文件到应用图标 / 双击关联文件 ----
// Windows：路径作为命令行参数传入（首次启动进 process.argv，已运行时进 second-instance 的 argv）
// macOS：Finder 拖到 Dock 图标走 open-file 事件
const OPENABLE_EXT = new Set(['.md', '.markdown', '.mmd', '.mkd', '.mdx', '.txt', '.text']);

/** 从 argv 中筛出真实存在的本地文档路径（跳过 Electron 开关、应用自身路径与目录参数） */
function extractFilePaths(argv) {
  return (argv || []).filter((arg) => {
    if (!arg || arg.startsWith('-') || !path.isAbsolute(arg)) return false;
    if (!OPENABLE_EXT.has(path.extname(arg).toLowerCase())) return false;
    try { return fs.statSync(arg).isFile(); } catch (e) { return false; }
  });
}

/** 把拖放触发的 file:// URL 还原为本地文档路径；非文档 URL 返回 null */
function filePathFromUrl(targetUrl) {
  try {
    if (!/^file:\/\//i.test(String(targetUrl || ''))) return null;
    const filePath = fileURLToPath(targetUrl);
    if (!OPENABLE_EXT.has(path.extname(filePath).toLowerCase())) return null;
    return fs.statSync(filePath).isFile() ? filePath : null;
  } catch (e) {
    return null;
  }
}

// will-navigate / will-frame-navigate 可能对同一次导航都触发，避免重复开窗口
let lastNavigationGuard = { file: '', at: 0 };
function guardDocumentNavigation(event, targetUrl) {
  const dropped = filePathFromUrl(targetUrl);
  if (!dropped) return;
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  const now = Date.now();
  if (lastNavigationGuard.file === dropped && now - lastNavigationGuard.at < 1500) return;
  lastNavigationGuard = { file: dropped, at: now };
  openFilePathInNewWindow(dropped);
}

/** 等页面就绪后再把路径发给渲染层，避免监听器尚未注册时丢失消息 */
function openFileInWindow(win, filePath) {
  if (!win || win.isDestroyed() || !win.webContents) return;
  // 立即登记，页面尚在加载时再次打开同一文件也能命中原窗口
  trackWindowFile(win, filePath);
  const send = () => { if (!win.isDestroyed()) win.webContents.send('app.openFilePath', filePath); };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
  else send();
}

/** 打开指定文档：已经打开则只显示原窗口，否则新开窗口，不覆盖用户当前编辑内容 */
function openFilePathInNewWindow(filePath) {
  const existing = revealWindowForFile(filePath);
  if (existing) return existing;
  const win = createWindow({ blank: true });
  openFileInWindow(win, filePath);
  return win;
}

// 单实例：应用已运行时再把文件拖到图标，由第二个实例把路径交给主实例
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (event, argv) => {
    const files = extractFilePaths(argv);
    if (files.length) {
      files.forEach((file) => openFilePathInNewWindow(file));
    } else {
      const existing = windows.values().next().value;
      if (existing && !existing.isDestroyed()) {
        if (existing.isMinimized()) existing.restore();
        existing.focus();
      } else createWindow();
    }
  });
}

app.whenReady().then(() => {
  // 清理旧版本启动时自动保存的示例/欢迎草稿，避免升级后仍反复弹恢复提示。
  purgeLegacyWelcomeDrafts();
  const files = extractFilePaths(process.argv);
  // 启动选项「重新打开上次使用的文件」：没有命令行文件时，取最近文件列表首个仍存在的文件。
  if (!files.length && readSettings().onLaunch === 'restore') {
    const last = (readRecent() || []).find((f) => f && fs.existsSync(f));
    if (last) files.push(last);
  }
  if (files.length) {
    // 第一个文件复用启动窗口，避免额外留下空白窗口；其余文件各开一个窗口
    const win = createWindow({ blank: true });
    openFileInWindow(win, files[0]);
    files.slice(1).forEach((file) => openFilePathInNewWindow(file));
  } else {
    createWindow();
  }
  // 已安装版本默认静默检查更新；开发/自动化环境不联网，避免测试被网络阻塞。
  if (app.isPackaged && !process.env.JIANDU_NO_AUTO_UPDATE && readSettings().autoCheckUpdate !== false) {
    setTimeout(() => {
      updater.checkForUpdates(APP_VERSION).then((result) => {
        if (result && result.ok && result.updateAvailable) {
          windows.forEach((win) => {
            if (win && !win.isDestroyed() && win.webContents) win.webContents.send('update.available', result);
          });
        }
      }).catch(() => {});
    }, 8000);
  }
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (app.isReady()) openFilePathInNewWindow(filePath);
  else app.whenReady().then(() => openFilePathInNewWindow(filePath));
});

// 主题切换后同步窗口底色：DWM 在最大化/还原时会用该颜色填充尚未重绘的区域
ipcMain.handle('window.setBackgroundColor', (event, color) => {
  const win = winFromEvent(event);
  if (!win || win.isDestroyed()) return { ok: false };
  if (typeof color !== 'string' || !/^#[0-9a-fA-F]{3,8}$/.test(color)) return { ok: false };
  try { win.setBackgroundColor(color); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});

// 「文件 → 关闭」/「全部保存」/「切换开发者工具」：按事件来源定位窗口，不误伤其它窗口
ipcMain.handle('window.close', (event) => {
  const win = winFromEvent(event);
  if (win && !win.isDestroyed()) win.close();
  return { ok: true };
});
ipcMain.handle('window.saveAll', (event) => {
  let count = 0;
  windows.forEach((win) => {
    if (win && !win.isDestroyed() && win.webContents) { win.webContents.send('app.save'); count++; }
  });
  return { ok: true, count };
});
ipcMain.handle('window.toggleDevTools', (event) => {
  const win = winFromEvent(event);
  if (win && !win.isDestroyed()) win.webContents.toggleDevTools();
  return { ok: true };
});
ipcMain.handle('app.print', async (event) => {
  const win = winFromEvent(event);
  if (!win || win.isDestroyed()) return { ok: false, error: mt('窗口不可用') };
  try { await win.webContents.print({ printBackground: true }); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('export.pdf', async (event, options) => {
  const win = winFromEvent(event);
  if (!win || win.isDestroyed()) return { canceled: true };
  const res = await dialog.showSaveDialog(win, {
    filters: [{ name: 'PDF', extensions: ['pdf'] }, { name: 'All Files', extensions: ['*'] }]
  });
  if (res.canceled || !res.filePath) return { canceled: true };
  try {
    const mm = Math.max(0, Number(options && options.margin) || 0);
    // Electron printToPDF 的 margins 必须是数字（toFixed 返回字符串会报 margins.top must be a number）
    const inch = Number((mm / 25.4).toFixed(4));
    const data = await win.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: !mm,
      margins: mm ? { top: inch, bottom: inch, left: inch, right: inch } : undefined
    });
    await atomicWriteFile(res.filePath, data);
    return { ok: true, file: res.filePath };
  } catch (e) { return { ok: false, error: e.message }; }
});
// Word (.docx)：把渲染后的 HTML 转成最小 OOXML 文档
ipcMain.handle('export.docx', async (event, payload) => {
  try {
    const win = winFromEvent(event);
    const res = await dialog.showSaveDialog(win, {
      filters: [{ name: mt('Word 文档'), extensions: ['docx'] }, { name: 'All Files', extensions: ['*'] }]
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    const { createDocx, defaultResolveImage } = require('./docx');
    const html = payload && payload.html ? payload.html : '';
    // 相对图片路径以当前文档目录为基准；绝对 / file:// / data: 路径由 defaultResolveImage 直接处理
    const baseDir = (payload && payload.baseDir) || '';
    const buf = createDocx(html, payload && payload.title ? payload.title : '', {
      resolveImage: (src) => defaultResolveImage(src, baseDir)
    });
    await atomicWriteFile(res.filePath, buf);
    return { ok: true, file: res.filePath };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 图片导出辅助：注入 MathJax / 等待排版 / 等待图片加载（独立模块便于验证）
const { buildMathExportHTML, waitForMathTypeset, waitForImages } = require('./export-image');

// 导出为图片：用 offscreen BrowserWindow 渲染 HTML 后截图
ipcMain.handle('export.image', async (event, payload) => {
  const win = winFromEvent(event);
  if (!win) return { ok: false, error: mt('窗口不可用') };
  let shot = null;
  let tempFile = '';
  try {
    const fmt = (payload && payload.format === 'jpeg') ? 'jpeg' : 'png';
    const res = await dialog.showSaveDialog(win, {
      filters: [{ name: fmt === 'png' ? mt('PNG 图片') : mt('JPEG 图片'), extensions: [fmt] }]
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    shot = new BrowserWindow({
      width: 1000, height: 1400, show: false,
      webPreferences: {
        nodeIntegration: false, contextIsolation: true, offscreen: true,
        webSecurity: false // 离屏页需要加载文档目录下的本地图片（file://）
      }
    });
    // 用临时文件而非 data: URL：data: 源无法加载 file:// 图片
    tempFile = path.join(app.getPath('userData'), 'jiandu-export-' + Date.now() + '.html');
    fs.writeFileSync(tempFile, buildMathExportHTML(payload && payload.html ? payload.html : '<html><body></body></html>'), 'utf8');
    await shot.loadFile(tempFile);
    await waitFor(() => shot.webContents && !shot.webContents.isLoading(), 8000);
    await waitForMathTypeset(shot.webContents, 8000);
    await waitForImages(shot.webContents, 6000);
    const size = await shot.webContents.executeJavaScript('({w: Math.max(document.body.scrollWidth, 900), h: Math.max(document.body.scrollHeight, 600)})');
    await shot.setContentSize(Math.min(size.w + 40, 3000), Math.min(size.h + 40, 8000));
    const image = await shot.webContents.capturePage();
    const data = fmt === 'jpeg' ? image.toJPEG(92) : image.toPNG();
    await atomicWriteFile(res.filePath, data);
    return { ok: true, file: res.filePath };
  } catch (e) { return { ok: false, error: e.message }; }
  finally {
    if (shot && !shot.isDestroyed()) shot.destroy();
    if (tempFile) { try { fs.unlinkSync(tempFile); } catch (_) {} }
  }
});
/**
 * 导出 HTML / 图片时把本地图片引用内嵌为 data URL，让导出文件脱离原目录也能显示。
 * http(s)、data、blob 等远程/已内嵌资源保持原样；超过 20MB 的图片跳过，避免产出超大 HTML。
 */
const EXPORT_IMAGE_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.bmp': 'image/bmp', '.webp': 'image/webp', '.svg': 'image/svg+xml'
};
function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}
ipcMain.handle('export.inlineImages', async (event, payload) => {
  try {
    const html = String((payload && payload.html) || '');
    const baseDir = String((payload && payload.baseDir) || '');
    // 同时支持 src="带 空格.png"、src='...' 与无引号 src，避免导出后找不到图片。
    const re = /(<img\b[^>]*?\bsrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))([^>]*>)/gi;
    const matches = [];
    let match;
    while ((match = re.exec(html))) {
      const rawSrc = match[2] != null ? match[2] : (match[3] != null ? match[3] : match[4]);
      const quote = match[2] != null ? '"' : (match[3] != null ? "'" : '');
      matches.push({ start: match.index, end: match.index + match[0].length,
        prefix: match[1], quote, rawSrc, suffix: match[5], full: match[0] });
    }
    let rewritten = html;
    let offset = 0;
    for (const item of matches) {
      let replacement = item.full;
      let src = decodeHtmlEntities(item.rawSrc);
      if (!/^(?:data|https?|blob|cid):/i.test(src)) {
        try { src = decodeURIComponent(src); } catch (_) { /* 保留原样 */ }
        const local = path.isAbsolute(src) ? src : path.resolve(baseDir || process.cwd(), src);
        const mime = EXPORT_IMAGE_MIME[path.extname(local).toLowerCase()];
        if (mime) {
          try {
            const buf = await fs.promises.readFile(local);
            if (buf.length <= 20 * 1024 * 1024) {
              replacement = item.prefix + item.quote + 'data:' + mime + ';base64,' + buf.toString('base64') + item.quote + item.suffix;
            }
          } catch (_) { /* 图片不存在时保留原引用 */ }
        }
      }
      const start = item.start + offset;
      const end = item.end + offset;
      rewritten = rewritten.slice(0, start) + replacement + rewritten.slice(end);
      offset += replacement.length - (item.end - item.start);
    }
    return { ok: true, html: rewritten };
  } catch (e) { return { ok: false, error: e.message }; }
});

function waitFor(fn, timeout) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      let ok = false;
      try { ok = fn(); } catch (_) {}
      if (ok) return resolve();
      if (Date.now() - start > timeout) return reject(new Error('timeout'));
      setTimeout(tick, 60);
    };
    tick();
  });
}
ipcMain.handle('app.openExternal', async (event, url) => {
  try { await shell.openExternal(String(url || '')); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});
app.on('activate', () => { if (windows.size === 0) createWindow(); });

/** 从 IPC 事件来源定位触发窗口（多窗口下不能用全局单窗口） */
function winFromEvent(event) {
  return BrowserWindow.fromWebContents(event.sender) || (windows.values().next().value || null);
}

// ---- 窗口操作 IPC ----
// 「新建」Ctrl+N：打开独立的空白新窗口
ipcMain.handle('window.new', (event) => {
  const win = createWindow({ blank: true });
  return { ok: true, id: win.id };
});

// 渲染层捕获到拖入窗口的文档后，统一由主进程新开编辑器窗口打开
ipcMain.handle('window.openFile', (event, filePath) => {
  const files = extractFilePaths([filePath]);
  if (!files.length) return { ok: false, error: mt('不是可打开的本地 Markdown 文档') };
  const win = openFilePathInNewWindow(files[0]);
  return { ok: true, id: win.id, file: files[0] };
});

// 渲染层通过菜单「打开 / 另存为」切换当前文档时同步映射，保证再次打开能定位到它
ipcMain.on('file.track', (event, filePath) => {
  const win = winFromEvent(event);
  if (win && typeof filePath === 'string' && path.isAbsolute(filePath)) trackWindowFile(win, filePath);
});

// 「新建窗口」Ctrl+Shift+N：把当前内容在新窗口再开一份
ipcMain.handle('window.newWithContent', async (event, content) => {
  const win = createWindow({ blank: true });
  win.webContents.once('did-finish-load', () => {
    win.webContents.send('load-content', content);
  });
  return { ok: true, id: win.id };
});

// ---- 文件与目录 IPC ----
ipcMain.handle('dialog.showOpenDialog', async (event, options) => {
  const opts = Object.assign({
    properties: ['openFile'],
    filters: [
      { name: 'Markdown', extensions: ['md', 'markdown', 'mmd', 'mkd', 'mdx', 'txt', 'text'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  }, options || {});
  const res = await dialog.showOpenDialog(winFromEvent(event), opts);
  return { filePaths: res.filePaths || [], canceled: res.canceled };
});

ipcMain.handle('dialog.showSaveDialog', async (event, options) => {
  const res = await dialog.showSaveDialog(winFromEvent(event), Object.assign({
    properties: ['saveFile', 'showOverwriteConfirmation'],
    filters: [
      { name: 'Markdown', extensions: ['md'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  }, options || {}));
  return { filePath: res.filePath, canceled: res.canceled };
});

ipcMain.handle('app.openFileOrFolder', async (event, target) => {
  // 对应 frame.js: JSBridge.invoke("app.openFileOrFolder", e, {mountFolder:...})
  if (!target) return { ok: false };
  try {
    const stat = await fs.promises.stat(target.filePath || target);
    return { ok: true, isDir: stat.isDirectory() };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('app.openFolder', async (event, folder) => {
  return { ok: true, folder };
});

// ---- 编码与行尾：读文件时按指定编码解码，写回时沿用原编码/行尾 ----
const ENCODING_ALIASES = {
  'utf-8': 'utf8', utf8: 'utf8', 'utf-8-bom': 'utf8',
  gbk: 'gb18030', gb2312: 'gb18030', gb18030: 'gb18030',
  big5: 'big5', 'utf-16le': 'utf16le', 'utf-16be': 'utf16be',
  'shift_jis': 'shift_jis', shiftjis: 'shift_jis',
  'euc-jp': 'euc-jp', 'euc-kr': 'euc-kr',
  'windows-1252': 'windows-1252', 'iso-8859-1': 'latin1', latin1: 'latin1'
};
function normalizeEncoding(enc) {
  const key = String(enc || 'utf-8').toLowerCase();
  return ENCODING_ALIASES[key] || 'utf8';
}
function decodeBuffer(buf, enc) {
  const key = String(enc || 'utf-8').toLowerCase();
  let text = iconv.decode(buf, normalizeEncoding(key));
  if (key === 'utf-8' || key === 'utf-8-bom') text = text.replace(/^\uFEFF/, '');
  return text;
}
function encodeText(text, enc) {
  const key = String(enc || 'utf-8').toLowerCase();
  const body = iconv.encode(String(text), normalizeEncoding(key));
  return key === 'utf-8-bom' ? Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), body]) : body;
}
function detectLineEnding(text) {
  if (/\r\n/.test(text)) return 'crlf';
  if (/\n/.test(text) || /\r/.test(text)) return 'lf';
  return 'auto';
}
function applyLineEnding(text, mode) {
  if (mode === 'crlf') return String(text).replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
  if (mode === 'lf') return String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return String(text);
}
function detectEncoding(buf) {
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return 'utf-8-bom';
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) return 'utf-16le';
  if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) return 'utf-16be';
  return 'utf-8';
}

ipcMain.handle('fs.readFile', async (event, filePath, options) => {
  try {
    const buf = await fs.promises.readFile(filePath);
    let enc = (typeof options === 'string') ? options : ((options && options.encoding) || 'auto');
    if (!enc || enc === 'auto') enc = detectEncoding(buf);
    const content = decodeBuffer(buf, enc);
    return { ok: true, content, encoding: enc, lineEnding: detectLineEnding(content) };
  } catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('fs.writeFile', async (event, filePath, content, options) => {
  try {
    const opts = options && typeof options === 'object' ? options : {};
    const text = applyLineEnding(content, opts.lineEnding || 'auto');
    await atomicWriteFile(filePath, encodeText(text, opts.encoding || 'utf-8'));
    return { ok: true };
  } catch (e) { return { ok: false, error: e.message }; }
});

// ---- 文件树操作：新建 / 重命名 / 移动 / 删除（含回收站） ----
ipcMain.handle('fs.create', async (event, payload) => {
  try {
    const target = String((payload && payload.path) || '');
    if (!target) return { ok: false, error: mt('缺少路径') };
    const isDir = !!(payload && payload.isDir);
    if (fs.existsSync(target)) return { ok: false, error: mt('目标已存在') };
    fsExtra.ensureDirSync(path.dirname(target));
    if (isDir) fs.mkdirSync(target);
    else fs.writeFileSync(target, (payload && payload.content) || '', 'utf-8');
    return { ok: true, path: target, isDir };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('fs.rename', async (event, payload) => {
  try {
    const from = String((payload && payload.from) || '');
    const to = String((payload && payload.to) || '');
    if (!from || !to || from === to) return { ok: false, error: mt('路径无效') };
    if (!fs.existsSync(from)) return { ok: false, error: mt('源文件不存在') };
    if (fs.existsSync(to)) return { ok: false, error: mt('目标已存在') };
    fs.renameSync(from, to);
    return { ok: true, from, to };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('fs.moveToTrash', async (event, target) => {
  try {
    // Windows 下 shell.trashItem 要求绝对路径与原生分隔符，混合 / \ 会报 Failed to parse path
    const p = path.resolve(String(target || ''));
    if (!p || !fs.existsSync(p)) return { ok: false, error: mt('目标不存在') };
    // shell.trashItem 把文件移到系统回收站，可恢复；失败时降级为直接删除
    if (shell.trashItem) {
      try { await shell.trashItem(p); return { ok: true, path: p, trashed: true }; }
      catch (_) { /* 降级为直接删除 */ }
    }
    fsExtra.removeSync(p);
    return { ok: true, path: p, trashed: false };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('fs.listDir', async (event, folder) => {
  try {
    const items = fs.readdirSync(folder, { withFileTypes: true }).map((d) => ({
      name: d.name, isDir: d.isDirectory(), path: path.join(folder, d.name)
    }));
    return { ok: true, items };
  } catch (e) { return { ok: false, error: e.message }; }
});

// ---- 最近打开文件（独立于 Typora，保存在本重建版 userData） ----
function recentFile() { return path.join(app.getPath('userData'), 'jiandu', 'recent.json'); }
function readRecent() {
  try { return JSON.parse(fs.readFileSync(recentFile(), 'utf-8')).files || []; }
  catch (e) { return []; }
}
function pushRecent(filePath) {
  try {
    const files = readRecent().filter((f) => f !== filePath);
    files.unshift(filePath);
    fsExtra.ensureDirSync(path.dirname(recentFile()));
    fs.writeFileSync(recentFile(), JSON.stringify({ files: files.slice(0, 50) }, null, 2), 'utf-8');
    return true;
  } catch (e) { return false; }
}
ipcMain.handle('recent.list', async () => ({ ok: true, files: readRecent() }));
ipcMain.handle('recent.add', async (event, filePath) => ({ ok: pushRecent(filePath) }));
ipcMain.handle('recent.clear', async () => {
  try { fs.writeFileSync(recentFile(), JSON.stringify({ files: [] }, null, 2), 'utf-8'); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});

// ---- 偏好设置与图片 IPC ----
// 只写本重建版自己的配置，不修改用户机器上的 Typora 配置。
const DEFAULT_SETTINGS = {
  language: 'system',                      // system / zh-CN / en-US（界面语言）
  image_save_location: '',                 // '', folder, per-file-assert, custom, upload
  custom_image_save_location: './${filename}',
  no_image_move_for_local: false,          // UI「将上述规则应用到本地图片」取反显示
  apply_image_move_for_web: false,
  use_relative_path_for_img: false,
  allow_image_upload: true,
  autoEscapeImageURL: false,
  image_uploader: '',                      // '' 或 custom
  customImageUploader: '',
  // 界面状态（本重建版自有，与 Typora 配置无关）
  sidebarWidth: 260,
  sidebarShown: true,
  theme: 'github',
  themeLight: 'github',             // 浅色模式主题
  themeDark: 'dark',                // 深色模式主题
  themeFollowSystem: false,         // 跟随系统明暗
  userCss: '',                      // 用户 CSS 片段
  typewriterMode: false,
  autoSave: true,                  // 自动保存草稿开关
  autoSaveInterval: 30,            // 草稿自动保存间隔（秒）
  saveOnSwitch: true,              // 切换文件时自动保存草稿
  recoverDrafts: true,             // 启动时提示恢复草稿
  autoCheckUpdate: true,           // 已安装版本启动时静默检查 GitHub Releases
  onLaunch: 'new',                 // 启动时：new / restore
  defaultTab: 'files',             // 启动侧栏：outline / files
  defaultLineEnding: 'auto',       // 默认行尾：auto / lf / crlf
  defaultEncoding: 'utf-8',        // 新建文档默认编码
  spellCheck: false,               // 拼写检查（P2-5 使用）
  readingSpeed: 300,               // 阅读速度（字/分钟）
  fontSize: 14,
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

function settingsFile() {
  return path.join(app.getPath('userData'), 'jiandu', 'preferences.json');
}
function themesDir() {
  const dir = path.join(app.getPath('userData'), 'jiandu', 'themes');
  fsExtra.ensureDirSync(dir);
  return dir;
}

// ---- 主题包：用户目录中的 CSS 文件，可导入/删除/读取 ----
ipcMain.handle('theme.list', async () => {
  try {
    const names = fs.readdirSync(themesDir())
      .filter((f) => /\.css$/i.test(f))
      .map((f) => f.replace(/\.css$/i, ''));
    return { ok: true, themes: names, builtin: ['github', 'whitey', 'newsprint', 'pixyll', 'night', 'dark', 'light'] };
  } catch (e) { return { ok: false, error: e.message, themes: [] }; }
});
ipcMain.handle('theme.get', async (event, name) => {
  try {
    const safe = path.basename(String(name || ''));
    if (!safe || !/\.css$/i.test(safe) && !/^[a-z0-9-_]+$/i.test(safe)) return { ok: false };
    const file = path.join(themesDir(), safe + (/\.css$/i.test(safe) ? '' : '.css'));
    if (!fs.existsSync(file)) return { ok: false };
    return { ok: true, css: fs.readFileSync(file, 'utf-8') };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('theme.import', async (event) => {
  const win = winFromEvent(event);
  const res = await dialog.showOpenDialog(win, {
    title: mt('导入主题 CSS'), properties: ['openFile'],
    filters: [{ name: mt('CSS 主题'), extensions: ['css'] }, { name: mt('所有文件'), extensions: ['*'] }]
  });
  if (res.canceled || !res.filePaths[0]) return { canceled: true };
  try {
    const src = res.filePaths[0];
    const name = path.basename(src, path.extname(src)).replace(/[^a-z0-9-_]/gi, '-');
    const css = fs.readFileSync(src, 'utf-8');
    fs.writeFileSync(path.join(themesDir(), name + '.css'), css, 'utf-8');
    return { ok: true, name, css };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('theme.delete', async (event, name) => {
  try {
    const safe = path.basename(String(name || '')).replace(/\.css$/i, '');
    if (!safe || ['github', 'whitey', 'newsprint', 'pixyll', 'night', 'dark', 'light'].indexOf(safe) >= 0) return { ok: false, error: mt('内置主题不能删除') };
    const file = path.join(themesDir(), safe + '.css');
    if (fs.existsSync(file)) fs.unlinkSync(file);
    return { ok: true };
  } catch (e) { return { ok: false, error: e.message }; }
});

/** 安装器语言选择页写入的语言（$INSTDIR\install-language.txt），仅作为首次启动默认值 */
function installedLanguage() {
  try {
    const f = path.join(path.dirname(app.getPath('exe')), 'install-language.txt');
    if (!fs.existsSync(f)) return null;
    const v = fs.readFileSync(f, 'utf-8').trim();
    return (v === 'zh-CN' || v === 'en-US') ? v : null;
  } catch (e) {
    return null;
  }
}

function readSettings() {
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf-8')) || {};
  } catch (e) { /* 首次启动无偏好文件 */ }
  const result = Object.assign({}, DEFAULT_SETTINGS, saved);
  // 安装语言仅作首次默认：用户一旦在偏好设置里保存过 language 就完全以其为准
  if (!Object.prototype.hasOwnProperty.call(saved, 'language')) {
    const installed = installedLanguage();
    if (installed) result.language = installed;
  }
  return result;
}

function writeSettings(partial) {
  const next = Object.assign(readSettings(), partial || {});
  fsExtra.ensureDirSync(path.dirname(settingsFile()));
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2), 'utf-8');
  windows.forEach((win) => {
    if (win && !win.isDestroyed() && win.webContents) win.webContents.send('settings.changed', next);
  });
  return next;
}

// ---- 多语言：主进程对话框标题/过滤器按界面语言翻译 ----
function normalizeLocale(raw) {
  const s = String(raw || '').toLowerCase().replace(/_/g, '-');
  return s.indexOf('zh') === 0 ? 'zh-CN' : 'en-US';
}
/** 主进程当前生效语言（用户设置优先，system 回退 app.getLocale） */
function mainLocale() {
  const setting = readSettings().language || 'system';
  if (setting === 'zh-CN' || setting === 'en-US') return setting;
  return normalizeLocale(app.getLocale && app.getLocale());
}
/** 主进程翻译：中文模式原文返回；英文模式查字典、未翻译回退中文 */
function mt(text) {
  return mainLocale() === 'en-US' ? lookup(text) : text;
}
/** 带占位符的主进程翻译：{name} 等变量在翻译后替换 */
function mtf(text, vars) {
  let out = mt(text);
  Object.keys(vars || {}).forEach((k) => {
    out = out.split('{' + k + '}').join(String(vars[k]));
  });
  return out;
}

// 供渲染进程读取系统语言（跟随系统时以 app.getLocale 为准）
ipcMain.handle('locale.getSystem', async () => {
  const raw = (app.getLocale && app.getLocale()) || '';
  return { locale: raw, normalized: normalizeLocale(raw), languages: (app.getPreferredSystemLanguages && app.getPreferredSystemLanguages()) || [raw] };
});

/**
 * 未配置保存位置时的默认图片目录。
 * 行为参照 Typora 的 user-images 约定，但目录完全属于本重建版，
 * 不使用 %APPDATA%\\Typora，也不读写用户机器上的 Typora 配置。
 */
function defaultUserImageDir() {
  return path.join(app.getPath('userData'), 'user-images');
}

ipcMain.handle('settings.get', async () => ({
  settings: readSettings(),
  userImageDir: defaultUserImageDir(),
  file: settingsFile()
}));

ipcMain.handle('settings.set', async (event, partial) => writeSettings(partial));

// ---- 在线更新：数据全部来自本项目公开的 GitHub Releases ----
ipcMain.handle('update.check', async (event, options) => {
  return updater.checkForUpdates(APP_VERSION, options || {});
});

ipcMain.handle('update.download', async (event, info) => {
  try {
    return await updater.downloadUpdate(info, (progress) => {
      windows.forEach((win) => {
        if (win && !win.isDestroyed() && win.webContents) win.webContents.send('update.progress', progress);
      });
    });
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
});

ipcMain.handle('update.install', async (event, filePath) => {
  if (process.env.JIANDU_UPDATE_TEST === '1') return await updater.installUpdate(filePath);
  const win = winFromEvent(event);
  const answer = await dialog.showMessageBox(win || BrowserWindow.getFocusedWindow(), {
    type: 'info',
    buttons: [mt('立即升级'), mt('稍后')],
    defaultId: 0,
    cancelId: 1,
    message: mt('升级前请先保存文档。点击「立即升级」后将启动安装程序并退出简牍。'),
    detail: mtf('安装程序已下载到：{path}', { path: String(filePath || '') })
  });
  if (answer.response !== 0) return { ok: false, canceled: true };
  let launched;
  try {
    launched = await updater.installUpdate(filePath);
  } catch (e) {
    launched = { ok: false, error: String(e && e.message || e) };
  }
  if (launched.ok && !launched.dryRun) setTimeout(() => app.exit(0), 600);
  return launched;
});

// ---- 自动保存草稿：崩溃/未保存内容恢复到 userData（不改动用户文件） ----
// 草稿按「文档路径」hash 命名；无路径的新文档用 'untitled'。
function draftsDir() {
  return path.join(app.getPath('userData'), 'jiandu', 'drafts');
}
function draftKey(filePath) {
  if (!filePath) return 'untitled';
  const crypto = require('crypto');
  return crypto.createHash('md5').update(fileKey(filePath)).digest('hex');
}
function draftFiles(force) {
  try { return (force || readSettings().autoSave !== false) ? fsExtra.readdirSync(draftsDir()) : []; }
  catch (e) { return []; }
}

/** 旧版启动欢迎页被自动保存下来的草稿：无文档路径且内容含示例标题/文案 */
function isLegacyWelcomeDraft(data) {
  if (!data || data.filePath) return false;
  const md = String(data.content || '');
  return /^#\s+(欢迎|Welcome)\s*$/m.test(md)
    && /(学习用途|learning-oriented)/i.test(md)
    && /(已复现的核心行为|Core behaviors reproduced)/i.test(md);
}

/** 启动时一次性清理历史欢迎草稿；真实的未保存文档草稿不受影响 */
function purgeLegacyWelcomeDrafts() {
  for (const name of draftFiles(true)) {
    if (!/\.json$/.test(name)) continue;
    const target = path.join(draftsDir(), name);
    try {
      if (isLegacyWelcomeDraft(JSON.parse(fs.readFileSync(target, 'utf-8')))) {
        fs.unlinkSync(target);
      }
    } catch (e) { /* 忽略损坏的草稿文件 */ }
  }
}

ipcMain.handle('draft.save', async (event, payload) => {
  try {
    const dir = draftsDir();
    fsExtra.ensureDirSync(dir);
    const key = draftKey(payload && payload.filePath);
    const target = path.join(dir, key + '.json');
    await atomicWriteFile(target, JSON.stringify({
      filePath: (payload && payload.filePath) || '',
      content: (payload && payload.content) || '',
      title: (payload && payload.title) || '',
      savedAt: Date.now()
    }, null, 2));
    return { ok: true, key, file: target };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('draft.load', async (event, filePath) => {
  try {
    const target = path.join(draftsDir(), draftKey(filePath) + '.json');
    if (!fs.existsSync(target)) return { ok: false, notFound: true };
    const data = JSON.parse(fs.readFileSync(target, 'utf-8'));
    // 兼容尚未经过启动清理的窗口（如第二实例）：旧欢迎草稿直接丢弃，不打扰用户。
    if (isLegacyWelcomeDraft(data)) {
      try { fs.unlinkSync(target); } catch (e) {}
      return { ok: false, notFound: true };
    }
    return { ok: true, draft: data };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('draft.clear', async (event, filePath) => {
  try {
    const target = path.join(draftsDir(), draftKey(filePath) + '.json');
    if (fs.existsSync(target)) fs.unlinkSync(target);
    return { ok: true };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('draft.list', async () => {
  const out = [];
  for (const name of draftFiles()) {
    if (!/\.json$/.test(name)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(draftsDir(), name), 'utf-8'));
      if (isLegacyWelcomeDraft(data)) continue;
      out.push({ filePath: data.filePath || '', title: data.title || '', savedAt: data.savedAt || 0 });
    } catch (e) { /* 忽略损坏的草稿 */ }
  }
  out.sort((a, b) => b.savedAt - a.savedAt);
  return { ok: true, drafts: out };
});

ipcMain.handle('dialog.selectFolder', async (event, initialPath) => {
  const res = await dialog.showOpenDialog(winFromEvent(event), {
    properties: ['openDirectory'],
    defaultPath: initialPath && fs.existsSync(initialPath) ? initialPath : undefined
  });
  return { canceled: res.canceled, filePaths: res.filePaths || [] };
});

ipcMain.handle('image.saveClipboard', async (event, opts) => {
  try {
    const img = clipboard.readImage();
    if (!img || img.isEmpty()) return { ok: false, error: mt('剪贴板中没有图片') };
    if (!opts || !opts.dir || !opts.filename) return { ok: false, error: mt('缺少保存路径') };
    await fs.promises.mkdir(opts.dir, { recursive: true });
    const target = path.join(opts.dir, opts.filename);
    await fs.promises.writeFile(target, img.toPNG());
    return { ok: true, path: target };
  } catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('image.saveLocalFile', async (event, opts) => {
  try {
    if (!opts || !opts.source || !opts.dir || !opts.filename) return { ok: false, error: mt('参数不完整') };
    await fs.promises.mkdir(opts.dir, { recursive: true });
    const target = path.join(opts.dir, opts.filename);
    if (opts.move) {
      try { await fs.promises.rename(opts.source, target); }
      catch (e) { if (e.code === 'EXDEV') await fsExtra.move(opts.source, target, { overwrite: true }); else throw e; }
    } else {
      await fsExtra.copy(opts.source, target, { overwrite: true });
    }
    return { ok: true, path: target };
  } catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('image.download', async (event, opts) => {
  try {
    if (!opts || !opts.url || !opts.dir || !opts.filename) return { ok: false, error: mt('参数不完整') };
    const res = await fetch(opts.url);
    if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
    const buf = Buffer.from(await res.arrayBuffer());
    await fs.promises.mkdir(opts.dir, { recursive: true });
    const target = path.join(opts.dir, opts.filename);
    await fs.promises.writeFile(target, buf);
    return { ok: true, path: target };
  } catch (e) { return { ok: false, error: e.message }; }
});

/** 自定义图片上传命令：支持 {file} 占位符，从 stdout 中提取第一个图片 URL */
ipcMain.handle('image.upload', async (event, opts) => {
  try {
    const cmd = String((opts && opts.command) || '').trim();
    const file = String((opts && opts.file) || '');
    if (!cmd || !file) return { ok: false, error: mt('未配置上传命令') };
    const full = cmd.indexOf('{file}') > -1
      ? cmd.replace(/\{file\}/g, JSON.stringify(file))
      : cmd + ' ' + JSON.stringify(file);
    const out = await new Promise((resolve, reject) => {
      exec(full, { maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || err.message));
        else resolve(String(stdout || ''));
      });
    });
    const m = /(https?:\/\/[^\s"'<>)]+)/.exec(out);
    if (!m) return { ok: false, error: mt('上传命令未返回图片 URL：') + out.slice(0, 200) };
    return { ok: true, url: m[1], output: out };
  } catch (e) { return { ok: false, error: e.message }; }
});

// 主进程向所有窗口广播文件缓存更新（对应 listenIpc 的 updateQuickOpenCache）
function broadcastQuickOpenCache(toDel, toAdd, group) {
  windows.forEach((win) => {
    if (win && !win.isDestroyed() && win.webContents) {
      win.webContents.send('updateQuickOpenCache', { toDel, toAdd, group });
    }
  });
}

