/**
 * table-dialog.js — 「插入表格」弹窗
 *
 * 交互参照 Typora 1.0.3 window.html 的 #table-insert-dialog：
 * - 自定义模态框（不是 window.prompt），列 / 行两个输入框，默认 3 列 4 行；
 * - 输入框只接受数字，↑/↓ 增减，失焦时空值补默认值并夹紧范围；
 * - 列框 Enter 跳到行框，行框 Enter 直接确定，Esc / 取消关闭；
 * - 打开时用 editor.getCaret() 保存光标，确定时先恢复光标再插入
 *   （对应 Typora 的 lastCursor / restoreLastCursor）。
 */

(function () {
let _editor = null;
let _dialog = null;
let _colInput = null;
let _rowInput = null;
let _onConfirm = null;
let _savedCaret = null;

const LIMITS = {
  col: { min: 1, max: 20, empty: 3 },
  row: { min: 1, max: 50, empty: 4 }
};

function clampInput(input, kind) {
  const lim = LIMITS[kind];
  let v = String(input.value || '').trim();
  if (!v) v = String(lim.empty);
  v = parseInt(v, 10);
  if (!Number.isFinite(v)) v = lim.empty;
  v = Math.max(lim.min, Math.min(lim.max, v));
  input.value = String(v);
  return v;
}

function hide() {
  if (!_dialog) return;
  _dialog.hidden = true;
  if (_editor && _savedCaret) {
    _editor.setCaret(_savedCaret);
    _savedCaret = null;
  }
  if (_onConfirm) _onConfirm = null;
}

function confirm() {
  const cols = clampInput(_colInput, 'col');
  const rows = clampInput(_rowInput, 'row');
  const cb = _onConfirm;
  const caret = _savedCaret;
  hide();
  if (caret && _editor) _editor.setCaret(caret);
  if (typeof cb === 'function') cb(cols, rows);
}

function initTableDialog(editor) {
  _editor = editor;
  _dialog = document.getElementById('table-insert-dialog');
  if (!_dialog) return;
  _colInput = document.getElementById('table-insert-col');
  _rowInput = document.getElementById('table-insert-row');

  _dialog.querySelector('.modal-btn.cancel').addEventListener('click', hide);
  _dialog.querySelector('.modal-btn.primary').addEventListener('click', confirm);
  _dialog.addEventListener('mousedown', (e) => {
    if (e.target === _dialog) hide();
  });

  [[_colInput, 'col'], [_rowInput, 'row']].forEach(([input, kind]) => {
    // Typora: keypress 拒绝非数字字符
    input.addEventListener('keypress', (e) => {
      if (e.which < 32) return;
      if (!/\d/.test(String.fromCharCode(e.which))) e.preventDefault();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const cur = parseInt(input.value, 10) || LIMITS[kind].empty;
        input.value = String(Math.max(LIMITS[kind].min,
          Math.min(LIMITS[kind].max, cur + (e.key === 'ArrowUp' ? 1 : -1))));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        hide();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (kind === 'col') _rowInput.focus();
        else confirm();
      }
    });
    // Typora: 失焦补默认值并夹紧范围
    input.addEventListener('blur', () => clampInput(input, kind));
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && _dialog && !_dialog.hidden) hide();
  });
}

function openTableDialog(onConfirm) {
  if (!_dialog) return;
  _onConfirm = typeof onConfirm === 'function' ? onConfirm : null;
  _savedCaret = _editor ? _editor.getCaret() : null;
  _colInput.value = '3';
  _rowInput.value = '4';
  _dialog.hidden = false;
  setTimeout(() => { if (!_dialog.hidden) { _colInput.focus(); _colInput.select(); } }, 0);
}

function isTableDialogOpen() {
  return !!_dialog && !_dialog.hidden;
}

module.exports = { initTableDialog, openTableDialog, isTableDialogOpen };
})();
