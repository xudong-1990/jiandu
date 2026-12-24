/**
 * app.js — 单页 WYSIWYG + 左下角源码/预览切换
 * 串联 Editor（同页块级渲染 + 大纲）与 FileManager（文件树 / QuickOpen）
 */
const { ipcRenderer, clipboard } = require('electron');
const path = require('path');
const { Editor } = require('./editor');
const { FileManager } = require('./file-manager');
const { initMenu, refreshAvailability, refreshDynamicMenus, rebuildForLanguage } = require('./menu');
const { initEditorContextMenu } = require('./context-menu');
const { initTableDialog, openTableDialog, isTableDialogOpen } = require('./table-dialog');
const { initTableContextMenu } = require('./table-context');
const { FindReplace } = require('./find-replace');
const { initImageSettings } = require('./image-settings');
const { initFormatCommands } = require('./format-commands');
const { md: markdownIt } = require('./render-engine');
const stats = require('./stats');
const { initAutoSave } = require('./autosave');
const { initPrefs } = require('./prefs');
const { initFileOps } = require('./file-ops');
const themes = require('./theme');
const { initSourceHighlight } = require('./source-highlight');
const smartTyping = require('./smart-typing');
const emojiComplete = require('./emoji-complete');
const i18n = require('./i18n');
const { t, tf } = i18n;
window.__i18n = i18n; // 自动化验证 / 调试

// 尽早用默认语言初始化 i18n：菜单/静态 DOM 首帧即为正确语言。
// 系统语言由主进程在窗口创建前注入 __JIANDU_SYSTEM_LOCALE__，Web 端回退 navigator.language。
i18n.init('system');

let appVersion = '0.1.0';
try { appVersion = require('../../package.json').version || appVersion; } catch (_) {}

let currentFile = null;
let currentEncoding = 'utf-8';       // 当前文档编码（保存时沿用）
let currentLineEnding = 'auto';      // 当前文档行尾：auto / lf / crlf
let mode = 'preview'; // 'preview' | 'source'
// 文档「已保存基线」：与 autoSave 的草稿基线独立。
// 关闭窗口时需要判断的是「用户文档相对上次打开/保存是否改过」，而不是「草稿是否落盘」。
let savedBaseline = null;
let uiSettings = {
  sidebarWidth: 260,
  sidebarShown: true,
  theme: 'github',
  typewriterMode: false
};
let focusMode = false;
let lastTypewriterAt = 0;

// 窗口尺寸变化时短暂禁用 CSS 过渡：最大化/还原时窗口在重绘，
// 若同时有宽度/透明度/背景色过渡在跑，会叠成肉眼可见的一闪。
let resizingTimer = null;
window.addEventListener('resize', () => {
  document.body.classList.add('resizing');
  clearTimeout(resizingTimer);
  resizingTimer = setTimeout(() => document.body.classList.remove('resizing'), 180);
});

// 主题系统：内置 + 自定义 CSS + 明暗独立 + 跟随系统
themes.initThemes(uiSettings, () => {
  refreshAvailability();
  // 同步窗口底色：最大化/还原时 DWM 会先用窗口底色填充新区域，若与页面主题不一致会闪一下
  try {
    const bg = (getComputedStyle(document.body).getPropertyValue('--app-bg') || '').trim() || '#ffffff';
    ipcRenderer.invoke('window.setBackgroundColor', bg).catch(() => {});
  } catch (e) { /* 浏览器预览模式下无 ipcRenderer */ }
});

const editorEl = document.getElementById('editor');
const sourceView = document.getElementById('source-view');
const btnMode = document.getElementById('btn-mode');
const modeLabel = document.getElementById('mode-label');
const sourceHighlight = initSourceHighlight(sourceView);
const sourceWrap = sourceHighlight.wrap;
smartTyping.install({
  settings: uiSettings,
  sourceView,
  isComposing: () => !!editor._composing && !editor._composing.done
});
const emojiAutocomplete = emojiComplete.install({
  sourceView,
  isEnabled: () => !!uiSettings.emojiAutocomplete
});
window.__emojiComplete = emojiAutocomplete;
const outlineEl = document.getElementById('outline');
const treeEl = document.getElementById('file-tree');
const quickInputEl = document.getElementById('quick-input');
const quickResultsEl = document.getElementById('quick-results');

// 状态栏统计：字数 / 字符 / 行数 / 阅读时间（对应 Typora footer-word-count 等）
const statsEl = document.getElementById('status-stats');
const selectionEl = document.getElementById('status-selection');
let readingSpeed = 300;
let readingSpeedHook = (n) => { readingSpeed = Math.max(1, Number(n) || 300); updateStats(); };
function updateStats() {
  if (!statsEl) return;
  const s = stats.format(currentMarkdown(), readingSpeed);
  statsEl.textContent = i18n.isEnglish()
    ? stats.formatEn(currentMarkdown(), readingSpeed).text
    : s.text;
  statsEl.title = tf('字数 {w} · 字符 {c} · 行数 {l} · 约 {m} 分钟阅读', { w: s.words, c: s.chars, l: s.lines, m: s.minutes });
}
function updateSelectionStats() {
  if (!selectionEl) return;
  const sel = selectedText();
  if (sel && sel.trim()) {
    const s = stats.compute(sel, readingSpeed);
    selectionEl.textContent = tf('已选 {w} 字', { w: s.words });
    selectionEl.hidden = false;
  } else {
    selectionEl.hidden = true;
  }
}
document.addEventListener('selectionchange', () => { clearTimeout(updateSelectionStats._t); updateSelectionStats._t = setTimeout(updateSelectionStats, 80); });

const editor = new Editor(editorEl, outlineEl, {
  onSourceChange: () => { updateStats(); if (window.__autoSave) window.__autoSave.schedule(); }
});
window.__ed = editor; // 便于自动化验证与调试
window.__stats = { update: updateStats, compute: (md) => stats.compute(md, readingSpeed), setReadingSpeed: (n) => { readingSpeed = Math.max(1, Number(n) || 300); updateStats(); } };
const finder = new FindReplace(editor);
window.__findReplace = finder; // 调试/自动化入口
window.__finder = finder;
initTableDialog(editor);
function runTableCommand(action) { return editor.tableCommand(action); }
function runParagraphCommand(action) { return editor.paragraphCommand(action); }
initTableContextMenu(editorEl, runTableCommand, editor);

// 偏好设置「常规/编辑器/Markdown/导出」：应用设置到界面与功能
function applyPrefSettings(s) {
  if (!s) return;
  uiSettings = Object.assign(uiSettings, s);
  // 语言：立即生效。i18n.setLanguage 内部会重绘静态 DOM 并通知订阅者。
  if (s.language !== undefined) i18n.setLanguage(s.language);
  if (readingSpeedHook) readingSpeedHook(s.readingSpeed || 300);
  document.body.style.setProperty('--editor-font-size', (s.fontSize || 14) + 'px');
  if (autoSave) autoSave.configure(s.autoSave !== false, s.autoSaveInterval || 30);
  // P0/P1 新设置：源码标记、代码块行号/换行、公式编号、复制行为
  document.body.classList.toggle('hide-source-marker', s.showSourceOnFocus === false);
  document.body.classList.toggle('no-code-wrap', s.mdCodeWrap === false);
  if (typeof window.__setFenceDefaults === 'function') {
    window.__setFenceDefaults({ numberLines: !!s.mdCodeLineNumbers, wrap: s.mdCodeWrap !== false });
    if (window.__ed && typeof window.__ed.refresh === 'function') window.__ed.refresh();
  }
  if (typeof window.__setMathNumbering === 'function') window.__setMathNumbering(!!s.mdMathNumbering);
  if (typeof window.__setIndentSize === 'function') window.__setIndentSize(Math.max(1, Math.min(8, s.indentSize || 2)));
  const spellOn = !!s.spellCheck;
  editorEl.setAttribute('spellcheck', spellOn ? 'true' : 'false');
  sourceView.setAttribute('spellcheck', spellOn ? 'true' : 'false');
  const spellBtn = document.getElementById('btn-spell');
  if (spellBtn) {
    spellBtn.classList.toggle('active', spellOn);
    spellBtn.title = spellOn ? '关闭拼写检查（英文）' : '开启拼写检查（英文）';
  }
  const prefSpell = document.getElementById('editor-spell-check');
  if (prefSpell) prefSpell.checked = spellOn;
  if ((s.typewriterMode !== undefined) && !!s.typewriterMode !== !!uiSettings.typewriterMode) toggleTypewriterMode();
  if (s.showStatusbar !== undefined && !!s.showStatusbar !== isStatusbarShown()) toggleStatusbar();
  if (!currentFile) applyNewDocFilePrefs();
  themes.updateSettings(uiSettings);
  window.__prefsValues = Object.assign({}, s);
}
/** 状态栏 / 编辑菜单切换英文拼写检查 */
function toggleSpellCheck() {
  uiSettings.spellCheck = !uiSettings.spellCheck;
  ipcRenderer.invoke('settings.set', { spellCheck: uiSettings.spellCheck });
  applyPrefSettings({ spellCheck: uiSettings.spellCheck });
  refreshAvailability();
  return uiSettings.spellCheck;
}
window.__toggleSpellCheck = toggleSpellCheck;

