/**
 * docx.js — 极简 DOCX 生成器（无第三方依赖）
 *
 * 把 Markdown 渲染后的 HTML 解析成轻量 DOM 树，再转成 Word 可识别的
 * 段落 / 标题 / 列表 / 代码块 / 表格 / 行内样式，打包成最小 OOXML .docx。
 * 与旧版正则实现不同：未知标签一律「只取文本、不输出标签字面量」，
 * 因此 <span>、<div>、<sup>、<input> 等不会再出现在 Word 正文里。
 */
'use strict';
// Node 与浏览器共用：Node 下使用 Buffer/zlib，浏览器下使用内置的最小字节数组实现。
let zlib = null, fs = null, path = null;
try {
  zlib = require('zlib');
  fs = require('fs');
  path = require('path');
} catch (_) { /* 浏览器环境 */ }

/** 浏览器下的 Buffer 最小实现：只覆盖本模块需要的读写方法 */
class MiniBuffer extends Uint8Array {
  static from(value, encoding) {
    if (value instanceof MiniBuffer) return value;
    if (typeof value === 'string') {
      const bytes = encoding === 'base64' ? base64ToBytes(value) : new TextEncoder().encode(value);
      return new MiniBuffer(bytes);
    }
    if (value instanceof Uint8Array || Array.isArray(value)) return new MiniBuffer(value);
    if (value && value.buffer instanceof ArrayBuffer) {
      return new MiniBuffer(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    }
    return new MiniBuffer(0);
  }
  static alloc(size) { return new MiniBuffer(size); }
  static isBuffer(v) { return v instanceof MiniBuffer || (typeof Buffer !== 'undefined' && Buffer.isBuffer(v)); }
  static concat(list) {
    const total = list.reduce((n, b) => n + b.length, 0);
    const out = new MiniBuffer(total);
    let off = 0;
    list.forEach((b) => { out.set(b, off); off += b.length; });
    return out;
  }
  copy(target, offset) { target.set(this, offset); return offset + this.length; }
  writeUInt16LE(v, o) { this[o] = v & 255; this[o + 1] = (v >>> 8) & 255; }
  writeUInt32LE(v, o) { this.writeUInt16LE(v & 0xffff, o); this.writeUInt16LE((v >>> 16) & 0xffff, o + 2); }
  writeUInt16BE(v, o) { this[o] = (v >>> 8) & 255; this[o + 1] = v & 255; }
  writeUInt32BE(v, o) { this.writeUInt16BE((v >>> 16) & 0xffff, o); this.writeUInt16BE(v & 0xffff, o + 2); }
  readUInt16LE(o) { return this[o] | (this[o + 1] << 8); }
  readUInt32LE(o) { return (this.readUInt16LE(o) | (this.readUInt16LE(o + 2) << 16)) >>> 0; }
  readUInt16BE(o) { return (this[o] << 8) | this[o + 1]; }
  readUInt32BE(o) { return ((this.readUInt16BE(o) << 16) | this.readUInt16BE(o + 2)) >>> 0; }
  toString(encoding, start, end) {
    const a = this.subarray(start || 0, end === undefined ? this.length : end);
    if (encoding === 'ascii') { let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return s; }
    if (encoding === 'base64') { let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); }
    return new TextDecoder().decode(a);
  }
  slice(a, b) { return new MiniBuffer(super.slice(a, b)); }
}
function base64ToBytes(text) {
  const bin = atob(String(text).replace(/\s/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 255;
  return out;
}
const B = (typeof Buffer !== 'undefined') ? Buffer : MiniBuffer;

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return (~c) >>> 0;
}

/** 生成 ZIP（本地文件头 + 中央目录 + EOCD） */
function zip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  entries.forEach((e) => {
    const name = B.from(e.name, 'utf8');
    const raw = B.isBuffer(e.data) ? e.data : B.from(e.data, 'utf8');
    const useDeflate = raw.length > 32 && !!(zlib && zlib.deflateRawSync);
    const data = useDeflate ? B.from(zlib.deflateRawSync(raw)) : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const local = B.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);      // version needed
    local.writeUInt16LE(0x0800, 6);  // UTF-8 flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);      // time
    local.writeUInt16LE(0, 12);      // date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, 30);
    parts.push(local, data);

    const c = B.alloc(46 + name.length);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(method, 10);
    c.writeUInt16LE(0, 12);
    c.writeUInt16LE(0, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt16LE(0, 30); // extra
    c.writeUInt16LE(0, 32); // comment
    c.writeUInt16LE(0, 34); // disk
    c.writeUInt16LE(0, 36); // internal attrs
    c.writeUInt32LE(0, 38); // external attrs
    c.writeUInt32LE(offset, 42);
    name.copy(c, 46);
    central.push(c);
    offset += local.length + data.length;
  });
  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const eocd = B.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return B.concat([...parts, ...central, eocd]);
}

