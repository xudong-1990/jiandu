/**
 * render-engine.js — 学习用重建版渲染引擎
 *
 * 依据 REA 证据重建：
 *  - window.html L66-178: MathJax 4 配置（manual typeset, svg output, safeOptions）
 *  - frame.js: 代码块语言映射（gfm->markdown, mermaid/sequence->diagram）
 *  - frame.js: renderFences / renderTex / diagrams.startPreview / updateDiagram
 */
const MarkdownItModule = require('markdown-it');
const MarkdownIt = MarkdownItModule.default || MarkdownItModule;
const hljsModule = require('highlight.js');
const hljs = hljsModule.default || hljsModule;
const path = require('path');

// Typora 1.0.3《Code Fences Language Support》列出的语言/别名 -> highlight.js 语言。
// 只做行为等价重建：Typora 用 CodeMirror mode，这里用 highlight.js 对应 mode 渲染。
const LANG_ALIAS = {
  'gfm': 'markdown', 'github flavored markdown': 'markdown', 'md': 'markdown', 'mkd': 'markdown',
  'js': 'javascript', 'text/javascript': 'javascript', 'jsx': 'javascript', 'react': 'javascript',
  'ts': 'typescript', 'text/typescript': 'typescript', 'tsx': 'typescript',
  'sh': 'bash', 'shell': 'bash', 'zsh': 'bash', 'bash': 'bash', 'terminal': 'bash', 'console': 'bash',
  'py': 'python', 'python3': 'python',
  'c#': 'csharp', 'cs': 'csharp', 'f#': 'fsharp', 'fsharp': 'fsharp',
  'c++': 'cpp', 'c++src': 'cpp', 'cc': 'cpp', 'hpp': 'cpp', 'h++': 'cpp', 'h': 'cpp',
  'obj-c': 'objectivec', 'objc': 'objectivec', 'objective-c': 'objectivec', 'objective c': 'objectivec', 'objectivec': 'objectivec',
  'c': 'c', 'clike': 'c', 'csrc': 'c',
  'vb': 'vbnet', 'basic': 'vbnet', 'visual basic': 'vbnet', 'visualbasic': 'vbnet',
  'vbscript': 'vbscript', 'velocity': 'plaintext',
  'asp': 'xml', 'aspx': 'xml', 'asp.net': 'xml', 'jsp': 'java', 'erb': 'ruby',
  'ejs': 'javascript', 'embeddedjs': 'javascript', 'embedded javascript': 'javascript',
  'php+html': 'php', 'php+HTML': 'php', 'php3': 'php', 'php4': 'php', 'php5': 'php', 'php6': 'php',
  'html': 'xml', 'html4': 'xml', 'html5': 'xml', 'xhtml': 'xml', 'svg': 'xml', 'epub': 'xml', 'htmlmixed': 'xml',
  'xaml': 'xml', 'mjml': 'xml', 'xul': 'xml', 'enml': 'xml',
  'xml-dtd': 'xml', 'xml dtd': 'xml', 'xmldtd': 'xml', 'dtd': 'xml',
  'web-idl': 'xml', 'web idl': 'xml', 'webidl': 'xml',
  'json5': 'json', 'jsonld': 'json', 'json-ld': 'json',
  'lisp': 'lisp', 'commonlisp': 'lisp', 'common lisp': 'lisp',
  'coffee': 'coffeescript',
  'cython': 'python',
  'sqlite': 'sql', 'sql lite': 'sql', 'mssql': 'sql', 'mysql': 'sql', 'mariadb': 'sql',
  'cassandra': 'sql', 'cql': 'sql', 'plsql': 'sql', 'greenplum': 'sql', 'gpsql': 'sql', 'sparksql': 'sql', 'spark sql': 'sql',
  'postgres': 'sql', 'postgresql': 'sql', 'pgsql': 'sql',
  'tex': 'latex', 'stex': 'latex', 'math': 'latex',
  'tiddlywiki': 'plaintext', 'wiki': 'plaintext', 'tiki': 'plaintext', 'tiki wiki': 'plaintext', 'tikiwiki': 'plaintext', 'tiki-wiki': 'plaintext',
  'properties': 'ini',
  'asm': 'x86asm', 'assembly': 'x86asm', 'nasm': 'x86asm', 'gas': 'x86asm',
  'octave': 'matlab', 'matlab': 'matlab',
  'r': 'r', 'rlang': 'r', 'r-lang': 'r', 'rscript': 'r',
  'd': 'd', 'dlang': 'd', 'd-lang': 'd',
  'rst': 'plaintext', 'restructuredtext': 'plaintext',
  'jade': 'plaintext', 'pug': 'plaintext',
  'jinja': 'django', 'jinja2': 'django',
  'powershell': 'powershell', 'bat': 'powershell', 'cmd': 'powershell',
  'dockerfile': 'dockerfile',
  'nsis': 'nsis',
  'spreadsheet': 'plaintext', 'excel': 'plaintext',
  'pgp': 'plaintext', 'pgp-keys': 'plaintext', 'pgp-key': 'plaintext', 'pgp-signature': 'plaintext',
  'asciiarmor': 'plaintext', 'ascii-armor': 'plaintext', 'ascii armor': 'plaintext',
  'pseudocode': 'plaintext',
  'sas': 'sas', 'scala': 'scala', 'scheme': 'scheme', 'tcl': 'tcl', 'twig': 'twig', 'vhdl': 'vhdl',
  'verilog': 'verilog', 'systemverilog': 'verilog',
  'makefile': 'makefile', 'protobuf': 'protobuf', 'fortran': 'fortran',
  'cobol': 'plaintext', 'sparql': 'plaintext', 'crystal': 'crystal', 'asn.1': 'plaintext',
  'gherkin': 'gherkin', 'smalltalk': 'smalltalk', 'turtle': 'plaintext',
  'glsl': 'glsl', 'apl': 'plaintext', 'abap': 'plaintext',
  'q': 'q', 'qlang': 'q', 'q-lang': 'q',
  'v': 'plaintext', 'vlang': 'plaintext', 'v-lang': 'plaintext',
  'forth': 'plaintext', 'nim': 'nim', 'nimrod': 'nim', 'solidity': 'plaintext',
  'htaccess': 'apache', 'apache': 'apache',
  'nginx': 'nginx', 'groovy': 'groovy', 'gradle': 'gradle',
  'dart': 'dart', 'django': 'django', 'dylan': 'plaintext', 'handlebars': 'handlebars',
  'idl': 'plaintext', 'yacas': 'plaintext', 'mbox': 'plaintext',
  'julia': 'julia', 'haxe': 'haxe', 'hxml': 'plaintext',
  'elixir': 'elixir', 'elm': 'elm', 'erlang': 'erlang', 'http': 'http',
  'go': 'go', 'golang': 'go', 'go-lang': 'go',
  'kotlin': 'kotlin', 'swift': 'swift', 'swiftui': 'swift', 'java': 'java',
  'lua': 'lua', 'haskell': 'haskell', 'ocaml': 'ocaml',
  'perl': 'perl', 'perl5': 'perl', 'perl6': 'perl',
  'ruby': 'ruby', 'rust': 'rust',
  'yaml': 'yaml', 'yml': 'yaml',
  'cmake': 'cmake', 'cypher': 'plaintext', 'cypher-query': 'plaintext',
  'clojure': 'clojure', 'less': 'less', 'scss': 'scss', 'css': 'css',
  'squirrel': 'plaintext', 'ceylon': 'ceylon',
  'stylus': 'stylus', 'diff': 'diff',
  'mermaid': 'mermaid', 'sequence': 'mermaid', 'flow': 'mermaid', 'flowchart': 'mermaid'
};