const prefs = initPrefs({ onApply: applyPrefSettings });
window.__prefs = prefs;

// 截图 / 本地图片 / 网络图片与图像偏好设置
const imageSettings = initImageSettings(editor, {
  extraPrefs: prefs,
  getDocumentPath: () => currentFile,
  isSourceMode: () => mode === 'source',
  getSourceView: () => sourceView,
  notify: (text) => {
    const t = document.getElementById('menu-toast');
    if (t) { t.textContent = text; t.classList.add('show'); clearTimeout(t._timer); t._timer = setTimeout(() => t.classList.remove('show'), 2200); }
  }
});
window.__imageSettings = imageSettings;
const formatCommands = initFormatCommands(editor, {
  getSourceView: () => sourceView,
  isSourceMode: () => mode === 'source',
  notify: (text) => {
    const t = document.getElementById('menu-toast');
    if (t) { t.textContent = text; t.classList.add('show'); clearTimeout(t._timer); t._timer = setTimeout(() => t.classList.remove('show'), 2200); }
  }
});
window.__formatCommands = formatCommands;

// 自动保存草稿：内容变化后定时写入 userData；手动保存后清除草稿
const autoSave = initAutoSave({
  isEnabled: () => uiSettings.autoSave !== false,
  getInterval: () => uiSettings.autoSaveInterval || 30,
  shouldRecover: () => uiSettings.recoverDrafts !== false,
  getFilePath: () => currentFile,
  getContent: () => currentMarkdown(),
  getTitle: () => document.title,
  saveDraft: (p) => ipcRenderer.invoke('draft.save', p),
  loadDraft: (f) => ipcRenderer.invoke('draft.load', f),
  clearDraft: (f) => ipcRenderer.invoke('draft.clear', f),
  applyContent: (md) => { setMarkdown(md); resetHistory(); },
  confirm: (msg) => window.confirm(msg)
});
window.__autoSave = autoSave;
// paste 事件捕获阶段优先处理剪贴板图片；文本（含表格 CSV）仍交给编辑器的纯文本粘贴逻辑。
// 只依据本次 paste 事件携带的数据类型判断，避免系统剪贴板残留图片时劫持文本粘贴。
editorEl.addEventListener('paste', (e) => {
  const data = e.clipboardData || window.clipboardData;
  const types = data && data.types ? Array.from(data.types) : [];
  const hasImage = types.some((t) => /^image\//i.test(t))
    || Array.from((data && data.files) || []).some((f) => /^image\//i.test(f.type || ''));
  const hasText = !!(data && typeof data.getData === 'function'
    && (data.getData('text/plain') || data.getData('text/html')));
  if (!hasImage || hasText) return;
  if (!clipboard.readImage || clipboard.readImage().isEmpty()) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  imageSettings.pasteClipboardImage();
}, true);

// 启动即空白文档：不展示示例/欢迎页，也避免示例内容被自动保存后反复提示恢复草稿。
// blank=1 仅作为自动化脚本识别窗口的标记，不再决定初始内容。
editor.setContent('');
markSaved();
document.title = t('未命名') + ' - 简牍';

// 「新建窗口」：主进程在新窗口就绪后把当前文档内容发过来
ipcRenderer.on('load-content', (event, content) => {
  if (typeof content === 'string') { setMarkdown(content); resetHistory(); markSaved(); }
});
// 主进程「全部保存」广播：每个窗口保存自己的当前文档
ipcRenderer.on('app.save', () => { saveFile(false); });
// 拖放 md 文件到应用图标 / 双击已关联文件：主进程把路径发来后直接打开
ipcRenderer.on('app.openFilePath', (event, filePath) => { openFilePath(filePath); });

// 拖放文档到软件窗口本身：Chromium 默认会导航到 file:// 纯文本页面，
// 表现为「新窗口只显示源码且没有菜单」。这里拦截文件拖放并走应用自己的打开流程。
const DROPPABLE_DOC = /\.(md|markdown|mmd|mkd|mdx|txt|text)$/i;
function hasFileDrag(dt) {
  return !!dt && Array.prototype.indexOf.call(dt.types || [], 'Files') > -1;
}
document.addEventListener('dragover', (e) => {
  if (!hasFileDrag(e.dataTransfer)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
document.addEventListener('drop', async (e) => {
  const dt = e.dataTransfer;
  const dropped = dt && dt.files ? Array.from(dt.files) : [];
  const docs = dropped.filter((f) => DROPPABLE_DOC.test(f.name || ''));
  if (!docs.length) return;
  e.preventDefault();
  e.stopPropagation();
  for (const file of docs) {
    if (file.path) {
      await ipcRenderer.invoke('window.openFile', file.path);
    } else if (window.mdBrowser && typeof file.text === 'function') {
      // Web 端拿不到本地路径，沿用「新窗口打开内容」流程，避免页面被导航
      await ipcRenderer.invoke('window.newWithContent', await file.text());
    }
  }
}, true);

/** 相对图片路径以当前文档目录为基准解析（对应 Typora 的本地根路径） */
function updateImageBase() {
  markdownIt.imageBaseDir = currentFile ? path.dirname(currentFile) : '';
}
updateImageBase();

/** 统一切换当前文档路径，并通知主进程：同一文档再次打开时显示原窗口即可 */
function setCurrentFile(filePath) {
  currentFile = filePath || null;
  updateImageBase();
  if (currentFile) ipcRenderer.send('file.track', currentFile);
  return currentFile;
}
// 自动化验证用：切换当前文档路径（不影响正常编辑流程）
window.__setCurrentFile = setCurrentFile;
// 自动化验证用：读取/切换当前文档的编码与行尾
window.__fileState = () => ({ file: currentFile, encoding: currentEncoding, lineEnding: currentLineEnding });
window.__setLineEnding = setLineEnding;
window.__reopenWithEncoding = reopenWithEncoding;
window.__openFilePath = openFilePath;
window.__saveFile = saveFile;
window.__refreshThemes = () => themes.refreshThemes();
window.__themeEffective = () => themes.effectiveName();
window.__themeSettings = () => Object.assign({}, uiSettings);

/** 当前模式下的 Markdown 文本 */
function currentMarkdown() {
  // 预览态直接用 editor.source：它在每次 _syncBlock 时已同步，
  // 不必为了统计/保存再对整篇 DOM 跑一遍 turndown 反解（打开文档时会明显拖慢）。
  return mode === 'source' ? sourceView.value : editor.source;
}

/** 记录一次「已保存」基线（打开/另存为/保存成功时调用） */
function markSaved() {
  savedBaseline = currentMarkdown();
}

/** 当前文档相对上次打开/保存是否有未保存修改 */
function isDocDirty() {
  if (savedBaseline === null) return false;
  try { return currentMarkdown() !== savedBaseline; } catch (e) { return false; }
}

/** 关闭窗口时主进程会通过 IPC 调用这里；返回脏状态用于决定是否弹确认框 */
window.__isDocDirty = isDocDirty;
window.__docState = () => ({ dirty: isDocDirty(), file: currentFile });

/** 关闭确认里选择「保存」时由主进程触发，写盘并更新基线；返回是否真正写入 */
async function saveForClose() {
  const ok = await saveFile(false);
  if (ok) markSaved();
  return ok;
}
window.__saveForClose = saveForClose;

/** 按当前模式写入 Markdown 文本 */
function setMarkdown(text) {
  if (mode === 'source') { sourceView.value = text || ''; sourceHighlight.refresh(); }
  else editor.setContent(text);
  updateStats();
}

// 左下角：源码 / 预览 切换（对应 Typora 左下角模式切换）
function setMode(target) {
  if (target === mode) return;
  if (target === 'source') {
    editor.commitImageEdit();
    sourceView.value = editor.getContent();
    sourceHighlight.refresh();
    editorEl.hidden = true;
    sourceView.hidden = false;
    sourceWrap.hidden = false;
    mode = 'source';
    btnMode.textContent = t('预览');
    btnMode.dataset.mode = 'source';
    modeLabel.textContent = t('源码模式');
    sourceView.focus();
    updateStats();
  } else {
    editor.setContent(sourceView.value);
    sourceView.hidden = true;
    sourceWrap.hidden = true;
    editorEl.hidden = false;
    mode = 'preview';
    btnMode.textContent = t('源码');
    btnMode.dataset.mode = 'preview';
    modeLabel.textContent = t('预览模式');
    updateStats();
  }
}
function toggleMode() { setMode(mode === 'preview' ? 'source' : 'preview'); }
btnMode.onclick = toggleMode;

// ---------- 编辑历史：撤消 / 重做 ----------
// 编辑器每次输入都会重写 DOM，浏览器的原生 undo 栈会失效；
// 这里用 Markdown 快照做线性历史，连续输入 700ms 内合并为一步。
let undoStack = [];
let redoStack = [];
let lastSnapshot = null;
let lastChangeAt = 0;
let historyBusy = false;
let historyTimer = null;

function snapshot() {
  const caret = mode === 'source'
    ? { start: sourceView.selectionStart, end: sourceView.selectionEnd }
    : editor.getCaret();
  return { md: currentMarkdown(), mode, caret };
}

function applySnapshot(s) {
  if (!s) return;
  historyBusy = true;
  if (s.mode && s.mode !== mode) setMode(s.mode);
  setMarkdown(s.md);
  if (mode === 'source') {
    sourceView.focus();
    if (s.caret && typeof s.caret.start === 'number') {
      sourceView.setSelectionRange(s.caret.start, s.caret.end == null ? s.caret.start : s.caret.end);
    }
  } else if (s.caret) editor.setCaret(s.caret);
  historyBusy = false;
}

/** 输入法组合期间 DOM 里的只是 preedit，不能进入撤销栈 */
function isComposing() {
  return !!(editor && editor._composing && !editor._composing.done);
}

function recordChange(force) {
  if (historyBusy) return;
  // 用户主动撤消时需要先固化当前状态；普通输入历史在组合期跳过。
  if (!force && isComposing()) return;
  const now = snapshot();
  if (!lastSnapshot || now.md === lastSnapshot.md) return;
  const t = Date.now();
  if (!force && t - lastChangeAt < 700 && undoStack.length) {
    lastSnapshot = now;
    lastChangeAt = t;
    return;
  }
  undoStack.push(lastSnapshot);
  if (undoStack.length > 120) undoStack.shift();
  redoStack.length = 0;
  lastSnapshot = now;
  lastChangeAt = t;
}

function scheduleHistory() {
  if (historyBusy || isComposing()) return;
  clearTimeout(historyTimer);
  historyTimer = setTimeout(() => recordChange(false), 140);
}

// compositionend 之后编辑器会延迟 80ms 从 DOM 同步；这里再补一次历史记录，
// 避免组合期被跳过的输入永远不进入撤销栈。
editorEl.addEventListener('compositionend', () => { setTimeout(scheduleHistory, 0); });

/** 打开文档等「外部替换全文」场景：清空历史，避免撤消跳回上一份文档 */
function resetHistory() {
  undoStack = [];
  redoStack = [];
  lastSnapshot = snapshot();
  lastChangeAt = 0;
  refreshAvailability();
}
window.__resetHistory = resetHistory;

new MutationObserver(scheduleHistory).observe(editorEl, {
  childList: true, characterData: true, subtree: true
});
sourceView.addEventListener('input', () => { scheduleHistory(); updateStats(); if (window.__autoSave) window.__autoSave.schedule(); });
lastSnapshot = snapshot();

function editUndo() {
  recordChange(true);
  if (!undoStack.length) return false;
  const target = undoStack.pop();
  redoStack.push(lastSnapshot);
  applySnapshot(target);
  lastSnapshot = target;
  lastChangeAt = 0;
  refreshAvailability();
  return true;
}

function editRedo() {
  if (!redoStack.length) return false;
  const target = redoStack.pop();
  undoStack.push(lastSnapshot);
  applySnapshot(target);
  lastSnapshot = target;
  lastChangeAt = 0;
  refreshAvailability();
  return true;
}
// 调试/自动化入口：与菜单共用同一套历史状态
window.__history = {
  undo: editUndo,
  redo: editRedo,
  canUndo: () => undoStack.length > 0,
  canRedo: () => redoStack.length > 0,
  reset: resetHistory
};

const fileManager = new FileManager({
  treeEl,
  quickInputEl,
  quickResultsEl,
  onOpenFile: async (filePath) => {
    const res = await ipcRenderer.invoke('fs.readFile', filePath);
    if (res.ok) {
      setCurrentFile(filePath);
      setMarkdown(res.content);
      resetHistory();
      markSaved();
      document.title = path.basename(filePath) + ' - 简牍';
    } else alert(t('打开文件失败: ') + res.error);
  }
});
window.__fileManager = fileManager;

// 跨文件全文搜索（当前文件夹缓存）
const contentSearchInput = document.getElementById('content-search-input');
const contentSearchBtn = document.getElementById('content-search-btn');
const contentSearchResults = document.getElementById('content-search-results');
async function runContentSearch() {
  if (!contentSearchInput || !contentSearchResults) return;
  const key = contentSearchInput.value.trim();
  contentSearchResults.innerHTML = '';
  if (!key) return;
  if (!fileManager.mountFolder) {
    contentSearchResults.innerHTML = '<div class="search-no-files">' + t('请先打开文件夹') + '</div>';
    return;
  }
  contentSearchResults.innerHTML = '<div class="search-no-files">' + t('搜索中…') + '</div>';
  const results = await fileManager.searchContent(key);
  contentSearchResults.innerHTML = '';
  if (!results.length) { contentSearchResults.innerHTML = '<div class="search-no-files">' + t('无匹配') + '</div>'; return; }
  results.slice(0, 100).forEach((r) => {
    const row = document.createElement('div');
    row.className = 'content-search-item';
    row.title = r.path;
    row.innerHTML = '<div class="csi-title">' + path.basename(r.path) + ':' + r.line + '</div><div class="csi-text"></div>';
    row.querySelector('.csi-text').textContent = r.text;
    row.onclick = () => openFilePath(r.path);
    contentSearchResults.appendChild(row);
  });
}
if (contentSearchBtn) contentSearchBtn.onclick = runContentSearch;
if (contentSearchInput) contentSearchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runContentSearch(); } });

// 文件树操作与最近文件
const fileOps = initFileOps({
  treeEl,
  onOpenFile: (p) => openFilePath(p),
  getMountFolder: () => fileManager.mountFolder,
  onChanged: () => { if (fileManager.mountFolder) fileManager.cacheFolder(fileManager.mountFolder); },
  onRenamed: (from, to) => {
    if (currentFile === from) setCurrentFile(to);
    fileManager.cache = fileManager.cache.filter((x) => x.path !== from);
    fileManager.cache.push({ path: to, name: path.basename(to), mtime: Date.now() });
    fileManager._renderTree();
  },
  onDeleted: (p) => {
    fileManager.cache = fileManager.cache.filter((x) => x.path !== p);
    fileManager._renderTree();
  }
});
window.__fileOps = fileOps;

// 侧边栏：大纲 / 文件 双 Tab。参照 Typora library.togglePanel()：
// 点击当前已展开的 Tab 会收起侧边栏，点击另一个 Tab 则切换并展开。
function setActiveTab(name) {
  document.querySelectorAll('.sidebar-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  const outlinePanel = document.getElementById('tab-outline');
  const filesPanel = document.getElementById('tab-files');
  const isOutline = name === 'outline';
  outlinePanel.hidden = !isOutline;
  filesPanel.hidden = isOutline;
  refreshAvailability();
}
document.querySelectorAll('.sidebar-tab').forEach((btn) => {
  btn.onclick = () => {
    const same = btn.classList.contains('active') && isSidebarShown();
    setActiveTab(btn.dataset.tab);
    if (same) setSidebarVisible(false);
    else setSidebarVisible(true);
  };
});

// Mermaid 初始化（证据：frame.js diagrams 模块 / lib.asar mermaid.min.js）
window.addEventListener('DOMContentLoaded', () => {
  const mermaidScript = document.createElement('script');
  const mermaidPath = path.join(__dirname, '..', '..', 'vendor', 'mermaid', 'mermaid.min.js').replace(/\\/g, '/');
  mermaidScript.src = (window.mdBrowser && window.mdBrowser.mermaidUrl) || ('file:///' + mermaidPath);
  mermaidScript.onload = () => {
    if (window.mermaid) {
      window.mermaid.initialize({ startOnLoad: false, securityLevel: 'loose' });
      // 只有文档里真的有 Mermaid 图才重渲染：否则打开普通文档会多解析一遍，
      // 既拖慢打开速度，也可能把已切好的源码块重复累积。
      if (/(^|\n)```(?:mermaid|sequence|flow|flowchart)\b/i.test(String(editor.source || ''))) editor.refresh();
    }
  };
  document.head.appendChild(mermaidScript);
});

/** 打开指定本地文档：菜单「打开」、拖放文件到图标、双击关联文件共用同一入口 */
async function openFilePath(filePath, encoding) {
  if (!filePath || typeof filePath !== 'string') return false;
  // 切换文件时先把当前文档未保存内容存为草稿（Typora「Save without asking when switch files」）。
  if (currentFile && currentFile !== filePath && uiSettings.saveOnSwitch !== false && autoSave && autoSave.dirty) {
    await autoSave.saveNow(false);
  }
  const read = await ipcRenderer.invoke('fs.readFile', filePath, { encoding: encoding || 'auto' });
  if (!read.ok) { alert(t('打开文件失败：') + read.error); return false; }
  setCurrentFile(filePath);
  currentEncoding = read.encoding || 'utf-8';
  currentLineEnding = read.lineEnding || 'auto';
  setMarkdown(read.content);
  resetHistory();
  markSaved();
  document.title = path.basename(filePath) + ' - 简牍';
  // 打开文件默认切到「大纲」Tab（对照打开文件夹默认切到「文件」Tab）。
  // 不强制展开侧边栏：尊重用户当前的折叠状态，只切换激活的面板。
  setActiveTab('outline');
  if (window.__fileOps) window.__fileOps.addRecent(filePath).catch(() => {});
  return true;
}

/** 文件 → 选择编码重新打开：保持当前文档路径，用指定编码再读一次 */
async function reopenWithEncoding(encoding) {
  if (!currentFile) { alert(t('请先打开一个文档')); return; }
  const target = (!encoding || encoding === 'auto') ? 'auto' : encoding;
  const read = await ipcRenderer.invoke('fs.readFile', currentFile, { encoding: target });
  if (!read.ok) { alert(t('使用该编码打开失败：') + read.error); return; }
  currentEncoding = read.encoding || target;
  currentLineEnding = read.lineEnding || currentLineEnding;
  setMarkdown(read.content);
  resetHistory();
  markSaved();
}

/** 编辑 → 换行符：把当前文档内容转换为指定行尾，后续保存沿用 */
function setLineEnding(kind) {
  if (kind !== 'lf' && kind !== 'crlf') return;
  currentLineEnding = kind;
  if (mode === 'source') {
    sourceView.value = sourceView.value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (kind === 'crlf') sourceView.value = sourceView.value.replace(/\n/g, '\r\n');
    sourceHighlight.refresh();
    updateStats();
    scheduleHistory();
  } else {
    // 预览模式的块渲染统一用 \n，行尾只在写盘时应用
    updateStats();
  }
}

/** 新建文档时应用偏好设置的默认编码与行尾 */
function applyNewDocFilePrefs() {
  currentEncoding = uiSettings.defaultEncoding || 'utf-8';
  currentLineEnding = (uiSettings.defaultLineEnding === 'lf' || uiSettings.defaultLineEnding === 'crlf')
    ? uiSettings.defaultLineEnding : 'auto';
}

async function openFile() {
  const res = await ipcRenderer.invoke('dialog.showOpenDialog', { properties: ['openFile'] });
  if (!res.canceled && res.filePaths[0]) await openFilePath(res.filePaths[0]);
}

async function openFolder() {
  const res = await ipcRenderer.invoke('dialog.showOpenDialog', {
    properties: ['openDirectory'],
    filters: []
  });
  if (!res.canceled && res.filePaths[0]) {
    fileManager.cacheFolder(res.filePaths[0]);
    // 打开文件夹后固定切到「文件」Tab 并展开侧边栏。
    // 不能复用 tab.click()：它带"点当前 Tab 折叠"的 toggle 语义，
    // 当文件 Tab 已是 active 时会把刚打开的侧边栏折叠掉。
    setActiveTab('files');
    setSidebarVisible(true);
  }
}

async function saveFile(saveAs) {
  const content = currentMarkdown();
  let saved = false;
  if (currentFile && !saveAs) {
    const res = await ipcRenderer.invoke('fs.writeFile', currentFile, content,
      { encoding: currentEncoding, lineEnding: currentLineEnding });
    if (res.ok) saved = true;
    else alert(t('保存失败: ') + res.error);
  } else {
    const res = await ipcRenderer.invoke('dialog.showSaveDialog', {});
    if (!res.canceled && res.filePath) {
      const w = await ipcRenderer.invoke('fs.writeFile', res.filePath, content,
        { encoding: currentEncoding, lineEnding: currentLineEnding });
      if (w.ok) {
        setCurrentFile(res.filePath);
        document.title = path.basename(res.filePath) + ' - 简牍';
        saved = true;
      } else alert(t('保存失败: ') + w.error);
    }
  }
  if (saved) {
    // 保存成功后清除草稿并重置自动保存基线
    await ipcRenderer.invoke('draft.clear', currentFile);
    if (autoSave) autoSave.reset(content);
    markSaved();
    // 通知侧边栏刷新文档修改时间
    if (fileManager && typeof fileManager.refresh === 'function') fileManager.refresh();
  }
  return saved;
}

// ---------- 文件：导入 / 导出 / 打印 / 全部保存 / 关闭 ----------

async function importFile(asPlain) {
  const opts = { properties: ['openFile'] };
  if (asPlain) opts.filters = [{ name: t('纯文本'), extensions: ['txt', 'text', 'md'] }, { name: t('所有文件'), extensions: ['*'] }];
  const res = await ipcRenderer.invoke('dialog.showOpenDialog', opts);
  if (res.canceled || !res.filePaths[0]) return false;
  const read = await ipcRenderer.invoke('fs.readFile', res.filePaths[0]);
  if (!read.ok) { alert(t('导入失败：') + read.error); return false; }
  const text = asPlain
    ? read.content.replace(/([\\`*_{}\[\]()#+\-.!>~])/g, '\\$1')
    : read.content;
  insertPlainText(text);
  recordChange(true);
  return true;
}

async function saveCopy(defaultName, filters, content) {
  const res = await ipcRenderer.invoke('dialog.showSaveDialog', { defaultPath: defaultName, filters });
  if (res.canceled || !res.filePath) return false;
  const w = await ipcRenderer.invoke('fs.writeFile', res.filePath, content);
  if (!w.ok) alert(t('导出失败：') + w.error);
  return !!w.ok;
}

function exportMarkdown() {
  const name = currentFile ? path.basename(currentFile) : '未命名.md';
  return saveCopy(name, [{ name: 'Markdown', extensions: ['md'] }], currentMarkdown());
}

function escapeHTMLText(value) {
  return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** 导出时把本地图片转成 data URL，导出文件离开原目录也能显示 */
async function inlineExportImages(html) {
  try {
    const res = await ipcRenderer.invoke('export.inlineImages', {
      html, baseDir: currentFile ? path.dirname(currentFile) : ''
    });
    return res && res.ok && typeof res.html === 'string' ? res.html : html;
  } catch (_) { return html; }
}

/** 生成完整 HTML 文档字符串（exportHTML / exportDOCX / exportImage 共用） */
function buildHTML(includeStyle) {
  const body = markdownIt.render(currentMarkdown());
  const title = escapeHTMLText(currentFile ? path.basename(currentFile) : '未命名');
  if (!includeStyle) {
    return ['<!DOCTYPE html>', '<html lang="zh-CN"><head><meta charset="utf-8"><title>' + title + '</title></head><body>', body, '</body></html>'].join('\n');
  }
  const css = 'body{max-width:860px;margin:40px auto;padding:0 24px;font:16px/1.7 "Segoe UI","Microsoft YaHei",sans-serif;color:#222}'
    + 'pre{background:#f6f8fa;padding:12px;border-radius:4px;overflow:auto}code{font-family:Consolas,monospace}'
    + 'blockquote{border-left:3px solid #ddd;margin-left:0;padding-left:14px;color:#555}'
    + 'table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:6px 10px}img{max-width:100%}'
    + 'h1,h2,h3,h4,h5,h6{line-height:1.3;margin-top:1.4em}';
  return ['<!DOCTYPE html>', '<html lang="zh-CN"><head><meta charset="utf-8">',
    '<title>' + title + '</title><style>' + css + '</style>',
    '</head><body>', body, '</body></html>'].join('\n');
}
async function exportHTML() {
  const includeStyle = !window.__prefsValues || window.__prefsValues.exportIncludeStyle !== false;
  const name = (currentFile ? path.basename(currentFile, path.extname(currentFile)) : '未命名') + '.html';
  const html = await inlineExportImages(buildHTML(includeStyle));
  return saveCopy(name, [{ name: 'HTML', extensions: ['html', 'htm'] }], html);
}
async function exportHTMLPlain() {
  const name = (currentFile ? path.basename(currentFile, path.extname(currentFile)) : '未命名') + '.html';
  const html = await inlineExportImages(buildHTML(false));
  return saveCopy(name, [{ name: 'HTML', extensions: ['html', 'htm'] }], html);
}
/**
 * Word 导出专用 HTML：把 MathJax 渲染出的 SVG 公式转成 PNG 图片，
 * 这样 docx 里显示的是公式本身而不是 $...$ 源码。失败时回退为普通 HTML。
 */
async function buildWordHTML() {
  let html = markdownIt.render(currentMarkdown());
  let holder = null;
  try {
    holder = document.createElement('div');
    holder.style.cssText = 'position:absolute;left:-99999px;top:0;width:800px;';
    holder.innerHTML = html;
    document.body.appendChild(holder);
    if (!(editor.engine && editor.engine.mathReady)) {
      await new Promise((resolve) => {
        let ticks = 0;
        const timer = setInterval(() => {
          if ((editor.engine && editor.engine.mathReady) || ticks++ > 80) { clearInterval(timer); resolve(); }
        }, 100);
      });
    }
    if (window.MathJax && window.MathJax.typesetPromise) {
      await window.MathJax.typesetPromise([holder]);
    }
    const converted = await Promise.all(Array.from(holder.querySelectorAll('mjx-container')).map(async (container) => {
      const svg = container.querySelector('svg');
      if (!svg) return null;
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const clone = svg.cloneNode(true);
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', String(rect.width));
      clone.setAttribute('height', String(rect.height));
      clone.style.color = '#000';
      Array.from(clone.querySelectorAll('*')).forEach((el) => {
        if (el.getAttribute('fill') === 'currentColor') el.setAttribute('fill', '#000');
        if (el.getAttribute('stroke') === 'currentColor') el.setAttribute('stroke', '#000');
      });
      const svgUrl = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml;charset=utf-8' }));
      const dataUrl = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const scale = 3;
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(rect.width * scale));
          canvas.height = Math.max(1, Math.round(rect.height * scale));
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.scale(scale, scale);
          ctx.drawImage(img, 0, 0, rect.width, rect.height);
          URL.revokeObjectURL(svgUrl);
          resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = () => { URL.revokeObjectURL(svgUrl); resolve(''); };
        img.src = svgUrl;
      });
      if (!dataUrl) return null;
      const img = document.createElement('img');
      img.src = dataUrl;
      img.alt = '公式';
      img.style.verticalAlign = 'middle';
      return { container, img };
    }));
    converted.forEach((item) => { if (item) item.container.replaceWith(item.img); });
    html = holder.innerHTML;
  } catch (_) { /* 公式转图失败时保留 TeX 文本 */ }
  finally { if (holder && holder.parentNode) holder.parentNode.removeChild(holder); }
  return inlineExportImages(html);
}

async function exportDOCX() {
  const res = await ipcRenderer.invoke('export.docx', {
    html: await buildWordHTML(),
    title: currentFile ? path.basename(currentFile, path.extname(currentFile)) : '未命名',
    baseDir: currentFile ? path.dirname(currentFile) : ''
  });
  if (res && res.ok) return true;
  if (res && res.error) alert(t('导出 Word 失败：') + res.error);
  return false;
}
async function exportImage() {
  const format = window.__prefsValues && window.__prefsValues.exportImageFormat === 'jpeg' ? 'jpeg' : 'png';
  const res = await ipcRenderer.invoke('export.image', { html: await inlineExportImages(buildHTML(true)), format });
  if (res && res.ok) return true;
  if (res && res.error) alert(t('导出图片失败：') + res.error);
  return false;
}

async function exportPDF() {
  const margin = window.__prefsValues && window.__prefsValues.exportPdfMargin;
  const res = await ipcRenderer.invoke('export.pdf', margin ? { margin } : undefined);
  if (res && res.ok) return true;
  if (res && res.error) alert(t('导出 PDF 失败：') + res.error);
  return false;
}

async function printDoc() {
  const res = await ipcRenderer.invoke('app.print');
  if (res && !res.ok) alert(t('打印失败：') + res.error);
  return !!(res && res.ok);
}

async function saveAll() {
  const res = await ipcRenderer.invoke('window.saveAll');
  const t = document.getElementById('menu-toast');
  const text = tf('已保存 {n} 个窗口的文档', { n: (res && res.count) || 1 });
  if (t) { t.textContent = text; t.classList.add('show'); clearTimeout(t._timer); t._timer = setTimeout(() => t.classList.remove('show'), 1800); }
  return true;
}

function closeWindow() { return ipcRenderer.invoke('window.close'); }

async function openExternal(url) {
  const res = await ipcRenderer.invoke('app.openExternal', url);
  if (res && !res.ok) alert(t('打开链接失败：') + res.error);
  return !!(res && res.ok);
}
function helpWebsite() { return openExternal('https://typora.io/'); }
function helpFeedback() { return openExternal('https://typora.io/feedback'); }
function helpUpdate() { about(); return checkUpdates(); }

// 「新建」：打开独立的空白新窗口（当前窗口内容保留，不被覆盖）
function newDoc() {
  ipcRenderer.invoke('window.new');
}

// 「新建窗口」：把当前文档内容在新窗口再开一份
function newWindow() {
  ipcRenderer.invoke('window.newWithContent', currentMarkdown());
}

// ---------- 侧边栏 / 视图状态（参照 Typora footer #outline-btn 与 library.toggleSidebar） ----------

function isSidebarShown() { return !document.body.classList.contains('sidebar-collapsed'); }
function setSidebarVisible(show, persist) {
  document.body.classList.toggle('sidebar-collapsed', !show);
  const btn = document.getElementById('btn-outline');
  if (btn) {
    btn.classList.toggle('active', show);
    btn.textContent = show ? '‹' : '›';
    btn.title = (show ? t('隐藏') : t('显示')) + t('侧边栏（Ctrl+Shift+L）');
  }
  uiSettings.sidebarShown = show;
  if (persist !== false) ipcRenderer.invoke('settings.set', { sidebarShown: show });
  refreshAvailability();
}
function toggleSidebar() { setSidebarVisible(!isSidebarShown()); }
function showTab(name) { setActiveTab(name); setSidebarVisible(true); }

function setSidebarWidth(px, persist) {
  const max = Math.max(220, window.innerWidth - 320);
  const width = Math.max(160, Math.min(Number(px) || 260, max));
  document.getElementById('layout').style.setProperty('--sidebar-width', width + 'px');
  uiSettings.sidebarWidth = width;
  if (persist !== false) ipcRenderer.invoke('settings.set', { sidebarWidth: width });
  return width;
}

function initSidebarResize() {
  const bar = document.getElementById('sidebar-resizer');
  if (!bar) return;
  let dragging = false;
  bar.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    bar.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    e.preventDefault();
  });
  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    if (e.clientX < 100) { setSidebarWidth(160, false); setSidebarVisible(false, false); return; }
    setSidebarVisible(true, false);
    setSidebarWidth(e.clientX, false);
  });
  document.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    bar.classList.remove('dragging');
    document.body.style.cursor = '';
    if (!isSidebarShown()) setSidebarVisible(false);
    else ipcRenderer.invoke('settings.set', { sidebarWidth: uiSettings.sidebarWidth });
  });
}

