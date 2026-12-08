/**
 * find-replace.js — Typora 风格顶部查找/替换面板
 *
 * 行为参考 Typora 1.0.3 的 #md-searchpanel：Ctrl+F 查找、Ctrl+H 展开替换行、
 * 区分大小写、上一个/下一个、替换/全部替换、Esc 关闭并把焦点还给正文。
 * 这里只做行为等价重建：高亮直接落在编辑器 DOM 的文本节点上，替换后按块反解回 Markdown。
 */
const { t } = require('./i18n');

const HIT_CLASS = 'md-search-hit';
const SELECT_CLASS = 'md-search-select';

/** 支持正则替换里的 $1 / $& / $` / $' / $<name>，与普通 String.replace 语义一致 */
function expandReplacement(replacement, match) {
  const value = String(replacement == null ? '' : replacement);
  if (!match) return value;
  return value.replace(/\$(\$|&|`|'|\d{1,2}|<[^>]+>)/g, (token, key) => {
    if (key === '$') return '$';
    if (key === '&') return match[0] || '';
    if (key === '`') return match.input ? match.input.slice(0, match.index) : '';
    if (key === "'") return match.input ? match.input.slice(match.index + (match[0] || '').length) : '';
    if (key.charAt(0) === '<') {
      const name = key.slice(1, -1);
      return (match.groups && match.groups[name]) || '';
    }
    const n = Number(key);
    return match[n] != null ? match[n] : '';
  });
}

class FindReplace {
  constructor(editor) {
    this.editor = editor;
    this.panel = document.getElementById('md-searchpanel');
    this.input = document.getElementById('searchpanel-input');
    this.replaceInput = document.getElementById('replacepanel-input');
    this.countEl = document.getElementById('searchpanel-match-count');
    this.caseBtn = document.getElementById('searchpanel-case-option-btn');
    this.wordBtn = document.getElementById('searchpanel-word-option-btn');
    this.regexBtn = document.getElementById('searchpanel-regex-option-btn');
    this.replaceToggle = document.getElementById('searchpanel-replace-toggle');
    this.hits = [];
    this.current = 0;
    this.caseSensitive = false;
    this.wholeWord = false;
    this.regex = false;
    this._searchTimer = null;
    this._bind();
  }

  get isOpen() { return this.panel && !this.panel.hidden; }