function escXml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®',
  trade: '™', mdash: '—', ndash: '–', hellip: '…', laquo: '«', raquo: '»',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', times: '×', divide: '÷',
  plusmn: '±', deg: '°', middot: '·', bull: '•', para: '¶', sect: '§'
};
function decodeEntities(s) {
  return String(s == null ? '' : s).replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (all, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X'
        ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
    }
    const key = code.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : all;
  });
}

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'wbr', 'col', 'area', 'base']);
const BLOCK_TAGS = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'ul', 'ol', 'li',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'hr', 'section', 'article',
  'figure', 'figcaption', 'details', 'summary', 'dl', 'dt', 'dd', 'main', 'header', 'footer', 'nav'
]);

function parseAttrs(s) {
  const out = {};
  const re = /([:\w-]+)\s*=\s*"([^"]*)"|([:\w-]+)\s*=\s*'([^']*)'|([:\w-]+)/g;
  let m;
  while ((m = re.exec(s || ''))) {
    const k = (m[1] || m[3] || m[5]).toLowerCase();
    const v = m[2] !== undefined ? m[2] : (m[4] !== undefined ? m[4] : '');
    out[k] = decodeEntities(v);
  }
  return out;
}

/** 轻量 HTML -> DOM 树（脚本/样式/注释直接丢弃） */
function parseHTML(html) {
  const cleaned = String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '');
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<\s*(\/?)\s*([a-zA-Z][\w:-]*)([^>]*?)(\/?)>|[^<]+/g;
  let m;
  while ((m = re.exec(cleaned))) {
    if (m[2]) {
      const tag = m[2].toLowerCase();
      if (m[1] === '/') {
        for (let i = stack.length - 1; i > 0; i--) {
          if (stack[i].tag === tag) { stack.length = i; break; }
        }
      } else {
        const node = { tag, attrs: parseAttrs(m[3]), children: [] };
        stack[stack.length - 1].children.push(node);
        if (!VOID_TAGS.has(tag) && !m[4]) stack.push(node);
      }
    } else {
      const text = decodeEntities(m[0]);
      if (text) stack[stack.length - 1].children.push({ type: 'text', text });
    }
  }
  return root.children;
}

function nodeText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.text;
  if (node.tag === 'br') return '\n';
  if (node.tag === 'img') return node.attrs.alt || '';
  return (node.children || []).map(nodeText).join('');
}

/** 行内节点 -> Word runs */
function renderInline(nodes, fmt, ctx) {
  let out = '';
  (nodes || []).forEach((n) => {
    if (n.type === 'text') { out += makeRun(n.text, fmt); return; }
    const tag = n.tag;
    const f = Object.assign({}, fmt);
    let recurse = true;
    switch (tag) {
      case 'strong': case 'b': f.b = true; break;
      case 'em': case 'i': f.i = true; break;
      case 'u': f.u = true; break;
      case 's': case 'del': case 'strike': f.s = true; break;
      case 'code': f.code = true; break;
      case 'mark': f.mark = true; break;
      case 'sup': f.sup = true; break;
      case 'sub': f.sub = true; break;
      case 'span':
        if (/\bhljs-/.test(n.attrs.class || '')) f.code = true;
        break;
      case 'br':
        out += '<w:r><w:br/></w:r>'; recurse = false; break;
      case 'input':
        out += makeRun((n.attrs.checked !== undefined ? '☑ ' : '☐ '), f); recurse = false; break;
      case 'img':
        out += renderImage(n, ctx); recurse = false; break;
      case 'a':
        out += renderInline(n.children, f, ctx);
        if (n.attrs.href) out += makeRun(' (' + n.attrs.href + ')', Object.assign({}, f, { small: true }));
        recurse = false;
        break;
      case 'mjx-container': {
        const tex = n.attrs['data-c'] || n.attrs.alttext || nodeText(n).trim();
        out += makeRun(tex ? '$' + tex + '$' : '[公式]', Object.assign({}, f, { i: true }));
        recurse = false;
        break;
      }
      case 'svg': case 'math': case 'semantics': case 'annotation':
        out += makeRun(n.attrs.alttext || nodeText(n).trim(), f); recurse = false; break;
      default: break;
    }
    if (recurse) out += renderInline(n.children, f, ctx);
  });
  return out;
}

