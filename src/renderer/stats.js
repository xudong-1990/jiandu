/**
 * stats.js — 文档统计（参照 Typora 状态栏 footer-word-count 等）
 *
 * 统计口径：
 *  - 字数：中文按字计，英文/数字按词计（与 Typora 字数接近）
 *  - 字符数：不含空白与 Markdown 标记的字符数
 *  - 行数：源码行数
 *  - 阅读时间：按 defaultReadingSpeed（字/分钟）估算，至少 1 分钟
 */
'use strict';

/** 去掉 Markdown 标记，尽量还原为可读纯文本 */
function plainText(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, ' ')              // 代码块
    .replace(/`[^`\n]*`/g, ' ')                    // 行内代码
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')           // 标题
    .replace(/^\s{0,3}>+\s?/gm, '')               // 引用
    .replace(/^\s*([-*+]|\d+\.)\s+/gm, '')        // 列表
    .replace(/^\s*(-{3,}|\*{3,}|_{3,})\s*$/gm, '')// 分割线
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')    // 链接/图片
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')     // 引用式链接
    .replace(/^\s*\[[^\]]+\]:\s*.*$/gm, '')       // 链接定义
    .replace(/\[\^([^\]]+)\]/g, '')               // 脚注引用
    .replace(/^\s*\[\^[^\]]+\]:\s*/gm, '')        // 脚注定义（行首残留）
    .replace(/(\*\*|__|\*|_|~~|==|\^|~|\$)/g, '') // 行内格式定界符
    .replace(/<[^>]+>/g, '')                       // HTML 标签
    .replace(/\s+/g, ' ').trim();
}

function compute(md, readingSpeed) {
  const raw = String(md || '');
  const text = plainText(raw);
  const han = (text.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) || []).length;
  const words = (text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || []).length;
  const wordCount = han + words;
  const charCount = text.replace(/\s/g, '').length;
  const lineCount = raw.length ? raw.split(/\r?\n/).length : 0;
  const speed = Math.max(1, Number(readingSpeed) || 300);
  const minutes = wordCount ? Math.max(1, Math.ceil(wordCount / speed)) : 0;
  return { words: wordCount, chars: charCount, lines: lineCount, minutes };
}

/**
 * 格式化状态栏文本。tr 为可选翻译函数（i18n.t）；传入时文案走多语言。
 * 中文原文的自动验证脚本依赖默认（无 tr）时的既有格式，保持不变。
 */
function format(md, readingSpeed, tr) {
  const s = compute(md, readingSpeed);
  const T = typeof tr === 'function' ? tr : (x) => x;
  const text = s.words
    ? s.words + T(' 字') + ' · ' + s.chars + T(' 字符') + ' · ' + s.lines + T(' 行') + ' · ' + T('约 ') + s.minutes + T(' 分钟')
    : s.lines + T(' 行');
  return {
    words: s.words,
    chars: s.chars,
    lines: s.lines,
    minutes: s.minutes,
    text
  };
}

function formatEn(md, readingSpeed) {
  return format(md, readingSpeed, (x) => {
    const map = {
      ' 字': ' words', ' 字符': ' chars', ' 行': ' lines', '约 ': '~', ' 分钟': ' min'
    };
    return map[x] != null ? map[x] : x;
  });
}

module.exports = { compute, format, formatEn, plainText };
