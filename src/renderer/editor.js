/**
 * editor.js — 单页所见即所得（WYSIWYG）块编辑器
 *
 * 依据 REA 静态证据重建（Typora 的核心行为）：
 *  - window.html / frame.js: 不是双栏「源码 + 预览」，而是在同一个可编辑 DOM 中按块原位渲染
 *  - frame.js: v.fences / renderTex / diagrams.startPreview 按块类型分派渲染
 *  - frame.js: IntersectionObserver + continueRenderTimer 做增量/延迟渲染
 *
 * 本实现的数据流：
 *   Markdown 源 -> markdown-it tokens -> 顶层块 -> 每块渲染为可编辑 DOM
 *   用户在块内直接编辑富文本 -> turndown 反解回 Markdown 源 -> 局部刷新大纲
 *   块类型发生变化时整体重渲染，并恢复光标位置
 */
const { t } = require('./i18n');
const TurndownModule = require('turndown');
const TurndownService = TurndownModule.default || TurndownModule;
const { clipboard } = require('electron');
const { RenderEngine, md, parseFenceLang, resolveHljsLang } = require('./render-engine');

const td = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
  emDelimiter: '*',
  strongDelimiter: '**'
});

// turndown 默认把 _ 转义为 \_（避免与下划线强调冲突）。简牍的行内强调用 *，
// 且 wx_openid / user_id 这类标识符里的 _ 是字面字符；部分选区复制时若把
// <code> 等上下文切掉，默认转义会让复制结果多出反斜杠，这里只放行下划线，
// 其余字符仍走默认转义规则。
const defaultEscape = td.escape.bind(td);
td.escape = (s) => defaultEscape(s).replace(/\\_/g, '_');

// 自定义围栏代码块规则：highlight.js 会在 <code> 内插入 <span>，默认规则会丢失语言标记
td.addRule('mdFence', {
  filter: (node) => node.nodeName === 'PRE' && node.firstChild && node.firstChild.nodeName === 'CODE',
  replacement: (_content, node) => {
    const code = node.firstChild;
    const m = (code.className || '').match(/language-([\w+-]+)/);
    const lang = m ? m[1] : '';
    const text = code.textContent.replace(/\n$/, '');
    return '\n\n```' + lang + '\n' + text + '\n```\n\n';
  }
});
// MathJax 生成的 <mjx-container> 不含可读源，反解时忽略（对应块已冻结，不会走反解）
td.addRule('mjx', {
  filter: (node) => node.nodeName === 'MJX-CONTAINER',
  replacement: () => ''
});
// 任务列表复选框 -> GFM 任务标记；turndown 会转义方括号，后面统一还原
td.addRule('taskCheckbox', {
  filter: (node) => node.nodeName === 'INPUT' && node.type === 'checkbox',
  replacement: (_content, node) => (node.checked ? '[x] ' : '[ ] ')
});
// 图片：优先取渲染时保存的 data-src，保证 Windows 路径 / %20 转义往返不失真
td.addRule('mdImage', {
  filter: (node) => node.nodeName === 'IMG',
  replacement: (_content, node) => {
    let src = node.getAttribute('data-src');
    if (!src) {
      src = node.getAttribute('src') || '';
      if (/^file:\/\//i.test(src)) {
        src = decodeURIComponent(src.slice(8));
        if (/^\/[a-zA-Z]:/.test(src)) src = src.slice(1).replace(/\//g, '\\');
      }
    }
    const alt = (node.getAttribute('alt') || '').replace(/([\[\]])/g, '\\$1');
    const title = node.getAttribute('title');
    return '![' + alt + '](' + src + (title ? ' "' + title.replace(/"/g, '&quot;') + '"' : '') + ')';
  }
});

// Typora 行内格式的 DOM -> Markdown 反解，与 render-engine 的 SyntaxMap 对应
td.addRule('mdStrike', {
  filter: (node) => ['S', 'DEL', 'STRIKE'].indexOf(node.nodeName) >= 0,
  replacement: (content) => '~~' + content + '~~'
});
td.addRule('mdComment', {
  filter: (node) => node.nodeName === 'SPAN' && node.hasAttribute('data-md-comment'),
  replacement: (_content, node) => '<!--' + (node.getAttribute('data-md-comment') || '') + '-->'
});
td.addRule('mdUnderline', { filter: 'u', replacement: (content) => '<u>' + content + '</u>' });
td.addRule('mdHighlight', { filter: 'mark', replacement: (content) => '==' + content + '==' });
td.addRule('mdSuperscript', {
  filter: (node) => node.nodeName === 'SUP' && !node.hasAttribute('data-footnote'),
  replacement: (content) => '^' + content + '^'
});
td.addRule('mdSubscript', { filter: 'sub', replacement: (content) => '~' + content + '~' });
// 脚注引用 <sup data-footnote> -> [^label]（定义块由 _syncBlock 直接处理）
td.addRule('mdFootnoteRef', {
  filter: (node) => node.nodeName === 'SUP' && node.hasAttribute('data-footnote'),
  replacement: (_content, node) => '[^' + (node.getAttribute('data-footnote') || '') + ']'
});

const DIAGRAM_RE = /^(mermaid|sequence|flow|flowchart)$/i;

/** 大纲标题用纯文本：拼接 inline 子 token，去掉代码/链接/强调的 Markdown 标记 */
function plainInlineText(inline) {
  if (!inline) return '';
  if (!inline.children || !inline.children.length) return String(inline.content || '');
  return inline.children.map((t) => {
    if (t.type === 'softbreak' || t.type === 'hardbreak') return ' ';
    if (t.type === 'image') return String(t.content || '');
    return String(t.content || '');
  }).join('').replace(/\s+/g, ' ').trim();
}

/**
 * 扫描 Markdown 源里的图片原始片段。Typora 点击图片后会显示并编辑原始
 * `![alt](path "title")`，因此这里需要保留尖括号、转义和 title 引号，
 * 不能只用 markdown-it 归一化后的 attrs 重新拼。
 */
function scanImageSources(src) {
  const out = [];
  const text = String(src || '');
  const isEscaped = (i) => {
    let n = 0;
    for (let j = i - 1; j >= 0 && text[j] === '\\'; j--) n++;
    return n % 2 === 1;
  };
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '!' || text[i + 1] !== '[' || isEscaped(i)) continue;
    let j = i + 2;
    let alt = '';
    while (j < text.length) {
      if (text[j] === '\\' && j + 1 < text.length) { alt += text[j] + text[j + 1]; j += 2; continue; }
      if (text[j] === ']') break;
      alt += text[j++];
    }
    if (j >= text.length || text[j + 1] !== '(') continue;
    let k = j + 2;
    while (/\s/.test(text[k] || '')) k++;
    let dest = '';
    if (text[k] === '<') {
      const start = k;
      k++;
      while (k < text.length && text[k] !== '>') k++;
      if (k >= text.length) continue;
      dest = text.slice(start, k + 1);
      k++;
    } else {
      const start = k;
      let depth = 0;
      while (k < text.length) {
        const c = text[k];
        if (c === '\\' && k + 1 < text.length) { k += 2; continue; }
        if (c === '(') depth++;
        else if (c === ')') { if (!depth) break; depth--; }
        else if (/\s/.test(c) && !depth) break;
        k++;
      }
      dest = text.slice(start, k);
    }
    while (/\s/.test(text[k] || '')) k++;
    let title = '';
    if (text[k] === '"' || text[k] === "'" || text[k] === '(') {
      const open = text[k];
      const close = open === '(' ? ')' : open;
      k++;
      const start = k;
      while (k < text.length) {
        if (text[k] === '\\' && k + 1 < text.length) { k += 2; continue; }
        if (text[k] === close) break;
        k++;
      }
      title = text.slice(start, k);
      k++;
      while (/\s/.test(text[k] || '')) k++;
    }
    if (text[k] !== ')') continue;
    out.push({ text: text.slice(i, k + 1), alt, dest, title });
    i = k;
  }
  // HTML <img> 也当作图片源，供 typed HTML 图片进入同一套编辑流程
  const htmlRe = /<img\b[^>]*>/gi;
  let m;
  while ((m = htmlRe.exec(text))) {
    const tag = m[0];
    const sm = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const am = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    out.push({
      text: tag,
      alt: am ? (am[1] || am[2] || am[3] || '') : '',
      dest: sm ? (sm[1] || sm[2] || sm[3] || '') : '',
      title: '',
      html: true
    });
  }
  return out;
}