function makeRun(text, fmt) {
  text = String(text == null ? '' : text);
  if (!text) return '';
  const f = fmt || {};
  let pr = '';
  if (f.b) pr += '<w:b/>';
  if (f.i) pr += '<w:i/>';
  if (f.u) pr += '<w:u w:val="single"/>';
  if (f.s) pr += '<w:strike/>';
  if (f.sup) pr += '<w:vertAlign w:val="superscript"/>';
  if (f.sub) pr += '<w:vertAlign w:val="subscript"/>';
  if (f.mark) pr += '<w:highlight w:val="yellow"/>';
  if (f.code) pr += '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/>';
  if (f.small) pr += '<w:sz w:val="16"/>';
  const rPr = pr ? '<w:rPr>' + pr + '</w:rPr>' : '';
  let out = '';
  const parts = text.split('\n');
  parts.forEach((p, i) => {
    if (i) out += '<w:r><w:br/></w:r>';
    if (p) out += '<w:r>' + rPr + '<w:t xml:space="preserve">' + escXml(p) + '</w:t></w:r>';
  });
  return out;
}

function makePara(nodes, style, ctx) {
  const pPr = style ? '<w:pPr><w:pStyle w:val="' + style + '"/></w:pPr>' : '';
  return '<w:p>' + pPr + renderInline(nodes, {}, ctx) + '</w:p>';
}

function collectRows(node, rows) {
  if (!node || node.type === 'text') return;
  if (node.tag === 'tr') { rows.push(node); return; }
  (node.children || []).forEach((c) => collectRows(c, rows));
}
function collectCells(node, cells) {
  if (!node || node.type === 'text') return;
  if (node.tag === 'td' || node.tag === 'th') { cells.push(node); return; }
  (node.children || []).forEach((c) => collectCells(c, cells));
}

const TABLE_BORDERS = '<w:tblBorders>'
  + '<w:top w:val="single" w:sz="4" w:color="BFBFBF"/>'
  + '<w:left w:val="single" w:sz="4" w:color="BFBFBF"/>'
  + '<w:bottom w:val="single" w:sz="4" w:color="BFBFBF"/>'
  + '<w:right w:val="single" w:sz="4" w:color="BFBFBF"/>'
  + '<w:insideH w:val="single" w:sz="4" w:color="BFBFBF"/>'
  + '<w:insideV w:val="single" w:sz="4" w:color="BFBFBF"/></w:tblBorders>';

function renderTable(node, ctx) {
  const rows = [];
  collectRows(node, rows);
  const byRow = rows.map((r) => { const cells = []; collectCells(r, cells); return cells; });
  const count = byRow.reduce((n, r) => Math.max(n, r.length), 1);
  let xml = '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>' + TABLE_BORDERS + '</w:tblPr>';
  xml += '<w:tblGrid>' + Array.from({ length: count }, () => '<w:gridCol w:w="2160"/>').join('') + '</w:tblGrid>';
  byRow.forEach((cells, ri) => {
    xml += '<w:tr>';
    for (let i = 0; i < count; i++) {
      const cell = cells[i];
      const header = cell && cell.tag === 'th';
      const para = makePara(cell ? cell.children : [], header ? 'Heading4' : null, ctx);
      const shd = header ? '<w:shd w:val="clear" w:fill="F2F2F2"/>' : '';
      xml += '<w:tc><w:tcPr><w:tcW w:w="2160" w:type="dxa"/>' + shd + '</w:tcPr>' + para + '</w:tc>';
    }
    xml += '</w:tr>';
    if (ri < 0) xml += '';
  });
  return xml + '</w:tbl>';
}

