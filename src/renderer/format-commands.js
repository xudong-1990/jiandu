/**
 * format-commands.js — Typora「格式」菜单的行内格式化命令
 *
 * 证据（Typora 1.0.3 frame.js CONST.SyntaxMap）：
 *   strong 以两个星号包裹、em 以一个星号包裹、code 以反引号包裹、
 *   del 以两个波浪号包裹、underline 用 u 标签、link 是方括号加圆括号、
 *   highlight 用两个等号、superscript 用插入符、subscript 用单个波浪号、
 *   inline_math 用美元符号、comment 用 HTML 注释定界符。
 *
 * 这里在 Markdown 源码层做包裹/切换，再让渲染器重新渲染；这样切换源码模式、
 * 保存文件得到的仍是 Typora 风格语法，而不是 DOM 里的 <b>/<span>。
 */
(function () {
'use strict';

const PAIRS = {
  bold: { open: '**', close: '**' },
  strong: { open: '**', close: '**' },
  italic: { open: '*', close: '*' },
  em: { open: '*', close: '*' },
  underline: { open: '<u>', close: '</u>' },
  strike: { open: '~~', close: '~~' },
  code: { open: '`', close: '`' },
  highlight: { open: '==', close: '==' },
  superscript: { open: '^', close: '^' },
  subscript: { open: '~', close: '~' },
  math: { open: '$', close: '$' },
  comment: { open: '<!--', close: '-->' }
};
const ALL_PAIRS = Object.keys(PAIRS).map((k) => PAIRS[k]).filter((p, i, arr) =>
  arr.findIndex((q) => q.open === p.open && q.close === p.close) === i);

const BLOCK_PREFIX = /^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+\[[ xX]\]\s+|\d+[.)]\s+[-*+]\s+)/;

function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** 源码 -> 用户可见文本 + 每个可见字符对应的源码下标（去掉块标记和行内标记） */
function visibleMap(src) {
  const text = String(src || '');
  const prefix = BLOCK_PREFIX.exec(text);
  let i = prefix ? prefix[0].length : 0;
  let out = '';
  const map = [];
  const push = (chunk, start) => {
    for (let j = 0; j < chunk.length; j++) { out += chunk[j]; map.push(start + j); }
  };
  while (i < text.length) {
    const rest = text.slice(i);
    // [文字](url) / ![图片](url)：只保留方括号内的文字
    const link = /^(!?)\[((?:\\.|[^\]\\])*)\]\((?:\\.|[^\\)])*\)/.exec(rest);
    if (link) {
      push(link[2], i + link[1].length + 1);
      i += link[0].length;
      continue;
    }
    const html = /^(<\/?u>|<!--|-->)/i.exec(rest);
    if (html) { i += html[0].length; continue; }
    const pair = ALL_PAIRS.find((p) => text.startsWith(p.open, i));
    if (pair) { i += pair.open.length; continue; }
    if (text[i] === '\\' && i + 1 < text.length) {
      push(text[i + 1], i + 1);
      i += 2;
      continue;
    }
    push(text[i], i);
    i++;
  }
  return { text: out, map };
}

function compactMap(visible) {
  let text = '';
  const map = [];
  for (let i = 0; i < visible.text.length; i++) {
    if (/\s/.test(visible.text[i])) continue;
    text += visible.text[i];
    map.push(visible.map[i]);
  }
  return { text, map };
}

/** 把渲染后的选区映射回当前块的 Markdown 源码偏移 */
function rangeFromSelection(src, selected) {
  const compact = compactMap(visibleMap(src));
  const needle = String(selected || '').replace(/\s+/g, '');
  if (!needle) return null;
  const at = compact.text.indexOf(needle);
  if (at < 0) return null;
  const endAt = at + needle.length - 1;
  return { start: compact.map[at], end: compact.map[endAt] + 1 };
}

/** 光标在渲染 DOM 中的文本偏移 -> 源码偏移 */
function sourceOffsetFromVisible(src, offset) {
  const visible = visibleMap(src);
  if (offset <= 0) return visible.map.length ? visible.map[0] : src.length;
  if (offset >= visible.map.length) {
    return visible.map.length ? visible.map[visible.map.length - 1] + 1 : src.length;
  }
  return visible.map[offset];
}

