/**
 * context-menu.js — 编辑器内右键菜单（对齐 Typora 1.0.3 #context-menu）
 *
 * 结构取自本机 Typora 1.0.3 resources/window.html：
 *   使用 Google 搜索（有选区时）
 *   剪切 / 复制 / 粘贴 / 复制／粘贴为…
 *   两排样式按钮：B / I / </> / 链接、引用 / 有序列表 / 无序列表 / 任务列表
 *   段落 / 插入
 * 右键表格单元格由 table-context.js 接管；右键图片时额外显示图片操作。
 */
(function () {
const menu = require('./menu');
const { t } = require('./i18n');
const { hideTableContextMenu } = require('./table-context');

const svg = (body) => '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">' + body + '</svg>';

const BUTTONS = {
  bold:  { title: '加粗 (Ctrl+B)', action: 'formatCommand:strong', icon: '<text x="4" y="15" font-family="Georgia,serif" font-weight="700" font-size="15" stroke="none" fill="currentColor">B</text>' },
  italic:{ title: '斜体 (Ctrl+I)', action: 'formatCommand:em', icon: '<text x="6" y="15" font-family="Georgia,serif" font-style="italic" font-size="15" stroke="none" fill="currentColor">I</text>' },
  code:  { title: '行内代码 (Ctrl+Shift+`)', action: 'formatCommand:code', icon: svg('<path d="M7 5.5 3.5 10 7 14.5M13 5.5 16.5 10 13 14.5"/>') },
  link:  { title: '超链接 (Ctrl+K)', action: 'formatCommand:link', icon: svg('<path d="M8.5 11.5 11.5 8.5"/><path d="M7.5 9.2 6 10.7a2.6 2.6 0 0 0 3.7 3.7l1.5-1.5M12.5 10.8 14 9.3a2.6 2.6 0 0 0-3.7-3.7L8.8 7.1"/>') },
  quote: { title: '引用 (Ctrl+Shift+Q)', action: 'paragraphCommand:quote', icon: svg('<text x="3" y="15" font-family="Georgia,serif" font-size="17" stroke="none" fill="currentColor">“</text>') },
  ol:    { title: '有序列表', action: 'paragraphCommand:orderedList', icon: svg('<path d="M8 6h9M8 10h9M8 14h9"/><text x="2" y="8" font-size="7" stroke="none" fill="currentColor">1</text><text x="2" y="12" font-size="7" stroke="none" fill="currentColor">2</text><text x="2" y="16" font-size="7" stroke="none" fill="currentColor">3</text>') },
  ul:    { title: '无序列表', action: 'paragraphCommand:bulletList', icon: svg('<path d="M8 6h9M8 10h9M8 14h9"/><circle cx="4" cy="6" r="1.1" fill="currentColor" stroke="none"/><circle cx="4" cy="10" r="1.1" fill="currentColor" stroke="none"/><circle cx="4" cy="14" r="1.1" fill="currentColor" stroke="none"/>') },
  task:  { title: '任务列表', action: 'paragraphCommand:taskList', icon: svg('<rect x="2" y="5" width="5" height="5" rx="1"/><path d="m2.8 7.4 1.2 1.2 2-2.2M9 7.5h8M2 12h5M9 12.5h8M2 16.5h5M9 17h8"/>') }
};

const ITEMS = [
  { label: '使用 Google 搜索', action: 'searchWeb', requiresSelection: true, searchOnly: true },
  { sep: true, searchOnly: true },
  { label: '剪切', acc: 'Ctrl+X', action: 'editCut', requiresSelection: true },
  { label: '复制', acc: 'Ctrl+C', action: 'editCopy', requiresSelection: true },
  { label: '粘贴', acc: 'Ctrl+V', action: 'editPaste' },
  { label: '复制 / 粘贴为…', action: 'copyAs', submenu: [
    { label: '复制为 Markdown', acc: 'Ctrl+Shift+C', action: 'copyAsMarkdown', requiresSelection: true },
    { label: '粘贴为纯文本', acc: 'Ctrl+Shift+V', action: 'editPastePlain' }
  ]},
  { sep: true },
  { icons: ['bold', 'italic', 'code', 'link'] },
  { icons: ['quote', 'ol', 'ul', 'task'] },
  { sep: true },
  { label: '段落', submenu: [
    { label: '一级标题', acc: 'Ctrl+1', action: 'para:heading1' },
    { label: '二级标题', acc: 'Ctrl+2', action: 'para:heading2' },
    { label: '三级标题', acc: 'Ctrl+3', action: 'para:heading3' },
    { label: '四级标题', acc: 'Ctrl+4', action: 'para:heading4' },
    { label: '五级标题', acc: 'Ctrl+5', action: 'para:heading5' },
    { label: '六级标题', acc: 'Ctrl+6', action: 'para:heading6' },
    { sep: true },
    { label: '正文段落', acc: 'Ctrl+0', action: 'para:paragraph' }
  ]},
  { label: '插入', submenu: [
    { label: '图片', acc: 'Ctrl+Shift+I', action: 'insertLocalImage' },
    { sep: true },
    { label: '脚注', action: 'insertFootnote' },
    { label: '链接引用', action: 'insertLinkReference' },
    { label: '水平分割线', action: 'para:hr' },
    { label: '表格', acc: 'Ctrl+T', action: 'insertTable' },
    { label: '代码块', acc: 'Ctrl+Shift+K', action: 'para:codeBlock' },
    { label: '公式块', acc: 'Ctrl+Shift+M', action: 'para:mathBlock' },
    { label: '内容目录', action: 'para:toc' },
    { label: 'YAML Front Matter', action: 'para:yaml' },
    { sep: true },
    { label: '段落（上方）', action: 'para:insertParaBefore' },
    { label: '段落（下方）', action: 'para:insertParaAfter' }
  ]}
];

// 右键图片时额外插入在最前面，与普通文本菜单共用同一套命令分发
const IMAGE_ITEMS = [
  { sep: true, imageOnly: true },
  { label: '编辑图片路径', action: 'context:editImage', imageOnly: true },
  { label: '复制图片地址', action: 'context:copyImageUrl', imageOnly: true }
];

let _menu = null;
let _editorEl = null;
let _handlers = {};
let _savedRange = null;
let _image = null;
let _hasSelection = false;

function hide() {
  if (_menu) _menu.hidden = true;
}

function markRow(row, it) {
  if (it.requiresTable) row.dataset.requiresTable = '1';
  if (it.requiresTask) row.dataset.requiresTask = '1';
  if (it.requiresList) row.dataset.requiresList = '1';
  if (it.requiresUndo) row.dataset.requiresUndo = '1';
  if (it.requiresRedo) row.dataset.requiresRedo = '1';
  if (it.requiresSelection) row.dataset.requiresSelection = '1';
  if (it.stateKey) row.dataset.stateKey = it.stateKey;
  if (it.searchOnly) row.dataset.searchOnly = '1';
}

function closeSubmenus(root, except) {
  root.querySelectorAll('.has-sub.open').forEach((b) => {
    if (b === except) return;
    b.classList.remove('open');
    const sub = b.querySelector('.submenu');
    if (sub) sub.hidden = true;
  });
}

/** 二级菜单靠近窗口边缘时翻到左侧 / 向上对齐，避免被截断 */
function positionSubmenu(row, sub) {
  const rect = row.getBoundingClientRect();
  const subW = sub.offsetWidth;
  const subH = sub.offsetHeight;
  const flipLeft = window.innerWidth - rect.right < subW + 6;
  sub.style.left = flipLeft ? 'auto' : '100%';
  sub.style.right = flipLeft ? '100%' : 'auto';
  sub.style.top = (window.innerHeight - rect.top < subH + 10)
    ? Math.max(4 - rect.top, Math.min(-5, window.innerHeight - rect.top - subH - 4)) + 'px'
    : '-5px';
}

function runCommand(action) {
  const formatPrefix = 'formatCommand:';
  if (action.indexOf(formatPrefix) === 0) {
    const fn = _handlers.formatCommand;
    if (typeof fn === 'function') fn(action.slice(formatPrefix.length));
    return;
  }
  const paraPrefix = 'paragraphCommand:';
  if (action.indexOf(paraPrefix) === 0) {
    const fn = _handlers.paragraphCommand;
    if (typeof fn === 'function') fn(action.slice(paraPrefix.length));
    return;
  }
  menu.runAction({ action });
}

function makeIconRow(names, parent) {
  const row = document.createElement('div');
  row.className = 'menu-item menu-icons';
  names.forEach((name) => {
    const def = BUTTONS[name];
    if (!def) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menu-style-btn';
    btn.title = t(def.title);
    btn.dataset.action = def.action;
    btn.innerHTML = def.icon;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      restoreSelection();
      runCommand(def.action);
      hide();
    });
    row.appendChild(btn);
  });
  parent.appendChild(row);
}

