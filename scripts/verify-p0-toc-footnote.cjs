const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(n, ok, d) { if (ok) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + (d ? ' :: ' + d : '')); } }
app.whenReady().then(async () => {
  await wait(1200);
  const win = BrowserWindow.getAllWindows()[0];
  const js = (c) => win.webContents.executeJavaScript(c);
  check('窗口就绪', !!win);

  // [TOC] 真实目录
  const toc = await js(`(() => {
    window.__ed.setContent('[TOC]\\n\\n# 第一章\\n\\n## 1.1 小节\\n\\n### 1.1.1 细节\\n\\n# 第二章');
    const m = document.querySelector('#editor [data-md-toc]');
    const items = Array.from(document.querySelectorAll('#editor .md-toc-item')).map((e) => ({ text: e.textContent, cls: e.className, idx: e.dataset.index }));
    return { present: !!m, items };
  })()`);
  console.log('TOC: ' + JSON.stringify(toc));
  check('[TOC] 生成为目录块', toc.present === true);
  check('目录包含所有标题', toc.items.length === 4 && toc.items[0].text === '第一章' && toc.items[3].text === '第二章', JSON.stringify(toc.items));
  check('目录体现层级', /level-2/.test(toc.items[1].cls) && /level-3/.test(toc.items[2].cls), JSON.stringify(toc.items));

  // 点击目录跳转
  const jumped = await js(`(() => {
    const item = document.querySelectorAll('#editor .md-toc-item')[1];
    item.click();
    const h2 = Array.from(document.querySelectorAll('#editor h2')).find((e) => e.textContent.indexOf('1.1') > -1);
    return { active: !!(h2 && h2.closest('.md-block').classList.contains('outline-active')) };
  })()`);
  check('点击目录跳转并高亮', jumped.active === true, JSON.stringify(jumped));

  // 源码往返保留 [TOC] 字面量
  const roundtrip = await js(`(() => {
    const src = window.__ed.getContent();
    return { src };
  })()`);
  check('源码保留 [TOC]', /\[TOC\]/.test(roundtrip.src), roundtrip.src);

  // 脚注渲染
  const foot = await js(`(() => {
    window.__ed.setContent('正文[^1]和另一处[^note]。\\n\\n[^1]: 第一个脚注内容\\n\\n[^note]: 第二个 **加粗** 脚注');
    const refs = Array.from(document.querySelectorAll('#editor sup.md-footnote-ref')).map((e) => e.textContent);
    const defs = Array.from(document.querySelectorAll('#editor .md-footnote-def')).map((e) => e.textContent);
    return { refs, defs };
  })()`);
  console.log('脚注: ' + JSON.stringify(foot));
  check('脚注引用渲染为上标', foot.refs.length === 2 && foot.refs[0] === '1' && foot.refs[1] === 'note', JSON.stringify(foot.refs));
  check('脚注定义渲染', foot.defs.length === 2 && /第一个脚注/.test(foot.defs[0]) && /加粗/.test(foot.defs[1]), JSON.stringify(foot.defs));

  // 脚注源码往返
  const footSrc = await js(`(() => window.__ed.getContent())()`);
  console.log('脚注源码: ' + JSON.stringify(footSrc));
  check('源码保留脚注引用', /正文\[\^1\]/.test(footSrc) && /另一处\[\^note\]/.test(footSrc), footSrc);
  check('源码保留脚注定义', /\[\^1\]: 第一个脚注内容/.test(footSrc) && /\[\^note\]: 第二个 \*\*加粗\*\*/.test(footSrc), footSrc);

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