function isStatusbarShown() { return !document.body.classList.contains('statusbar-hidden'); }
function toggleStatusbar() {
  const show = !isStatusbarShown();
  document.body.classList.toggle('statusbar-hidden', !show);
  refreshAvailability();
}

function toggleFocusMode(force) {
  focusMode = typeof force === 'boolean' ? force : !focusMode;
  document.body.classList.toggle('focus-mode', focusMode);
  const exit = document.getElementById('focus-exit');
  if (exit) exit.hidden = !focusMode;
  refreshAvailability();
}
function toggleTypewriterMode() {
  uiSettings.typewriterMode = !uiSettings.typewriterMode;
  document.body.classList.toggle('typewriter-mode', uiSettings.typewriterMode);
  ipcRenderer.invoke('settings.set', { typewriterMode: uiSettings.typewriterMode });
  refreshAvailability();
}
function typewriterScroll() {
  if (!uiSettings.typewriterMode || mode === 'source') return;
  const now = Date.now();
  if (now - lastTypewriterAt < 80) return;
  const sel = window.getSelection();
  const content = document.getElementById('content');
  if (!sel || !sel.rangeCount || !content) return;
  let focusNode = sel.anchorNode;
  if (focusNode && focusNode.nodeType !== 1) focusNode = focusNode.parentElement;
  const block = focusNode && editor._closestBlock(focusNode);
  if (!block) return;
  lastTypewriterAt = now;
  const br = block.getBoundingClientRect();
  const cr = content.getBoundingClientRect();
  const targetTop = cr.top + (cr.height - br.height) / 2;
  content.scrollTop += br.top - targetTop;
}
document.addEventListener('selectionchange', typewriterScroll);
document.addEventListener('keyup', typewriterScroll);

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch (e) { /* 某些环境不允许全屏时保持原状 */ }
  refreshAvailability();
}