function makeRow(it, parent) {
  if (it.icons) { makeIconRow(it.icons, parent); return; }
  if (it.sep) {
    const sep = document.createElement('div');
    sep.className = 'menu-sep';
    if (it.searchOnly) sep.dataset.searchOnly = '1';
    parent.appendChild(sep);
    return;
  }
  const row = document.createElement('div');
  row.className = 'menu-item';
  markRow(row, it);
  const label = document.createElement('span');
  label.className = 'menu-label';
  label.textContent = t(it.label);
  row.appendChild(label);
  if (it.acc) {
    const acc = document.createElement('span');
    acc.className = 'menu-acc';
    acc.textContent = it.acc;
    row.appendChild(acc);
  }
  if (it.submenu) {
    row.classList.add('has-sub');
    const sub = menu.buildDropdown(it.submenu);
    sub.classList.add('submenu');
    row.appendChild(sub);
    row.addEventListener('mouseenter', () => {
      closeSubmenus(parent, row);
      row.classList.add('open');
      sub.hidden = false;
      positionSubmenu(row, sub);
      menu.refreshAvailability();
    });
    row.addEventListener('mouseleave', () => {
      row.classList.remove('open');
      sub.hidden = true;
    });
  } else {
    row.addEventListener('click', (e) => {
      e.stopPropagation();
      if (row.classList.contains('disabled')) return;
      if (it.action === 'context:editImage') {
        if (_image && typeof _handlers.editImage === 'function') _handlers.editImage(_image);
        return;
      }
      if (it.action === 'context:copyImageUrl') {
        if (_image && typeof _handlers.copyImageUrl === 'function') _handlers.copyImageUrl(_image);
        return;
      }
      runCommand(it.action);
    });
  }
  parent.appendChild(row);
}

