/**
 * export-image.js — 图片导出辅助：为离屏页面注入本地 MathJax，
 * 让 $$...$$ / $...$ 真正排版成 SVG 后再截图。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

/** 读取本地 MathJax bundle（打包后从 app.asar/resources，开发时从仓库 vendor） */
function loadMathJaxSource() {
  const candidates = [];
  try { candidates.push(path.join(app.getAppPath(), 'vendor', 'mathjax', 'tex-svg-full.js')); } catch (_) {}
  candidates.push(path.join(__dirname, '..', '..', 'vendor', 'mathjax', 'tex-svg-full.js'));
  for (const p of candidates) {
    try { const src = fs.readFileSync(p, 'utf8'); if (src) return src; } catch (_) {}
  }
  return '';
}

function buildMathExportHTML(html) {
  const mathSrc = loadMathJaxSource();
  if (!mathSrc) return html; // 没有 bundle 时保持原样（至少不阻塞截图）
  // MathJax 4 的 tex-svg-full bundle 自带默认配置，会自动 typeset 全文。
  // 这里只补上 Typora 兼容的 \\(..\\) / \\[..\\] 定界符，避免覆盖 startup.ready()
  // 造成排版不执行（真实踩坑：自定义 ready + addStyleSheet 后公式保持原样）。
  const config = '<script>window.MathJax={'
    + 'tex:{inlineMath:[["$","$"],["\\\\(","\\\\)"]],displayMath:[["$$","$$"],["\\\\[","\\\\]"]],processEscapes:true},'
    + 'svg:{scale:1,minScale:80}'
    + '};</script><script>' + mathSrc + '</script>';
  const doc = String(html || '');
  // 注意：replace 的替换字符串里 $$ 会被解释为字面 $，必须用函数返回配置，
  // 否则 displayMath 的 $$ 定界符会被吞掉，块级公式无法排版。
  if (/<\/head>/i.test(doc)) return doc.replace(/<\/head>/i, () => config + '</head>');
  if (/<html[^>]*>/i.test(doc)) return doc.replace(/<html[^>]*>/i, (m) => m + '<head>' + config + '</head>');
  return '<html><head>' + config + '</head><body>' + doc + '</body></html>';
}

/** 等待离屏页面里的 MathJax 启动并完成首次排版（没有公式时 whenReady 也会 resolve） */
async function waitForMathTypeset(webContents, timeout) {
  const end = Date.now() + (timeout || 8000);
  while (Date.now() < end) {
    try {
      const ready = await webContents.executeJavaScript(
        '!!(window.MathJax && window.MathJax.typesetPromise && MathJax.startup && MathJax.startup.document)'
      );
      if (ready) {
        await webContents.executeJavaScript(
          'MathJax.whenReady().then(function(){return MathJax.typesetPromise();}).catch(function(){})'
        );
        return true;
      }
    } catch (_) { return false; }
    await new Promise((r) => setTimeout(r, 60));
  }
  return false;
}

/** 等待页面内所有 <img> 加载完（含失败），避免截图出现空白图片框 */
async function waitForImages(webContents, timeout) {
  const code = 'Promise.all(Array.from(document.images).map(function(img){'
    + 'if(img.complete)return true;return new Promise(function(r){img.onload=img.onerror=function(){r(true);};'
    + 'setTimeout(function(){r(true);},' + (timeout || 6000) + ');});}))';
  try { await webContents.executeJavaScript(code); } catch (_) { /* ignore */ }
  return true;
}

module.exports = { buildMathExportHTML, waitForMathTypeset, waitForImages };