function applyTheme(name, persist) {
  const key = String(name || 'github');
  uiSettings.theme = key;
  if (persist === false) {
    themes.updateSettings(uiSettings);
  } else {
    ipcRenderer.invoke('settings.set', { theme: key }).then((saved) => {
      if (saved && typeof saved === 'object') {
        uiSettings = Object.assign(uiSettings, saved);
        themes.updateSettings(uiSettings);
      }
    });
    themes.updateSettings(uiSettings);
  }
  refreshAvailability();
}

function toggleFollowSystem() {
  uiSettings.themeFollowSystem = !uiSettings.themeFollowSystem;
  ipcRenderer.invoke('settings.set', { themeFollowSystem: uiSettings.themeFollowSystem });
  themes.updateSettings(uiSettings);
  refreshAvailability();
}

/** 从「主题 → 管理主题」打开偏好设置并切到外观页 */
function manageThemes() {
  const btn = document.querySelector('[data-pref-nav="appearance"]');
  if (typeof openPreferences === 'function') openPreferences();
  if (btn) btn.click();
}

let zoomLevel = 1;
function applyZoom() { document.body.style.zoom = zoomLevel; }
function zoomIn() { zoomLevel = Math.min(1.8, +(zoomLevel + 0.1).toFixed(1)); applyZoom(); }
function zoomOut() { zoomLevel = Math.max(0.6, +(zoomLevel - 0.1).toFixed(1)); applyZoom(); }
function zoomReset() { zoomLevel = 1; applyZoom(); }

