/**
 * table-context.js — 表格右键菜单
 *
 * 结构与快捷键参照 Typora 1.0.3 window.html 的 #table-menu：
 * 上方插入行 / 下方插入行 / 左侧插入列 / 右侧插入列 /
 * 上移该行 / 下移该行 / 左移该列 / 右移该列 /
 * 删除行 / 删除列 / 复制表格 / 格式化表格源码 / 删除表格。
 * 只在表格单元格上弹出；删除行/列、移动行列按当前位置与 Typora 一样做可用性判断。
 */

(function () {
const { t } = require('./i18n');

const ITEMS = [
  { key: 'insert_row_before', label: '上方插入行' },
  { key: 'insert_row_after', label: '下方插入行', acc: 'Ctrl+Enter' },
  { key: 'insert_col_before', label: '左侧插入列' },
  { key: 'insert_col_after', label: '右侧插入列' },
  { sep: true },
  { key: 'move_row_up', label: '上移该行', acc: 'Alt+↑' },
  { key: 'move_row_down', label: '下移该行', acc: 'Alt+↓' },
  { key: 'move_col_left', label: '左移该列', acc: 'Alt+←' },
  { key: 'move_col_right', label: '右移该列', acc: 'Alt+→' },
  { sep: true },
  { key: 'delete_table_row', label: '删除行', acc: 'Ctrl+Shift+Backspace' },
  { key: 'delete_table_col', label: '删除列' },
  { sep: true },
  { key: 'align_left', label: '左对齐' },
  { key: 'align_center', label: '居中对齐' },
  { key: 'align_right', label: '右对齐' },
  { sep: true },
  { key: 'copy_table', label: '复制表格' },
  { key: 'reformat_table', label: '格式化表格源码' },
  { sep: true },
  { key: 'delete_table', label: '删除表格' }
];

let _menu = null;
let _editor = null;
let _onCommand = null;
let _lastCtx = null; // 右键时记住目标单元格：点击菜单会清掉 contenteditable 选区

function hide() {
  if (_menu) _menu.hidden = true;
}

function disabledKeys(ctx) {
  const off = new Set();
  if (!ctx) return off;
  const { row, rows, tbody, rowIndex, colIndex, headRow, colCount } = ctx;
  const siblings = headRow
    ? (row.parentElement ? [].slice.call(row.parentElement.rows) : [])
    : (tbody ? [].slice.call(tbody.rows) : []);
  const local = siblings.indexOf(row);
  if (local <= 0) off.add('move_row_up');
  if (local < 0 || local >= siblings.length - 1) off.add('move_row_down');
  if (colIndex <= 0) off.add('move_col_left');
  if (colIndex >= colCount - 1) off.add('move_col_right');
  // Typora updateTableVisiblity：无数据行时隐藏「删除行」；只有一列时隐藏「删除列」
  if (!tbody || !tbody.rows.length) off.add('delete_table_row');
  if (colCount < 2) off.add('delete_table_col');
  void rows; void rowIndex;
  return off;
}

function show(x, y, ctx) {
  // 表格右键菜单优先：收起编辑器通用右键菜单
  const editorMenu = document.getElementById('editor-context-menu');
  if (editorMenu) editorMenu.hidden = true;
  _lastCtx = ctx;
  const off = disabledKeys(ctx);
  _menu.querySelectorAll('.menu-item').forEach((row) => {
    const key = row.dataset.key;
    row.classList.toggle('disabled', off.has(key));
  });
  _menu.hidden = false;
  const w = _menu.offsetWidth;
  const h = _menu.offsetHeight;
  _menu.style.left = Math.max(4, Math.min(x, window.innerWidth - w - 4)) + 'px';
  _menu.style.top = Math.max(4, Math.min(y, window.innerHeight - h - 4)) + 'px';
}

function initTableContextMenu(editorEl, onCommand, editor) {
  _editor = editor;
  _onCommand = onCommand;
  _menu = document.getElementById('table-context-menu');
  if (!_menu || !editorEl) return;

  ITEMS.forEach((it) => {
    if (it.sep) {
      const s = document.createElement('div');
      s.className = 'menu-sep';
      _menu.appendChild(s);
      return;
    }
    const row = document.createElement('div');
    row.className = 'menu-item';
    row.dataset.key = it.key;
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
    row.addEventListener('click', (e) => {
      e.stopPropagation();
      if (row.classList.contains('disabled')) return;
      hide();
      // 点击菜单会清掉编辑区选区，先把光标放回右键时的单元格
      if (_lastCtx && _lastCtx.cell && _lastCtx.cell.isConnected) {
        const host = _lastCtx.block;
        if (host && host.focus) host.focus();
        const r = document.createRange();
        r.selectNodeContents(_lastCtx.cell);
        r.collapse(true);
        const sel = window.getSelection();
        if (sel) { sel.removeAllRanges(); sel.addRange(r); }
      }
      if (typeof _onCommand === 'function') _onCommand(it.key);
    });
    _menu.appendChild(row);
  });

  editorEl.addEventListener('contextmenu', (e) => {
    const cell = e.target && e.target.closest ? e.target.closest('td,th') : null;
    if (!cell) { hide(); return; }
    e.preventDefault();
    // 右键位置就是操作目标：把光标放进该单元格
    const host = cell.closest('.md-block');
    if (host && host.focus) host.focus();
    const r = document.createRange();
    r.selectNodeContents(cell);
    r.collapse(true);
    const sel = window.getSelection();
    if (sel) { sel.removeAllRanges(); sel.addRange(r); }
    show(e.clientX, e.clientY, _editor.getTableContext());
  });

  document.addEventListener('mousedown', (e) => {
    if (_menu && !_menu.hidden && !_menu.contains(e.target)) hide();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  window.addEventListener('blur', hide);
}

module.exports = { initTableContextMenu, hideTableContextMenu: hide };
})();
