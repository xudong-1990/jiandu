/**
 * emoji-complete.js — Emoji 自动完成（对应 Typora「Emoji Autocomplete / 自动触发」）
 *
 * 在编辑器或源码视图输入 `:关键词` 时弹出候选，选中后替换成 Emoji 字符。
 * 由偏好设置 emojiAutocomplete 控制；输入框、代码块、公式、编译时完全不介入。
 */
'use strict';

// 常见 emoji 别名表（Typora 采用 :smile: 这种短代码）
const EMOJI = {
  smile: '😄', grinning: '😀', smiley: '😃', laughing: '😆', wink: '😉',
  heart: '❤️', heart_eyes: '😍', thinking: '🤔', sob: '😭', joy: '😂',
  thumbsup: '👍', thumbsdown: '👎', ok: '👌', clap: '👏', wave: '👋',
  fire: '🔥', star: '⭐', sparkles: '✨', rocket: '🚀', tada: '🎉',
  check: '✅', x: '❌', warning: '⚠️', bulb: '💡', note: '📝',
  book: '📖', folder: '📁', link: '🔗', lock: '🔒', key: '🔑',
  sun: '☀️', moon: '🌙', cloud: '☁️', rainbow: '🌈', earth: '🌍',
  cat: '🐱', dog: '🐶', bird: '🐦', fish: '🐟', flower: '🌸',
  coffee: '☕', beer: '🍺', cake: '🎂', apple: '🍎', pizza: '🍕',
  computer: '💻', phone: '📱', email: '📧', camera: '📷', music: '🎵',
  question: '❓', exclamation: '❗', plus: '➕', minus: '➖', 100: '💯'
};

function install(options) {
  const opts = options || {};
  const isEnabled = opts.isEnabled || (() => false);
  const sourceView = opts.sourceView;
  let panel = null;
  let active = null;       // { target, start, end, query }
  let matches = [];
  let selected = 0;

  function ensurePanel() {
    if (panel) return panel;
    panel = document.createElement('div');
    panel.className = 'emoji-complete-panel';
    panel.hidden = true;
    document.body.appendChild(panel);
    return panel;
  }

  function close() {
    active = null;
    if (panel) { panel.hidden = true; panel.innerHTML = ''; }
  }

  function render() {
    if (!active) return;
    ensurePanel();
    panel.innerHTML = '';
    matches.forEach((m, i) => {
      const row = document.createElement('div');
      row.className = 'emoji-complete-item' + (i === selected ? ' active' : '');
      row.textContent = m.emoji + '  :' + m.name + ':';
      row.onmousedown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        apply(m);
      };
      panel.appendChild(row);
    });
    panel.hidden = false;
    // 定位到光标附近
    const r = window.getSelection && window.getSelection().rangeCount
      ? window.getSelection().getRangeAt(0).getBoundingClientRect()
      : { left: 100, bottom: 100 };
    const left = Math.min(Math.max(4, r.left), window.innerWidth - 220);
    const top = r.bottom + 4 + window.scrollY;
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
  }

  function apply(match) {
    if (!active) return;
    const { target, start, end } = active;
    if (target === sourceView) {
      const v = target.value;
      target.setRangeText(match.emoji, start, end, 'end');
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.focus();
      target.setSelectionRange(start + match.emoji.length, start + match.emoji.length);
    } else {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) { close(); return; }
      const range = sel.getRangeAt(0);
      // 只替换当前块内冒号片段：用字符串定位到文本节点
      const node = range.startContainer;
      if (node.nodeType === 3 && typeof node.data === 'string') {
        const before = node.data.slice(0, start);
        const after = node.data.slice(end);
        node.data = before + match.emoji + after;
        const caret = document.createRange();
        caret.setStart(node, before.length + match.emoji.length);
        caret.collapse(true);
        sel.removeAllRanges();
        sel.addRange(caret);
        node.parentElement && node.parentElement.dispatchEvent(new InputEvent('input', { bubbles: true }));
      } else {
        // 兜底：从光标向前删除
        document.execCommand('insertText', false, match.emoji);
      }
    }
    close();
  }

  function detect(target) {
    if (!isEnabled()) { close(); return; }
    if (!target || !target.isContentEditable && target !== sourceView) { close(); return; }
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' && target !== sourceView) { close(); return; }
    const block = target.closest ? target.closest('.md-block') : null;
    if (block && (block.dataset.math === '1' || block.dataset.type === 'fence' || block.dataset.table === '1')) { close(); return; }

    let value, caretPos;
    if (target === sourceView) {
      value = target.value;
      caretPos = target.selectionStart;
    } else {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount || !sel.isCollapsed) { close(); return; }
      const r = sel.getRangeAt(0);
      const pre = r.cloneRange();
      pre.selectNodeContents(target);
      pre.setEnd(r.startContainer, r.startOffset);
      value = pre.toString();
      caretPos = value.length;
    }
    // 匹配光标前 :word（word 不含空白、冒号），最多 20 字符
    const prefix = value.slice(Math.max(0, caretPos - 21), caretPos);
    const m = /(?:^|[\s(（])?:([A-Za-z0-9_+\-]{1,20})$/.exec(prefix);
    if (!m) { close(); return; }
    const query = m[1].toLowerCase();
    matches = Object.keys(EMOJI)
      .filter((name) => name.indexOf(query) === 0)
      .slice(0, 8)
      .map((name) => ({ name, emoji: EMOJI[name] }));
    if (!matches.length) { close(); return; }
    selected = 0;
    // 计算片段起止位置（相对当前文本节点/源码值）
    const end = caretPos;
    const start = caretPos - m[1].length - 1; // 含冒号
    active = { target, start, end, query };
    render();
  }

  document.addEventListener('keyup', (e) => {
    if (isEnabled() === false) { close(); return; }
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(e.key) > -1) { close(); return; }
    detect(e.target);
  });

  document.addEventListener('keydown', (e) => {
    if (!active || !panel || panel.hidden) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selected = (selected + 1) % matches.length;
      render();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selected = (selected - 1 + matches.length) % matches.length;
      render();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      apply(matches[selected]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  }, true);

  document.addEventListener('mousedown', (e) => {
    if (panel && !panel.hidden && !panel.contains(e.target)) close();
  });

  return { close, EMOJI, detect, getPanel: () => panel, isEnabled, getMatches: () => matches, getActive: () => active };
}

module.exports = { install, EMOJI };