/** 若选区正好是某个格式的内部文字，向外扩展到完整定界符，便于再次点击时取消格式 */
function expandRange(src, start, end) {
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of ALL_PAIRS) {
      if (src.slice(start - p.open.length, start) === p.open &&
          src.slice(end, end + p.close.length) === p.close) {
        start -= p.open.length;
        end += p.close.length;
        changed = true;
        break;
      }
    }
  }
  return { start: Math.max(0, start), end: Math.min(src.length, end) };
}

function wrapRange(src, start, end, open, close) {
  const expanded = expandRange(src, start, end);
  start = expanded.start;
  end = expanded.end;
  const inner = src.slice(start, end);
  if (inner.length >= open.length + close.length &&
      inner.startsWith(open) && inner.endsWith(close)) {
    return {
      src: src.slice(0, start) + inner.slice(open.length, inner.length - close.length) + src.slice(end),
      start,
      end: end - open.length - close.length
    };
  }
  return {
    src: src.slice(0, start) + open + inner + close + src.slice(end),
    start: start + open.length,
    end: end + open.length
  };
}

function removeFormatting(text) {
  let out = String(text || '');
  // 链接/图片保留可见文字
  out = out.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
  ALL_PAIRS.forEach((p) => { out = out.split(p.open).join('').split(p.close).join(''); });
  return out.replace(/\\([\\*_`\[\]()])/g, '$1');
}

function initFormatCommands(editor, hooks) {
  hooks = hooks || {};
  const sourceView = () => hooks.getSourceView && hooks.getSourceView();
  const isSource = () => typeof hooks.isSourceMode === 'function' && hooks.isSourceMode();
  const notify = (text) => typeof hooks.notify === 'function' && hooks.notify(text);

  function askUrl() {
    return new Promise((resolve) => {
      const modal = document.getElementById('link-dialog');
      const input = document.getElementById('link-url');
      if (!modal || !input) { resolve(window.prompt('链接地址', 'https://') || ''); return; }
      const primary = modal.querySelector('.modal-btn.primary');
      const cancel = modal.querySelector('.modal-btn.cancel');
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        modal.hidden = true;
        primary.onclick = null;
        cancel.onclick = null;
        input.onkeydown = null;
        modal.onmousedown = null;
        resolve(value);
      };
      input.value = 'https://';
      modal.hidden = false;
      setTimeout(() => { input.focus(); input.select(); }, 0);
      primary.onclick = () => finish(input.value.trim());
      cancel.onclick = () => finish('');
      input.onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(input.value.trim()); }
        if (e.key === 'Escape') { e.preventDefault(); finish(''); }
        e.stopPropagation();
      };
      modal.onmousedown = (e) => { if (e.target === modal) finish(''); };
    });
  }

  function applyToSource(text, start, end, kind, extra) {
    if (kind === 'clear') {
      const inner = removeFormatting(text.slice(start, end));
      return { src: text.slice(0, start) + inner + text.slice(end), start, end: start + inner.length };
    }
    let open, close;
    if (kind === 'link') {
      open = '[';
      close = '](' + String(extra || '').replace(/[()\s]/g, encodeURIComponent) + ')';
    } else {
      const pair = PAIRS[kind];
      if (!pair) return null;
      open = pair.open;
      close = pair.close;
    }
    return wrapRange(text, start, end, open, close);
  }

  /** 渲染态：把结果写回当前块，并尽量恢复选区/光标 */
  function applyToBlock(b, result, plainSelected, collapsed) {
    editor._setBlockSource(result.src, { caret: 'none' });
    const blockEl = editor.container.querySelector('.md-block[data-index="' + b.index + '"]');
    if (!blockEl) return true;
    if (!collapsed && plainSelected) {
      const sel = window.getSelection();
      if (sel && selectVisible(blockEl, plainSelected)) return true;
    }
    // 光标落在本次插入的定界符之后（可见文本里就是格式开始处）
    const before = collapsed ? result.start : result.end;
    const visible = visibleMap(result.src);
    let offset = 0;
    visible.map.forEach((srcPos) => { if (srcPos < before) offset++; });
    if (collapsed) {
      editor._setCaret({ index: b.index, offset });
    } else {
      editor._setCaret({ index: b.index, offset });
    }
    return true;
  }

  /** 在当前块的可见文本中选中指定文字（跨文本节点也能正确选） */
  function selectVisible(blockEl, wanted) {
    const needle = String(wanted).replace(/\s+/g, '');
    if (!needle) return false;
    const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT);
    let node, chars = [], text = '';
    while ((node = walker.nextNode())) {
      for (let i = 0; i < node.textContent.length; i++) {
        if (/\s/.test(node.textContent[i])) continue;
        chars.push({ node, offset: i });
        text += node.textContent[i];
      }
    }
    const at = text.indexOf(needle);
    if (at < 0) return false;
    const first = chars[at];
    const last = chars[at + needle.length - 1];
    if (!first || !last) return false;
    const range = document.createRange();
    range.setStart(first.node, first.offset);
    range.setEnd(last.node, last.offset + 1);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
  }

  async function applyFormat(kind) {
    const extra = arguments[1];
    if (kind === 'link' && !extra) {
      const url = await askUrl();
      if (!url) return false;
      return applyFormat(kind, url);
    }
    const view = sourceView();
    if (isSource() && view) {
      const start = view.selectionStart;
      const end = view.selectionEnd;
      const selected = view.value.slice(start, end);
      const result = applyToSource(view.value, start, end, kind, extra);
      if (!result) return false;
      view.value = result.src;
      view.dispatchEvent(new Event('input', { bubbles: true }));
      view.focus();
      view.setSelectionRange(result.start, result.end);
      return true;
    }

    const sel = window.getSelection();
    const active = editor._activeBlock();
    if (!active || !active.b || !active.el) { notify('请先点击要设置的文字'); return false; }
    const b = active.b;
    const src = b.src || '';
    let start, end, plainSelected = '';
    if (sel && !sel.isCollapsed && sel.toString()) {
      plainSelected = sel.toString();
      const range = rangeFromSelection(src, plainSelected);
      if (!range) { notify('无法定位选中的文字，请在同一段落内操作'); return false; }
      start = range.start;
      end = range.end;
    } else {
      const caret = editor._getCaret();
      start = end = sourceOffsetFromVisible(src, caret ? caret.offset : 0);
    }
    const result = applyToSource(src, start, end, kind, extra);
    if (!result) return false;
    return applyToBlock(b, result, plainSelected, start === end);
  }

  function clearFormat() {
    const view = sourceView();
    if (isSource() && view) {
      const start = view.selectionStart;
      const end = view.selectionEnd;
      const inner = removeFormatting(view.value.slice(start, end));
      view.value = view.value.slice(0, start) + inner + view.value.slice(end);
      view.dispatchEvent(new Event('input', { bubbles: true }));
      view.setSelectionRange(start, start + inner.length);
      return true;
    }
    const sel = window.getSelection();
    const active = editor._activeBlock();
    if (!active || !active.b) return false;
    const b = active.b;
    const src = b.src || '';
    let start = 0;
    let end = src.length;
    let plainSelected = '';
    let fullText = false;
    if (sel && !sel.isCollapsed && sel.toString()) {
      const range = rangeFromSelection(src, sel.toString());
      if (range) {
        start = range.start; end = range.end; plainSelected = sel.toString();
        const all = compactMap(visibleMap(src));
        fullText = sel.toString().replace(/\s+/g, '') === all.text;
      }
    }
    // 选中整段时清掉整段的定界符；否则跨多个格式片段的选区只在边界扩展，
    // 中间的格式仍由 removeFormatting 逐 token 清理。
    if (fullText) { start = 0; end = src.length; }
    const expanded = expandRange(src, start, end);
    start = expanded.start;
    end = expanded.end;
    const inner = removeFormatting(src.slice(start, end));
    return applyToBlock(b, { src: src.slice(0, start) + inner + src.slice(end), start, end: start + inner.length }, plainSelected, false);
  }

  async function refreshMath() {
    editor.refresh();
    if (window.MathJax && window.MathJax.typesetPromise) {
      try { await window.MathJax.typesetPromise(); } catch (e) { /* ignore */ }
    }
    return true;
  }

  return { applyFormat, clearFormat, refreshMath, askUrl, removeFormatting };
}

module.exports = { initFormatCommands, PAIRS, removeFormatting };
})();