function renderList(node, ctx, state) {
  const ordered = node.tag === 'ol';
  let idx = parseInt(node.attrs.start || '1', 10) || 1;
  let out = '';
  (node.children || []).forEach((child) => {
    if (!child || child.type === 'text' || child.tag !== 'li') {
      out += renderNodes([child], ctx, state);
      return;
    }
    const kids = (child.children || []).filter((k) => !(k.type === 'tag' && (k.tag === 'ul' || k.tag === 'ol')));
    const checkbox = kids.find((k) => k.type === 'tag' && k.tag === 'input' && (k.attrs.type || '').toLowerCase() === 'checkbox');
    let prefix = ordered ? idx++ + '. ' : '• ';
    if (checkbox) {
      prefix = checkbox.attrs.checked !== undefined ? '☑ ' : '☐ ';
      kids.splice(kids.indexOf(checkbox), 1);
    }
    out += makePara([{ type: 'text', text: prefix }].concat(kids), 'ListParagraph', ctx);
    (child.children || []).forEach((k) => {
      if (k.type === 'tag' && (k.tag === 'ul' || k.tag === 'ol')) out += renderList(k, ctx, state);
    });
  });
  return out;
}

function renderBlock(node, ctx, state) {
  const tag = node.tag;
  if (/^h[1-6]$/.test(tag)) return makePara(node.children, 'Heading' + tag[1], ctx);
  if (tag === 'p') return makePara(node.children, state && state.paraStyle, ctx);
  if (tag === 'blockquote') return renderNodes(node.children, ctx, { paraStyle: 'Quote' });
  if (tag === 'pre') {
    const text = nodeText(node).replace(/\n+$/, '');
    return text.split('\n').map((line) => makePara([{ type: 'text', text: line || ' ' }], 'Code', ctx)).join('');
  }
  if (tag === 'ul' || tag === 'ol') return renderList(node, ctx, state);
  if (tag === 'li') return makePara(node.children, 'ListParagraph', ctx);
  if (tag === 'hr') return makePara([{ type: 'text', text: '——————' }], null, ctx);
  if (tag === 'table') return renderTable(node, ctx);
  return renderNodes(node.children || [], ctx, state);
}

function renderNodes(nodes, ctx, state) {
  let out = '';
  let inline = [];
  const flush = () => {
    if (inline.length) { out += makePara(inline, state && state.paraStyle, ctx); inline = []; }
  };
  (nodes || []).forEach((n) => {
    if (n.type === 'text') {
      if (!n.text.trim() && !inline.length) return;
      inline.push(n); return;
    }
    if (BLOCK_TAGS.has(n.tag)) { flush(); out += renderBlock(n, ctx, state); }
    else inline.push(n);
  });
  flush();
  return out;
}

/** HTML 字符串 -> Word document.xml body 内容 */
function htmlToWordBody(html, opts) {
  const ctx = opts && opts.ctx ? opts.ctx : createContext(opts);
  return renderNodes(parseHTML(html), ctx, {});
}

function createContext(opts) {
  return {
    opts: opts || {},
    rels: [],
    media: [],
    nextRel: 2,
    imageSeq: 0
  };
}