function normalizeImageSrc(value) {
  let s = String(value || '').trim();
  if (s[0] === '<' && s[s.length - 1] === '>') s = s.slice(1, -1);
  s = s.replace(/%5C/gi, '\\');
  try { s = decodeURIComponent(s); } catch (e) { /* 原样比较 */ }
  s = s.replace(/\\/g, '/').replace(/^file:\/\//i, '').replace(/^\/+/, '');
  return s.toLowerCase();
}

function plainImageAlt(value) {
  return String(value || '').replace(/\\(.)/g, '$1').replace(/[*_`]/g, '').trim();
}

/** 简易 CSV 解析（支持引号包裹与双引号转义），用于粘贴表格数据 */
function parseCSV(text, delimiter) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && !field) quoted = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  row.push(field);
  rows.push(row);
  while (rows.length && !rows[rows.length - 1].join('').trim()) rows.pop();
  return rows;
}

function decodeImageValue(value) {
  try { return decodeURIComponent(String(value || '')); } catch (e) { return String(value || ''); }
}

/** 收集列表项自身文本（跳过复选框与嵌套列表，避免父子文本串在一起） */
function collectListItemText(node, out) {
  [].slice.call(node.childNodes).forEach((n) => {
    if (n.nodeType === 3) {
      const t = n.textContent || '';
      if (!/^[\r\n]+$/.test(t)) out.push(t); // 忽略 HTML 格式化换行
      return;
    }
    if (n.nodeType !== 1) return;
    if (/^(UL|OL)$/.test(n.tagName)) return;
    if (n.nodeName === 'INPUT' && n.type === 'checkbox') return;
    collectListItemText(n, out);
  });
  return out;
}

// 列表缩进宽度（由偏好设置注入，默认 2 空格）
let listIndentUnit = '  ';
function setIndentSize(n) {
  const size = Math.max(1, Math.min(8, parseInt(n, 10) || 2));
  listIndentUnit = ' '.repeat(size);
}
if (typeof window !== 'undefined') window.__setIndentSize = setIndentSize;

/** 列表 DOM -> Markdown（支持嵌套与 GFM 任务标记），供输入同步与缩进命令共用 */
function serializeListDOM(root, indent) {
  const ordered = root.tagName === 'OL';
  return [].slice.call(root.children).filter((n) => n.tagName === 'LI').map((li, i) => {
    const text = collectListItemText(li, []).join('').replace(/\n/g, '').trim();
    const box = [].slice.call(li.children).find((n) => n.nodeName === 'INPUT' && n.type === 'checkbox');
    // 空任务项保留 "[ ] " 后的空格，否则反解后 markdown-it 不再识别为任务列表
    const mark = box ? (box.checked ? '[x] ' : '[ ] ') : '';
    const marker = ordered ? (i + 1) + '. ' : '- ';
    let line = indent + marker + mark + text;
    // 任务项的嵌套列表可能位于 .task-content 之外/之内，用「在该 li 内没有更近列表祖先」判定直接子列表
    [].slice.call(li.querySelectorAll('ul,ol')).filter((sub) => {
      let p = sub.parentElement;
      while (p && p !== li) {
        if (/^(UL|OL)$/.test(p.tagName)) return false;
        p = p.parentElement;
      }
      return true;
    }).forEach((sub) => {
      line += '\n' + serializeListDOM(sub, indent + listIndentUnit);
    });
    return line;
  }).join('\n');
}

class Editor {
  /**
   * @param {HTMLElement} container  单页编辑区（contenteditable 容器）
   * @param {HTMLElement} outlineEl  侧边栏大纲容器
   * @param {Object} hooks           { onSourceChange(source) }
   */
  constructor(container, outlineEl, hooks = {}) {
    this.container = container;
    this.outlineEl = outlineEl;
    this.hooks = hooks;
    this.engine = new RenderEngine();
    this.source = '';
    this.blocks = [];
    this._syncTimer = null;
    this._renderSeq = 0;
    this._lastCaret = null; // 菜单点击会移走焦点，记住编辑器内最后一次光标位置
    this.trailingNewline = false; // 原文是否以换行结尾，往返时保持
    this._pendingSync = new WeakSet(); // DOM 已改但尚未序列化到 b.src 的块；getContent 只重解这些块
    this._bindEvents();
  }

  // ---------- 对外 API ----------

  setContent(text) {
    this.source = text || '';
    this.trailingNewline = /\n$/.test(this.source);
    this.renderAll();
  }

  getContent() {
    // 以块中当前编辑内容为准做一次「只读」同步：只序列化 DOM，不做语法转换/整体重渲染。
    // 否则 hr→`* * *` 等反解差异会让 _syncBlock 中途调用 renderAll()，
    // 替换正在遍历的 DOM，导致后续块错位、表格被当成普通文本（典型：切换到源码页）。
    const blocks = Array.prototype.slice.call(
      this.container.querySelectorAll('.md-block:not([data-frozen="1"])')
    );
    blocks.forEach((el) => this._syncBlock(el, false, { readOnly: true }));
    return this._joinSource();
  }

  /** 按解析时记录的块间分隔拼回 Markdown（段落紧接列表时为单换行） */
  _joinSource() {
    const blocks = this.blocks;
    const out = blocks.map((b, i) => b.src + (i < blocks.length - 1 ? (b.sep || '\n\n') : '')).join('');
    return this.trailingNewline && out && !/\n$/.test(out) ? out + '\n' : out;
  }

  /**
   * 选区对应的 Markdown 源。
   *
   * Typora 复制的是「块级 Markdown 源码」，不是渲染后 DOM 的纯文本。这里按同样
   * 思路实现：优先用块自带的 b.src 拼接，而不是 turndown 反解 DOM。后者会把
   * softbreak 折叠成空格、把代码块语言标签等编辑器 UI 文字当成正文复制出去。
   */
  selectionToMarkdown() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return '';
    const range = sel.getRangeAt(0);
    if (!this.container.contains(range.commonAncestorContainer)) return '';

    // 先把 DOM 中的最新编辑只读同步回 b.src，保证复制内容与所见一致
    const edited = Array.prototype.slice.call(
      this.container.querySelectorAll('.md-block:not([data-frozen="1"])')
    );
    edited.forEach((el) => this._syncBlock(el, false, { readOnly: true }));

    // 1) 全选：直接返回与保存一致的完整源码
    const full = document.createRange();
    full.selectNodeContents(this.container);
    if (range.compareBoundaryPoints(Range.START_TO_START, full) <= 0
        && range.compareBoundaryPoints(Range.END_TO_END, full) >= 0) {
      return this.getContent();
    }

    // 2) 定位起止块，按块源码拼接（保留 softbreak / 标题标记 / 代码围栏）
    const startBlock = this._blockFromRangeEdge(range.startContainer, range.startOffset, false);
    const endBlock = this._blockFromRangeEdge(range.endContainer, range.endOffset, true);
    if (startBlock && endBlock && this.container.contains(startBlock) && this.container.contains(endBlock)) {
      const si = Number(startBlock.dataset.index);
      const ei = Number(endBlock.dataset.index);
      if (si >= 0 && ei >= si && this.blocks[si] && this.blocks[ei]) {
        // 单块内只选中一部分文字时退回 turndown，保留用户精确选区的语义
        if (si === ei) {
          const wholeText = (startBlock.textContent || '').replace(/\s+/g, ' ').trim();
          const selText = (range.toString() || '').replace(/\s+/g, ' ').trim();
          if (selText && wholeText !== selText) return this._selectionViaTurndown(range);
        }
        let out = '';
        for (let i = si; i <= ei; i++) {
          const b = this.blocks[i];
          if (!b) continue;
          out += b.src;
          if (i < ei) out += (b.sep || '\n\n');
        }
        return out;
      }
    }
    return this._selectionViaTurndown(range);
  }

  /** turndown 兜底：先剔除编辑器 UI 元素，避免语言标签/行号混入正文 */
  _selectionViaTurndown(range) {
    // 代码宿主（围栏代码块 / YAML / 行内代码）内部是字面文本，不需要任何 Markdown
    // 转义。若仍交给 turndown，它会把 * 转成 \*、把 \n 里的 \ 转成 \\，导致
    // PlantUML 等代码块的部分选区复制结果被破坏。起止同处一个代码宿主时直接取原文本。
    const codeHost = (node) => {
      const el = node && node.nodeType === 3 ? node.parentElement : node;
      return el && el.closest ? el.closest('pre > code, pre.md-yaml, code') : null;
    };
    const startHost = codeHost(range.startContainer);
    const endHost = codeHost(range.endContainer);
    if (startHost && startHost === endHost) return range.toString();

    const holder = document.createElement('div');
    holder.appendChild(range.cloneContents());
    holder.querySelectorAll('.code-lang-label, .code-lang-input, .code-line-numbers, [data-line-no], .md-comment, .md-toc').forEach((n) => n.remove());
    // softbreak 保护：DOM 文本节点里的 \n 经 turndown 后会变空格，先替换为哨兵再还原
    const SENTINEL = '\uE000JDSOFTBREAK\uE001';
    const walker = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT);
    const texts = [];
    let node;
    while ((node = walker.nextNode())) texts.push(node);
    texts.forEach((n) => {
      if (n.nodeValue && n.nodeValue.indexOf('\n') >= 0) {
        n.nodeValue = n.nodeValue.replace(/\n/g, SENTINEL);
      }
    });
    let out = td.turndown(holder.innerHTML).trim();
    return out.split(SENTINEL).join('\n');
  }

  /** 外部富文本剪贴板 → Markdown：text/plain 缺失时兜底，保留标题/加粗/列表等结构 */
  htmlToMarkdown(html) {
    if (!html || typeof html !== 'string') return '';
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script, style, meta, link, title, .code-lang-label, .code-lang-input, .code-line-numbers, [data-line-no], .md-toc').forEach((n) => n.remove());
    const walker = document.createTreeWalker(doc.body, NodeFilter.SHOW_COMMENT);
    const comments = [];
    let node;
    while ((node = walker.nextNode())) comments.push(node);
    comments.forEach((n) => n.remove());
    return td.turndown(doc.body.innerHTML).trim();
  }

  /** 选区对应的富文本 HTML（供剪贴板 text/html，剔除编辑器 UI 元素） */
  selectionToHTML() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return '';
    const holder = document.createElement('div');
    holder.appendChild(sel.getRangeAt(0).cloneContents());
    holder.querySelectorAll('.code-lang-label, .code-lang-input, .code-line-numbers, [data-line-no], .md-toc').forEach((n) => n.remove());
    return holder.innerHTML;
  }

  /**
   * 统一处理纯文本粘贴。真实 Ctrl+V 会被 app.js 的全局快捷键拦截，
   * 不能只靠 container 的 paste 事件；两条路径都必须经过这里，
   * 否则 inline <code> 里 execCommand('insertText') 只粘第一行且不回写源码。
   */
  insertPastedText(text, blockEl) {
    if (!text) return false;
    if (!blockEl && typeof window !== 'undefined') {
      const sel = window.getSelection();
      const node = sel && sel.rangeCount ? sel.anchorNode : null;
      const anchor = node && node.nodeType === 3 ? node.parentElement : node;
      blockEl = anchor && anchor.closest ? anchor.closest('.md-block') : null;
    }
    // 还在 ``` 待确认态就把多行代码粘进来：先落成代码块，再按行插入
    if (blockEl && blockEl.dataset.pendingFence === '1') {
      const idx = Number(blockEl.dataset.index);
      this._commitFence(idx);
      this._justTransformed = null;
      blockEl = this.blocks[idx] && this.blocks[idx].el;
    }
    const code = blockEl && blockEl.querySelector('pre > code[contenteditable="true"]');
    if (code && blockEl.dataset.type === 'fence') {
      this._insertCodeText(code, text);
      this._syncBlock(blockEl, false);
      this._rehighlightCode(blockEl, true);
      return true;
    }
    // 整段 LaTeX 公式直接作为独立数学块写入源码，避免 turndown 把反斜杠多转义
    const mathOnly = /^\s*(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\])\s*$/.exec(text);
    if (mathOnly) {
      const src = mathOnly[1].trim();
      const b = blockEl ? this.blocks[Number(blockEl.dataset.index)] : null;
      if (!b) {
        this.source = (this.source ? this.source + '\n\n' : '') + src;
      } else if ((b.type === 'paragraph_open' && !b.src.trim()) || b.type === 'math_pending') {
        b.src = src;
        this._recomputeSource();
      } else {
        this.blocks.splice(b.index + 1, 0, {
          index: b.index + 1, type: 'paragraph_open', level: 0, headingText: '',
          lang: '', src, html: '', frozen: false, mathSources: [], isMathBlock: true
        });
        this.blocks.forEach((x, i) => { x.index = i; if (x.el) x.el.dataset.index = String(i); });
        this._recomputeSource();
      }
      this.renderAll();
      return true;
    }
    // 多行 Markdown 粘贴：Typora 会把带块级标记的整段文本解析成标题/表格/代码块，
    // execCommand('insertText') 只会把它们塞进当前块、换行全丢（源码粘成一行）。
    // 这里在写入前识别块级结构，改为作为文档源插入并整体重渲染。
    if (this._looksLikeMarkdownPaste(text)) {
      return this._insertMarkdownPaste(text, blockEl);
    }
    const before = this.source;
    if (document.execCommand('insertText', false, text)) {
      // 部分无头/Electron 环境会插入 DOM 却不触发 input，显式补一次源码同步。
      const sel = window.getSelection();
      const target = blockEl || this._closestBlock(sel && sel.anchorNode);
      if (target && this.source === before) this._syncBlock(target, true);
      return false;
    }
    // 无头/部分 Electron 环境下 execCommand 会返回 false；用 Range 兜底，
    // 否则 paste 已 preventDefault，用户会看到"粘贴后完全空白"。
    return this._insertTextAtSelection(text);
  }

  /** execCommand 不可用时的文本插入兜底；块源码显式同步，DOM 变更由观察器记录历史 */
  _insertTextAtSelection(text) {
    let sel = window.getSelection();
    if (!sel || !sel.rangeCount || !this.container.contains(sel.anchorNode)) {
      this._focusBlockEdge(Math.max(0, this.blocks.length - 1), true);
      sel = window.getSelection();
    }
    if (!sel || !sel.rangeCount) return false;
    let range = sel.getRangeAt(0);
    const block = this._closestBlock(range.commonAncestorContainer);
    if (!block) return false;
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    // 空段落原有的 <br> 不再需要，避免源码末尾多出空行。
    if (block.textContent === text) {
      block.querySelectorAll('p > br:only-child').forEach((br) => br.remove());
    }
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    this._syncBlock(block, true);
    return true;
  }

  /**
   * 多行文本是否像"成段的 Markdown 源"。
   * 强标记（标题/围栏/公式块/表格分隔行）出现一次即认定；
   * 列表/引用属纯文本也常见的标记，需累计两次才认定，避免误伤日志/邮件粘贴。
   */
  _looksLikeMarkdownPaste(text) {
    if (typeof text !== 'string' || !/\n/.test(text)) return false;
    // 空行分段也是明确的块级信号；外部 HTML 转成 Markdown 后常只有普通段落。
    if (/\n[ \t]*\n/.test(text)) return true;
    const lines = text.split(/\r?\n/);
    let strong = 0, soft = 0;
    for (const line of lines) {
      if (/^\s{0,3}#{1,6}\s/.test(line) ||            // # 标题
          /^\s{0,3}(?:```|~~~)/.test(line) ||          // 代码围栏
          /^\s{0,3}\$\$\s*$/.test(line) ||             // 独立公式块
          /^\s{0,3}\|?\s*:?-{3,}:?\s*\|/.test(line)) { // 表格分隔行 | --- |
        strong++;
      } else if (/^\s{0,3}(?:[-+*]|\d+[.)])\s+/.test(line) || // 列表
                 /^\s{0,3}>\s?/.test(line)) {                  // 引用
        soft++;
      }
      if (strong >= 1 || soft >= 2) return true;
    }
    return false;
  }

  /** 把整段 Markdown 源插入当前文档并重新解析成块 */
  _insertMarkdownPaste(text, blockEl) {
    const normalized = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    let idx = blockEl ? Number(blockEl.dataset.index) : -1;
    if (!Number.isInteger(idx) || idx < 0) {
      const caret = this._getCaret();
      idx = caret ? caret.index : this.blocks.length - 1;
    }
    idx = Math.max(0, Math.min(idx, this.blocks.length - 1));
    const parts = this.blocks.map((b) => b.src);
    const cur = String(parts[idx] || '');
    if (!cur.trim()) parts[idx] = normalized;      // 光标在空块：直接用它承载
    else parts.splice(idx + 1, 0, normalized);     // 否则插到当前块之后
    this.source = parts.join('\n\n');
    this.renderAll();
    const target = Math.min(idx + (cur.trim() ? 1 : 0), this.blocks.length - 1);
    this._setCaret({ index: Math.max(0, target), offset: 0 });
    return true;
  }

  /** 切换模式/保存前收起图片源码编辑态 */
  commitImageEdit() {
    if (this._imageEditing) this._commitImageEdit();
  }

  /** 标题大纲：[{ level, text, index }] */
  getHeadings() {
    return this.blocks
      .filter((b) => b.type === 'heading_open')
      .map((b) => ({ level: b.level, text: b.headingText, index: b.index }));
  }

  scrollToBlock(index) {
    const el = this.container.querySelector('.md-block[data-index="' + index + '"]');
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    this.container.querySelectorAll('.md-block.outline-active').forEach((n) => n.classList.remove('outline-active'));
    el.classList.add('outline-active');
  }

  refresh() { this.renderAll(); }

  // ---------- 解析与渲染 ----------

  /** 将 Markdown 源切分为顶层块（依据 markdown-it token 的 level/nesting） */
  _parseBlocks(src) {
    src = src || '';
    // YAML Front Matter：markdown-it 会把 ---\ntitle:\n--- 误判成分隔线 + setext 标题，
    // 因此先把文档开头的 front matter 摘成独立块，原样保留源码，不参与常规 token 解析。
    let yamlBlock = null;
    const fm = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src);
    if (fm) {
      const yamlSrc = '---\n' + fm[1] + '\n---';
      const esc = yamlSrc.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      yamlBlock = {
        index: 0, type: 'frontmatter', level: 0, headingText: '', lang: '',
        src: yamlSrc, html: '<pre class="md-yaml">' + esc + '</pre>',
        sep: '\n\n', frozen: false, mathSources: [], isMathBlock: false
      };
      src = src.slice(fm[0].length);
    }
    // 所有块都优先用 markdown-it 的 token.map 从原始源码切片取源码。
    // 这比 turndown 反解渲染 HTML 更快，也不会把行内标记或代码块内容改坏。
    const sourceLines = src.split(/\r?\n/);
    const sourceFromMap = (token, fallback) => {
      if (token && Array.isArray(token.map) && token.map.length === 2) {
        return sourceLines.slice(token.map[0], token.map[1]).join('\n');
      }
      return fallback;
    };
    const tokens = md.parse(src, {});
    const groups = [];
    let cur = [];
    let base = null;
    for (const t of tokens) {
      // 回到顶层的非闭合 token（如 fence 之后的 heading）意味着上一块已结束
      if (cur.length && t.level === base && t.nesting >= 0) {
        groups.push(cur);
        cur = [];
        base = null;
      }
      cur.push(t);
      if (base === null) base = t.level;
      // 单 token 自成一块（fence/hr/html_block），或成对 token 的 close
      if ((cur.length === 1 && t.nesting === 0) || (t.level === base && t.nesting === -1)) {
        groups.push(cur);
        cur = [];
        base = null;
      }
    }
    if (cur.length) groups.push(cur);

    // 表格列宽以紧邻的 HTML 注释保存（Markdown 无原生列宽语法）；
    // 合并到表格块，避免被拆成额外的 HTML 块。
    const mergedGroups = [];
    groups.forEach((g) => {
      if (g[0].type === 'table_open' && mergedGroups.length) {
        const prev = mergedGroups[mergedGroups.length - 1];
        if (prev.length === 1 && prev[0].type === 'html_block'
            && /^<!--\s*jiandu-table-widths:/.test(String(prev[0].content || '').trim())) {
          const m = String(prev[0].content).match(/jiandu-table-widths:\s*([0-9,\s]+)/);
          if (m) g.__widths = m[1].split(',').map((x) => parseInt(x, 10) || 0);
          mergedGroups.pop();
        }
      }
      mergedGroups.push(g);
    });

    // 记录块之间的原始分隔：多数 Markdown 用空行（\n\n），但「段落紧接列表」
    // 等情况只有一个换行（\n）。若统一按 \n\n 拼接，切源码时会凭空多出空行。
    const starts = mergedGroups.map((g) => {
      const m = g[0] && g[0].map;
      return Array.isArray(m) && m.length === 2 ? m[0] : null;
    });
    // 不能用 token.map 的结束行：列表等块的 map 会把后面的空行也包含进去。
    // 用「本块源码行数」推算真实结束位置，再读取到下一块之间的原始空行。
    const sepFor = (i, text) => {
      const cur = starts[i];
      const next = starts[i + 1];
      if (cur == null || next == null) return '\n\n';
      const end = cur + String(text || '').replace(/\n+$/, '').split('\n').length;
      if (next <= end) return '\n';
      return '\n' + sourceLines.slice(end, next).join('\n') + '\n';
    };

    const parsed = mergedGroups.map((g, index) => {
      const first = g[0];
      const type = first.type;
      const inline = g.find((t) => t.type === 'inline');
      let srcText = '';
      let level = 0;
      let headingText = '';
      let lang = '';

      if (type === 'heading_open') {
        level = parseInt(first.tag.slice(1), 10) || 1;
        headingText = plainInlineText(inline);
        srcText = sourceFromMap(first, first.tag + ' ' + headingText);
      } else if (type === 'paragraph_open') {
        srcText = sourceFromMap(first, inline ? inline.content : '');
        // Typora 的 [TOC]：独占一段时生成真实目录块（点击跳转到标题）
        if (srcText.trim() === '[TOC]') {
          const tocBlock = {
            index, type: 'toc', level: 0, headingText: '', lang: '',
            src: '[TOC]', html: '<div class="md-toc" data-md-toc></div>',
            sep: sepFor(index, '[TOC]'), frozen: true, mathSources: [], isMathBlock: false
          };
          return tocBlock;
        }
      } else if (type === 'fence') {
        lang = first.info || '';
        srcText = sourceFromMap(first, '```' + lang + '\n' + first.content.replace(/\n$/, '') + '\n```');
      } else if (type === 'code_block') {
        srcText = sourceFromMap(first, first.content.split('\n').map((l) => '    ' + l).join('\n'));
      } else if (type === 'hr') {
        srcText = sourceFromMap(first, '---');
      } else if (type === 'html_block') {
        srcText = sourceFromMap(first, first.content.replace(/\s+$/, ''));
      } else if (type === 'table_open') {
        // 直接取原始源码行，避免 turndown 把 GFM 表格反解成散乱段落
        srcText = sourceFromMap(first, '');
        if (g.__widths) srcText = '<!-- jiandu-table-widths: ' + g.__widths.join(',') + ' -->\n' + srcText;
      } else if (type === 'typora_footnote_def') {
        const meta = first.meta || {};
        srcText = sourceFromMap(first, '[^' + (meta.label || '') + ']: ' + (meta.content || ''));
      } else {
        // blockquote / list 等复合块：优先按 token.map 原样切源码；
        // 没有 map 的极端情况才回退到 turndown 反解渲染 HTML。
        const fallback = first.map
          ? ''
          : td.turndown(md.renderer.render(g, md.options, {})).trim();
        srcText = sourceFromMap(first, fallback)
          .replace(/\\\[([ xX])\\\]/g, '[$1]')
          .replace(/^(\s*(?:[-*+]|\d+\.)\s+\[[ xX]\])$/gm, '$1 ');
      }

      let html = md.renderer.render(g, md.options, {});
      if (type === 'table_open' && g.__widths && g.__widths.length) {
        const holder = document.createElement('div');
        holder.innerHTML = html;
        holder.querySelectorAll('tr').forEach((tr) => {
          [].slice.call(tr.cells).forEach((c, i) => {
            const w = g.__widths[i];
            if (w > 0) c.setAttribute('style', String(c.getAttribute('style') || '').replace(/^\;\s*/, '') + '; width:' + w + 'px');
          });
        });
        html = holder.innerHTML;
      }
      // 行内数学所在段落仍可直接编辑；只有渲染产物无法忠实反解的块才冻结
      const mathSources = srcText.match(/\$\$[\s\S]+?\$\$|\$[^$\n]+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g) || [];
      // 独立数学块（$$...$$ / \[...\]）：整块就是公式，渲染成 SVG 后不可直接打字
      const isMathBlock = /^\s*(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\])\s*$/.test(srcText);
      // 表格改为可编辑（Typora 式单元格直接打字），不再冻结
      const frozen = type === 'fence' && DIAGRAM_RE.test(lang.trim().split(/\s+/)[0]);

      // token.map 的结束行可能把块后的空行也切进来；块间由 join('\n\n') 统一分隔，
      // 这里必须去掉尾部换行，否则「预览→源码」会凭空多出空行。
      return { index, type, level, headingText, lang, src: srcText.replace(/\n+$/, ''), sep: sepFor(index, srcText), html, frozen, mathSources, isMathBlock };
    }).map((b, i) => { b.index = yamlBlock ? i + 1 : i; return b; });
    // 末尾的空段落无法用 markdown-it token 表达，但源码里 "_recomputeSource" 写出的
    // 结尾空行必须保留，否则重渲染（Mermaid/MathJax 就绪后）会把用户点击产生的空行吃掉。
    if (/\n\n$/.test(src)
        && (!parsed.length || parsed[parsed.length - 1].type !== 'paragraph_open' || parsed[parsed.length - 1].src.trim())) {
      parsed.push({
        index: parsed.length, type: 'paragraph_open', level: 0, headingText: '',
        lang: '', src: '', sep: '\n\n', html: '<p><br></p>', frozen: false, mathSources: [], isMathBlock: false
      });
    }
    if (yamlBlock) {
      parsed.unshift(yamlBlock);
      yamlBlock.index = 0;
      parsed.forEach((b, i) => { b.index = i; });
    }
    return parsed;
  }

  /** 给渲染后的 <img> 标注其在 Markdown 源中的原始写法，点击后可原样显示/编辑 */
  _decorateImages(b, el) {
    const sources = scanImageSources(b.src || '');
    const used = new Set();
    [].slice.call(el.querySelectorAll('img')).forEach((img) => {
      const srcNorm = normalizeImageSrc(img.getAttribute('data-src') || img.getAttribute('src'));
      const alt = plainImageAlt(img.getAttribute('alt'));
      let hit = -1;
      for (let i = 0; i < sources.length; i++) {
        if (used.has(i)) continue;
        const s = sources[i];
        if (!s.html && normalizeImageSrc(s.dest) === srcNorm && plainImageAlt(s.alt) === alt) { hit = i; break; }
      }
      if (hit < 0) {
        for (let i = 0; i < sources.length; i++) {
          if (!used.has(i) && normalizeImageSrc(sources[i].dest) === srcNorm) { hit = i; break; }
        }
      }
      if (hit < 0) {
        for (let i = 0; i < sources.length; i++) {
          if (!used.has(i)) { hit = i; break; }
        }
      }
      img.setAttribute('data-markdown', hit >= 0 ? sources[hit].text : this._buildImageMarkdown(img));
      img.setAttribute('data-image-path', img.getAttribute('data-src') || img.getAttribute('src') || '');
      if (hit >= 0) used.add(hit);
    });
  }

  /** 找到 DOM 中某张图片在块 Markdown 源里的起始位置，便于只替换这一张 */
  _imageSourceOffset(block, src, targetImg) {
    let from = 0;
    const imgs = [].slice.call(block.querySelectorAll('img'));
    for (const img of imgs) {
      const md = img.getAttribute('data-markdown') || this._buildImageMarkdown(img);
      const pos = src.indexOf(md, from);
      if (pos < 0) continue;
      if (img === targetImg) return pos;
      from = pos + md.length;
    }
    return -1;
  }

  /** 找不到原始写法时，从渲染属性重建一个等价的 Markdown 图片语法 */
  _buildImageMarkdown(img) {
    return this._imageMarkdownFromParts(
      img.getAttribute('alt') || '',
      img.getAttribute('data-src') || img.getAttribute('src') || '',
      img.getAttribute('title') || ''
    );
  }

  /** 从可编辑的 alt / 路径 / title 拼回 Markdown 图片语法 */
  _imageMarkdownFromParts(alt, src, title) {
    const safeAlt = String(alt || '').replace(/([\[\]\\])/g, '\\$1');
    let raw = String(src || '').trim();
    let dest = raw;
    if (!(raw[0] === '<' && raw[raw.length - 1] === '>')) {
      const decoded = decodeImageValue(raw);
      const needsAngle = /[\s()<>]/.test(decoded) && !/^[a-z][a-z0-9+.-]*:/i.test(decoded);
      dest = needsAngle ? '<' + decoded + '>' : decoded;
    }
    return '![' + safeAlt + '](' + dest + (title ? ' "' + String(title).replace(/"/g, '&quot;') + '"' : '') + ')';
  }

  _makeEl(b) {
    const el = document.createElement('div');
    el.className = 'md-block';
    el.dataset.index = String(b.index);
    el.dataset.type = b.type;
    // markdown-it 的 render 结果常带尾部换行节点（如 "<p>x</p>\n" 或 "<h1>x</h1>\n"）。
    // 该节点会让"光标是否在块末尾"判断失效：用户点击正文末尾时光标在 </p> 前，
    // 但块真正末尾是这个 \n 之后，导致回车被当成软换行而非新建块。必须去掉。
    el.innerHTML = (b.html || '<p><br></p>').replace(/\s+$/, '');
    if (!b.frozen && el.querySelector('img')) this._decorateImages(b, el);
    // Typora 式标题标记：data-marker 用于刚输入 ### 时的浅灰语法态，
    // data-badge 用于常态（失焦/再点击）的 hN 小徽标，均由 CSS ::before 呈现。
    if (b.type === 'heading_open') {
      const h = el.querySelector('h1,h2,h3,h4,h5,h6');
      if (h) {
        h.dataset.marker = '#'.repeat(b.level || 1) + ' ';
        h.dataset.badge = 'h' + (b.level || 1);
      }
    }
    // 待确认的 fence（输入 ``` 但尚未回车）：标记块，浅色显示
    if (b.type === 'fence_pending') {
      el.dataset.pendingFence = '1';
    }
    if (b.type === 'math_pending') el.dataset.pendingMath = '1';
    // 表格块：Typora 式单元格可直接编辑，标记类型供 Tab/Enter 处理
    if (b.type === 'table_open') {
      el.dataset.table = '1';
    }
    // tabIndex 让块可被点击聚焦（div+contenteditable 在某些情况下点击不落焦点）
    el.tabIndex = 0;
    const fenceCode = b.type === 'fence' ? el.querySelector('pre > code') : null;
    const fencePre = fenceCode ? fenceCode.parentElement
      : (b.type === 'fence' ? el.querySelector('pre.md-fences') : null);
    if (fencePre) this._decorateFence(b, el, fencePre);
    // 脚注引用点击跳转到对应定义块
    el.querySelectorAll('sup.md-footnote-ref[data-footnote]').forEach((sup) => {
      sup.title = t('跳转到脚注 ') + sup.getAttribute('data-footnote');
      sup.onclick = () => {
        const label = sup.getAttribute('data-footnote');
        const def = this.container.querySelector('.md-block[data-type="typora_footnote_def"] .md-footnote-def[data-footnote="' + label + '"]');
        if (def) {
          const block = def.closest('.md-block');
          block.scrollIntoView({ behavior: 'smooth', block: 'center' });
          block.classList.add('outline-active');
          setTimeout(() => block.classList.remove('outline-active'), 1600);
        }
      };
    });
    if (b.frozen) {
      el.dataset.frozen = '1';
      el.setAttribute('contenteditable', 'false');
      el.title = t('双击编辑该块的 Markdown 源码');
      el.addEventListener('dblclick', () => this._editFrozenSource(b, el));
    } else {
      el.setAttribute('contenteditable', 'true');
      // 代码块内部可输入多行；外层块保持不可编辑，避免回车被块级逻辑拦截
      const code = el.querySelector('pre > code');
      if (code && b.type === 'fence') {
        code.setAttribute('contenteditable', 'true');
        code.setAttribute('spellcheck', 'false');
      }
      // YAML Front Matter 的 <pre> 可直接编辑
      const yaml = el.querySelector('pre.md-yaml');
      if (yaml) yaml.setAttribute('contenteditable', 'true');
      // 数学块：MathJax 产物是渲染后的 SVG，设为不可编辑的原子节点，避免打字破坏它。
      // 用户点击该块时进入 LaTeX 源码编辑态（见 _beginMathEdit）。
      if (b.isMathBlock) {
        el.dataset.math = '1';
        el.querySelectorAll('mjx-container').forEach((mjx) => {
          mjx.setAttribute('contenteditable', 'false');
        });
        el.addEventListener('mousedown', (e) => {
          if (el.dataset.mathEdit === '1') return; // 已在编辑态
          // 阻止在 SVG 上放置光标，改为进入源码编辑
          e.preventDefault();
          this._beginMathEdit(b, el);
        });
      }
    }
    if (fencePre) this._attachCodeLangLabel(b, el);
    return el;
  }

  /**
   * Typora 风格代码块：保留 markdown-it 的高亮 span，补上语言属性与右下角语言标签。
   * 语言标签本身不参与 Markdown 反解（反解只取 <code> 文本），避免污染源码。
   */
  _decorateFence(b, el, pre) {
    if (!pre) return;
    pre.classList.add('md-fences');
    pre.dataset.lang = b.lang || '';
    const info = parseFenceLang(b.lang);
    pre.classList.toggle('md-fences-with-lineno', !!info.options.numberLines);
    if (info.options.firstLineNumber > 1) pre.dataset.start = String(info.options.firstLineNumber);
    if (info.options.numberLines) pre.style.counterReset = 'code-line ' + (info.options.firstLineNumber - 1);
    const code = pre.querySelector('code');
    if (code) {
      if (!code.classList.contains('hljs')) code.classList.add('hljs');
      // 空代码块给一个 <br> 占位，否则 <code> 高度为 0，鼠标点不中、无法落光标
      if (!code.textContent && !code.querySelector('br')) code.innerHTML = '<br>';
    }
  }

  _attachCodeLangLabel(b, el) {
    if (el.querySelector(':scope > .code-lang-label')) return;
    const label = document.createElement('div');
    label.className = 'code-lang-label';
    label.setAttribute('contenteditable', 'false');
    label.title = t('点击修改代码语言');
    label.textContent = b.lang || 'select a language';
    label.addEventListener('click', (e) => {
      e.stopPropagation();
      this._editCodeLanguage(b, el, label);
    });
    el.appendChild(label);
  }

  /** 点击代码块右下角语言标签：像 Typora 一样直接输入语言名并回车提交 */
  _editCodeLanguage(b, el, label) {
    if (label.dataset.editing === '1') return;
    label.dataset.editing = '1';
    const code = el.querySelector('pre > code');
    const text = (code ? this._domText(code) : '').replace(/\n$/, '');
    const input = document.createElement('input');
    input.className = 'code-lang-input';
    input.type = 'text';
    input.value = b.lang || '';
    input.placeholder = 'select a language';
    input.setAttribute('spellcheck', 'false');
    label.innerHTML = '';
    label.appendChild(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      const lang = commit ? input.value.trim() : (b.lang || '');
      b.lang = lang;
      b.src = '```' + lang + '\n' + text + '\n```';
      this._recomputeSource();
      this.renderAll();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
  }

  /** 输入后短暂防抖重着色：只替换 code 内部 span，不重建块，避免输入被打断 */
  _scheduleFenceHighlight(el) {
    clearTimeout(this._fenceHighlightTimer);
    const index = Number(el.dataset.index);
    this._fenceHighlightTimer = setTimeout(() => {
      const b = this.blocks[index];
      const current = b && b.el;
      if (current && current.isConnected) this._rehighlightCode(current, true);
    }, 120);
  }

  _rehighlightCode(el, preserveCaret) {
    const idx = Number(el.dataset.index);
    const b = this.blocks[idx];
    const code = el.querySelector('pre > code[contenteditable="true"]');
    if (!b || b.type !== 'fence' || !code || !code.isConnected) return;
    let text = this._domText(code);
    // 空代码块的 <br> 占位会被 _domText 读成 '\n'，此时正文其实是空的
    if (text === '\n' && !code.textContent.replace(/\n/g, '')) text = '';
    let html = this.engine.highlightCode(text, b.lang) || '<br>';
    // highlightCode 会去掉 markdown-it 末尾多余换行；编辑态用户主动敲的换行要保留
    if (text.endsWith('\n')) html += '\n';
    if (html === code.innerHTML) return;
    const offset = preserveCaret ? this._codeCaretOffset(code) : null;
    const wasActive = document.activeElement === code;
    code.innerHTML = html;
    if (offset !== null) this._setCodeCaretOffset(code, offset);
    if (wasActive && document.activeElement !== code) code.focus();
  }

  _codeCaretOffset(root) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return 0;
    const r = sel.getRangeAt(0);
    if (!root.contains(r.endContainer)) return 0;
    const prefix = document.createRange();
    prefix.selectNodeContents(root);
    try { prefix.setEnd(r.endContainer, r.endOffset); } catch (e) { return 0; }
    return this._domText(prefix.cloneContents()).length;
  }

  _domText(node) {
    if (node.nodeType === 3) return node.textContent || '';
    if (node.nodeName === 'BR') return '\n';
    let out = '';
    const kids = node.childNodes || [];
    for (let i = 0; i < kids.length; i++) out += this._domText(kids[i]);
    return out;
  }

  /**
   * 在代码块 <code> 的光标处插入纯文本：换行用真实文本节点 '\n' 表示
   * （CSS white-space:pre-wrap 会显示为换行）。不能用 execCommand('insertText')：
   * Chromium 在 inline contenteditable 的 <code> 里会吞掉多行文本，只留第一行。
   */
  _insertCodeText(code, text) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const r = sel.getRangeAt(0);
    // 空代码块的 <br> 只是占位；Range 起点在它前面时 deleteContents 删不掉，
    // 会多留一个空行（粘 140 行显示 141 行）。先清掉占位再插。
    const onlyPlaceholder = Array.from(code.childNodes).every((n) => n.nodeName === 'BR')
      && !code.textContent.replace(/\n/g, '');
    if (onlyPlaceholder) {
      code.innerHTML = '';
      r.selectNodeContents(code);
      r.collapse(true);
    }
    r.deleteContents();
    const frag = document.createDocumentFragment();
    const parts = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
    parts.forEach((part, i) => {
      if (i > 0) frag.appendChild(document.createTextNode('\n'));
      if (part) frag.appendChild(document.createTextNode(part));
    });
    const last = frag.lastChild;
    r.insertNode(frag);
    if (last) {
      r.setStartAfter(last);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
    }
  }

  _setCodeCaretOffset(root, offset) {
    const r = document.createRange();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode(n) {
        if (n.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
        if (n.nodeName === 'BR') return NodeFilter.FILTER_ACCEPT;
        return NodeFilter.FILTER_SKIP;
      }
    });
    let remaining = Math.max(0, offset);
    let last = null;
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeType === 3) {
        const len = node.textContent.length;
        if (remaining <= len) { r.setStart(node, remaining); r.collapse(true); this._applyRange(r); return; }
        remaining -= len; last = node;
      } else {
        if (remaining <= 1) { r.setStartBefore(node); r.collapse(true); this._applyRange(r); return; }
        remaining -= 1; last = node;
      }
    }
    if (last && last.nodeType === 3) { r.setStart(last, last.textContent.length); r.collapse(true); }
    else { r.selectNodeContents(root); r.collapse(false); }
    this._applyRange(r);
  }

  _applyRange(r) {
    const sel = window.getSelection();
    if (sel) { sel.removeAllRanges(); sel.addRange(r); }
  }

  renderAll() {
    const parsed = this._parseBlocks(this.source);
    // Typora 始终保留至少一个可编辑空段落，空文档也要能打字
    if (!parsed.length) {
      parsed.push({
        index: 0, type: 'paragraph_open', level: 0, headingText: '',
        lang: '', src: '', html: '<p><br></p>', frozen: false, mathSources: []
      });
    }
    const caret = this._getCaret(); // 重建 DOM 前先保存光标
    this.blocks = parsed;
    this.container.innerHTML = '';
    parsed.forEach((b) => {
      const el = this._makeEl(b);
      this.container.appendChild(el);
      b.el = el;
    });
    this._renderSeq++;
    // 证据：渲染后处理（Mermaid / MathJax），按整篇容器执行
    this.engine.postRender(this.container);
    this._rebuildOutline();
    this._fillToc();
    this.hooks.onSourceChange && this.hooks.onSourceChange(this.source);
    if (caret) this._setCaret(caret);
  }

  /** [TOC] 块：根据当前文档标题生成可点击目录 */
  _fillToc() {
    const containers = this.container.querySelectorAll('[data-md-toc]');
    if (!containers.length) return;
    const headings = this.getHeadings();
    containers.forEach((c) => {
      c.innerHTML = '';
      if (!headings.length) {
        const empty = document.createElement('div');
        empty.className = 'md-toc-empty';
        empty.textContent = t('（暂无标题）');
        c.appendChild(empty);
        return;
      }
      headings.forEach((h) => {
        const item = document.createElement('div');
        item.className = 'md-toc-item md-toc-level-' + (h.level || 1);
        item.textContent = h.text || t('(无标题)');
        item.dataset.index = String(h.index);
        item.onclick = () => this.scrollToBlock(h.index);
        c.appendChild(item);
      });
    });
  }

  _editFrozenSource(b, el) {
    const next = window.prompt(t('编辑该块的 Markdown 源码：'), b.src);
    if (next === null) return;
    b.src = next;
    this._recomputeSource();
    this.renderAll();
  }

  /**
   * 数学块进入 LaTeX 源码编辑态（对应 Typora：点击公式显示源码、离开重新渲染）。
   * 用一个 textarea 覆盖块内容，退出时把文本写回 b.src 并整体重渲染（触发 MathJax）。
   */
  _beginMathEdit(b, el, options) {
    options = options || {};
    el.dataset.mathEdit = '1';
    const ta = document.createElement('textarea');
    ta.className = 'md-math-source';
    ta.value = options.empty ? '' : b.src;
    ta.setAttribute('spellcheck', 'false');
    ta.setAttribute('aria-label', t('编辑 LaTeX 公式'));
    el.innerHTML = '';
    el.appendChild(ta);
    ta.focus();
    ta.select();

    const commit = (advance) => {
      if (el.dataset.mathEdit !== '1') return;
      el.dataset.mathEdit = '0';
      let value = ta.value.trim();
      if (options.wrap) {
        // 从 $$ 待确认态进入时，编辑框里只放 LaTeX 正文；提交时补回定界符
        value = value ? '$$\n' + value + '\n$$' : '$$\n\n$$';
      }
      b.src = value;
      this._recomputeSource();
      this.renderAll();
      // 提交后：回车则在新块后插入空块，否则聚焦该块
      if (advance) {
        const idx = Math.min(b.index, this.blocks.length - 1);
        this._insertEmptyBlockAfter(idx);
      }
    };
    ta.addEventListener('blur', () => commit(false));
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); ta.value = options.empty ? '' : b.src; commit(false); }
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commit(false); }
      else if (e.key === 'Enter') { e.preventDefault(); commit(true); }
      e.stopPropagation(); // 不触发块级 keydown
    });
    ta.addEventListener('input', (e) => e.stopPropagation()); // 不触发块同步
  }

  /** 行首 $$ 后回车：把待确认段落变成公式块并直接进入 LaTeX 编辑态 */
  _commitMath(index) {
    const b = this.blocks[index];
    const el = b && b.el;
    if (!b || !el) return;
    b.type = 'math_block';
    b.isMathBlock = true;
    b.src = '$$\n\n$$';
    el.dataset.type = 'math_block';
    el.dataset.math = '1';
    delete el.dataset.pendingMath;
    this._justTransformed = el;
    setTimeout(() => { if (this._justTransformed === el) this._justTransformed = null; }, 0);
    this._recomputeSource();
    this._beginMathEdit(b, el, { empty: true, wrap: true });
  }

  /**
   * 点击图片：参照 Typora 的 md-image / md-meta，图片本身保持可见，
   * 在图片旁边浮出路径与说明的可编辑面板。Enter / 点击别处提交，Esc 取消。
   */
  _beginImageEdit(img) {
    // 切换图片时只收起旧浮层、不重渲染 DOM，否则传入的 img 会变成游离节点，
    // 第二张图的路径和定位都会错。
    if (this._imageEditing) this._commitImageEdit({ suppressRender: true });
    const block = img.closest('.md-block');
    const b = block && this.blocks[Number(block.dataset.index)];
    if (!b || b.frozen || block.dataset.table === '1') return;

    const original = img.getAttribute('data-markdown') || this._buildImageMarkdown(img);
    const path = img.getAttribute('data-image-path') || img.getAttribute('data-src') || img.getAttribute('src') || '';
    const alt = img.getAttribute('alt') || '';
    const title = img.getAttribute('title') || '';
    const imageIndex = [].slice.call(block.querySelectorAll('img')).indexOf(img);
    // 块里可能有多张图片；用占位符记录「除这张图以外的源码」，避免反解时丢失其它图片
    const marker = '\u0000TY_IMAGE_EDIT\u0000';
    const offset = this._imageSourceOffset(block, b.src || '', img);
    const template = offset >= 0
      ? (b.src || '').slice(0, offset) + marker + (b.src || '').slice(offset + original.length)
      : null;

    const panel = document.createElement('div');
    panel.id = 'image-edit-panel';
    panel.className = 'image-edit-panel';
    panel.innerHTML = ''
      + '<div class="image-edit-row">'
      + '<label>' + t('路径') + '</label><input class="image-edit-path" type="text" spellcheck="false" aria-label="' + t('图片路径') + '" />'
      + '</div>'
      + '<div class="image-edit-row">'
      + '<label>' + t('说明') + '</label><input class="image-edit-alt" type="text" spellcheck="false" aria-label="' + t('图片说明') + '" />'
      + '<label>' + t('标题') + '</label><input class="image-edit-title" type="text" spellcheck="false" aria-label="' + t('图片标题') + '" />'
      + '</div>'
      + '<div class="image-edit-tip">' + t('Enter 保存 · Esc 取消') + '</div>';
    const fields = {
      path: panel.querySelector('.image-edit-path'),
      alt: panel.querySelector('.image-edit-alt'),
      title: panel.querySelector('.image-edit-title')
    };
    fields.path.value = path;
    fields.alt.value = alt;
    fields.title.value = title;
    document.body.appendChild(panel);

    img.classList.add('image-editing');
    block.dataset.imageEditing = '1';
    this._imageEditing = {
      img, panel, fields, block, b, original, blockSrc: b.src, template, marker,
      path, alt, title, imageIndex, committing: false
    };

    // 输入时只改 Markdown 源码，绝不动 DOM 中的 <img>；图片始终可见
    Object.keys(fields).forEach((key) => {
      fields[key].addEventListener('input', () => this._updateImageSource());
      fields[key].addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); this._commitImageEdit(); }
        else if (e.key === 'Escape') { e.preventDefault(); this._commitImageEdit({ cancel: true }); }
      });
    });
    this._positionImagePanel();
    fields.path.focus();
    fields.path.select();
  }

  /** 根据浮层输入框更新目标图片的 Markdown 源码（不重渲染，图片保持可见） */
  _updateImageSource() {
    const st = this._imageEditing;
    if (!st || st.committing) return;
    const next = this._imageMarkdownFromParts(st.fields.alt.value, st.fields.path.value, st.fields.title.value);
    st.b.src = st.template ? st.template.replace(st.marker, next) : next;
    this._recomputeSource();
    this.hooks.onSourceChange && this.hooks.onSourceChange(this.source);
  }

  /** 提交或取消图片编辑，然后按同一份 Markdown 重新渲染 */
  _commitImageEdit(options = {}) {
    const st = this._imageEditing;
    if (!st || st.committing) return;
    st.committing = true;
    if (!options.cancel) this._updateImageSource();
    else st.b.src = st.blockSrc;
    this._imageEditing = null;
    delete st.block.dataset.imageEditing;
    st.img.classList.remove('image-editing');
    if (st.panel.parentNode) st.panel.parentNode.removeChild(st.panel);
    this._recomputeSource();
    if (options.suppressRender) return;
    this.renderAll();
    // 焦点放回图片之后；若输入被改坏导致图片不再渲染，则退到块末尾
    const block = this.container.querySelector('.md-block[data-index="' + st.b.index + '"]');
    const sel = window.getSelection();
    if (block && sel) {
      block.focus();
      const imgs = [].slice.call(block.querySelectorAll('img'));
      const target = imgs[st.imageIndex >= 0 ? st.imageIndex : 0];
      const r = document.createRange();
      if (target) { r.setStartAfter(target); r.collapse(true); }
      else { r.selectNodeContents(block); r.collapse(false); }
      sel.removeAllRanges();
      sel.addRange(r);
    }
  }

  /** 浮层跟随图片；位置基于点击瞬间的 img 矩形，不触发滚动 */
  _positionImagePanel() {
    const st = this._imageEditing;
    if (!st) return;
    const rect = st.img.getBoundingClientRect();
    const panel = st.panel;
    panel.hidden = false;
    const w = panel.offsetWidth;
    const h = panel.offsetHeight;
    let left = rect.left;
    let top = rect.bottom + 8;
    if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
    if (top + h > window.innerHeight - 8) top = Math.max(8, rect.top - h - 8);
    panel.style.left = Math.max(8, left) + 'px';
    panel.style.top = Math.max(8, top) + 'px';
  }

  // ---------- 编辑同步 ----------

  _bindEvents() {
    // 图片编辑期间点编辑器外：先提交，避免提示条残留或编辑态丢失
    document.addEventListener('mousedown', (e) => {
      const st = this._imageEditing;
      if (!st || !e.target || st.panel.contains(e.target)) return;
      // 点另一张图片时由下面的 img 监听器接手（它会先提交当前编辑）
      if (e.target.closest && e.target.closest('img')) return;
      this._commitImageEdit();
    }, true);

    window.addEventListener('scroll', () => this._positionImagePanel(), true);
    window.addEventListener('resize', () => this._positionImagePanel());

    // Typora：点击图片后图片保持可见，在旁边浮出可编辑路径
    this.container.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || !e.target || e.target.nodeType !== 1) return;
      const img = e.target.tagName === 'IMG' ? e.target : (e.target.closest && e.target.closest('img'));
      if (!img || !this.container.contains(img)) return;
      const block = img.closest('.md-block');
      if (!block || block.dataset.frozen === '1' || block.dataset.table === '1') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this._beginImageEdit(img);
    }, true);

    // 菜单点击后焦点会落到菜单项上；记住编辑器内最后一次光标，供任务状态/缩进等命令定位
    document.addEventListener('selectionchange', () => {
      if (!this.container.contains(document.activeElement)) return;
      const caret = this._getCaret();
      if (caret) this._lastCaret = caret;
    });

    // IME 组合状态（参考 Typora 1.0.3：composing={data,done} + readFromDOMSoon 80ms debounce）
    // 根因：中文输入法下输入 `## ` 时，composition 中的 input 若触发 _transformBlock
    // 改写 innerHTML，浏览器随后把组合文本再插入一次，标题里就出现重复字符（cc）。
    // 因此组合期间完全不读 DOM、不改写块；组合结束后延迟 80ms 统一同步。
    this.container.addEventListener('compositionstart', (e) => {
      // 不要重置一个尚未完成的组合：部分输入法/浏览器在一次拼音输入中会
      // 多次触发 compositionstart（敲首字母时先发一次，随后候选窗再发一次）。
      // 若每次都重建状态，前一段组合的 done 标志会丢失，导致同步时机错乱，
      // 首字母（如 erji 的 e）被当成已上屏文本留在块里。
      if (!this._composing || this._composing.done) {
        this._composing = { data: e.data || '', done: false };
      }
      // 记录 preedit 起点：compositionend 时把「起点..当前光标」整段替换成最终上屏文本，
      // 可以消除部分输入法/CDP 模拟下残留的拼音首字母（如输入 ce 选「策」变成 c策）。
      const sel = window.getSelection();
      if (sel && sel.rangeCount) {
        const node = sel.anchorNode;
        if (node && node.nodeType === 3) {
          this._composing.node = node;
          this._composing.offset = sel.anchorOffset;
        }
      }
      this._compositionActivityAt = Date.now();
    });
    this.container.addEventListener('compositionupdate', (e) => {
      if (!this._composing || this._composing.done) {
        this._composing = { data: e.data || '', done: false };
      }
      this._composing.data = e.data || '';
      this._compositionActivityAt = Date.now();
    });
    this.container.addEventListener('compositionend', (e) => {
      if (this._composing) {
        this._composing.done = true;
        this._composing.data = e.data || '';
      }
      this._normalizeComposition(e.data || '');
      this._compositionActivityAt = Date.now();
      this._compositionEndAt = Date.now();
      this._readFromDOMSoon();
    });

    this.container.addEventListener('beforeinput', (e) => {
      if (e.isComposing) return;
      if (e.inputType !== 'insertText' || !e.data) return;
      // 兜底拦截：只针对「compositionend 之后极短时间内（60ms）、插入的文本
      // 与块末尾完全相同」的冗余补发（部分输入法会重复上屏，造成 cc）。
      // 时间窗必须很短，否则会误伤用户紧接着敲的下一个字符——例如输入完
      // erji 后紧跟的拼音首字母 e 会被当成冗余插入拦掉，选字后 e 就留下了。
      const st = this._composing;
      if (st && st.done && this._compositionEndAt && Date.now() - this._compositionEndAt < 60) {
        const el = this._closestBlock(e.target);
        if (el && (el.textContent || '').endsWith(e.data)) {
          e.preventDefault();
          this._composing = null;
          return;
        }
      }
      // 一次真正的非组合输入，说明输入法已彻底结束，清掉组合状态
      if (st && st.done) this._composing = null;
    });

    // 点击块外留白：Typora 只在「原子块/表格」后面需要一个可落光标的空行
    // （代码块、公式、水平线、YAML、表格等）；普通段落/标题/列表的下方点击只会
    // 把光标放到该块末尾，不会凭空多出一行。点在具体内容内则交给浏览器正常定位。
    this.container.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const target = e.target;
      if (target.nodeType !== 1) return;
      const blocks = [].slice.call(this.container.querySelectorAll('.md-block'));
      if (!blocks.length) return;
      const hitBlock = target.closest ? target.closest('.md-block') : null;
      const isBlankArea = target === this.container || (hitBlock && target === hitBlock);
      if (!isBlankArea) return; // 点在具体内容（p/h/td/th/code...）内，正常定位光标

      // 找点击点上方最近的块（按 Y 坐标）
      let anchorIdx = -1;
      for (let i = 0; i < blocks.length; i++) {
        if (blocks[i].getBoundingClientRect().top <= e.clientY) anchorIdx = i;
        else break;
      }
      // 点击恰好落在某块顶部留白（padding）时，视为点在该块之前，归给它的上一块：
      // 这样点表格/代码块紧下方（下一块的顶部）时，新增行插在表格/代码块之后。
      if (hitBlock && target === hitBlock) {
        const idx = blocks.indexOf(hitBlock);
        const first = hitBlock.firstElementChild;
        const contentTop = first ? first.getBoundingClientRect().top : hitBlock.getBoundingClientRect().top;
        if (e.clientY < contentTop && idx > 0) anchorIdx = idx - 1;
      }

      e.preventDefault();
      const isEmptyPara = (b) => b && b.dataset.type === 'paragraph_open' && !b.textContent.trim();
      const insertable = (b) => !!b && (b.dataset.table === '1' || b.dataset.math === '1'
        || b.dataset.frozen === '1' || ['fence', 'hr', 'frontmatter', 'html_block'].includes(b.dataset.type));
      if (anchorIdx >= 0) {
        const anchor = blocks[anchorIdx];
        const next = blocks[anchorIdx + 1];
        if (!insertable(anchor)) {
          // 普通文本块：只聚焦它（末尾），不新增空行
          this._focusBlockEdge(Number(anchor.dataset.index), true);
          return;
        }
        // 连续点击同一处不要累积空行：锚块后面已有空段落就直接聚焦
        if (isEmptyPara(next)) {
          this._setCaret({ index: Number(next.dataset.index), offset: 0 });
          return;
        }
        this._insertEmptyBlockAfter(Number(anchor.dataset.index));
      } else {
        const first = blocks[0];
        if (isEmptyPara(first)) this._setCaret({ index: 0, offset: 0 });
        else if (insertable(first)) this._insertEmptyBlockAt(0);
        else this._focusBlockEdge(0, false);
      }
    });

    this.container.addEventListener('input', (e) => {
      // 组合过程中的 input 只反映 IME 临时文本，不能据此改写 DOM（否则字符重复）
      if (this._composing || e.isComposing) return;
      this._compositionActivityAt = 0; // 已经过一次非组合输入，结束冗余插入保护窗口
      const el = this._closestBlock(e.target);
      if (!el) return;
      // 数学块渲染态（SVG）不应被同步；源码编辑态的 textarea 已 stopPropagation
      if (el.dataset.math === '1' && el.dataset.mathEdit !== '1') return;
      const inCode = el.dataset.type === 'fence' && !!el.querySelector('pre > code');
      this._syncBlock(el, true);
      if (inCode) this._scheduleFenceHighlight(el);
    });

    // 由 ### + 空格触发的标题，离开当前块/编辑区后把浅灰 ### 切回 hN 徽标（Typora 行为）
    this.container.addEventListener('focusout', (e) => {
      const rel = e.relatedTarget;
      // 焦点仅回到 #editor 容器（仍在编辑态），不切标记
      if (rel === this.container) return;
      const relBlock = rel && rel.closest ? rel.closest('.md-block') : null;
      this.container.querySelectorAll('.md-block[data-heading-syntax="1"]').forEach((b) => {
        if (b !== relBlock) delete b.dataset.headingSyntax;
      });
    });

    this.container.addEventListener('keydown', (e) => {
      const el = this._closestBlock(e.target);
      // 表格单元格内：contenteditable 的 keydown target 是宿主 div，
      // 必须用 selection 的 anchorNode 定位光标所在的 td/th
      let cell = null;
      if (el && el.dataset.table === '1') {
        const sel = window.getSelection();
        const node = sel && sel.rangeCount ? sel.anchorNode : null;
        if (node) {
          const n = node.nodeType === 3 ? node.parentElement : node;
          cell = n && n.closest ? n.closest('td,th') : null;
        }
      }
      if (cell) {
        if (e.key === 'Tab') {
          e.preventDefault();
          this._tableMoveCell(el, cell, e.shiftKey ? -1 : 1);
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          this._tableEnter(el, cell);
          return;
        }
      }
      // 列表项的 Tab / Shift+Tab：对应「段落 → 列表缩进」的加速键
      if (el && e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey
          && el.dataset.type !== 'fence' && el.dataset.table !== '1' && this.isListSelected()) {
        e.preventDefault();
        this._listIndent(e.shiftKey ? -1 : 1);
        return;
      }
      // 代码块内回车：插入真实换行文本节点（white-space:pre-wrap 会显示为换行），
      // 不让浏览器生成 <div>/<p>，否则反解与实时着色都会把换行吃掉。
      if (el && el.dataset.type === 'fence') {
        // contenteditable 的 keydown target 是外层块，跟表格一样用选区定位真正的 <code>
        const sel0 = window.getSelection();
        const node0 = sel0 && sel0.rangeCount ? sel0.anchorNode : null;
        const n0 = node0 && node0.nodeType === 3 ? node0.parentElement : node0;
        const code = (n0 && n0.closest ? n0.closest('pre > code') : null) || el.querySelector('pre > code');
        if (code && e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          const sel = window.getSelection();
          if (sel && sel.rangeCount) {
            const r = sel.getRangeAt(0);
            r.deleteContents();
            const nl = document.createTextNode('\n');
            r.insertNode(nl);
            r.setStartAfter(nl);
            r.collapse(true);
            sel.removeAllRanges(); sel.addRange(r);
            this._syncBlock(el, true);
            this._scheduleFenceHighlight(el);
          }
          return;
        }
      }
      // Typora：光标在标题正文开头按 Backspace，只移除 ### 语法（降级为段落），
      // 不删正文首字符；重新输入 ### + 空格会再次触发标题样式。
      if (e.key === 'Backspace' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
          && el && el.dataset.type === 'heading_open') {
        const sel = window.getSelection();
        const h = el.querySelector('h1,h2,h3,h4,h5,h6');
        if (sel && sel.isCollapsed && sel.rangeCount && h && h.contains(sel.anchorNode)) {
          const prefix = document.createRange();
          prefix.selectNodeContents(h);
          prefix.setEnd(sel.anchorNode, sel.anchorOffset);
          if (prefix.toString().replace(/\n/g, '') === '') {
            e.preventDefault();
            this._demoteHeadingAtStart(el);
            return;
          }
        }
      }
      // 跨块选区删除：浏览器对跨 contenteditable 块的选区执行原生删除时，
      // 只会修改 DOM 文本、不会合并块，随后逐块 _syncBlock 会互相触发重渲染而卡死。
      // 这里在源码层一次性完成「首尾块保留选中前/后的文字、删除中间块」，再整体重渲染。
      if ((e.key === 'Backspace' || e.key === 'Delete') && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.rangeCount) {
          const range = sel.getRangeAt(0);
          const startBlock = this._blockFromRangeEdge(range.startContainer, range.startOffset, false);
          const endBlock = this._blockFromRangeEdge(range.endContainer, range.endOffset, true);
          if (startBlock && endBlock && startBlock !== endBlock
              && this.container.contains(startBlock) && this.container.contains(endBlock)
              && startBlock.dataset.frozen !== '1' && endBlock.dataset.frozen !== '1') {
            e.preventDefault();
            this._deleteBlockRange(startBlock, endBlock, range);
            return;
          }
        }
      }
      // 空段落（点击块外留白插入的空行，或回车产生的空行）用退格/删除键删掉：
      // 浏览器对 <p><br></p> 的默认退格不会合并块，需自己删，否则误插入的空行清不掉。
      if ((e.key === 'Backspace' || e.key === 'Delete') && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (el && el.dataset.type === 'paragraph_open'
            && !el.textContent.replace(/\s/g, '') && el.querySelector('br')) {
          if (this.blocks.length <= 1) return; // 文档至少保留一个块
          const idx = Number(el.dataset.index);
          const back = e.key === 'Backspace';
          if (back ? idx === 0 : idx === this.blocks.length - 1) return; // 边界无可聚焦块则不删
          e.preventDefault();
          this.blocks.splice(idx, 1);
          this.blocks.forEach((b, i) => { b.index = i; if (b.el) b.el.dataset.index = String(i); });
          if (el.parentNode) el.parentNode.removeChild(el);
          this._recomputeSource();
          this._rebuildOutline();
          this._focusBlockEdge(back ? idx - 1 : idx, back);
          return;
        }
      }
      if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!el || el.dataset.type === 'fence' || el.dataset.frozen === '1') return;
      // Typora：输入 ``` 后停在待确认态，回车才真正进入代码块编辑框
      if (el.dataset.pendingFence === '1') {
        e.preventDefault();
        this._commitFence(Number(el.dataset.index));
        return;
      }
      // Typora：输入 $$ 后回车，进入公式源码编辑态；退出时包裹定界符并渲染
      if (el.dataset.pendingMath === '1') {
        e.preventDefault();
        this._commitMath(Number(el.dataset.index));
        return;
      }
      // 数学块渲染态：回车直接在它后面插入新段落，不往 SVG 里塞内容
      if (el.dataset.math === '1' && el.dataset.mathEdit !== '1') {
        e.preventDefault();
        this._insertEmptyBlockAfter(Number(el.dataset.index));
        return;
      }
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const r = sel.getRangeAt(0);
      // Typora：列表项内回车留在同一层列表（空项则逐级退出），不能退化成普通段落
      const listCtx = this._listEditContext(el, r);
      if (listCtx) {
        e.preventDefault();
        this._listEnter(listCtx);
        return;
      }
      // 空块（只有 <br>）视为在末尾；否则用标准边界比较判断，避免 <br> 的 toString 干扰
      const isBlank = el.textContent.replace(/\s/g, '') === '';
      const atEnd = isBlank || this._isCaretAtEnd(el, r);
      e.preventDefault();
      if (atEnd) this._insertEmptyBlockAfter(Number(el.dataset.index));
      else {
        document.execCommand('insertHTML', false, '<br>');
        this._syncBlock(el, true);
      }
    });

    this.container.addEventListener('paste', (e) => {
      // 优先 Markdown/纯文本；PingCode 等富文本来源可能只提供 text/html，
      // 此时先转成 Markdown，避免默认 HTML 粘贴污染块模型后内容丢失。
      const data = e.clipboardData || window.clipboardData;
      let text = data && data.getData ? data.getData('text/plain') : '';
      if (!text && data && data.getData) text = this.htmlToMarkdown(data.getData('text/html'));
      if (!text) return;
      const block = this._closestBlock(e.target);
      if (block && block.dataset.table === '1' && this._pasteTableCSV(block, text)) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      this.insertPastedText(text, block);
    });

    // 列宽拖拽：在单元格右边缘按下即可调整整列宽度（Typora 手感）
    this.container.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const cell = e.target && e.target.nodeType === 1 && e.target.closest
        ? e.target.closest('td,th') : null;
      if (!cell || !this.container.contains(cell)) return;
      const rect = cell.getBoundingClientRect();
      if (rect.right - e.clientX > 6) return;
      const block = cell.closest('.md-block');
      if (!block) return;
      const table = cell.closest('table');
      const rows = [].slice.call(table.rows);
      const col = [].slice.call(cell.parentNode.cells).indexOf(cell);
      const widths = rows.map((r) => {
        const c = r.cells[col];
        return c ? c.getBoundingClientRect().width : rect.width;
      });
      const startX = e.clientX;
      e.preventDefault();
      const move = (ev) => {
        const delta = ev.clientX - startX;
        rows.forEach((r, i) => {
          const c = r.cells[col];
          if (!c) return;
          const w = Math.max(40, Math.round(widths[i] + delta));
          c.style.width = w + 'px';
          c.style.minWidth = w + 'px';
        });
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        this._syncBlock(block, false);
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });

    // 直接点击任务列表复选框切换状态（与 Typora 一致）：用 change 事件读取原生切换后的状态，
    // 避免 click 阶段与浏览器默认勾选行为互相覆盖。
    this.container.addEventListener('change', (e) => {
      const box = e.target && e.target.nodeType === 1 && e.target.matches
        ? e.target.closest('input.task-checkbox') : null;
      if (!box) return;
      const block = this._closestBlock(box);
      if (block) {
        const b = this.blocks[Number(block.dataset.index)];
        if (b) this._syncBlock(block, false);
        this._focusContentEdge(block, true);
      }
    });
  }

  /**
   * 输入法 preedit 归一：把组合起点到当前光标的整段替换成 compositionend.data。
   * 正常输入法下这段文本已经等于 data（不做改动）；若浏览器/输入法只替换了部分
   * preedit（例如 ce -> 策 留下 c），这里会纠正，避免「多字母」。
   */
  _normalizeComposition(data) {
    const st = this._composing;
    if (!st || !st.node || !st.node.isConnected || st.node.nodeType !== 3) return;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    try {
      const r = document.createRange();
      const endNode = sel.anchorNode;
      if (!endNode) return;
      r.setStart(st.node, Math.min(st.offset, st.node.textContent.length));
      r.setEnd(endNode, endNode.nodeType === 3
        ? Math.min(sel.anchorOffset, endNode.textContent.length)
        : Math.min(sel.anchorOffset, endNode.childNodes.length));
      if (r.collapsed) return;
      if (r.toString() === data) return;
      r.deleteContents();
      const textNode = document.createTextNode(data);
      r.insertNode(textNode);
      const after = document.createRange();
      after.setStartAfter(textNode);
      after.collapse(true);
      sel.removeAllRanges();
      sel.addRange(after);
    } catch (e) { /* 选区已失效时交给浏览器原生结果 */ }
  }

  /**
   * 参考 Typora 1.0.3 的 readFromDOMSoon：80ms debounce 后统一从 DOM 同步。
   * 组合未结束（composing.done=false）时直接放弃本次同步，等 compositionend
   * 重新安排——这同时吸收了输入法在 compositionend 后补发的冗余 input，
   * 避免在转换后的 DOM 里出现重复字符。
   */
  _readFromDOMSoon() {
    if (this._readDOMTimeout) return;
    this._readDOMTimeout = setTimeout(() => {
      this._readDOMTimeout = null;
      if (this._composing) {
        if (!this._composing.done) return;
        this._composing = null;
      }
      const active = document.activeElement;
      const el = active && this.container.contains(active)
        ? this._closestBlock(active)
        : null;
      if (el) {
        this._pendingSync.add(el);
        this._syncBlock(el, true);
      }
    }, 80);
  }

  _closestBlock(node) {
    if (!node) return null;
    const el = node.nodeType === 3 ? node.parentElement : node;
    return el && el.closest ? el.closest('.md-block') : null;
  }

  /**
   * 取 Range 某一端所属的块。全选/整块选区时 Range 端点常常是编辑容器本身，
   * 而不是块内文本节点；此时按 childNodes 偏移找到边界处第一个/最后一个块。
   */
  _blockFromRangeEdge(node, offset, atEnd) {
    const direct = this._closestBlock(node);
    if (direct && this.container.contains(direct)) return direct;
    if (!node || node !== this.container) return null;
    const kids = Array.prototype.slice.call(node.childNodes);
    let i = atEnd ? Math.min(offset - 1, kids.length - 1) : Math.max(offset, 0);
    const step = atEnd ? -1 : 1;
    while (i >= 0 && i < kids.length) {
      const block = this._closestBlock(kids[i]);
      if (block && this.container.contains(block)) return block;
      i += step;
    }
    return null;
  }

  /**
   * 光标是否位于块的"可见末尾"。
   * 光标后若只剩空白/空 <br>，也视为末尾——因为用户在正文末尾打字时，
   * 光标停在 </p> 前，而 DOM 末尾可能还有渲染残留的空白文本节点。
   */
  _isCaretAtEnd(el, range) {
    // 1) 标准边界比较（完全相等）
    const end = range.cloneRange();
    end.selectNodeContents(el);
    end.collapse(false);
    if (range.compareBoundaryPoints(Range.END_TO_END, end) === 0) return true;
    // 2) 光标之后的内容是否只有空白 / 空 <br>
    const post = range.cloneRange();
    post.selectNodeContents(el);
    try { post.setStart(range.endContainer, range.endOffset); } catch (e) { return false; }
    const frag = post.cloneContents();
    const probe = document.createElement('div');
    probe.appendChild(frag);
    // 移除所有 br 后若没有可见文本，且没有不可编辑原子节点，视为末尾
    probe.querySelectorAll('br').forEach((n) => n.remove());
    if (probe.querySelector('mjx-container, img, pre, table')) return false;
    return (probe.textContent || '').replace(/\s/g, '') === '';
  }

  /**
   * Typora 式的“边输入边识别”：直接从块内原始文本判断块语法。
   * 注意不能用 turndown 的反解结果——它会把行首 #/-/> 转义（\##），导致识别失败。
   * 仅在明确匹配块语法时返回类型，否则返回 null（避免把标题里继续输入当成降级）。
   */
  _detectBlockSyntax(text) {
    const t = this._normalizeSyntax(text).replace(/\n$/, '');
    if (/^#{1,6}\s/.test(t)) return 'heading_open';
    // Typora：输入 ``` 先进入「待确认」浅色态，回车后才真正转成代码块
    if (/^```/.test(t)) return 'fence_pending';
    // 同理，行首输入 $$ 后回车进入 LaTeX 公式块编辑态
    if (/^\$\$\s*$/.test(t)) return 'math_pending';
    if (/^>\s?/.test(t)) return 'blockquote_open';
    if (/^\d+\.\s/.test(t)) return 'ordered_list_open';
    if (/^[-*+]\s/.test(t)) return 'bullet_list_open';
    return null;
  }

  /**
   * 中文输入法会在中文状态输入全角标点：＃ ＞ － ＊ ＋ 　（空格）与全角数字。
   * 用户敲 "## " 时很可能得到 "＃＃　"，必须先归一化为半角才能识别块语法。
   * 仅用于语法检测/转换，不改变最终保存的原始输入。
   */
  _normalizeSyntax(text) {
    return (text || '')
      .replace(/[\uFF03]/g, '#')   // ＃ -> #
      .replace(/[\uFF1E]/g, '>')   // ＞ -> >
      .replace(/[\uFF0D\u2014]/g, '-') // －/— -> -
      .replace(/[\uFF0A]/g, '*')   // ＊ -> *
      .replace(/[\uFF0B]/g, '+')   // ＋ -> +
      .replace(/[\u3000]/g, ' ')   // 全角空格 -> 半角
      .replace(/[\uFF10-\uFF19]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)); // 全角数字
  }

  /** 检测已完整输入的 inline 标记（成对才触发，避免打断输入中间态） */
  _hasCompleteInline(text) {
    return /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|~~[^~]+~~|\[[^\]]+\]\([^)]*\)|\$[^$\n]+\$)/.test(text || '');
  }

  /**
   * Typora 式「就地块转换」：输入 `## ` 等块语法时，直接把当前块 DOM 换成目标块，
   * 而不经过 markdown-it 重新解析整篇源码（markdown-it 无法把空 `## ` 解析成标题）。
   * 转换后后续输入在该块内进行，turndown 反解时自然保留标题/列表前缀。
   */
  _transformBlock(b, el, newType, rawText) {
    // 归一化全角语法标记：＃＃　 -> ## （中文输入法输入 # 时常得到全角）
    rawText = this._normalizeSyntax(rawText);
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    let html;
    let level = 0;
    let headingText = '';
    if (newType === 'heading_open') {
      const m = /^(#{1,6})\s+([\s\S]*)$/.exec(rawText);
      level = m ? m[1].length : 1;
      headingText = m ? m[2] : '';
      // 刚由 ### + 空格触发：块标记 data-heading-syntax，聚焦时显示浅灰 ###；
      // 失焦后由 focusout 清除，切回 Typora 的 hN 徽标。
      html = '<h' + level + ' data-marker="' + '#'.repeat(level) + ' " data-badge="h' + level + '">'
        + (headingText ? esc(headingText) : '<br>') + '</h' + level + '>';
    } else if (newType === 'fence_pending' || newType === 'math_pending') {
      // ``` / $$ 待确认态：浅色显示原始输入，回车才进入代码块 / 公式编辑态
      html = '<p>' + esc(rawText) + '</p>';
    } else if (newType === 'blockquote_open') {
      const text = rawText.replace(/^>\s?/, '');
      html = '<blockquote><p>' + (text ? esc(text) : '<br>') + '</p></blockquote>';
    } else if (newType === 'bullet_list_open' || newType === 'ordered_list_open') {
      const ordered = newType === 'ordered_list_open';
      const text = rawText.replace(/^(?:\d+\.|[-*+])\s+/, '');
      const tag = ordered ? 'ol' : 'ul';
      html = '<' + tag + '><li>' + (text ? esc(text) : '<br>') + '</li></' + tag + '>';
    } else if (newType === 'fence') {
      html = '<pre class="md-fences" data-lang=""><code class="hljs"><br></code></pre>';
    }
    if (!html) return false;

    b.type = newType;
    b.level = level;
    b.headingText = headingText;
    b.src = rawText;
    el.innerHTML = html;
    el.dataset.type = newType;
    if (newType === 'heading_open') el.dataset.headingSyntax = '1';
    if (newType === 'fence') {
      const code = el.querySelector('pre > code');
      const pre = el.querySelector('pre');
      if (code) {
        code.setAttribute('contenteditable', 'true');
        code.setAttribute('spellcheck', 'false');
      }
      if (pre) this._decorateFence(b, el, pre);
      this._attachCodeLangLabel(b, el);
    }
    if (newType === 'fence_pending') {
      el.dataset.pendingFence = '1';
      b.lang = '';
    }
    if (newType === 'math_pending') el.dataset.pendingMath = '1';
    // 保护标记：innerHTML 改写与 focus 会触发额外 input 事件，短时间内忽略同步
    this._justTransformed = el;
    setTimeout(() => { if (this._justTransformed === el) this._justTransformed = null; }, 0);
    el.focus();
    // 标题/列表光标落在正文开头（标记由伪元素显示，不占文本）；
    // 待确认态的 ``` / $$ 是真实文本，光标须落在末尾
    const caretOffset = (newType === 'fence_pending' || newType === 'math_pending') ? rawText.length : headingText.length;
    this._setCaret({ index: b.index, offset: caretOffset });
    this._recomputeSource();
    this._rebuildOutline();
    return true;
  }

  /** Typora：标题正文开头按 Backspace，仅剥掉行首 # 语法并降级为段落，正文不动 */
  _demoteHeadingAtStart(el) {
    const idx = Number(el.dataset.index);
    const b = this.blocks[idx];
    if (!b || b.type !== 'heading_open') return false;
    const m = /^#{1,6}[ \t]+/.exec(b.src || '');
    if (!m) return false;
    b.src = b.src.slice(m[0].length);
    this._recomputeSource();
    this.renderAll();
    this._setCaret({ index: idx, offset: 0 });
    return true;
  }

  /** 按块类型结构化反解为 Markdown（不依赖 turndown 对空块的不可靠处理） */
  _structuredSource(b, el) {
    if (b.type === 'math_pending') return (el.textContent || '').replace(/\n/g, '').trim();
    const body = el.textContent.replace(/\n/g, '').trim();
    // 待确认的 fence：把当前输入原样作为源码（``` 或 ```lang），等回车转成代码块
    if (b.type === 'fence_pending') return body;
    // 标题内容被删空：返回空源，让 _syncBlock 判定为段落并重渲染，
    // 这样 # 标记（data-marker 伪元素）随块类型一起消失（Typora 行为）。
    if (b.type === 'heading_open') return body ? '#'.repeat(b.level || 1) + ' ' + body : '';
    if (b.type === 'bullet_list_open' || b.type === 'ordered_list_open') {
      // 只取当前列表的直接子 <li>，不能 querySelectorAll('li')（会连嵌套子列表的 li 一起取，
      // 使父项文本变成「父项子项」）。嵌套列表用缩进递归还原。
      const list = el.querySelector('ul,ol') || el;
      return serializeListDOM(list, '') || null;
    }
    if (b.type === 'blockquote_open') {
      const lines = body.split('\n');
      return lines.map((l) => '> ' + l).join('\n');
    }
    if (b.type === 'table_open') return this._tableSource(el);
    return null;
  }

  /** 把可编辑表格 DOM 反解为标准 Markdown 表格（GFM） */
  _tableSource(el) {
    const table = el.querySelector('table');
    if (!table) return '';
    const rows = [].slice.call(table.querySelectorAll('tr'));
    if (!rows.length) return '';
    const cellText = (c) => (c.textContent || '').replace(/\n/g, ' ').trim();
    const headCells = [].slice.call(rows[0].querySelectorAll('th,td'));
    const alignOf = (c) => {
      const s = c.getAttribute('style') || '';
      if (/center/.test(s)) return ':---:';
      if (/right/.test(s)) return '---:';
      return '---';
    };
    const line = (cells) => '| ' + cells.map(cellText).join(' | ') + ' |';
    const out = [line(headCells), '| ' + headCells.map(alignOf).join(' | ') + ' |'];
    rows.slice(1).forEach((tr) => {
      const cells = [].slice.call(tr.querySelectorAll('td,th'));
      // 补齐到表头列数，保证列宽一致
      while (cells.length < headCells.length) cells.push({ textContent: '' });
      out.push(line(cells.slice(0, headCells.length)));
    });
    // 列宽不是标准 Markdown 语法：用紧邻表格的注释保存，往返不丢失
    const widths = headCells.map((c) => {
      const m = String(c.getAttribute('style') || '').match(/width\s*:\s*(\d+)px/);
      return m ? m[1] : '0';
    });
    const prefix = widths.some((w) => w !== '0')
      ? '<!-- jiandu-table-widths: ' + widths.join(',') + ' -->\n' : '';
    return prefix + out.join('\n');
  }

  /** 表格中粘贴 CSV / TSV：按当前单元格为左上角填充，自动补行补列 */
  _pasteTableCSV(block, text) {
    const cell = this._cellFromSelection();
    if (!cell || !block.contains(cell)) return false;
    const lines = String(text).replace(/\r\n/g, '\n').split('\n');
    if (!lines.length || (lines[0].indexOf('\t') < 0 && lines[0].indexOf(',') < 0)) return false;
    const delim = lines[0].indexOf('\t') >= 0 ? '\t' : ',';
    const data = parseCSV(text, delim);
    if (!data.length || (data.length === 1 && data[0].length <= 1)) return false;
    const table = block.querySelector('table');
    if (!table) return false;
    const rows = [].slice.call(table.rows);
    const startRow = rows.indexOf(cell.parentNode);
    const startCol = [].slice.call(cell.parentNode.cells).indexOf(cell);
    if (startRow < 0 || startCol < 0) return false;

    const ensureRow = (r) => {
      while (r >= rows.length) {
        const nr = this._newTableRow(rows[0].cells.length, 'td');
        table.tBodies[0] ? table.tBodies[0].appendChild(nr) : table.appendChild(nr);
        rows.push(nr);
      }
      return rows[r];
    };
    const ensureCol = (c) => {
      rows.forEach((r) => {
        while (r.cells.length <= c) r.appendChild(document.createElement(r.parentElement.tagName === 'THEAD' ? 'th' : 'td'));
      });
    };
    let last = null;
    data.forEach((values, ri) => {
      const tr = ensureRow(startRow + ri);
      values.forEach((v, ci) => {
        ensureCol(startCol + ci);
        const c = tr.cells[startCol + ci];
        c.textContent = v;
        last = c;
      });
    });
    this._syncBlock(block, false);
    if (last) this._focusCell(last);
    return true;
  }

  /** 表格单元格移动：dir=+1 下一个，-1 上一个；越过末尾则新增一行 */
  _tableMoveCell(blockEl, cell, dir) {
    const cells = [].slice.call(blockEl.querySelectorAll('td,th'));
    const idx = cells.indexOf(cell);
    const next = idx + dir;
    if (next >= 0 && next < cells.length) {
      this._focusCell(cells[next]);
      return;
    }
    if (dir > 0) {
      const b = this.blocks[Number(blockEl.dataset.index)];
      this._tableAppendRow(blockEl);
      this._syncBlock(blockEl, false);
      const all = [].slice.call(blockEl.querySelectorAll('td,th'));
      const lastRowCells = [].slice.call(blockEl.querySelectorAll('tbody tr:last-child td'));
      this._focusCell(lastRowCells[0] || all[all.length - 1]);
    }
  }

  /** 表格内回车：最后一行跳到表外新建普通段落；其余行在当前行后插入新行 */
  _tableEnter(blockEl, cell) {
    const tr = cell.closest('tr');
    if (!tr) return;
    const tbody = tr.closest('tbody');
    const table = cell.closest('table');
    // Typora：在表格最后一行按回车，跳到表格外新增一个普通段落行，
    // 而不是在表格里再加一行。这样连续录入后可以自然接着写正文。
    const isLastRow = tbody
      ? (tr.parentElement === tbody && tr === tbody.rows[tbody.rows.length - 1])
      : (table && tr === table.rows[table.rows.length - 1]);
    if (isLastRow) {
      const idx = Number(blockEl.dataset.index);
      this._syncBlock(blockEl, false); // 先把当前单元格编辑同步进源码，再插段落
      this._insertEmptyBlockAfter(idx);
      return;
    }
    const newRow = document.createElement('tr');
    const colCount = tr.querySelectorAll('td,th').length;
    for (let i = 0; i < colCount; i++) {
      const td = document.createElement('td');
      td.innerHTML = '<br>';
      newRow.appendChild(td);
    }
    if (tbody) tbody.insertBefore(newRow, tr.nextSibling);
    else tr.parentNode.appendChild(newRow);
    this._syncBlock(blockEl, false);
    this._focusCell(newRow.querySelector('td'));
  }

  /** 表格末尾 Tab 时新增一行 */
  _tableAppendRow(blockEl) {
    const tbody = blockEl.querySelector('tbody');
    const table = blockEl.querySelector('table');
    if (!tbody || !table) return;
    const last = tbody.querySelector('tr:last-child');
    const colCount = last ? last.querySelectorAll('td').length : (table.querySelector('thead tr th') || { parentNode: { children: [] } }).parentNode.children.length;
    const row = document.createElement('tr');
    for (let i = 0; i < colCount; i++) {
      const td = document.createElement('td');
      td.innerHTML = '<br>';
      row.appendChild(td);
    }
    tbody.appendChild(row);
  }

  _focusCell(cell) {
    if (!cell) return;
    // 单元格自身不可聚焦，聚焦所在块（contenteditable 宿主）再把光标放入单元格
    const host = cell.closest('.md-block');
    if (host && host.getAttribute('contenteditable') === 'true') host.focus();
    const r = document.createRange();
    r.selectNodeContents(cell);
    r.collapse(true);
    const sel = window.getSelection();
    if (sel) { sel.removeAllRanges(); sel.addRange(r); }
  }

  /** 当前光标所在的表格单元格（keydown 用） */
  _cellFromSelection() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const n = sel.anchorNode;
    const el = n && (n.nodeType === 3 ? n.parentElement : n);
    return el && el.closest ? el.closest('td,th') : null;
  }

  /**
   * 表格上下文：段落→表格子菜单与右键菜单用它判断「是否选中表格」、
   * 当前行列位置，以及删除行/列等项目的可用性。
   */
  getTableContext() {
    const cell = this._cellFromSelection();
    if (!cell) return null;
    const block = cell.closest('.md-block');
    const table = cell.closest('table');
    if (!block || !table || !this.container.contains(block)) return null;
    const row = cell.closest('tr');
    const rows = [].slice.call(table.rows);
    const rowIndex = rows.indexOf(row);
    const colIndex = [].slice.call(row.cells).indexOf(cell);
    const headRow = row.parentElement && row.parentElement.tagName === 'THEAD';
    const tbody = table.tBodies[0];
    return {
      block, table, cell, row, rows, tbody, rowIndex, colIndex, headRow,
      colCount: rows.length ? rows[0].cells.length : 0,
      bodyRows: tbody ? tbody.rows.length : 0
    };
  }

  /**
   * 块内容同步入口。readOnly=true 只重解「DOM 改过但尚未写回 b.src」的块：
   * 未改过的块保留解析时从原文切出的 b.src（含反引号/加粗等精确写法），
   * 否则每次切源码都会用 turndown 重写整篇文档并丢失原始 Markdown 写法。
   */
  _syncBlock(el, debounce, options) {
    const readOnly = !!(options && options.readOnly);
    if (readOnly && !this._pendingSync.has(el)) return;
    try { return this._syncBlockImpl(el, debounce, readOnly); }
    finally { if (readOnly) this._pendingSync.delete(el); }
  }

  _syncBlockImpl(el, debounce, readOnly) {
    if (this._justTransformed === el && !readOnly) return; // 刚做就地转换，忽略紧随的同步事件
    // LaTeX 源码编辑态的 textarea 用的是 value 而非 textContent，
    // 任何同步（保存快照、切源码）都不能把它当成空块反解掉。
    if (el.dataset.mathEdit === '1') return;
    const b = this.blocks[Number(el.dataset.index)];
    if (!b || b.frozen) return;
    // 数学块渲染态（SVG）无法忠实反解；既忽略 input 事件，也忽略 getContent 触发的同步，
    // 否则会把 \int 反复转义成 \\int。其源码只在 _beginMathEdit 提交时更新。
    if (el.dataset.math === '1' && el.dataset.mathEdit !== '1') return;
    // 图片浮层编辑期间，DOM 中的 <img> 仍是旧图，不能按 DOM 反解覆盖源码；
    // 源码由浮层输入框通过 _updateImageSource() 维护。
    if (el.dataset.imageEditing === '1') return;
    // <br> 的 textContent 是 \n，去掉它即可（不能 trim 空格：空格是 ## / - / > 的触发符）
    const rawText = el.textContent.replace(/\n/g, '');
    let src;
    let rerender = false;

    if (b.type === 'frontmatter') {
      // YAML Front Matter：把 <pre> 内容原样包回 --- 分隔符，不经过 turndown
      const pre = el.querySelector('pre.md-yaml') || el;
      const body = pre.textContent.replace(/\n$/, '');
      b.src = body.indexOf('---') === 0 ? body : '---\n' + body + '\n---';
      this._recomputeSource();
      if (debounce) {
        clearTimeout(this._syncTimer);
        this._syncTimer = setTimeout(() => this.hooks.onSourceChange && this.hooks.onSourceChange(this.source), 120);
      }
      return;
    }

    if (b.type === 'typora_footnote_def') {
      // 脚注定义块：直接从 DOM 拼回 [^label]: 内容，不经 turndown（避免自定义规则递归）
      const def = el.querySelector('.md-footnote-def') || el;
      const label = def.getAttribute('data-footnote') || ((b.src.match(/\[\^([^\]]+)\]/) || [])[1] || '');
      const num = def.querySelector('.md-footnote-num');
      let body = '';
      if (num) {
        let sib = num.nextSibling;
        while (sib) {
          body += sib.nodeType === 3 ? sib.textContent : (sib.textContent || '');
          sib = sib.nextSibling;
        }
      } else body = def.textContent;
      b.src = '[^' + label + ']: ' + String(body).trim();
      this._recomputeSource();
      if (debounce) {
        clearTimeout(this._syncTimer);
        this._syncTimer = setTimeout(() => this.hooks.onSourceChange && this.hooks.onSourceChange(this.source), 120);
      }
      return;
    }

    if (b.type === 'fence') {
      const code = el.querySelector('pre > code') || el;
      // 用 _domText 而非 textContent：编辑期浏览器可能把换行变成 <div>/<br>，
      // textContent 读不到这些换行，导致代码块被反解成一行（点公式块重渲染后丢行）
      src = '```' + (b.lang || '') + '\n' + this._domText(code).replace(/\n$/, '') + '\n```';
    } else if (b.type === 'table_open') {
      // 表格：整体结构化反解，不做块语法检测（避免单元格里的 # 等被误判为标题）
      src = this._tableSource(el);
      b.src = src;
      this._recomputeSource();
      if (debounce) {
        clearTimeout(this._syncTimer);
        this._syncTimer = setTimeout(() => {
          this._rebuildOutline();
          this.hooks.onSourceChange && this.hooks.onSourceChange(this.source);
        }, 120);
      } else this._rebuildOutline();
      return;
    } else {
      const rawType = readOnly ? null : this._detectBlockSyntax(rawText);
      if (rawType && rawType !== b.type) {
        // 用户键入了 ## / - / > / ``` 等块语法：就地把当前块 DOM 变成目标类型
        if (this._transformBlock(b, el, rawType, rawText)) return;
        src = rawText;
        rerender = true;
      } else {
        // 结构化块（标题/列表/引用）按类型拼接源码，避免 turndown 对空块反解失真
        const structured = this._structuredSource(b, el);
        if (structured !== null) {
          src = structured;
        } else {
        // MathJax 产物按出现顺序还原为 LaTeX，再交给 turndown（保留已有 inline 格式）
        let html = el.innerHTML;
        if (b.mathSources && b.mathSources.length) {
          const clone = el.cloneNode(true);
          const containers = clone.querySelectorAll('mjx-container');
          if (containers.length) {
            const sources = b.mathSources.slice();
            containers.forEach((c) => {
              const tex = sources.shift() || '';
              c.parentNode.replaceChild(document.createTextNode(tex), c);
            });
            html = clone.innerHTML;
          }
        }
        src = td.turndown(html).trim();
        // turndown 会转义行首标记（\##、\-、\>）：修复后再判类型
        src = src.replace(/^\\([>#+\-])/m, '$1');
        // Typora 内容目录标记 [TOC]：turndown 会当成普通方括号文本转义，还原它
        src = src.replace(/\\\[TOC\\\]/g, '[TOC]');
        // LaTeX 定界符 \[ \] \( \) 经 turndown 会被多转义一层反斜杠，还原为单反斜杠
        src = src.replace(/\\\\([()\[\]])/g, '\\$1');
        // inline 标记刚输入完整且块内尚无渲染元素：用原始文本即时渲染
        const hasRenderedInline = el.querySelector('strong, em, code, a, del, mjx-container, img');
        if (!readOnly && !hasRenderedInline && this._hasCompleteInline(rawText) && rawText !== b.src) {
          src = rawText;
          rerender = true;
        }
        }
      }
    }
    // turndown 会把同一段落内的软换行压成空格；若语义完全一致，保留原来的换行，
    // 典型场景是用户给出的两行连续图片引用。
    if (b.src && /\n/.test(b.src) && !/\n/.test(src)
        && b.src.replace(/\s+/g, ' ').trim() === src.replace(/\s+/g, ' ').trim()) {
      src = b.src;
    }
    // 只读反解时，turndown 对 ul/ol 会在前后补空行；块边界已经用 \n\n 拼接，
    // 这里不去掉就会在切源码时凭空多出空行。正常输入路径保留原行为。
    if (readOnly) src = src.replace(/^\n+|\n+$/g, '');
    b.src = src;
    this._recomputeSource();

    if (!readOnly) {
      const newType = this._detectType(src);
      // 待确认的 fence：源码以 ``` 开头会被 _detectType 判为 fence，但此时不能整体
      // 重渲染，否则会破坏「浅色待确认、回车才进入代码块」的状态。
      const keepPending = b.type === 'fence_pending' || b.type === 'math_pending';
      if (!keepPending && (rerender || (newType && newType !== b.type))) {
        // 块语义或 inline 渲染结果变了：整体重渲染并恢复光标
        const caret = this._getCaret();
        const prevType = b.type;
        this.renderAll();
        if (caret) this._setCaret(caret);
        // 输入 ### + 空格触发标题：进入浅灰 ### 语法态，失焦后由 focusout 切回 hN 徽标
        if (newType === 'heading_open' && prevType !== 'heading_open') {
          const created = this.blocks[b.index];
          if (created && created.el) created.el.dataset.headingSyntax = '1';
        }
        return;
      }
      b.headingText = b.type === 'heading_open' ? src.replace(/^#{1,6}\s+/, '') : '';

      if (debounce) {
        clearTimeout(this._syncTimer);
        this._syncTimer = setTimeout(() => {
          this._rebuildOutline();
          this.hooks.onSourceChange && this.hooks.onSourceChange(this.source);
        }, 120);
      } else {
        this._rebuildOutline();
      }
    }
  }

  _detectType(src) {
    const t = this._normalizeSyntax(src);
    if (/^#{1,6}\s+/.test(t)) return 'heading_open';
    if (/^```/.test(t)) return 'fence';
    if (/^>\s?/.test(t)) return 'blockquote_open';
    if (/^\d+\.\s+/.test(t)) return 'ordered_list_open';
    if (/^[-*+]\s+/.test(t)) return 'bullet_list_open';
    return 'paragraph_open';
  }

  _recomputeSource() {
    this.source = this._joinSource();
  }

  /**
   * Typora：``` 待确认态回车后，真正进入代码块编辑框。
   * 从当前输入解析语言（``` 或 ```js），就地换成 <pre><code>，光标落入 code。
   */
  _commitFence(index) {
    const b = this.blocks[index];
    const el = b && b.el;
    if (!b || !el) return;
    const raw = this._normalizeSyntax(el.textContent.replace(/\n/g, '')).trim();
    const lang = raw.replace(/^```/, '').trim();
    b.type = 'fence';
    b.lang = lang;
    b.src = '```' + lang + '\n\n```';
    delete el.dataset.pendingFence;
    el.dataset.type = 'fence';
    const info = parseFenceLang(lang);
    const hl = resolveHljsLang(info.name);
    const codeClass = 'hljs' + (hl && hl !== 'plaintext' ? ' language-' + hl : '');
    el.innerHTML = '<pre class="md-fences' + (info.options.numberLines ? ' md-fences-with-lineno' : '')
      + '" data-lang="' + lang.replace(/"/g, '&quot;') + '"><code class="' + codeClass + '"><br></code></pre>';
    const code = el.querySelector('pre > code');
    const pre = el.querySelector('pre');
    if (pre) this._decorateFence(b, el, pre);
    if (code) {
      code.setAttribute('contenteditable', 'true');
      code.setAttribute('spellcheck', 'false');
      code.focus();
      const r = document.createRange();
      r.selectNodeContents(code);
      r.collapse(true);
      const sel = window.getSelection();
      if (sel) { sel.removeAllRanges(); sel.addRange(r); }
    }
    this._attachCodeLangLabel(b, el);
    this._justTransformed = el;
    setTimeout(() => { if (this._justTransformed === el) this._justTransformed = null; }, 0);
    this._recomputeSource();
    this._rebuildOutline();
  }

  /**
   * 插入表格（对应 Typora「段落 → 表格」）。
   * @param {number} cols 列数（默认 3）
   * @param {number} rows 总行数，含表头（默认 4）
   */
  insertTable(cols, rows) {
    cols = Math.max(1, Math.min(20, parseInt(cols, 10) || 3));
    rows = Math.max(1, Math.min(50, parseInt(rows, 10) || 4));
    const cell = (t) => '| ' + t.join(' | ') + ' |';
    const head = cell(Array.from({ length: cols }, () => ' '));
    const sep = cell(Array.from({ length: cols }, () => '---'));
    const body = Array.from({ length: rows - 1 }, () => cell(Array.from({ length: cols }, () => ' ')));
    const md = [head, sep].concat(body).join('\n');

    // 在当前光标所在块之后插入；无焦点则插到末尾
    let index = this.blocks.length - 1;
    const active = document.activeElement;
    const curEl = active && this.container.contains(active) ? this._closestBlock(active) : null;
    if (curEl) index = Number(curEl.dataset.index);

    const block = {
      index: index + 1, type: 'table_open', level: 0, headingText: '', lang: '',
      src: md, html: '', frozen: false, mathSources: [], isMathBlock: false
    };
    block.html = this._renderTableHTML(md);

    // 当前块是空段落时直接替换它（避免空文档插入表格留下前导空行）
    const cur = this.blocks[index];
    const replaceEmpty = cur && cur.type === 'paragraph_open' && !cur.src.trim();
    const insertAt = replaceEmpty ? index : index + 1;
    block.index = insertAt;
    if (replaceEmpty) this.blocks.splice(index, 1, block);
    else this.blocks.splice(index + 1, 0, block);
    this.blocks.forEach((b, i) => {
      b.index = i;
      if (b.el) b.el.dataset.index = String(i);
    });
    const el = this._makeEl(block);
    block.el = el;
    if (replaceEmpty && cur.el && cur.el.parentNode) {
      cur.el.parentNode.replaceChild(el, cur.el);
    } else {
      const anchor = this.blocks[insertAt - 1] && this.blocks[insertAt - 1].el;
      if (anchor && anchor.nextSibling) this.container.insertBefore(el, anchor.nextSibling);
      else this.container.appendChild(el);
    }
    this._recomputeSource();
    this._rebuildOutline();
    this._focusCell(el.querySelector('td,th'));
    el.scrollIntoView({ block: 'nearest' });
    return block;
  }

  // ---------- 段落菜单（Typora「段落」一级/二级子菜单） ----------

  /** 当前光标所在的块元素与数据；无焦点时取最后一个块 */
  _activeBlock() {
    let el = null;
    const active = document.activeElement;
    if (active && this.container.contains(active)) el = this._closestBlock(active);
    if (!el) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount) el = this._closestBlock(sel.anchorNode);
    }
    if (!el && this._lastCaret) {
      el = this.container.querySelector('.md-block[data-index="' + this._lastCaret.index + '"]') || null;
    }
    if (!el) {
      const all = this.container.querySelectorAll('.md-block');
      el = all[all.length - 1] || null;
    }
    return el ? { el, b: this.blocks[Number(el.dataset.index)] } : { el: null, b: null };
  }

  /** 取一个块内的纯文本（代码块取 code 内容，其余取 textContent，去掉 <br> 换行） */
  _blockText(el) {
    if (!el) return '';
    const code = el.querySelector('pre > code');
    if (code) return code.textContent.replace(/\n$/, '');
    return (el.textContent || '').replace(/\n/g, '');
  }

  /**
   * 把当前块替换/转换成一段新的 Markdown 源码（单块），并整体重渲染、把光标放进该块。
   * @param {string} src 新块的 Markdown 源码
   * @param {object} opts { mode:'replace'|'after'|'before', caret:'start'|'end'|'none' }
   */
  _setBlockSource(src, opts) {
    opts = opts || {};
    let mode = opts.mode || 'replace';
    const { el, b } = this._activeBlock();
    let index;
    const isInsert = mode === 'after' || mode === 'before';

    if (!isInsert && el && b) {
      index = b.index;
      b.src = src;
      b.frozen = false;
      b.mathSources = [];
      b.isMathBlock = /^\s*(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\])\s*$/.test(src);
      delete b.el;
    } else {
      const anchorIdx = el && b ? b.index : this.blocks.length - 1;
      index = mode === 'before' ? anchorIdx : anchorIdx + 1;
      const nb = {
        index, type: 'paragraph_open', level: 0, headingText: '', lang: '',
        src, html: '', frozen: false, mathSources: [], isMathBlock: false
      };
      nb.isMathBlock = /^\s*(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\])\s*$/.test(src);
      this.blocks.splice(index, 0, nb);
    }

    // 关键：renderAll 依据 this.source 重新解析，必须先把 blocks 的 src 汇总回 source
    this._recomputeSource();
    this.renderAll();
    if (opts.caret !== 'none') {
      const target = this.container.querySelector('.md-block[data-index="' + index + '"]');
      if (target) this._focusContentEdge(target, opts.caret === 'end');
    }
    return index;
  }

  _closestEditable(el) {
    if (!el) return null;
    const code = el.querySelector('pre > code[contenteditable="true"]');
    if (code) return code;
    const ta = el.querySelector('textarea');
    if (ta) return ta;
    return el.getAttribute('contenteditable') === 'true' ? el : null;
  }

  /**
   * Typora「段落」菜单统一命令。
   * @param {string} action 见 MENU 段落项 action
   * @param {*} arg 附加参数（标题级别等）
   */
  paragraphCommand(action, arg) {
    const { el, b } = this._activeBlock();
    const text = this._blockText(el).trim();
    const strip = (s) => s.replace(/^(?:#{1,6}\s+|>\s?|\d+\.\s+|[-*+]\s+|- \[[ xX]\]\s+)/, '').trim();

    // 标题 1~6 / 正文段落
    if (/^heading[1-6]$/.test(action)) {
      const level = parseInt(action.slice(7), 10);
      this._setBlockSource('#'.repeat(level) + ' ' + (text ? strip(text) : ''), { caret: 'end' });
      return true;
    }
    if (action === 'paragraph') {
      this._setBlockSource(strip(text), { caret: 'end' });
      return true;
    }
    // 提升/降低标题级别（正文视为 0 级，最低到正文，最高到 6 级）
    if (action === 'headingInc' || action === 'headingDec') {
      let level = b && b.type === 'heading_open' ? (b.level || 1) : 0;
      level = action === 'headingInc' ? Math.min(6, level + 1) : Math.max(0, level - 1);
      const body = strip(text);
      this._setBlockSource(level ? '#'.repeat(level) + ' ' + body : body, { caret: 'end' });
      return true;
    }
    // 引用 / 有序列表 / 无序列表 / 任务列表
    if (action === 'quote') {
      this._setBlockSource((text ? strip(text).split('\n').map((l) => '> ' + l).join('\n') : '> '), { caret: 'end' });
      return true;
    }
    if (action === 'orderedList') {
      const body = strip(text);
      this._setBlockSource(body ? '1. ' + body : '1. ', { caret: 'end' });
      return true;
    }
    if (action === 'bulletList') {
      const body = strip(text);
      this._setBlockSource(body ? '- ' + body : '- ', { caret: 'end' });
      return true;
    }
    if (action === 'taskList') {
      const body = strip(text);
      this._setBlockSource(body ? '- [ ] ' + body : '- [ ] ', { caret: 'end' });
      return true;
    }
    // 代码块 / 公式块：在当前块后插入独立块（空段落则替换）
    if (action === 'codeBlock') {
      this._setBlockSource('```\n\n```', { mode: 'after', caret: 'end' });
      return true;
    }
    if (action === 'mathBlock') {
      // markdown-it 会把空的 $$\n\n$$ 拆成两个段落；给一个占位公式使其成为独立数学块
      this._setBlockSource('$$\nE = mc^2\n$$', { mode: 'after', caret: 'end' });
      return true;
    }
    // 水平线 / 内容目录 / YAML Front Matter：插入独立块
    if (action === 'hr') {
      this._setBlockSource('***', { mode: 'after', caret: 'none' });
      return true;
    }
    if (action === 'toc') {
      this._setBlockSource('[TOC]', { mode: 'after', caret: 'none' });
      return true;
    }
    if (action === 'yaml') {
      // Typora：YAML Front Matter 始终插到文档最顶部（若已存在则不重复插入）
      if (/^---[ \t]*\r?\n/.test(this.source)) return true;
      this.source = '---\ntitle: \n---\n\n' + this.source;
      this.renderAll();
      return true;
    }
    // 任务状态：标记当前任务项完成/未完成/切换
    if (action === 'taskToggle' || action === 'taskDone' || action === 'taskUndone') {
      return this._taskStatus(action);
    }
    // 列表缩进 / 减少缩进
    if (action === 'indent' || action === 'outdent') {
      return this._listIndent(action === 'indent' ? 1 : -1);
    }
    // 在上方 / 下方插入段落：直接建 DOM 空块（空段落无法用 markdown 源表达，不能走 renderAll）
    if (action === 'insertParaBefore' || action === 'insertParaAfter') {
      const idx = b ? b.index : Math.max(0, this.blocks.length - 1);
      this._insertEmptyBlockAt(action === 'insertParaBefore' ? idx : idx + 1);
      return true;
    }
    return false;
  }

  /** 光标所在列表项的复选框（Typora 里点击复选框本身也能切换） */
  _activeTaskInput(el) {
    if (!el) return null;
    const sel = window.getSelection();
    let li = null;
    if (sel && sel.rangeCount) {
      const n = sel.anchorNode;
      const node = n && (n.nodeType === 3 ? n.parentElement : n);
      li = node && node.closest ? node.closest('li') : null;
      if (li && !el.contains(li)) li = null;
    }
    if (!li) li = el.querySelector('li') || null;
    if (!li) return null;
    return [].slice.call(li.children).find((n) => n.nodeName === 'INPUT' && n.type === 'checkbox') || null;
  }

  /** 切换任务列表项状态；action: taskToggle / taskDone / taskUndone */
  _taskStatus(action) {
    const { el, b } = this._activeBlock();
    const input = this._activeTaskInput(el);
    if (input) {
      const cur = !!input.checked;
      const done = action === 'taskDone' ? true : action === 'taskUndone' ? false : !cur;
      if (cur !== done) {
        input.checked = done;
        if (b) this._syncBlock(el, false);
      }
      return true;
    }
    if (!b) return false;
    let src = b.src;
    // 没有 DOM 复选框时兼容源码形式（turndown 会把 [ ] 写成 \[ \]）
    const re = /^(\s*[-*+]\s+\\?\[)([ xX])(\\?\])/;
    if (!re.test(src)) return false;
    src = src.replace(re, (m, a, cur, c) => {
      const done = action === 'taskDone' ? true : action === 'taskUndone' ? false : cur !== 'x' && cur !== 'X';
      return a + (done ? 'x' : ' ') + c;
    });
    b.src = src;
    this._recomputeSource();
    this.renderAll();
    return true;
  }

  /**
   * Typora「列表缩进」：把光标所在的列表项相对前一项降级（Indent）/升级（Outdent）一级。
   * 通过 DOM 移动 <li> 实现真正的嵌套，再把结果反解回 Markdown。
   */
  _listIndent(dir) {
    const { el, b } = this._activeBlock();
    if (!el || !b || !/^\s*(?:[-*+]\s|\d+\.\s)/.test(b.src)) return false;
    const list = el.querySelector('ul,ol');
    if (!list) return false;
    // 定位光标所在 li（无光标则取最后一个顶层 li）
    const sel = window.getSelection();
    let cur = null;
    if (sel && sel.rangeCount) {
      const n = sel.anchorNode;
      const node = n && (n.nodeType === 3 ? n.parentElement : n);
      cur = node && node.closest ? node.closest('li') : null;
    }
    const topLis = () => [].slice.call(list.children).filter((n) => n.tagName === 'LI');
    if (!cur || cur.parentElement !== list) cur = topLis()[topLis().length - 1];
    if (!cur) return false;

    if (dir > 0) {
      // Indent：把当前 li 变成前一个同级 li 的子列表最后一项
      const prev = cur.previousElementSibling;
      if (!prev || prev.tagName !== 'LI') return false;
      let sub = [].slice.call(prev.children).find((n) => n.tagName === 'UL' || n.tagName === 'OL');
      if (!sub) {
        sub = document.createElement(list.tagName.toLowerCase());
        prev.appendChild(sub);
      }
      // 若当前 li 已带子列表，一并搬过去
      sub.appendChild(cur);
    } else {
      // Outdent：把当前 li 从父 li 的子列表中提出，插到父 li 之后
      // 若无光标落在嵌套 li 上，退而取列表里第一个有嵌套父级的 li
      if (cur.parentElement === list) {
        const nested = [].slice.call(list.querySelectorAll('li')).find((li) => li.parentElement !== list);
        if (nested) cur = nested;
      }
      const parentList = cur.parentElement;
      if (!parentList || parentList === list || (parentList.tagName !== 'UL' && parentList.tagName !== 'OL')) return false;
      const parentLi = parentList.parentElement;
      if (!parentLi) return false;
      parentLi.parentNode.insertBefore(cur, parentLi.nextSibling);
      if (!parentList.children.length) parentList.parentNode.removeChild(parentList);
    }
    // 反解整个列表块回 Markdown 源码（递归序列化嵌套，保留任务标记）
    b.src = serializeListDOM(list, '');
    this._recomputeSource();
    this.renderAll();
    return true;
  }

  /**
   * Typora 列表回车上下文：光标所在的 <li> 及其同级列表。
   * 嵌套列表也按同样规则处理：续项始终落在光标所在的那一层。
   */
  _listEditContext(el, range) {
    if (!el || !/^(bullet_list_open|ordered_list_open)$/.test(el.dataset.type || '')) return null;
    const node = range && range.startContainer;
    if (!node) return null;
    const raw = node.nodeType === 3 ? node.parentElement : node;
    if (!raw || !raw.closest) return null;
    // 列表里嵌套的代码/公式/表格等原子块不按列表回车处理
    if (raw.closest('pre, mjx-container, table, textarea, .image-inline-edit')) return null;
    const li = raw.closest('li');
    if (!li || !el.contains(li)) return null;
    const list = li.parentElement;
    if (!list || !/^(UL|OL)$/.test(list.tagName)) return null;
    const topList = el.querySelector('ul,ol');
    if (!topList) return null;
    const ownCheckbox = [].slice.call(li.children).find((n) => n.matches && n.matches('input.task-checkbox'));
    const empty = collectListItemText(li, []).join('').replace(/[\s\u200b]/g, '') === '';
    return { el, li, list, topList, task: !!ownCheckbox, empty, range };
  }

  /** 列表项「自身文本」的末尾节点（忽略嵌套列表与占位 br） */
  _listItemEndPoint(li) {
    const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        let p = n.parentElement;
        while (p && p !== li) {
          if (/^(UL|OL)$/.test(p.tagName)) return NodeFilter.FILTER_REJECT;
          p = p.parentElement;
        }
        return /^[\s\u200b]*$/.test(n.textContent) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    });
    let cur, last = null;
    while ((cur = walker.nextNode())) last = cur;
    if (last) return { node: last, offset: last.textContent.length };
    const br = [].slice.call(li.querySelectorAll('br')).find((n) => {
      let p = n.parentElement;
      while (p && p !== li) {
        if (/^(UL|OL)$/.test(p.tagName)) return false;
        p = p.parentElement;
      }
      return true;
    });
    if (br) return { node: br.parentElement, offset: [].slice.call(br.parentElement.childNodes).indexOf(br) };
    return { node: li, offset: 0 };
  }

  /** 光标是否在该列表项自身文本的末尾 */
  _isCaretAtListItemEnd(li, range) {
    const end = this._listItemEndPoint(li);
    const er = document.createRange();
    try { er.setStart(end.node, end.offset); er.collapse(true); }
    catch (e) { return true; }
    return range.compareBoundaryPoints(Range.START_TO_END, er) >= 0;
  }

  /** 光标落到指定列表项正文末尾（任务列表落在 .task-content 内） */
  _focusListItem(li, atEnd) {
    const block = li.closest('.md-block');
    if (!block) return;
    const inner = li.querySelector(':scope > .task-content') || li;
    this._focusContentEdge(block, !!atEnd, inner);
  }

  /**
   * Typora 列表回车（证据：frame.js 的 splitAt / upStream）：
   * - 非空项：同层新增一项；任务列表的新项未勾选；光标在中间则把后半段切到新项。
   * - 空项：按 upStream 逐级退出——嵌套项先提升一级，顶层项退出为普通段落。
   */
  _listEnter(ctx) {
    const { el, li, list, topList, task, empty, range } = ctx;
    const b = this.blocks[Number(el.dataset.index)];
    if (!b) return false;

    if (empty) {
      if (list !== topList) {
        // 嵌套空项：提升一级（Typora upStream 的 list_item 分支）
        const parentLi = list.parentElement;
        const grand = parentLi && parentLi.parentElement;
        if (grand && /^(UL|OL)$/.test(grand.tagName)) {
          grand.insertBefore(li, parentLi.nextSibling);
          if (!list.children.length && list.parentNode) list.parentNode.removeChild(list);
          b.src = serializeListDOM(topList, '');
          this._recomputeSource();
          this._focusListItem(li, true);
          return true;
        }
      }
      // 顶层空项：退出列表，在其后插入普通段落
      li.parentNode.removeChild(li);
      if (!topList.children.length) {
        // 列表被清空：当前块就地退回空段落，避免留下一个空列表
        el.innerHTML = '<p><br></p>';
        b.type = 'paragraph_open';
        b.src = '';
        b.level = 0;
        b.headingText = '';
        b.mathSources = [];
        b.isMathBlock = false;
        delete el.dataset.type;
        el.dataset.type = 'paragraph_open';
        this._recomputeSource();
        this._rebuildOutline();
        this._focusBlockEdge(b.index, false);
      } else {
        b.src = serializeListDOM(topList, '');
        this._recomputeSource();
        this._insertEmptyBlockAfter(b.index);
      }
      return true;
    }

    // 非空项：同层新增一项
    const newLi = document.createElement('li');
    let frag = null;
    if (!this._isCaretAtListItemEnd(li, range)) {
      const tail = range.cloneRange();
      try {
        tail.setStart(range.endContainer, range.endOffset);
        const end = this._listItemEndPoint(li);
        tail.setEnd(end.node, end.offset);
        frag = tail.extractContents();
      } catch (e) { frag = null; }
    }
    if (task) {
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'task-checkbox';
      cb.setAttribute('contenteditable', 'false');
      const span = document.createElement('span');
      span.className = 'task-content';
      if (frag) span.appendChild(frag);
      if (!span.textContent && !span.querySelector('br')) span.appendChild(document.createElement('br'));
      newLi.appendChild(cb);
      newLi.appendChild(span);
    } else {
      if (frag) newLi.appendChild(frag);
      if (!newLi.textContent && !newLi.querySelector('br')) newLi.appendChild(document.createElement('br'));
    }
    li.parentNode.insertBefore(newLi, li.nextSibling);
    b.src = serializeListDOM(topList, '');
    this._recomputeSource();
    this._rebuildOutline();
    this._focusListItem(newLi, true);
    return true;
  }

  /** 新建一行空白单元格，tag 为 td 或 th */
  _newTableRow(cols, tag) {
    const tr = document.createElement('tr');
    for (let i = 0; i < cols; i++) {
      const c = document.createElement(tag || 'td');
      c.innerHTML = '<br>';
      tr.appendChild(c);
    }
    return tr;
  }

  /**
   * 表格操作，action 与 Typora #table-menu 的 data-key 对应：
   * insert_row_before / insert_row_after / insert_col_before / insert_col_after /
   * move_row_up / move_row_down / move_col_left / move_col_right /
   * delete_table_row / delete_table_col / delete_table / copy_table / reformat_table
   */
  tableCommand(action) {
    const ctx = this.getTableContext();
    if (!ctx) return false;
    const { block, table, row, rows, tbody, rowIndex, colIndex, headRow, colCount } = ctx;

    if (action === 'copy_table') {
      clipboard.writeText(this._tableSource(block));
      return true;
    }
    if (action.indexOf('align_') === 0) {
      const align = action.slice(6); // left / center / right
      if (['left', 'center', 'right'].indexOf(align) < 0) return false;
      rows.forEach((r) => {
        const c = r.cells[colIndex];
        if (!c) return;
        const s = String(c.getAttribute('style') || '').replace(/text-align\s*:[^;]+;?/g, '').trim();
        c.setAttribute('style', (s ? s + '; ' : '') + 'text-align: ' + align);
      });
      this._syncBlock(block, false);
      this._focusCell(rows[Math.min(rowIndex, rows.length - 1)].cells[colIndex]);
      return true;
    }
    if (action === 'delete_table') {
      const index = Number(block.dataset.index);
      this._insertEmptyBlockAfter(index);
      this.blocks.splice(index, 1);
      this.blocks.forEach((b, i) => { b.index = i; if (b.el) b.el.dataset.index = String(i); });
      if (block.parentNode) block.parentNode.removeChild(block);
      this._recomputeSource();
      this._setCaret({ index, offset: 0 });
      this._rebuildOutline();
      return true;
    }
    if (action === 'reformat_table') {
      // Typora reformatTable：清掉用户自定义的列宽/对齐样式，表格回到等宽排版
      // 先剥离列宽注释前缀（它不是表格源码，传给 _renderTableHTML 会产生多余 html_block）
      const tableSrc = this._tableSource(block).replace(/^<!--\s*jiandu-table-widths:[^\n]*-->\s*\n?/, '');
      const html = this._renderTableHTML(tableSrc);
      block.innerHTML = html;
      this._syncBlock(block, false);
      this._focusCell(block.querySelector('td,th'));
      return true;
    }

    let focusCell = null;
    let changed = true;
    const focusAt = (tr) => tr && tr.cells[Math.min(colIndex, tr.cells.length - 1)];

    switch (action) {
      case 'insert_row_before':
      case 'insert_row_after': {
        const before = action === 'insert_row_before';
        const newRow = this._newTableRow(colCount, 'td');
        if (headRow || !tbody) {
          if (tbody) tbody.insertBefore(newRow, tbody.firstChild);
          else table.appendChild(newRow);
        } else {
          row.parentNode.insertBefore(newRow, before ? row : row.nextSibling);
        }
        focusCell = focusAt(newRow);
        break;
      }
      case 'insert_col_before':
      case 'insert_col_after': {
        const at = action === 'insert_col_before' ? colIndex : colIndex + 1;
        rows.forEach((r, i) => {
          const isHead = r.parentElement && r.parentElement.tagName === 'THEAD';
          const c = document.createElement(isHead ? 'th' : 'td');
          c.innerHTML = '<br>';
          r.insertBefore(c, r.cells[at] || null);
        });
        focusCell = rows[Math.min(rowIndex, rows.length - 1)].cells[at];
        break;
      }
      case 'delete_table_row': {
        const target = headRow ? (tbody && tbody.rows[0]) : row;
        if (!target) { changed = false; break; }
        const next = target.nextElementSibling || target.previousElementSibling;
        target.parentNode.removeChild(target);
        focusCell = focusAt(next);
        break;
      }
      case 'delete_table_col': {
        if (colCount <= 1) { changed = false; break; }
        rows.forEach((r) => { const c = r.cells[colIndex]; if (c) r.parentNode && c.parentNode.removeChild(c); });
        const remain = Math.max(1, colCount - 1);
        focusCell = rows[Math.min(rowIndex, rows.length - 1)].cells[Math.min(colIndex, remain - 1)];
        break;
      }
      case 'move_row_up':
      case 'move_row_down': {
        const up = action === 'move_row_up';
        const siblings = headRow ? (table.tHead ? table.tHead.rows : []) : (tbody ? tbody.rows : []);
        const local = [].slice.call(siblings).indexOf(row);
        const to = local + (up ? -1 : 1);
        if (local < 0 || to < 0 || to >= siblings.length) { changed = false; break; }
        row.parentNode.insertBefore(row, up ? siblings[to] : siblings[to].nextSibling);
        focusCell = focusAt(row);
        break;
      }
      case 'move_col_left':
      case 'move_col_right': {
        const left = action === 'move_col_left';
        const at = colIndex + (left ? -1 : 1);
        if (at < 0 || at >= colCount) { changed = false; break; }
        rows.forEach((r) => {
          const a = r.cells[colIndex];
          const b = r.cells[at];
          if (a && b) r.insertBefore(left ? a : b, left ? b : a);
        });
        focusCell = rows[Math.min(rowIndex, rows.length - 1)].cells[at];
        break;
      }
      default:
        changed = false;
    }

    if (!changed) return false;
    this._syncBlock(block, false);
    if (focusCell) this._focusCell(focusCell);
    return true;
  }

  /** 用渲染引擎把表格 Markdown 转成 HTML */
  _renderTableHTML(mdSrc) {
    const tokens = md.parse(mdSrc, {});
    if (tokens.some((t) => t.type === 'table_open')) {
      return md.renderer.render(tokens, md.options, {});
    }
    // 兜底：简易表格渲染
    const lines = mdSrc.split('\n');
    const cellsOf = (l) => l.split('|').slice(1, -1).map((c) => c.trim());
    const head = cellsOf(lines[0]);
    const th = head.map((c) => '<th>' + (c || '<br>') + '</th>').join('');
    const body = lines.slice(2).map((l) => '<tr>' + cellsOf(l).map((c) => '<td>' + (c || '<br>') + '</td>').join('') + '</tr>').join('');
    return '<table><thead><tr>' + th + '</tr></thead><tbody>' + body + '</tbody></table>';
  }

  _insertEmptyBlockAfter(index) {
    this._insertEmptyBlockAt(index + 1);
  }

  /** 在 blocks[index] 位置插入空段落块（index 范围 0..blocks.length） */
  _insertEmptyBlockAt(index) {
    const empty = {
      index, type: 'paragraph_open', level: 0, headingText: '',
      lang: '', src: '', html: '<p><br></p>', frozen: false
    };
    this.blocks.splice(index, 0, empty);
    this.blocks.forEach((b, i) => {
      b.index = i;
      if (b.el) b.el.dataset.index = String(i);
    });
    const el = this._makeEl(empty);
    empty.el = el;
    const prev = this.blocks[index - 1] && this.blocks[index - 1].el;
    const next = this.blocks[index + 1] && this.blocks[index + 1].el;
    if (prev && prev.nextSibling) this.container.insertBefore(el, prev.nextSibling);
    else if (next) this.container.insertBefore(el, next);
    else this.container.appendChild(el);
    this._recomputeSource();
    this._setCaret({ index, offset: 0 });
    this._rebuildOutline();
  }

  // ---------- 光标 ----------

  /**
   * 计算某个 DOM 节点/偏移在该块可见文本中的字符偏移。
   * 用于跨块删除时确定「选区前 / 选区后」各保留多少文字。
   */
  _textOffsetInBlock(block, container, offset, atEnd) {
    // 全选时端点是编辑容器本身：起点保留 0 个字符，终点保留整块后面的字符（无）。
    if (container === this.container) {
      return atEnd ? block.textContent.replace(/\n/g, '').length : 0;
    }
    try {
      const pre = document.createRange();
      pre.selectNodeContents(block);
      pre.setEnd(container, offset);
      // <br> 的 toString 是换行符，需剔除；这里只取可见字符数
      return pre.toString().replace(/\n/g, '').length;
    } catch (e) {
      return 0;
    }
  }

  /**
   * 跨块选区删除：把 startBlock 选区之前的文字与 endBlock 选区之后的文字合并，
   * 删除其间的所有块。整体改源码后 renderAll，避免浏览器原生跨块删除的块残留与同步卡死。
   */
  _deleteBlockRange(startBlock, endBlock, range) {
    const si = Number(startBlock.dataset.index);
    const ei = Number(endBlock.dataset.index);
    if (!(si >= 0 && ei >= si && ei < this.blocks.length)) return;
    const headText = startBlock.textContent.replace(/\n/g, '');
    const tailText = endBlock.textContent.replace(/\n/g, '');
    const headKeep = this._textOffsetInBlock(startBlock, range.startContainer, range.startOffset, false);
    const tailKeepFrom = this._textOffsetInBlock(endBlock, range.endContainer, range.endOffset, true);
    this._deleteBlockRangeByOffset(si, ei, headText.slice(0, headKeep), tailText.slice(tailKeepFrom));
  }

  /**
   * 跨块删除的源码层实现：保留首块的前 headChars 字、尾块的 tailChars 之后的字，
   * 删除中间所有块。与 DOM Range 解耦，便于在自动化环境直接验证。
   */
  _deleteBlockRangeByOffset(si, ei, headText, tailText) {
    if (!(si >= 0 && ei > si && ei < this.blocks.length)) return false;
    const headPart = String(headText || '');
    const tailPart = String(tailText || '');
    const prefixOf = (b, text) => {
      if (!text) return '';
      if (b.type === 'heading_open') return '#'.repeat(b.level || 1) + ' ';
      if (b.type === 'bullet_list_open') return '- ';
      if (b.type === 'ordered_list_open') return '1. ';
      if (b.type === 'blockquote_open') return '> ';
      return '';
    };
    const startPrefix = prefixOf(this.blocks[si], headPart);
    let merged = startPrefix + headPart + tailPart;
    if (!merged.trim()) merged = '';

    // 保留原有块间分隔；整段删空时不留一个空块，避免多出两行空行。
    const parts = this.blocks.map((b) => ({ src: b.src, sep: b.sep }));
    if (merged) parts.splice(si, ei - si + 1, { src: merged, sep: this.blocks[ei].sep || '\n\n' });
    else parts.splice(si, ei - si + 1);
    const joined = parts.map((b, i) => b.src + (i < parts.length - 1 ? (b.sep || '\n\n') : '')).join('');
    this.source = this.trailingNewline && joined && !/\n$/.test(joined) ? joined + '\n' : joined;
    this.renderAll();
    const caretIdx = Math.min(si, this.blocks.length - 1);
    this._setCaret({ index: Math.max(0, caretIdx), offset: (startPrefix + headPart).length });
    return true;
  }

  _getCaret() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    const block = this._closestBlock(range.startContainer);
    if (!block || !this.container.contains(block)) return null;
    // 用文本节点累加偏移，忽略 <br> 等空节点（它们的 toString 是换行，会算错 offset）
    const pre = range.cloneRange();
    pre.selectNodeContents(block);
    pre.setEnd(range.startContainer, range.startOffset);
    const walker = document.createTreeWalker(pre.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let cur;
    while ((cur = walker.nextNode())) {
      // 只统计位于 pre 范围内的文本节点
      const r = document.createRange();
      r.selectNodeContents(cur);
      if (pre.compareBoundaryPoints(Range.START_TO_START, r) <= 0 &&
          pre.compareBoundaryPoints(Range.END_TO_END, r) >= 0) {
        offset += cur.textContent.length;
      }
    }
    const result = { index: Number(block.dataset.index), offset };
    this._lastCaret = result;
    return result;
  }

  _setCaret(caret) {
    const block = this.container.querySelector('.md-block[data-index="' + caret.index + '"]');
    if (!block) return;
    this._lastCaret = { index: caret.index, offset: caret.offset };
    if (block.getAttribute('contenteditable') === 'true' && document.activeElement !== block) {
      block.focus();
    }
    let node;
    try { node = block.firstChild; } catch (e) { return; }
    if (!node) return;
    const sel = window.getSelection();
    if (!sel) return;
    const r = document.createRange();
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let cur, acc = 0;
    while ((cur = walker.nextNode())) {
      const len = cur.textContent.length;
      if (acc + len >= caret.offset) {
        r.setStart(cur, Math.min(Math.max(caret.offset - acc, 0), len));
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        return;
      }
      acc += len;
    }
    // 空块（只有 <br>，没有文本节点）时不能 collapse 到 block 末尾（<br> 之后）：
    // 中文输入法在这种位置做组合选字会把首字母留在组合范围外——输入 erji 选字
    // 后变成「e二级」（e 残留）。把光标放到 <br> 之前，浏览器才会把整段拼音
    // 作为一次组合正确替换（对照验证：<br> 后 → e二级；<br> 前 → 二级）。
    const br = block.querySelector('br');
    if (br) {
      r.setStartBefore(br);
      r.collapse(true);
    } else {
      r.selectNodeContents(block);
      r.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(r);
  }

  /**
   * 把光标放到可编辑内容区的开头/末尾。
   * Typora 的任务列表正文在 .task-content 里，不能直接落在 <li> 的 HTML 换行节点上，
   * 否则「新增任务列表后直接打字」会被插到复选框标记里。
   */
  _focusContentEdge(block, atEnd, innerOverride) {
    const inner = innerOverride
      || block.querySelector('.task-content')
      || block.querySelector('pre > code')
      || block.querySelector('textarea')
      || block;
    const focusTarget = block.querySelector('pre > code') || block.querySelector('textarea') || block;
    if (focusTarget && focusTarget !== document.activeElement) focusTarget.focus();
    const sel = window.getSelection();
    if (!sel) return;
    const walker = document.createTreeWalker(inner, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        let p = n.parentElement;
        while (p && p !== inner) {
          if (/^(UL|OL)$/.test(p.tagName)) return NodeFilter.FILTER_REJECT;
          p = p.parentElement;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let cur, first = null, last = null;
    while ((cur = walker.nextNode())) { if (!first) first = cur; last = cur; }
    const r = document.createRange();
    if (atEnd && last) { r.setStart(last, last.textContent.length); r.collapse(true); }
    else if (!atEnd && first) { r.setStart(first, 0); r.collapse(true); }
    else {
      const br = inner.querySelector('br') || block.querySelector('br');
      if (br) { r.setStartBefore(br); r.collapse(true); }
      else { r.selectNodeContents(inner); r.collapse(!atEnd); }
    }
    sel.removeAllRanges();
    sel.addRange(r);
  }

  /** 把光标放到指定块的开头或末尾；表格聚焦首/末单元格，代码块聚焦代码区 */
  _focusBlockEdge(index, atEnd) {
    const block = this.container.querySelector('.md-block[data-index="' + index + '"]');
    if (!block) return;
    if (block.querySelector('.task-content')) {
      this._focusContentEdge(block, atEnd);
      return;
    }
    if (block.dataset.table === '1') {
      const cells = [].slice.call(block.querySelectorAll('td,th'));
      if (cells.length) this._focusCell(atEnd ? cells[cells.length - 1] : cells[0]);
      return;
    }
    const code = block.querySelector('pre > code');
    if (code) {
      code.focus();
      const sel = window.getSelection();
      if (!sel) return;
      const r = document.createRange();
      r.selectNodeContents(code);
      r.collapse(!atEnd);
      sel.removeAllRanges();
      sel.addRange(r);
      return;
    }
    if (block.getAttribute('contenteditable') === 'true' && document.activeElement !== block) block.focus();
    const sel = window.getSelection();
    if (!sel) return;
    const r = document.createRange();
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let cur, first = null, last = null;
    while ((cur = walker.nextNode())) { if (!first) first = cur; last = cur; }
    const t = atEnd ? last : first;
    if (t) {
      r.setStart(t, atEnd ? t.textContent.length : 0);
      r.collapse(true);
    } else {
      const br = block.querySelector('br');
      if (br) { r.setStartBefore(br); r.collapse(true); }
      else { r.selectNodeContents(block); r.collapse(!atEnd); }
    }
    sel.removeAllRanges();
    sel.addRange(r);
  }

  /** 对外暴露光标快照：打开模态框前保存，确认后恢复（对应 Typora 的 lastCursor） */
  getCaret() { return this._getCaret(); }
  setCaret(caret) { if (caret) this._setCaret(caret); }
  isTableSelected() { return !!this.getTableContext(); }
  /** 当前光标所在块是否是任务列表项 / 列表项（供段落菜单启用态判断） */
  isTaskSelected() {
    const { el, b } = this._activeBlock();
    if (el && this._activeTaskInput(el)) return true;
    return !!(b && /^\s*[-*+]\s+\\?\[[ xX]\\?\]/.test(b.src));
  }
  isListSelected() {
    const { b } = this._activeBlock();
    return !!(b && /^\s*(?:[-*+]\s|\d+\.\s)/.test(b.src));
  }

  // ---------- 大纲目录 ----------

  _rebuildOutline() {
    if (!this.outlineEl) return;
    const headings = this.getHeadings();
    if (!headings.length) {
      this.outlineEl.innerHTML = '<div class="outline-empty">' + t('文档暂无标题<br>（输入 # 空格 创建一级标题）') + '</div>';
      return;
    }
    const frag = document.createDocumentFragment();
    headings.forEach((h) => {
      const div = document.createElement('div');
      div.className = 'outline-item outline-level-' + h.level;
      div.textContent = h.text || t('(无标题)');
      div.dataset.index = String(h.index);
      div.title = h.text;
      div.onclick = () => this.scrollToBlock(h.index);
      frag.appendChild(div);
    });
    this.outlineEl.innerHTML = '';
    this.outlineEl.appendChild(frag);
    // [TOC] 目录随标题变化实时刷新
    this._fillToc();
  }
}

module.exports = { Editor };