  _bind() {
    if (!this.panel) return;
    document.getElementById('searchpanel-close').addEventListener('click', () => this.close());
    document.getElementById('searchpanel-prev').addEventListener('click', () => this.findPrev());
    document.getElementById('searchpanel-next').addEventListener('click', () => this.findNext());
    document.getElementById('searchpanel-replace').addEventListener('click', () => this.replaceCurrent());
    document.getElementById('searchpanel-replace-all').addEventListener('click', () => this.replaceAll());
    this.replaceToggle.addEventListener('click', () => this.toggleReplace());
    this.caseBtn.addEventListener('click', () => {
      this.caseSensitive = !this.caseSensitive;
      this.caseBtn.classList.toggle('active', this.caseSensitive);
      this.search();
    });
    if (this.wordBtn) this.wordBtn.addEventListener('click', () => {
      this.wholeWord = !this.wholeWord;
      this.wordBtn.classList.toggle('active', this.wholeWord);
      this.search();
    });
    if (this.regexBtn) this.regexBtn.addEventListener('click', () => {
      this.regex = !this.regex;
      this.regexBtn.classList.toggle('active', this.regex);
      this.search();
    });
    this.input.addEventListener('input', () => {
      clearTimeout(this._searchTimer);
      this._searchTimer = setTimeout(() => this.search(), 100);
    });
    this.input.addEventListener('keydown', (e) => {
      // 不截断冒泡：F3 / Ctrl+H 等全局快捷键仍需在 document 层生效
      if (e.key === 'Enter') { e.preventDefault(); this.findNext(e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
    });
    this.replaceInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) this.replaceAll(); else this.replaceCurrent();
      } else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
    });
    this.input.addEventListener('focus', () => {
      if (this.input.value) this.search();
    });
  }

  /** 打开面板；withReplace=true 时展开替换行 */
  open(withReplace, initialQuery) {
    if (!this.panel) return;
    this.panel.hidden = false;
    this.panel.classList.toggle('searchpanel-replace-mode', !!withReplace);
    if (typeof initialQuery === 'string' && initialQuery) this.input.value = initialQuery;
    this.input.focus();
    this.input.select();
    if (this.input.value) this.search();
  }

  close() {
    if (!this.panel || this.panel.hidden) return;
    this.clearHighlights();
    this.panel.hidden = true;
    this.editor.container.focus();
  }

  toggleReplace() {
    const show = !this.panel.classList.contains('searchpanel-replace-mode');
    this.panel.classList.toggle('searchpanel-replace-mode', show);
    (show ? this.replaceInput : this.input).focus();
  }

  setQuery(text, withReplace) {
    this.input.value = text || '';
    if (withReplace !== undefined) this.open(withReplace);
    this.search();
  }

  clearHighlights() {
    this.editor.container.querySelectorAll('span.' + HIT_CLASS).forEach((span) => {
      const parent = span.parentNode;
      if (!parent) return;
      while (span.firstChild) parent.insertBefore(span.firstChild, span);
      parent.removeChild(span);
      parent.normalize();
    });
    this.hits = [];
    this.current = 0;
  }

  /** 扫描所有块的文本节点，给匹配项包上高亮 span */
  search(query) {
    if (query !== undefined) this.input.value = query;
    this.clearHighlights();
    const q = this.input.value || '';
    if (!q) { this._updateCount(); return; }
    const needle = this.caseSensitive ? q : q.toLowerCase();
    let re = null;
    if (this.regex) {
      try { re = new RegExp(q, this.caseSensitive ? 'g' : 'gi'); }
      catch (e) { this.countEl && (this.countEl.textContent = t('正则表达式无效')); return; }
    }
    const pending = [];
    const blocks = [].slice.call(this.editor.container.querySelectorAll('.md-block'));
    blocks.forEach((block) => {
      if (block.dataset.math === '1' || block.querySelector('.code-lang-label[contenteditable="true"] input')) return;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => {
          const p = n.parentElement;
          if (!p || p.closest('.code-lang-label')) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let node;
      while ((node = walker.nextNode())) {
        const text = node.textContent || '';
        if (re) {
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(text))) {
            if (m[0].length === 0) { re.lastIndex++; continue; }
            pending.push({ node, start: m.index, end: m.index + m[0].length, block, match: m });
            if (re.lastIndex <= m.index) re.lastIndex++;
          }
        } else {
          const hay = this.caseSensitive ? text : text.toLowerCase();
          let from = 0;
          while (from <= hay.length - needle.length) {
            let at = hay.indexOf(needle, from);
            if (at < 0) break;
            if (this.wholeWord) {
              const before = at > 0 ? text[at - 1] : '';
              const after = at + q.length < text.length ? text[at + q.length] : '';
              const isWord = (ch) => !!ch && /[\w\u3400-\u9fff]/.test(ch);
              if (isWord(before) || isWord(after)) { from = at + Math.max(1, q.length); continue; }
            }
            pending.push({ node, start: at, end: at + q.length, block,
              match: { 0: q, index: at, input: text } });
            from = at + Math.max(1, q.length);
          }
        }
      }
    });
    // 倒序切分，避免前面的 splitText 改变后面节点的偏移
    pending.reverse().forEach((m) => {
      try {
        const hitNode = m.node.splitText(m.start); // 命中文本
        const after = hitNode.splitText(m.end - m.start); // 命中之后的剩余文本
        const span = document.createElement('span');
        span.className = HIT_CLASS;
        after.parentNode.insertBefore(span, after);
        span.appendChild(hitNode);
        this.hits.push({ span, block: m.block, match: m.match });
      } catch (e) { /* 节点已被其它替换改动，跳过 */ }
    });
    this.hits.sort((a, b) => {
      const rel = a.span.compareDocumentPosition(b.span);
      return (rel & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : (rel & Node.DOCUMENT_POSITION_PRECEDING) ? 1 : 0;
    });
    this.current = 0;
    this._highlightCurrent();
  }

  _updateCount() {
    if (!this.countEl) return;
    this.countEl.textContent = this.input.value
      ? (this.hits.length ? (this.current + 1) + '/' + this.hits.length : '0/0') : '';
  }

  _highlightCurrent() {
    this.hits.forEach((h) => h.span.classList.remove(SELECT_CLASS));
    if (!this.hits.length) { this._updateCount(); return; }
    this.current = Math.max(0, Math.min(this.current, this.hits.length - 1));
    const span = this.hits[this.current].span;
    span.classList.add(SELECT_CLASS);
    span.scrollIntoView({ block: 'center' });
    this._updateCount();
  }

  findNext(dir) {
    if (!this.hits.length) { this.search(); if (!this.hits.length) return false; }
    this.current = (this.current + (dir || 1) + this.hits.length) % this.hits.length;
    this._highlightCurrent();
    return true;
  }

  findPrev() { return this.findNext(-1); }

  replaceCurrent() {
    if (!this.hits.length) { this.search(); if (!this.hits.length) return false; }
    const hit = this.hits[this.current];
    hit.span.textContent = expandReplacement(this.replaceInput.value, hit.match);
    this.editor._syncBlock(hit.block, false);
    const at = this.current;
    this.search();
    this.current = Math.min(at, Math.max(0, this.hits.length - 1));
    this._highlightCurrent();
    return true;
  }

  replaceAll() {
    if (!this.hits.length) { this.search(); if (!this.hits.length) return false; }
    const n = this.hits.length;
    const blocks = new Set();
    this.hits.forEach((h) => {
      h.span.textContent = expandReplacement(this.replaceInput.value, h.match);
      blocks.add(h.block);
    });
    blocks.forEach((b) => this.editor._syncBlock(b, false));
    this.search();
    if (this.countEl) this.countEl.textContent = t('已替换 ') + n + t(' 处');
    return true;
  }
}

module.exports = { FindReplace, expandReplacement };