const btnOutline = document.getElementById('btn-outline');
if (btnOutline) btnOutline.onclick = toggleSidebar;
const btnSpell = document.getElementById('btn-spell');
if (btnSpell) btnSpell.onclick = toggleSpellCheck;
const focusExit = document.getElementById('focus-exit');
if (focusExit) focusExit.onclick = () => toggleFocusMode(false);
document.addEventListener('fullscreenchange', refreshAvailability);
initSidebarResize();

async function initUIState() {
  // 用主进程 app.getLocale 校正「跟随系统」语言（Web 端无此 IPC，静默忽略）
  try {
    const loc = await ipcRenderer.invoke('locale.getSystem');
    if (loc && loc.locale) i18n.setSystemLocale(loc.locale);
  } catch (_) {}
  const res = await ipcRenderer.invoke('settings.get');
  if (res && res.settings) {
    uiSettings = Object.assign(uiSettings, res.settings);
    setSidebarWidth(uiSettings.sidebarWidth, false);
    setSidebarVisible(uiSettings.sidebarShown !== false, false);
    // 启动选项：默认显示大纲还是文件树（仅影响初始状态，之后记住用户切换）
    const startTab = uiSettings.defaultTab === 'outline' || uiSettings.defaultTab === 'files'
      ? uiSettings.defaultTab : 'files';
    setActiveTab(startTab);
    applyTheme(uiSettings.theme || 'github', false);
    if (uiSettings.typewriterMode) toggleTypewriterMode();
    applyPrefSettings(uiSettings);
    if (!currentFile) applyNewDocFilePrefs();
    // 启动时检测草稿：先把当前空白内容设为自动保存基线，
    // 避免初始化过程被误判成「有改动」而写回草稿。
    if (autoSave) {
      autoSave.reset(currentMarkdown());
      setTimeout(() => { autoSave.offerRestore().catch(() => {}); }, 500);
    }
  }
}
initUIState();

