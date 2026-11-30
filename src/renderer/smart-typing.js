/**
 * smart-typing.js — 智能标点与自动配对（P2-3）
 *
 * 参照 Typora 偏好设置「智能标点 / 自动配对」：
 *  - -- → –，--- → —（行首的水平线/YAML 分隔线不转换）
 *  - 括号、引号、Markdown 定界符成对插入，光标停在中间
 *  - 输入框、代码块、公式编辑态与 IME 组合期间完全不介入
 */
'use strict';

// 括号/引号与 Markdown 定界符分开配置（对应 Typora「Auto pair brackets and quotes」与
// 「Auto pair common Markdown syntax」两个独立开关）。
const PAIRS_BRACKETS = {
  '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '“': '”', '‘': '’'
};
const PAIRS_MARKDOWN = { '`': '`', '*': '*', '_': '_', '$': '$', '~': '~' };
const PAIRS = Object.assign({}, PAIRS_BRACKETS, PAIRS_MARKDOWN);

function isEditable(node) {
  if (!node || node.nodeType !== 1) return false;
  return node.isContentEditable || node.tagName === 'TEXTAREA' || node.tagName === 'INPUT';
}

function insertIntoTextarea(ta, text, caret) {
  const s = ta.selectionStart, e = ta.selectionEnd;
  ta.setRangeText(text, s, e, 'end');
  ta.setSelectionRange(s + caret, s + caret);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

function insertIntoEditable(text, caret) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const r = sel.getRangeAt(0);
  r.deleteContents();
  const node = document.createTextNode(text);
  r.insertNode(node);
  r.setStart(node, caret);
  r.collapse(true);
  sel.removeAllRanges();
  sel.addRange(r);
  const host = node.parentElement;
  if (host) host.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
}

function linePrefix(text, upto) {
  const s = String(text).slice(0, upto);
  const i = Math.max(s.lastIndexOf('\n'), s.lastIndexOf('\r'));
  return s.slice(i + 1);
}

function install(opts) {
  const settings = opts.settings || {};
  const isComposing = opts.isComposing || (() => false);
  const sourceView = opts.sourceView;

  document.addEventListener('beforeinput', (e) => {
    if (e.isComposing || isComposing()) return;
    if (e.inputType !== 'insertText' || !e.data || e.data.length !== 1) return;
    const target = e.target;
    if (!isEditable(target)) return;
    const isTextarea = target === sourceView;
    if (!isTextarea && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) return;
    const block = target.closest ? target.closest('.md-block') : null;
    if (block && (block.dataset.math === '1' || block.dataset.type === 'fence' || block.dataset.table === '1')) return;
    if (!isTextarea && target.closest && target.closest('pre, code, .md-math-source')) return;

    const data = e.data;
    let value, caretPos;
    if (isTextarea) { value = target.value; caretPos = target.selectionStart; }
    else {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount || !sel.isCollapsed) return; // 有选区时交给正常输入替换
      const r = sel.getRangeAt(0);
      const pre = r.cloneRange();
      pre.selectNodeContents(target);
      pre.setEnd(r.startContainer, r.startOffset);
      value = pre.toString();
      caretPos = value.length;
    }

    // --- 智能破折号：仅在非行首、已有短横线时转换 ---
    if (data === '-' && settings.smartPunctuation !== false) {
      const prefix = linePrefix(value, caretPos);
      const m = prefix.match(/([-\u2013]{1,2})$/);
      // 行首的 --- 是水平线/YAML 分隔线，不转换
      if (m && !/^[-\u2013\s]+$/.test(prefix)) {
        const seq = m[1];
        const count = seq.length;
        const replacement = (count === 2 || seq.indexOf('\u2013') >= 0) ? '\u2014' : '\u2013';
        e.preventDefault();
        if (isTextarea) {
          target.setRangeText(replacement, caretPos - count, caretPos, 'end');
          const pos = caretPos - count + 1;
          target.setSelectionRange(pos, pos);
          target.dispatchEvent(new Event('input', { bubbles: true }));
        } else {
          const sel = window.getSelection();
          const r = sel.getRangeAt(0);
          r.setStart(r.startContainer, r.startOffset - count);
          r.deleteContents();
          const node = document.createTextNode(replacement);
          r.insertNode(node);
          r.setStartAfter(node); r.collapse(true);
          sel.removeAllRanges(); sel.addRange(r);
          (node.parentElement || target).dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '-' }));
        }
        return;
      }
    }

    // --- 自动配对：括号引号 / Markdown 字符分别受各自开关控制 ---
    const isBracket = data in PAIRS_BRACKETS;
    const isMarkdown = data in PAIRS_MARKDOWN;
    if ((isBracket && settings.autoPair === false) || (isMarkdown && settings.autoPairMd === false)) return;
    if (!isBracket && !isMarkdown) return;
    const close = PAIRS[data];
    const next = value.charAt(caretPos);
    if (next === close) {
      // 已在闭合符前：只把光标移过去，不重复插入
      e.preventDefault();
      if (isTextarea) target.setSelectionRange(caretPos + 1, caretPos + 1);
      else {
        const sel = window.getSelection();
        const r = sel.getRangeAt(0);
        r.setStart(r.startContainer, r.startOffset + 1);
        r.collapse(true);
        sel.removeAllRanges(); sel.addRange(r);
      }
      return;
    }
    // 中文引号/英文引号在前有文字时不配对（避免英文缩写 don't 变成 don't'）
    if ((data === "'" || data === '’') && /[\p{L}\p{N}]/u.test(value.charAt(caretPos - 1) || '')) return;
    e.preventDefault();
    if (isTextarea) insertIntoTextarea(target, data + close, 1);
    else insertIntoEditable(data + close, 1);
  });

  return { settings };
}

module.exports = { install, PAIRS };
