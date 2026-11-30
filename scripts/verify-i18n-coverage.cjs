/**
 * verify-i18n-coverage.cjs
 * 扫描源码中所有用户可见的中文字符串，检查 EN 字典覆盖率。
 * 列出缺失项，帮助一次性补齐，避免逐条返工。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { EN } = require('../src/renderer/i18n-dict');

const ROOT = path.join(__dirname, '..', 'src');
const CJK = /[\u4e00-\u9fff]/;

// 需要扫描的渲染进程 / 主进程文件
const FILES = [
  'renderer/index.html',
  'renderer/menu.js',
  'renderer/context-menu.js',
  'renderer/table-context.js',
  'renderer/app.js',
  'renderer/autosave.js',
  'renderer/file-ops.js',
  'renderer/file-manager.js',
  'renderer/find-replace.js',
  'renderer/editor.js',
  'renderer/image-settings.js',
  'renderer/prefs.js',
  'renderer/stats.js',
  'renderer/render-engine.js',
  'renderer/emoji-complete.js',
  'renderer/smart-typing.js',
  'main/main.js'
];

// 用户可见文案的上下文模式（捕获第一个引号内的中文）
const PATTERNS = [
  { re: /\b(?:label|title|placeholder|text|message)\s*:\s*'([^'\n]*[\u4e00-\u9fff][^'\n]*)'/g, name: 'prop' },
  { re: /\b(?:label|title|placeholder|text|message)\s*:\s*"([^"\n]*[\u4e00-\u9fff][^"\n]*)"/g, name: 'prop' },
  { re: /\btf?\s*\(\s*'([^'\n]*[\u4e00-\u9fff][^'\n]*)'/g, name: 't()' },
  { re: /\btf?\s*\(\s*"([^"\n]*[\u4e00-\u9fff][^"\n]*)"/g, name: 't()' },
  { re: /\bmt\s*\(\s*'([^'\n]*[\u4e00-\u9fff][^'\n]*)'/g, name: 'mt()' },
  { re: /\bdata-i18n(?:-title|-placeholder|-aria|-html)?\s*=\s*"([^"\n]*[\u4e00-\u9fff][^"\n]*)"/g, name: 'html' },
  { re: /\b(?:textContent|innerHTML|innerText|value)\s*=\s*'([^'\n]*[\u4e00-\u9fff][^'\n]*)'/g, name: 'assign' },
  { re: /\b(?:alert|confirm|prompt)\s*\(\s*'([^'\n]*[\u4e00-\u9fff][^'\n]*)'/g, name: 'dialog' },
  { re: /\bshowToast\s*\(\s*'([^'\n]*[\u4e00-\u9fff][^'\n]*)'/g, name: 'toast' }
];

function isCommentLine(line) {
  const t = line.trim();
  return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.startsWith('#');
}

const missing = new Map(); // key -> [{file,line,how}]

for (const rel of FILES) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) continue;
  const lines = fs.readFileSync(full, 'utf-8').split(/\r?\n/);
  lines.forEach((line, idx) => {
    if (isCommentLine(line)) return;
    for (const p of PATTERNS) {
      p.re.lastIndex = 0;
      let m;
      while ((m = p.re.exec(line)) !== null) {
        const key = m[1];
        if (!CJK.test(key)) continue;
        // 跳过明显是代码模板 / 示例值 / 正则内容的片段
        if (/[{}]/.test(key) && key.indexOf('{n}') < 0 && key.indexOf('{name}') < 0 && key.indexOf('label') < 0) continue;
        if (Object.prototype.hasOwnProperty.call(EN, key)) continue;
        if (!missing.has(key)) missing.set(key, []);
        missing.get(key).push(`${rel}:${idx + 1} (${p.name})`);
      }
    }
  });
}

console.log(`字典条目数: ${Object.keys(EN).length}`);
console.log(`缺失条目数: ${missing.size}`);
console.log('');
const sorted = Array.from(missing.entries()).sort((a, b) => a[0].localeCompare(b[0], 'zh'));
for (const [key, where] of sorted) {
  console.log(`MISSING  ${JSON.stringify(key)}`);
  where.slice(0, 3).forEach((w) => console.log(`         ${w}`));
}