// Web 端没有主进程的窗口 close 拦截，用浏览器原生 beforeunload 提醒未保存修改。
// Electron 端不注册：它由主进程的三按钮对话框接管，避免重复弹窗。
(function installWebCloseGuard() {
  let inElectron = false;
  try { inElectron = !!(typeof process !== 'undefined' && process.versions && process.versions.electron); } catch (_) {}
  if (inElectron || typeof window === 'undefined') return;
  window.addEventListener('beforeunload', (event) => {
    if (!isDocDirty()) return;
    event.preventDefault();
    event.returnValue = ''; // Chrome 规范要求设置 returnValue 才显示原生确认框
  });
})();

const aboutModal = document.getElementById('about-modal');
if (aboutModal) {
  aboutModal.querySelector('#about-close').addEventListener('click', closeAbout);
  aboutModal.addEventListener('mousedown', (e) => { if (e.target === aboutModal) closeAbout(); });
}

// ---- 在线更新：状态只保存在内存中，不写入用户文档 ----
let updateState = { checking: false, downloading: false, info: null, progress: 0 };

function updateEl(id) { return document.getElementById(id); }

function setUpdateStatus(message, kind) {
  const el = updateEl('update-status');
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('error', kind === 'error');
  el.classList.toggle('success', kind === 'success');
}

function renderUpdateUI() {
  const cur = updateEl('update-current');
  const latest = updateEl('update-latest');
  const checkBtn = updateEl('update-check');
  const installBtn = updateEl('update-install');
  const releaseLink = updateEl('update-release');
  if (cur) cur.textContent = appVersion;
  if (latest) latest.textContent = (updateState.info && updateState.info.latestVersion) || '—';
  if (checkBtn) {
    checkBtn.disabled = updateState.checking || updateState.downloading;
    checkBtn.textContent = t(updateState.checking ? '检查中...' : '检查更新');
  }
  if (installBtn) {
    const show = !!(updateState.info && updateState.info.updateAvailable && updateState.info.asset);
    installBtn.hidden = !show;
    installBtn.disabled = updateState.downloading;
    installBtn.textContent = updateState.downloading
      ? tf('下载中... {percent}%', { percent: updateState.progress })
      : t('下载并升级');
  }
  if (releaseLink) {
    const url = updateState.info && updateState.info.releaseUrl;
    releaseLink.hidden = !url;
    if (url) releaseLink.href = url;
  }
}

function showUpdateToast(message) {
  let toast = document.getElementById('menu-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'menu-toast';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.remove('show'), 2600);
}

function applyUpdateInfo(result, silent) {
  if (!result || !result.ok) {
    const msg = result && result.unsupported
      ? t('Web 版不支持在线升级，请前往 GitHub 下载桌面版。')
      : t('检查失败');
    setUpdateStatus(msg, 'error');
    return false;
  }
  updateState.info = result;
  if (result.updateAvailable) {
    const msg = tf('发现新版本 {version}', { version: result.latestVersion });
    setUpdateStatus(result.asset ? msg : t('没有找到适用于 Windows 的安装包'), result.asset ? 'success' : 'error');
    if (silent && result.asset) showUpdateToast(msg);
  } else {
    setUpdateStatus(t('已是最新版本'), 'success');
  }
  renderUpdateUI();
  return true;
}

async function checkUpdates(options) {
  if (updateState.checking || updateState.downloading) return;
  const opts = options || {};
  updateState.checking = true;
  setUpdateStatus(t('检查中...'));
  renderUpdateUI();
  try {
    const res = await ipcRenderer.invoke('update.check', { force: !!opts.force });
    applyUpdateInfo(res, !!opts.silent);
  } catch (e) {
    setUpdateStatus(t('检查失败') + '：' + (e && e.message || e), 'error');
  } finally {
    updateState.checking = false;
    renderUpdateUI();
  }
}

async function downloadAndInstall() {
  const info = updateState.info;
  if (!info || !info.asset) {
    setUpdateStatus(t('没有找到适用于 Windows 的安装包'), 'error');
    return;
  }
  updateState.downloading = true;
  updateState.progress = 0;
  setUpdateStatus(tf('下载中... {percent}%', { percent: 0 }));
  renderUpdateUI();
  try {
    const res = await ipcRenderer.invoke('update.download', info);
    if (!res || !res.ok) {
      setUpdateStatus(t('下载失败') + (res && res.error ? '：' + res.error : ''), 'error');
      return;
    }
    updateState.progress = 100;
    setUpdateStatus(t('下载完成'), 'success');
    renderUpdateUI();
    const install = await ipcRenderer.invoke('update.install', res.path);
    if (install && install.canceled) return;
    if (install && install.ok) {
      setUpdateStatus(t('安装程序已启动，简牍即将退出。'), 'success');
    } else {
      setUpdateStatus(t('启动安装程序失败') + (install && install.error ? '：' + install.error : ''), 'error');
    }
  } catch (e) {
    setUpdateStatus(t('下载失败') + '：' + (e && e.message || e), 'error');
  } finally {
    updateState.downloading = false;
    renderUpdateUI();
  }
}

const updateCheckBtn = updateEl('update-check');
if (updateCheckBtn && !updateCheckBtn._bound) {
  updateCheckBtn._bound = true;
  updateCheckBtn.addEventListener('click', () => checkUpdates());
}
const updateInstallBtn = updateEl('update-install');
if (updateInstallBtn && !updateInstallBtn._bound) {
  updateInstallBtn._bound = true;
  updateInstallBtn.addEventListener('click', downloadAndInstall);
}
ipcRenderer.on('update.progress', (event, progress) => {
  if (!updateState.downloading || !progress) return;
  updateState.progress = progress.percent || 0;
  setUpdateStatus(tf('下载中... {percent}%', { percent: updateState.progress }));
  renderUpdateUI();
});
ipcRenderer.on('update.available', (event, result) => { applyUpdateInfo(result, true); });

function isAboutOpen() {
  return !!aboutModal && !aboutModal.hidden;
}

function closeAbout() {
  if (aboutModal) aboutModal.hidden = true;
}

function runtimeInfo() {
  try {
    const versions = (typeof process !== 'undefined' && process.versions) || {};
    if (versions.electron) return `Electron ${versions.electron} · Chromium ${versions.chrome || ''}`.trim();
  } catch (_) { /* Web 构建无 Node process */ }
  return 'Web 浏览器';
}

function about() {
  if (!aboutModal) return;
  const versionEl = document.getElementById('about-version');
  if (versionEl) versionEl.textContent = appVersion;
  const runtimeEl = document.getElementById('about-runtime');
  if (runtimeEl) runtimeEl.textContent = runtimeInfo();
  renderUpdateUI();
  aboutModal.hidden = false;
}

// 段落 → 表格：参照 Typora 弹窗输入行列数（默认 3 列 4 行）
function insertTable() {
  if (mode === 'source') {
    // 源码模式下直接插入 Markdown 表格模板
    const tpl = ['|  |  |  |', '| --- | --- | --- |', '|  |  |  |', '|  |  |  |'].join('\n');
    const pos = sourceView.selectionStart;
    sourceView.value = sourceView.value.slice(0, pos) + '\n' + tpl + '\n' + sourceView.value.slice(pos);
    sourceHighlight.refresh();
    sourceView.focus();
    return;
  }
  // 参照 Typora：打开自带「插入表格」模态框，确认时用保存的光标位置插入
  openTableDialog((cols, rows) => editor.insertTable(cols, rows));
}

// ---------- 编辑菜单：剪贴板 / 查找替换 / 跳转 ----------

function selectedText() {
  if (mode === 'source') {
    return sourceView.value.slice(sourceView.selectionStart, sourceView.selectionEnd);
  }
  const sel = window.getSelection();
  return sel && sel.rangeCount ? sel.toString() : '';
}

function editCopy() {
  if (mode === 'source') {
    const text = selectedText();
    if (!text) return false;
    clipboard.writeText(text);
    return true;
  }
  // Typora 行为：剪贴板同时放 Markdown 源码（text/plain）和富文本（text/html）。
  // 这样粘贴到 PingCode/语雀等编辑器时既能识别 Markdown 结构，也能得到富文本。
  const md = editor.selectionToMarkdown();
  if (!md) return false;
  if (uiSettings.copyAsSource || typeof clipboard.write !== 'function') {
    clipboard.writeText(md);
    return true;
  }
  const html = editor.selectionToHTML();
  clipboard.write({ text: md, html: html || undefined });
  return true;
}

function editCut() {
  const text = selectedText();
  if (!text) return false;
  clipboard.writeText(text);
  if (mode === 'source') {
    const a = sourceView.selectionStart;
    const b = sourceView.selectionEnd;
    sourceView.setRangeText('', a, b, 'end');
    sourceView.dispatchEvent(new Event('input', { bubbles: true }));
  } else {
    const sel = window.getSelection();
    const range = sel.getRangeAt(0);
    const block = editor._closestBlock(range.commonAncestorContainer);
    range.deleteContents();
    if (block) editor._syncBlock(block, false);
    recordChange(true);
  }
  return true;
}

// Typora 插入菜单：脚注 / 链接引用（插入可继续编辑的 Markdown 骨架）
function insertFootnote() { insertPlainText('[^1]'); }
function insertLinkReference() { insertPlainText('[链接文字][ref]\n\n[ref]: https://'); }

function insertPlainText(text) {
  if (mode === 'source') {
    const a = sourceView.selectionStart;
    const b = sourceView.selectionEnd;
    sourceView.setRangeText(text, a, b, 'end');
    sourceView.dispatchEvent(new Event('input', { bubbles: true }));
  } else {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) editor._focusBlockEdge(editor.blocks.length - 1, true);
    // 走编辑器统一粘贴路径：代码块必须以 Range 按行插入并立即回写源码，
    // 不能直接用 execCommand（多行会被吞成一行，且源码不更新）
    editor.insertPastedText(text);
  }
}