function imageSize(buf, ext) {
  if (ext === 'png' && buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  if (ext === 'gif' && buf.length >= 10) {
    return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
  }
  if (ext === 'jpeg' && buf.length >= 4) {
    let p = 2;
    while (p + 9 < buf.length) {
      if (buf[p] !== 0xFF) { p++; continue; }
      const marker = buf[p + 1];
      if ([0xC0, 0xC1, 0xC2, 0xC3].indexOf(marker) >= 0) {
        return { h: buf.readUInt16BE(p + 5), w: buf.readUInt16BE(p + 7) };
      }
      p += 2 + buf.readUInt16BE(p + 2);
    }
  }
  return { w: 480, h: 320 };
}

function renderImage(node, ctx) {
  const src = node.attrs.src || '';
  const alt = node.attrs.alt || '';
  const resolved = ctx.opts && ctx.opts.resolveImage ? ctx.opts.resolveImage(src) : null;
  if (!resolved || !resolved.data || !resolved.data.length) {
    return makeRun(alt ? '[图片: ' + alt + ']' : '[图片]', {});
  }
  const ext = ({ jpg: 'jpeg', jpeg: 'jpeg', png: 'png', gif: 'gif', bmp: 'bmp', webp: 'webp' })[String(resolved.ext || '').toLowerCase()] || 'png';
  const data = B.from(resolved.data);
  const seq = ++ctx.imageSeq;
  const rid = 'rId' + (ctx.nextRel++);
  ctx.rels.push('<Relationship Id="' + rid + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image' + seq + '.' + ext + '"/>');
  ctx.media.push({ name: 'word/media/image' + seq + '.' + ext, data });
  const dim = imageSize(data, ext);
  let w = dim.w || 480, h = dim.h || 320;
  const maxW = 560;
  if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
  const cx = w * 9525, cy = h * 9525;
  const id = seq + 100;
  return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">'
    + '<wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:effectExtent l="0" t="0" r="0" b="0"/>'
    + '<wp:docPr id="' + id + '" name="图片 ' + seq + '"/>'
    + '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
    + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + '<pic:pic><pic:nvPicPr><pic:cNvPr id="' + id + '" name="image' + seq + '.' + ext + '"/><pic:cNvPicPr/></pic:nvPicPr>'
    + '<pic:blipFill><a:blip r:embed="' + rid + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
    + '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>'
    + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
    + '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
}

/** 生成 .docx Buffer */
function createDocx(html, title, opts) {
  const ctx = createContext(opts);
  const body = renderNodes(parseHTML(html), ctx, {});
  const docXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
    + ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"'
    + ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'
    + ' xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>'
    + body
    + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
    + '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>'
    + '</w:body></w:document>';
  const imageDefaults = Array.from(new Set(ctx.media.map((m) => m.name.split('.').pop())))
    .map((ext) => {
      const mime = ({ png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' })[ext] || 'image/png';
      return '<Default Extension="' + ext + '" ContentType="' + mime + '"/>';
    }).join('');
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>' + imageDefaults
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    + '</Types>';
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    + '</Relationships>';
  const docRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    + ctx.rels.join('')
    + '</Relationships>';
  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + [1, 2, 3, 4, 5, 6].map((n) => '<w:style w:type="paragraph" w:styleId="Heading' + n + '"><w:name w:val="heading ' + n + '"/><w:rPr><w:b/><w:sz w:val="' + (36 - (n - 1) * 2) + '"/></w:rPr></w:style>').join('')
    + '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:rPr><w:i/><w:color w:val="666666"/></w:rPr></w:style>'
    + '<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:pPr><w:ind w:left="284"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="20"/></w:rPr></w:style>'
    + '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:pPr><w:ind w:left="420"/></w:pPr></w:style>'
    + '</w:styles>';
  const entries = [
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: docXml },
    { name: 'word/_rels/document.xml.rels', data: docRels },
    { name: 'word/styles.xml', data: styles }
  ].concat(ctx.media);
  entries.push({ name: 'docProps/core.xml', data: '<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + escXml(title || '') + '</dc:title></cp:coreProperties>' });
  return zip(entries);
}

/** 供主进程解析本地图片路径：file:// / 绝对路径 / 相对文档目录 */
function defaultResolveImage(src, baseDir) {
  if (!src) return null;
  try {
    let p = src;
    const dm = /^data:image\/([\w+-]+);base64,([\s\S]+)$/i.exec(src);
    if (dm) {
      const ext = dm[1] === 'jpeg' || dm[1] === 'jpg' ? 'jpeg' : dm[1];
      return { ext, data: B.from(dm[2], 'base64') };
    }
    if (/^file:\/\//i.test(p)) {
      let fileURLToPath = null;
      try { fileURLToPath = require('url').fileURLToPath; } catch (_) {}
      if (!fileURLToPath) return null;
      p = fileURLToPath(p);
    } else if (/^[a-zA-Z]:[\\/]/.test(p) || /^\//.test(p)) {
      // 绝对路径
    } else if (baseDir) {
      p = path.resolve(baseDir, p);
    } else {
      return null;
    }
    const ext = path.extname(p).slice(1).toLowerCase();
    if (!fs.existsSync(p)) return null;
    return { ext, data: fs.readFileSync(p) };
  } catch (e) { return null; }
}

module.exports = { createDocx, defaultResolveImage, zip, crc32, htmlToWordBody, parseHTML };
