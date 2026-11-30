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
  const initial = await js(`document.getElementById('status-stats').textContent`);
  check('初始统计非空', /字/.test(initial), initial);
  const calc = await js(`(() => {
    const r = window.__stats.compute('## 标题\\n\\n这是中文 **加粗** and English words.\\n第二行');
    return r;
  })()`);
  console.log('统计结果: ' + JSON.stringify(calc));
  check('中文字数统计', calc.words >= 8, JSON.stringify(calc));
  check('英文按词统计', calc.words >= 12, JSON.stringify(calc));
  check('行数统计', calc.lines === 4, JSON.stringify(calc));
  check('阅读时间至少 1 分钟', calc.minutes >= 1, JSON.stringify(calc));
  const afterEdit = await js(`(() => {
    window.__ed.setContent('# 新文档\\n\\n内容');
    window.__stats.update();
    return document.getElementById('status-stats').textContent;
  })()`);
  check('编辑后统计刷新', /字/.test(afterEdit) && /行/.test(afterEdit), afterEdit);
  const sel = await js(`(() => {
    const p = document.querySelector('#editor p') || document.querySelector('#editor h1');
    const t = p.firstChild; const r = document.createRange(); r.selectNodeContents(p);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
    document.dispatchEvent(new Event('selectionchange'));
    return new Promise((res) => setTimeout(() => res({ text: document.getElementById('status-selection').textContent, hidden: document.getElementById('status-selection').hidden }), 150));
  })()`);
  check('选区统计显示', sel.hidden === false && /已选/.test(sel.text), JSON.stringify(sel));
  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
