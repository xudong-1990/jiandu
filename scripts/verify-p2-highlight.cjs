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

  const r = await js(`(async () => {
    window.__ed.setContent('# 标题\\n\\n这是 **粗体** 与 *斜体* 以及 \`代码\`。\\n\\n- 列表项\\n\\n\`\`\`js\\nconst a = 1;\\n\`\`\`\\n\\n[链接](https://example.com) 与 $x^2$');
    document.getElementById('btn-mode').click();
    await new Promise(r => setTimeout(r, 150));
    const pre = document.querySelector('.source-hl');
    const ta = document.getElementById('source-view');
    const classes = pre ? Array.from(new Set(Array.from(pre.querySelectorAll('span')).map(s => s.className))) : [];
    const cs = getComputedStyle(ta);
    const before = { hidden: pre && pre.hidden, wrapHidden: document.querySelector('.source-wrap').hidden,
      text: ta.value.slice(0, 20), classes, color: cs.color, fill: cs.webkitTextFillColor, caret: cs.caretColor };
    // 输入仍生效
    ta.value += '\\n新增一行';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 80));
    const afterInput = { len: ta.value.length, highlighted: pre.innerHTML.indexOf('新增一行') > -1 };
    // 模拟 IME 组合
    ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    const during = { hidden: pre.hidden, color: getComputedStyle(ta).color };
    ta.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    await new Promise(r => setTimeout(r, 60));
    const afterIme = { hidden: pre.hidden, color: getComputedStyle(ta).color };
    // 切回预览
    document.getElementById('btn-mode').click();
    await new Promise(r => setTimeout(r, 120));
    const back = { mode: document.getElementById('btn-mode').dataset.mode,
      hasH1: !!document.querySelector('#editor h1'), wrapHidden: document.querySelector('.source-wrap').hidden };
    return { before, afterInput, during, afterIme, back };
  })()`).catch((e) => ({ error: String(e && e.stack || e) }));
  console.log('结果详情: ' + JSON.stringify(r).slice(0, 700));
  if (r.error) { check('无运行错误', false, r.error); }
  else {
    check('源码包裹层与高亮层存在', r.before.classes.length >= 4 && r.before.wrapHidden === false, JSON.stringify(r.before.classes));
    check('识别标题/加粗/代码/链接/公式', ['sh-heading', 'sh-strong', 'sh-code', 'sh-link', 'sh-math'].every(c => r.before.classes.indexOf(c) > -1), JSON.stringify(r.before.classes));
    check('文字透明且光标可见', r.before.fill === 'rgba(0, 0, 0, 0)' && r.before.caret !== r.before.fill, JSON.stringify({ fill: r.before.fill, caret: r.before.caret }));
    check('输入后高亮同步', r.afterInput.highlighted === true, JSON.stringify(r.afterInput));
    check('IME 时显示原生文字并隐藏高亮', r.during.hidden === true && r.afterIme.hidden === false, JSON.stringify({ during: r.during, afterIme: r.afterIme }));
    check('切回预览正常', r.back.mode === 'preview' && r.back.hasH1 === true && r.back.wrapHidden === true, JSON.stringify(r.back));
  }
  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