async function readClipboardText() {
  // Electron 的 readText/readHTML 同步返回；Web 兼容层返回 Promise，统一 await。
  let text = clipboard.readText();
  if (text && typeof text.then === 'function') text = await text;
  if (text) return text;
  if (typeof clipboard.readHTML === 'function') {
    let html = clipboard.readHTML();
    if (html && typeof html.then === 'function') html = await html;
    return editor.htmlToMarkdown(html);
  }
  return '';
}

async function editPaste() {
  // 文本优先于图片：部分富文本来源会在同一剪贴板里同时放图片与文字。
  const text = await readClipboardText();
  if (!text) {
    const img = clipboard.readImage();
    if (img && !img.isEmpty()) return imageSettings.pasteClipboardImage();
    return false;
  }
  // 「应用到网络图片」：粘贴图片 URL 时按设置下载 / 上传到目标目录
  const url = text.trim();
  if (/^https?:\/\/\S+\.(png|jpe?g|gif|webp|bmp|svg)(?:[?#]\S*)?$/i.test(url)) {
    imageSettings.insertWebImage(url).then((done) => { if (!done) insertPlainText(text); })
      .catch(() => insertPlainText(text));
    return true;
  }
  insertPlainText(text);
  return true;
}

function editPastePlain() { return editPaste(); } // 编辑器内部本就以纯文本/Markdown 保存

function editSelectAll() {
  if (mode === 'source') { sourceView.focus(); sourceView.select(); return; }
  const sel = window.getSelection();
  if (!sel) return;
  const r = document.createRange();
  r.selectNodeContents(editorEl);
  sel.removeAllRanges();
  sel.addRange(r);
}

function openFindPanel(withReplace) { finder.open(!!withReplace); }
function findNext() {
  if (!finder.isOpen) finder.open(false);
  return finder.findNext(1);
}
function findPrev() {
  if (!finder.isOpen) finder.open(false);
  return finder.findPrev();
}
function findSelection() {
  const text = selectedText().trim();
  if (!text) return false;
  finder.open(false, text);
  return true;
}
function jumpTop() {
  if (mode === 'source') { sourceView.focus(); sourceView.setSelectionRange(0, 0); return; }
  editor._focusBlockEdge(0, false);
  editorEl.scrollTop = 0;
}
function jumpBottom() {
  if (mode === 'source') { sourceView.focus(); sourceView.setSelectionRange(sourceView.value.length, sourceView.value.length); return; }
  editor._focusBlockEdge(editor.blocks.length - 1, true);
  editorEl.scrollTop = editorEl.scrollHeight;
}

// ---------- 右键菜单专用命令 ----------
function menuToast(text) {
  const t = document.getElementById('menu-toast');
  if (!t) return;
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 1800);
}

function selectedMarkdown() {
  if (mode === 'source') {
    return sourceView.value.slice(sourceView.selectionStart, sourceView.selectionEnd);
  }
  return editor.selectionToMarkdown();
}

function copyAsMarkdown() {
  const text = selectedMarkdown();
  if (!text) return false;
  clipboard.writeText(text);
  menuToast(t('已复制为 Markdown'));
  return true;
}

function copyAsHTML() {
  let html = '';
  if (mode === 'source') {
    const text = sourceView.value.slice(sourceView.selectionStart, sourceView.selectionEnd);
    if (text) html = markdownIt.render(text);
  } else {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && !sel.isCollapsed) {
      const holder = document.createElement('div');
      holder.appendChild(sel.getRangeAt(0).cloneContents());
      html = holder.innerHTML;
    }
  }
  if (!html) return false;
  clipboard.writeText(html);
  menuToast(t('已复制为 HTML'));
  return true;
}