const DIAGRAM_LANGS = ['mermaid', 'sequence', 'flow', 'flowchart'];

// 全局代码块默认（由偏好设置注入）：默认不开行号、开启换行。
let fenceDefaults = { numberLines: false, wrap: true };
function setFenceDefaults(next) {
  fenceDefaults = Object.assign({}, fenceDefaults, next || {});
  // 让已渲染的块按新设置重新着色（RenderEngine.refresh 会再调一次）。
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('fence-defaults-changed'));
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * 解析 fence 语言串：Typora 允许 ```js 与 ```{js .numberLines} 两种写法。
 * 返回 raw（标签上显示的原文）、name（用于高亮的第一种语言）、options。
 */
function parseFenceLang(lang) {
  const raw = String(lang || '').trim();
  let body = raw;
  const options = { numberLines: false, firstLineNumber: 1 };
  const brace = /^\{([\s\S]*)\}$/.exec(body);
  if (brace) body = brace[1].trim();
  const parts = body.split(/\s+/).filter(Boolean);
  const kept = [];
  let explicitLines = false;
  parts.forEach((p) => {
    if (/^\.?number(-?l)?ines$/i.test(p)) { options.numberLines = true; explicitLines = true; return; }
    if (/^no(-?number|-?l)?lines$/i.test(p)) { options.numberLines = false; explicitLines = true; return; }
    const m = /^startFrom=["']?(\d+)/i.exec(p);
    if (m) { options.firstLineNumber = parseInt(m[1], 10) || 1; return; }
    kept.push(p);
  });
  // 未显式指定时，套用偏好设置里的全局默认。
  if (!explicitLines) options.numberLines = !!fenceDefaults.numberLines;
  const name = (kept[0] || 'text').toLowerCase().replace(/^\.*lang(uage)?-/i, '').replace(/^[.{}]|[.{}]$/g, '');
  return { raw, name, options };
}

function resolveHljsLang(name) {
  const n = String(name || '').toLowerCase();
  if (LANG_ALIAS[n]) return LANG_ALIAS[n];
  // highlight.js 自带大量别名（js/ts/py/sh 等），先让它的别名表再做兜底
  return hljs.getLanguage(n) ? n : '';
}

function normalizeLang(lang) {
  return parseFenceLang(lang).name || 'text';
}

function isDiagram(lang) {
  return DIAGRAM_LANGS.indexOf(normalizeLang(lang)) > -1;
}

/** 单行高亮：行号模式下逐行着色，避免拆行破坏 hljs 跨行 span */
function highlightLine(line, hl) {
  if (hl && hl !== 'plaintext' && hljs.getLanguage(hl)) {
    try { return hljs.highlight(line, { language: hl, ignoreIllegals: true }).value; } catch (e) { /* fallthrough */ }
  }
  return esc(line);
}

/** 代码文本 -> highlight.js span 片段（不含 <code>），用于初始渲染与输入后重着色 */
function highlightCode(text, lang) {
  const info = parseFenceLang(lang);
  const src = String(text == null ? '' : text).replace(/\n$/, '');
  if (isDiagram(info.name)) return esc(src);
  const hl = resolveHljsLang(info.name);
  if (info.options.numberLines) {
    return src.split('\n').map((line) => '<span class="code-line">' + highlightLine(line, hl) + '</span>').join('\n');
  }
  return highlightLine(src, hl);
}

function renderFenceHTML(str, lang) {
  const info = parseFenceLang(lang);
  const lineno = info.options.numberLines ? ' md-fences-with-lineno' : '';
  const start = info.options.firstLineNumber > 1 ? ' data-start="' + info.options.firstLineNumber + '"' : '';
  const counter = info.options.numberLines
    ? ' style="counter-reset:code-line ' + (info.options.firstLineNumber - 1) + '"' : '';
  const attrs = ' class="md-fences' + lineno + '" data-lang="' + esc(info.raw) + '"' + start + counter;
  if (isDiagram(info.name)) {
    return '<pre' + attrs + '><code class="language-mermaid">' + esc(str) + '</code></pre>';
  }
  const hl = resolveHljsLang(info.name);
  const codeClass = hl && hljs.getLanguage(hl) ? 'hljs language-' + esc(hl) : 'hljs';
  return '<pre' + attrs + '><code class="' + codeClass + '">' + highlightCode(str, lang) + '</code></pre>';
}

const md = new MarkdownIt({
  html: true,
  linkify: true,
  typographer: true,
  highlight: renderFenceHTML
});

// CommonMark 规定：闭合 ** 左侧是标点、右侧不是空白/标点时不算闭合定界符。
// 中文常见「**对接系统：**PingCode」这类「加粗内容 + 全角标点 + 紧跟正文」，
// Typora / PingCode 会渲染为加粗，而默认 markdown-it 会把星号当字面文本显示。
// 这里仅对 * 强调放宽：左侧为中日韩/全角标点且右侧非空白时允许闭合。
function isCjkPunctCode(code) {
  return (code >= 0x3000 && code <= 0x303F) || // CJK 符号与标点：。、；：！？「」『』【】《》
         (code >= 0xFE10 && code <= 0xFE1F) || // 竖排标点
         (code >= 0xFE30 && code <= 0xFE4F) || // CJK 兼容形式
         (code >= 0xFF01 && code <= 0xFF60) || // 全角 ASCII 标点：，：；（）！？
         (code >= 0xFFE0 && code <= 0xFFE6) || // 全角符号
         code === 0x2018 || code === 0x2019 || code === 0x201C || code === 0x201D ||
         code === 0x2014 || code === 0x2026;   // 中文弯引号、破折号、省略号
}
const origScanDelims = md.inline.State.prototype.scanDelims;
md.inline.State.prototype.scanDelims = function (start, canSplitWord) {
  const res = origScanDelims.call(this, start, canSplitWord);
  if (!res.can_close && this.src.charCodeAt(start) === 0x2A /* * */) {
    const prev = start > 0 ? this.src.charCodeAt(start - 1) : 0;
    if (isCjkPunctCode(prev)) {
      const next = start + res.length < this.posMax
        ? this.src.charCodeAt(start + res.length)
        : 0x20;
      if (!/\s/.test(String.fromCharCode(next))) res.can_close = true;
    }
  }
  return res;
};

// markdown-it 默认只把 fence info 的第一个空格分隔片段传给 highlight()，
// `{.lang .numberLines}` 的选项会丢失。这里覆盖 fence 规则，把完整 info 传进去。
md.renderer.rules.fence = function (tokens, idx) {
  const token = tokens[idx];
  const info = token.info ? md.utils.unescapeAll(token.info).trim() : '';
  return renderFenceHTML(token.content, info);
};

// markdown-it 会把 Windows 路径里的 \ 规范化为 %5C，浏览器无法直接加载。
// 这里把图片的真实路径保存在 data-src（供源码往返），src 用 file:// URL 供显示。
function decodeImageSrc(src) {
  try { return decodeURIComponent(String(src || '')); } catch (e) { return String(src || ''); }
}

function imageDisplaySrc(src) {
  let decoded = decodeImageSrc(src);
  if (/^file:\/\//i.test(decoded)) return decoded;
  if (/^[a-zA-Z]:[\\/]/.test(decoded)) {
    return 'file:///' + decoded.replace(/\\/g, '/').replace(/ /g, '%20');
  }
  if (/^https?:\/\//i.test(decoded) || /^data:/i.test(decoded)) return decoded;
  const base = md.imageBaseDir;
  if (!base || !decoded || /^#/.test(decoded)) return decoded;
  const abs = path.resolve(base, decoded).replace(/\\/g, '/');
  return (/^[a-zA-Z]:\//.test(abs) ? 'file:///' : 'file://') + abs.replace(/ /g, '%20');
}

md.renderer.rules.image = function (tokens, idx, options, env, self) {
  const token = tokens[idx];
  // 只还原 markdown-it 为 Windows 反斜杠做的 %5C 编码；%20 等 URL 转义保留在源码里
  const original = String(token.attrGet('src') || '').replace(/%5C/gi, '\\');
  token.attrSet('data-src', original);
  token.attrSet('src', imageDisplaySrc(original));
  token.attrSet('alt', self.renderInlineAsText(token.children || [], options, env));
  return self.renderToken(tokens, idx, options);
};

// Typora 1.0.3 `CONST.SyntaxMap` 确认的轻量行内语法：
// highlight: ["==","=="]、superscript: ["^","^"]、subscript: ["~","~"]。
// markdown-it 默认没有这三项，这里按同样的定界符补上，保证菜单写入的源码可见地渲染。
const TYPORA_INLINE = [
  { mark: '==', open: 'typora_mark_open', close: 'typora_mark_close', tag: 'mark' },
  { mark: '^', open: 'typora_sup_open', close: 'typora_sup_close', tag: 'sup' },
  { mark: '~', open: 'typora_sub_open', close: 'typora_sub_close', tag: 'sub' }
];
// LaTeX 里的 ^ / _ 与 Typora 上标/下标定界符冲突（例如 \int_0^1 x^2），
// 必须先标出数学区间：落在区间内的 ^ / ~ 交给 MathJax，不再做行内语法转换。
const MATH_RANGE_RE = /\$\$[\s\S]+?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$\n]+\$/g;
const mathRangeCache = new Map();
function mathRanges(src) {
  const cached = mathRangeCache.get(src);
  if (cached) return cached;
  const out = [];
  MATH_RANGE_RE.lastIndex = 0;
  let m;
  while ((m = MATH_RANGE_RE.exec(src))) {
    let bs = 0;
    for (let i = m.index - 1; i >= 0 && src[i] === '\\'; i--) bs++;
    if (bs % 2 === 0) out.push([m.index, m.index + m[0].length]);
  }
  if (mathRangeCache.size > 200) mathRangeCache.clear();
  mathRangeCache.set(src, out);
  return out;
}
function positionInMath(src, pos) {
  return mathRanges(src).some(([start, end]) => pos >= start && pos < end);
}
md.inline.ruler.after('emphasis', 'typora_inline_scripts', (state, silent) => {
  const pos = state.pos;
  if (positionInMath(state.src, pos)) return false;
  for (const spec of TYPORA_INLINE) {
    if (!state.src.startsWith(spec.mark, pos)) continue;
    // ~~删除线~~ 由 markdown-it 自己处理，单 ~ 才是 Typora 下标
    if (spec.mark === '~' && state.src.startsWith('~~', pos)) continue;
    const end = state.src.indexOf(spec.mark, pos + spec.mark.length);
    if (end < 0) continue;
    const inner = state.src.slice(pos + spec.mark.length, end);
    // 上标/下标只吃一个不含空白的词；LaTeX 的 `^1 x^2` 不能跨空格匹配成 <sup>1 x</sup>
    if (!inner || /\s/.test(inner)) continue;
    if (!silent) {
      const o = state.push(spec.open, spec.tag, 1);
      o.markup = spec.mark;
      const text = state.push('text', '', 0);
      text.content = inner;
      const c = state.push(spec.close, spec.tag, -1);
      c.markup = spec.mark;
    }
    state.pos = end + spec.mark.length;
    return true;
  }
  return false;
});
TYPORA_INLINE.forEach((spec) => {
  md.renderer.rules[spec.open] = () => '<' + spec.tag + '>';
  md.renderer.rules[spec.close] = () => '</' + spec.tag + '>';
});

// Typora 用 \(...\) / \[...\] 作为 LaTeX 定界符（window.html displayMath/inlineMath）。
// markdown-it 默认把 \[ 当普通转义消费掉反斜杠，导致 MathJax 收不到定界符、公式不渲染。
// 在 escape 规则之前拦截这四个定界符，输出保留反斜杠的文本节点。
md.inline.ruler.before('escape', 'typora_tex_delim', (state, silent) => {
  if (state.src[state.pos] !== '\\') return false;
  const next = state.src[state.pos + 1];
  if (next !== '(' && next !== ')' && next !== '[' && next !== ']') return false;
  if (!silent) {
    const token = state.push('text', '', 0);
    token.content = '\\' + next;
  }
  state.pos += 2;
  return true;
});

// Typora 注释 `<!--...-->`：默认 html:true 会留下纯 comment 节点，
// turndown 反解时会被丢弃。这里渲染成带原始内容的 span，保证源码往返不丢。
md.inline.ruler.before('html_inline', 'typora_comment', (state, silent) => {
  if (!state.src.startsWith('<!--', state.pos)) return false;
  const end = state.src.indexOf('-->', state.pos + 4);
  if (end < 0) return false;
  const content = state.src.slice(state.pos + 4, end);
  if (!silent) {
    const token = state.push('typora_comment', 'span', 0);
    token.content = content;
  }
  state.pos = end + 3;
  return true;
});
// 放一个零宽字符，避免 turndown 把空 span 当成 blank 节点而跳过自定义规则
md.renderer.rules.typora_comment = (tokens, idx) =>
  '<span class="md-comment" data-md-comment="' + esc(tokens[idx].content) + '">&#8203;</span>';
// 独占一行的注释会被 markdown-it 识别为 html_block，而不是 inline；同样转成可往返的 span。
const defaultHTMLBlock = md.renderer.rules.html_block
  || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options, env));
md.renderer.rules.html_block = (tokens, idx, options, env, self) => {
  const content = String(tokens[idx].content || '').trim();
  const m = /^<!--([\s\S]*?)-->$/.exec(content);
  if (m) return '<p><span class="md-comment" data-md-comment="' + esc(m[1]) + '">&#8203;</span></p>';
  return defaultHTMLBlock(tokens, idx, options, env, self);
};

// Typora 脚注：[^label] 引用 + [^label]: 内容 定义。
// markdown-it 默认把 [^label]: 当引用式链接定义吞掉，这里在 block 的 reference
// 规则之前拦截，渲染成带 data-footnote 的块，保证可见渲染且 turndown 能原样反解。
md.block.ruler.before('reference', 'typora_footnote_def', (state, startLine, endLine, silent) => {
  const start = state.bMarks[startLine] + state.tShift[startLine];
  const line = state.src.slice(start, state.eMarks[startLine]);
  const m = /^\[\^([^\]]+)\]:[ \t]*(.*)$/.exec(line);
  if (!m) return false;
  if (silent) return true;
  const token = state.push('typora_footnote_def', 'div', 0);
  token.map = [startLine, startLine + 1];
  token.meta = { label: m[1], content: m[2] };
  state.line = startLine + 1;
  return true;
});
md.renderer.rules.typora_footnote_def = (tokens, idx) => {
  const meta = tokens[idx].meta || {};
  const label = esc(String(meta.label || ''));
  // 用 renderInlineAsText 之外的简单方式：内容原文转义，避免渲染器内递归调用 render 引发栈溢出。
  const inner = esc(String(meta.content || ''));
  return '<div class="md-footnote-def" data-footnote="' + label + '"><span class="md-footnote-num">[^' + label + ']</span> ' + inner + '</div>';
};

// 行内脚注引用 [^label] -> <sup class="md-footnote-ref" data-footnote="label">label</sup>
md.inline.ruler.before('link', 'typora_footnote_ref', (state, silent) => {
  const pos = state.pos;
  if (state.src[pos] !== '[' || state.src[pos + 1] !== '^') return false;
  const end = state.src.indexOf(']', pos + 2);
  if (end < 0) return false;
  const label = state.src.slice(pos + 2, end);
  if (!label || /[\n\[]/.test(label)) return false;
  // 定义占位里的 [^...] 文本不处理
  if (!silent) {
    const t = state.push('typora_footnote_ref', 'sup', 0);
    t.content = label;
  }
  state.pos = end + 1;
  return true;
});
md.renderer.rules.typora_footnote_ref = (tokens, idx) => {
  const label = String(tokens[idx].content || '');
  return '<sup class="md-footnote-ref" data-footnote="' + esc(label) + '">' + esc(label) + '</sup>';
};

// Typora 的任务列表是真正的复选框（可直接点击切换），而不是字面量 "[ ]" 文本。
// 这里只做等价的行为重建：把 GFM 的 "- [ ] foo" 渲染为
// <li><input type=checkbox><span class=task-content>foo</span></li>。
const TASK_RE = /^\[([ xX])\](?:[ \t]+|$)/;
md.core.ruler.after('inline', 'task_list_meta', (state) => {
  const tokens = state.tokens;
  tokens.forEach((token, i) => {
    if (token.type !== 'list_item_open') return;
    // list_item_open 后可能是 paragraph_open，inline 在其后；遇到同层 list_item_close 即停止
    let inlineIdx = -1;
    for (let j = i + 1; j < tokens.length && tokens[j].level > token.level; j++) {
      if (tokens[j].type === 'inline') { inlineIdx = j; break; }
      if (tokens[j].type === 'list_item_close') break;
    }
    if (inlineIdx < 0) return;
    const inline = tokens[inlineIdx];
    const m = TASK_RE.exec(inline.content);
    if (!m) return;
    token.meta = Object.assign({}, token.meta, { task: true, checked: m[1].toLowerCase() === 'x' });
    inline.content = inline.content.slice(m[0].length);
    if (inline.children && inline.children[0] && inline.children[0].type === 'text') {
      inline.children[0].content = inline.children[0].content.slice(m[0].length);
      if (!inline.children[0].content) inline.children.shift();
    }
    // 标记同一层级的闭合 token，便于渲染时补上 </span>
    for (let j = inlineIdx; j < tokens.length; j++) {
      if (tokens[j].type === 'list_item_close' && tokens[j].level === token.level) {
        tokens[j].meta = Object.assign({}, tokens[j].meta, { task: true });
        break;
      }
    }
  });
});
const renderListItemOpen = md.renderer.rules.list_item_open
  || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
const renderListItemClose = md.renderer.rules.list_item_close
  || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.list_item_open = function (tokens, idx, options, env, self) {
  let html = renderListItemOpen(tokens, idx, options, env, self);
  const token = tokens[idx];
  if (token.meta && token.meta.task) {
    html += '<input type="checkbox" class="task-checkbox" contenteditable="false"'
      + (token.meta.checked ? ' checked' : '') + '><span class="task-content">';
    env.__taskSpans = env.__taskSpans || [];
    env.__taskSpans.push({ open: true });
  }
  return html;
};
md.renderer.rules.list_item_close = function (tokens, idx, options, env, self) {
  let html = renderListItemClose(tokens, idx, options, env, self);
  if (tokens[idx].meta && tokens[idx].meta.task) {
    const stack = env.__taskSpans || [];
    if (stack.length && stack[stack.length - 1].open) html = '</span>' + html;
    stack.pop();
  }
  return html;
};
// 嵌套列表必须放在 .task-content 之外：否则缩进/反解会把子列表吞进父项文本。
['bullet_list', 'ordered_list'].forEach((name) => {
  const open = md.renderer.rules[name + '_open']
    || ((tokens, idx, opts, env, self) => self.renderToken(tokens, idx, opts));
  const close = md.renderer.rules[name + '_close']
    || ((tokens, idx, opts, env, self) => self.renderToken(tokens, idx, opts));
  md.renderer.rules[name + '_open'] = function (tokens, idx, options, env, self) {
    let html = open(tokens, idx, options, env, self);
    const stack = env.__taskSpans || [];
    if (stack.length && stack[stack.length - 1].open) {
      html = '</span>' + html;
      stack[stack.length - 1].open = false;
    }
    return html;
  };
  md.renderer.rules[name + '_close'] = function (tokens, idx, options, env, self) {
    let html = close(tokens, idx, options, env, self);
    const stack = env.__taskSpans || [];
    if (stack.length && !stack[stack.length - 1].open) {
      html += '<span class="task-content">';
      stack[stack.length - 1].open = true;
    }
    return html;
  };
});

class RenderEngine {
  constructor() {
    this.mathReady = false;
    this.mathQueue = [];
    this._initMathJax();
  }

  _initMathJax() {
    // 证据：window.html 中 window.MathJax 配置，startup.typeset=false 手动触发
    window.MathJax = {
      tex: {
        inlineMath: [['$', '$'], ['\\(', '\\)']],
        displayMath: [['$$', '$$'], ['\\[', '\\]']],
        processEscapes: true,
        maxBuffer: 10 * 1024,
        tags: (typeof window !== 'undefined' && window.__mathNumbering) ? 'all' : 'none'
      },
      svg: { scale: 1, minScale: 80 },
      options: {
        skipHtmlTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
        safeOptions: {
          allow: { URLs: 'safe', classes: 'all', cssIDs: 'all', styles: 'all' },
          safeProtocols: { http: true, https: true, file: true, javascript: false, data: false }
        }
      },
      startup: {
        typeset: false, // 手动 typeset，与证据一致
        ready() {
          window.MathJax.startup.defaultReady();
          window.MathJax.startup.document.addStyleSheet();
          window.dispatchEvent(new Event('mathjax-ready'));
        }
      }
    };
    window.addEventListener('mathjax-ready', () => {
      this.mathReady = true;
      if (window.__mathNumbering) this._applyMathNumbering();
      this.mathQueue.forEach((fn) => fn());
      this.mathQueue = [];
    });
    const script = document.createElement('script');
    const mathPath = path.join(__dirname, '..', '..', 'vendor', 'mathjax', 'tex-svg-full.js').replace(/\\/g, '/');
    script.src = (window.mdBrowser && window.mdBrowser.mathjaxUrl) || ('file:///' + mathPath);
    script.defer = true;
    document.head.appendChild(script);
  }

  /** 公式自动编号：MathJax tags 配置（all/none），就绪后立即重排版 */
  _applyMathNumbering() {
    if (!window.MathJax || !window.MathJax.startup || !window.MathJax.startup.document) return;
    try {
      window.MathJax.startup.document.reset();
      window.MathJax.startup.document.typeset();
    } catch (e) { /* 尚未就绪，忽略 */ }
  }

  /** 代码块文本 -> 带高亮 span 的 HTML 片段（供编辑时实时重着色） */
  highlightCode(text, lang) {
    return highlightCode(text, lang);
  }

  /** Markdown 源 -> HTML 字符串 */
  toHTML(src) {
    return md.render(src || '');
  }

  /**
   * 在容器上完成渲染后处理：Mermaid 图表 + MathJax 数学
   * 对应 frame.js 的 startPreview / updateDiagram / renderTex
   */
  async postRender(container) {
    // Mermaid 图表（证据：frame.js E.isDiagramType -> diagrams.updateDiagram）
    const diagrams = container.querySelectorAll('pre.diagram code.language-mermaid');
    for (const code of diagrams) {
      const pre = code.parentElement;
      if (pre.dataset.rendered === '1') continue;
      try {
        const mermaid = window.mermaid;
        if (mermaid) {
          const { svg } = await mermaid.render('mermaid-' + Math.random().toString(36).slice(2), code.textContent);
          pre.innerHTML = `<div class="md-diagram-panel">${svg}</div>`;
          pre.dataset.rendered = '1';
        }
      } catch (e) {
        pre.innerHTML = `<div class="md-diagram-panel error">Diagram error: ${e.message}</div>`;
      }
    }
    // MathJax（证据：window.html processHtmlClass 限定处理范围，manual typeset）
    const runTypeset = () => {
      if (window.MathJax && window.MathJax.typesetPromise) {
        window.MathJax.typesetPromise([container]).catch(() => {});
      }
    };
    if (this.mathReady) runTypeset();
    else this.mathQueue.push(runTypeset);
  }
}

// ---- 偏好设置注入的全局开关（模块层，避免实例初始化顺序问题） ----
if (typeof window !== 'undefined') {
  window.__setFenceDefaults = setFenceDefaults;
  window.__mathNumbering = false;
  window.__setMathNumbering = (on) => {
    window.__mathNumbering = !!on;
    if (window.MathJax && window.MathJax.tex) window.MathJax.tex.tags = on ? 'all' : 'none';
  };
}

module.exports = { RenderEngine, md, normalizeLang, isDiagram, parseFenceLang, resolveHljsLang, highlightCode, setFenceDefaults };
