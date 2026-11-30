/**
 * source-highlight.js — 源码模式的轻量 Markdown 语法高亮（P2-2）
 *
 * 不替换 textarea（保留 IME、选区、粘贴与全部快捷键行为）：
 * 在 textarea 下方放一份同字体同换行的高亮层，textarea 文字透明、光标可见。
 */
'use strict';

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const INLINE = [
  { re: /`[^`]*`/g, cls: 'sh-code' },
  { re: /\*\*[^*]+\*\*/g, cls: 'sh-strong' },
  { re: /\*[^*\n]+\*/g, cls: 'sh-em' },
  { re: /_[^_\n]+_/g, cls: 'sh-em' },
  { re: /~~[^~\n]+~~/g, cls: 'sh-strike' },
  { re: /==[^=\n]+==/g, cls: 'sh-mark' },
  { re: /\$[^$\n]+\$/g, cls: 'sh-math' },
  { re: /\[[^\]\n]+\]\([^)\n]*\)/g, cls: 'sh-link' },
  { re: /\[\^[^\]\n]+\]/g, cls: 'sh-note' }
];

function highlightInline(text) {
  let out = esc(text);
  INLINE.forEach(({ re, cls }) => {
    out = out.replace(re, (m) => '<span class="' + cls + '">' + m + '</span>');
  });
  return out;
}

function highlightLine(line, inFence) {
  if (inFence) return '<span class="sh-fence">' + esc(line) + '</span>';
  if (/^\s*```/.test(line) || /^\s*~~~/.test(line)) {
    return '<span class="sh-marker">' + esc(line) + '</span>';
  }
  let m = line.match(/^(\s*)(#{1,6})(\s+)(.*)$/);
  if (m) {
    return esc(m[1]) + '<span class="sh-heading"><span class="sh-marker">' + esc(m[2] + m[3]) + '</span>' + highlightInline(m[4]) + '</span>';
  }
  m = line.match(/^(\s*)(>\s?)(.*)$/);
  if (m) return esc(m[1]) + '<span class="sh-quote-marker">' + esc(m[2]) + '</span>' + highlightInline(m[3]);
  m = line.match(/^(\s*)([-*+]|\d+\.)\s+(\[[ xX]\]\s*)?(.*)$/);
  if (m) {
    return esc(m[1]) + '<span class="sh-marker">' + esc(m[2]) + '</span> '
      + (m[3] ? '<span class="sh-task">' + esc(m[3]) + '</span>' : '')
      + highlightInline(m[4]);
  }
  if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) return '<span class="sh-marker">' + esc(line) + '</span>';
  if (/^\[TOC\]$/i.test(line.trim())) return '<span class="sh-toc">' + esc(line) + '</span>';
  if (/^---\s*$/.test(line)) return '<span class="sh-marker">' + esc(line) + '</span>';
  if (/^\s*\[\^[^\]]+\]:/.test(line)) return '<span class="sh-note">' + esc(line) + '</span>';
  return highlightInline(line);
}

function highlight(src) {
  const lines = String(src || '').split('\n');
  let inFence = false;
  const out = lines.map((line) => {
    const fence = /^\s*(```|~~~)/.test(line);
    const html = highlightLine(line, inFence);
    if (fence) inFence = !inFence;
    return html;
  });
  // textarea 结尾换行也要在 pre 中占位，否则行数不一致
  return out.join('\n') + '\n';
}

function initSourceHighlight(textarea) {
  if (!textarea) return { refresh() {} };
  const parent = textarea.parentNode;
  const wrap = document.createElement('div');
  wrap.className = 'source-wrap';
  parent.insertBefore(wrap, textarea);
  wrap.appendChild(textarea);
  wrap.hidden = !!textarea.hidden;
  const pre = document.createElement('pre');
  pre.className = 'source-hl';
  pre.setAttribute('aria-hidden', 'true');
  wrap.insertBefore(pre, textarea);

  function refresh() {
    if (textarea.classList.contains('ime-composing')) return;
    pre.innerHTML = highlight(textarea.value);
    pre.scrollTop = textarea.scrollTop;
    pre.scrollLeft = textarea.scrollLeft;
  }

  textarea.addEventListener('input', refresh);
  textarea.addEventListener('scroll', () => {
    pre.scrollTop = textarea.scrollTop;
    pre.scrollLeft = textarea.scrollLeft;
  });
  textarea.addEventListener('compositionstart', () => {
    textarea.classList.add('ime-composing');
    pre.hidden = true;
  });
  textarea.addEventListener('compositionend', () => {
    textarea.classList.remove('ime-composing');
    pre.hidden = false;
    refresh();
  });
  refresh();
  return { refresh, wrap, pre };
}

module.exports = { initSourceHighlight, highlight };