function render(withImage) {
  _menu.innerHTML = '';
  const items = withImage ? IMAGE_ITEMS.concat(ITEMS) : ITEMS;
  items.forEach((it) => makeRow(it, _menu));
  // Typora：无选区时不显示「使用 Google 搜索」及其后分隔线
  _menu.querySelectorAll('[data-search-only]').forEach((el) => {
    el.style.display = _hasSelection ? '' : 'none';
  });
}

/** 点击菜单会把焦点移走，执行前把右键时的光标 / 选区放回去 */
function restoreSelection() {
  if (!_savedRange || !_editorEl || !_editorEl.contains(_savedRange.commonAncestorContainer)) return;
  const node = _savedRange.startContainer;
  const el = node && node.nodeType === 1 ? node : (node && node.parentElement);
  const host = el && el.closest ? el.closest('.md-block') : null;
  if (host && typeof host.focus === 'function') host.focus();
  const sel = window.getSelection();
  if (sel) { sel.removeAllRanges(); sel.addRange(_savedRange); }
}

function show(x, y, imageTarget) {
  _image = imageTarget || null;
  render(!!_image);
  menu.refreshAvailability();
  _menu.hidden = false;
  const width = _menu.offsetWidth;
  const height = _menu.offsetHeight;
  _menu.style.left = Math.max(4, Math.min(x, window.innerWidth - width - 4)) + 'px';
  _menu.style.top = Math.max(4, Math.min(y, window.innerHeight - height - 4)) + 'px';
}

function initEditorContextMenu(editorEl, handlers) {
  _editorEl = editorEl;
  _handlers = handlers || {};
  _menu = document.getElementById('editor-context-menu');
  if (!_menu || !_editorEl) return;

  _menu.addEventListener('click', (e) => {
    restoreSelection();
    const row = e.target && e.target.closest ? e.target.closest('.menu-item') : null;
    if (row && (!row.classList.contains('has-sub') || row.closest('.submenu'))) setTimeout(hide, 0);
  }, true);

  editorEl.addEventListener('contextmenu', (e) => {
    // 表格单元格由 table-context.js 处理（插入/删除行列等）
    if (e.target && e.target.closest && e.target.closest('td,th')) return;
    e.preventDefault();
    hideTableContextMenu();
    const img = e.target && e.target.tagName === 'IMG' ? e.target
      : (e.target && e.target.closest ? e.target.closest('img') : null);
    const sel = window.getSelection();
    let range = null;
    if (sel && sel.rangeCount && !sel.isCollapsed && _editorEl.contains(sel.anchorNode)) {
      range = sel.getRangeAt(0).cloneRange();
    } else if (document.caretRangeFromPoint) {
      const caret = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (caret && _editorEl.contains(caret.startContainer)) {
        if (sel) { sel.removeAllRanges(); sel.addRange(caret); }
        range = caret.cloneRange();
      }
    }
    _savedRange = range || (sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null);
    _hasSelection = !!(_savedRange && !_savedRange.collapsed && String(_savedRange).trim());
    show(e.clientX, e.clientY, img);
  });

  document.addEventListener('mousedown', (e) => {
    if (_menu && !_menu.hidden && !_menu.contains(e.target)) hide();
  });
  // 兼容没有 mousedown 的编程式点击（例如切换模式按钮）
  document.addEventListener('click', (e) => {
    if (_menu && !_menu.hidden && !_menu.contains(e.target)) hide();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  window.addEventListener('blur', hide);
  window.addEventListener('scroll', hide, true);
}

module.exports = { initEditorContextMenu, hideEditorContextMenu: hide };
})();