function deleteSelection() {
  if (mode === 'source') {
    const a = sourceView.selectionStart;
    const b = sourceView.selectionEnd;
    if (a === b) return false;
    sourceView.setRangeText('', a, b, 'end');
    sourceView.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
  const block = editor._closestBlock(sel.anchorNode);
  sel.deleteFromDocument();
  if (block) editor._syncBlock(block, false);
  recordChange(true);
  return true;
}

function searchWeb() {
  const text = selectedText().trim();
  if (!text) return false;
  return openExternal('https://www.google.com/search?q=' + encodeURIComponent(text));
}

function editImage(img) {
  if (img && typeof editor._beginImageEdit === 'function') editor._beginImageEdit(img);
}

function copyImageUrl(img) {
  if (!img) return false;
  const url = img.getAttribute('data-image-path') || img.getAttribute('data-src') || img.getAttribute('src') || '';
  if (!url) return false;
  clipboard.writeText(url);
  menuToast(t('已复制图片地址'));
  return true;
}

// 接上 Typora 风格菜单；已有功能绑定，其余显示「待开发」
const menuHandlers = {
  new: newDoc,
  newWindow,
  open: openFile,
  openFolder: openFolder,
  openRecentFile: (filePath) => openFilePath(filePath),
  recentClear: () => { if (window.__fileOps) window.__fileOps.clearRecent().catch(() => {}); },
  quickOpen: () => { showTab('files'); quickInputEl.focus(); },
  save: () => saveFile(false),
  saveAs: () => saveFile(true),
  saveAll,
  reopenWithEncoding,
  setLineEnding,
  themeFollowSystem: toggleFollowSystem,
  manageThemes,
  toggleSpellCheck,
  importMarkdown: () => importFile(false),
  importText: () => importFile(true),
  exportHTML, exportHTMLPlain, exportDOCX, exportImage, exportPDF, exportMarkdown,
  printDoc, closeWindow,
  refreshMath: () => formatCommands.refreshMath(),
  formatCommand: (kind) => formatCommands.applyFormat(kind),
  clearFormat: () => formatCommands.clearFormat(),
  insertTable, insertFootnote, insertLinkReference,
  tableCommand: runTableCommand,
  paragraphCommand: runParagraphCommand,
  editUndo, editRedo, editCut, editCopy, editPaste, editPastePlain, editSelectAll,
  find: () => openFindPanel(false),
  findReplace: () => openFindPanel(true),
  findNext, findPrev, findSelection,
  replaceCurrent: () => finder.replaceCurrent(),
  replaceAll: () => finder.replaceAll(),
  jumpTop, jumpBottom,
  preferences: () => imageSettings.openPreferences(),
  insertLocalImage: () => imageSettings.insertLocalImage(),
  toggleMode,
  toggleSidebar,
  toggleStatusbar,
  toggleFocusMode, toggleTypewriterMode, toggleFullscreen,
  devTools: () => ipcRenderer.invoke('window.toggleDevTools'),
  applyTheme,
  helpWebsite, helpFeedback, helpUpdate, checkUpdate: helpUpdate,
  showOutline: () => showTab('outline'),
  showFiles: () => showTab('files'),
  zoomIn, zoomOut, zoomReset,
  about,
  copyAsMarkdown, copyAsHTML, deleteSelection, searchWeb,
  editImage, copyImageUrl
};
const menuContext = {
  getThemeItems: () => themes.getThemeItems(),
  getRecentItems: () => (window.__fileOps ? window.__fileOps.getRecentItems() : []),
  isTableSelected: () => editor.isTableSelected(),
  isTaskSelected: () => editor.isTaskSelected(),
  isListSelected: () => editor.isListSelected(),
  canUndo: () => undoStack.length > 0,
  canRedo: () => redoStack.length > 0,
  hasSelection: () => !!selectedText().trim(),
  getMenuState: (key) => {
    if (key === 'sourceMode') return mode === 'source';
    if (key === 'focusMode') return focusMode;
    if (key === 'typewriterMode') return !!uiSettings.typewriterMode;
    if (key === 'sidebarShown') return isSidebarShown();
    if (key === 'statusbarShown') return isStatusbarShown();
    const activeTab = document.querySelector('.sidebar-tab.active');
    if (key === 'outlineShown') return isSidebarShown() && !!activeTab && activeTab.dataset.tab === 'outline';
    if (key === 'filesShown') return isSidebarShown() && !!activeTab && activeTab.dataset.tab === 'files';
    if (key === 'fullscreen') return !!document.fullscreenElement;
    if (key === 'themeFollowSystem') return !!uiSettings.themeFollowSystem;
    if (key === 'spellCheck') return !!uiSettings.spellCheck;
    if (key.indexOf('theme:') === 0) {
      const name = key.slice(6);
      return themes.effectiveName() === name;
    }
    if (key.indexOf('encoding:') === 0) return currentEncoding === key.slice(9);
    if (key.indexOf('lineEnding:') === 0) return currentLineEnding === key.slice(11);
    return false;
  }
};
window.__menuHandlers = menuHandlers; // 自动化验证 / 调试（editCopy 等剪贴板命令）
initMenu(menuHandlers, menuContext);
refreshDynamicMenus(); // 主题菜单在 initMenu 之后才能填入已导入主题
// 编辑器内右键菜单（Typora 风格），与顶部菜单共用同一批命令与可用性判断
initEditorContextMenu(editorEl, menuHandlers);

/** 语言切换后重绘所有动态生成的文案（静态 DOM 由 i18n.applyStatic 负责） */
function refreshUILanguage() {
  // 顶部菜单整体重建（label 走 t()），右键菜单在下次弹出时自然重绘
  if (typeof rebuildForLanguage === 'function') rebuildForLanguage();
  else if (typeof window.__refreshDynamicMenus === 'function') window.__refreshDynamicMenus();
  // 状态栏模式按钮 / 标签
  if (btnMode) btnMode.textContent = mode === 'source' ? t('源码') : t('预览');
  if (modeLabel) modeLabel.textContent = mode === 'source' ? t('源码模式') : t('预览模式');
  // 状态栏统计与选区
  updateStats();
  updateSelectionStats();
  // 拼写按钮标题
  const spellBtn2 = document.getElementById('btn-spell');
  if (spellBtn2) spellBtn2.title = !!uiSettings.spellCheck ? t('关闭拼写检查（英文）') : t('开启拼写检查（英文）');
  // 文档标题后缀「- 简牍」品牌名保持原样，无需处理
  // 右键菜单子项与表格菜单是动态构建的，下次弹出即为新语言
}
i18n.subscribe(refreshUILanguage);

// 表格菜单标注的快捷键（Typora #table-menu）
document.addEventListener('keydown', (e) => {
  if (e.isComposing || isAboutOpen() || isTableDialogOpen() || !editor.isTableSelected()) return;
  const action =
    (e.ctrlKey && !e.shiftKey && e.key === 'Enter') ? 'insert_row_after' :
    (e.altKey && e.key === 'ArrowUp') ? 'move_row_up' :
    (e.altKey && e.key === 'ArrowDown') ? 'move_row_down' :
    (e.altKey && e.key === 'ArrowLeft') ? 'move_col_left' :
    (e.altKey && e.key === 'ArrowRight') ? 'move_col_right' :
    (e.ctrlKey && e.shiftKey && (e.key === 'Backspace' || e.key === 'Delete')) ? 'delete_table_row' :
    null;
  if (!action) return;
  e.preventDefault();
  runTableCommand(action);
});

// 常用快捷键（与 Typora 一致；仅在非组合输入态拦截）
document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape' && isAboutOpen()) { e.preventDefault(); closeAbout(); return; }
  if (e.key === 'Escape' && focusMode) { e.preventDefault(); toggleFocusMode(false); return; }
  if (e.key === 'Escape' && finder.isOpen) { finder.close(); return; }
  if (!mod && e.key !== 'F11' && e.key !== 'F3') return;
  if (e.isComposing) return;
  if (isAboutOpen() || isTableDialogOpen() || imageSettings.isOpen()) return;
  const k = e.key.toLowerCase();
  const tag = e.target && e.target.nodeType === 1 ? e.target.tagName : '';
  const inField = (tag === 'INPUT' || tag === 'TEXTAREA') && e.target !== sourceView;

  // 编辑菜单快捷键
  if (e.key === 'F3') { e.preventDefault(); e.shiftKey ? findPrev() : findNext(); return; }
  if (mod && k === 'f') { e.preventDefault(); e.shiftKey ? toggleFocusMode() : openFindPanel(false); return; }
  if (mod && k === 'h') { e.preventDefault(); openFindPanel(true); return; }
  if (mod && k === 'k' && !e.shiftKey) { e.preventDefault(); formatCommands.applyFormat('link'); return; }
  if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); editUndo(); return; }
  if ((mod && k === 'y') || (mod && k === 'z' && e.shiftKey)) { e.preventDefault(); editRedo(); return; }
  if (inField && (k === 'a' || k === 'c' || k === 'x' || k === 'v')) return;
  if (mod && k === 'a') { e.preventDefault(); editSelectAll(); return; }
  if (mod && e.shiftKey && k === 'c') { e.preventDefault(); copyAsMarkdown(); return; }
  if (mod && k === 'c') { e.preventDefault(); editCopy(); return; }
  if (mod && k === 'x') { e.preventDefault(); editCut(); return; }
  if (mod && k === 'v') { e.preventDefault(); e.shiftKey ? editPastePlain() : editPaste(); return; }

  if (mod && k === 's') { e.preventDefault(); saveFile(e.shiftKey); }
  else if (mod && k === 'o') { e.preventDefault(); e.shiftKey ? openFolder() : openFile(); }
  else if (mod && k === 'n') { e.preventDefault(); e.shiftKey ? newWindow() : newDoc(); }
  else if (mod && k === 'p') { e.preventDefault(); showTab('files'); quickInputEl.focus(); }
  else if (mod && e.key === '/') { e.preventDefault(); toggleMode(); }
  else if (mod && k === 't') { e.preventDefault(); insertTable(); }
  // Typora 标题快捷键 Ctrl+1~6（Ctrl+0 在本重建版用于实际大小，故正文段落走菜单）
  else if (mod && !e.shiftKey && /^[1-6]$/.test(e.key)) { e.preventDefault(); runParagraphCommand('heading' + e.key); }
  else if (mod && e.shiftKey && k === 'k') { e.preventDefault(); runParagraphCommand('codeBlock'); }
  else if (mod && e.shiftKey && k === 'm') { e.preventDefault(); runParagraphCommand('mathBlock'); }
  else if (mod && e.shiftKey && k === 'q') { e.preventDefault(); runParagraphCommand('quote'); }
  else if (mod && e.shiftKey && e.key === '[') { e.preventDefault(); runParagraphCommand('orderedList'); }
  else if (mod && e.shiftKey && e.key === ']') { e.preventDefault(); runParagraphCommand('bulletList'); }
  else if (mod && k === 'l' && e.shiftKey) { e.preventDefault(); toggleSidebar(); }
  else if (mod && k === '0') { e.preventDefault(); zoomReset(); }
  else if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomIn(); }
  else if (mod && e.key === '-') { e.preventDefault(); zoomOut(); }
  else if (mod && k === 'w') { e.preventDefault(); closeWindow(); }
  else if (e.key === 'F11') { e.preventDefault(); toggleFullscreen(); }
});
