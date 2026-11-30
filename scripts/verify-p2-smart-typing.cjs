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
    window.__prefs.apply(Object.assign({}, window.__themeSettings(), { autoPair: true, smartPunctuation: true }));
    window.__ed.setContent('abc');
    await new Promise(r => setTimeout(r, 100));
    const p = document.querySelector('#editor p');
    const text = p.firstChild;
    const sel = window.getSelection();
    const r0 = document.createRange();
    r0.setStart(text, 3); r0.collapse(true);
    sel.removeAllRanges(); sel.addRange(r0);
    p.dispatchEvent(new InputEvent('beforeinput', { data: '(', inputType: 'insertText', bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 60));
    const paired = p.textContent;

    // 智能破折号
    window.__ed.setContent('abc');
    await new Promise(r => setTimeout(r, 80));
    const p2 = document.querySelector('#editor p');
    const t2 = p2.firstChild;
    const s2 = window.getSelection(), r2 = document.createRange();
    r2.setStart(t2, 3); r2.collapse(true); s2.removeAllRanges(); s2.addRange(r2);
    document.execCommand('insertText', false, '-');
    for (let i = 0; i < 2; i++) {
      const target = document.querySelector('#editor p');
      target.dispatchEvent(new InputEvent('beforeinput', { data: '-', inputType: 'insertText', bubbles: true, cancelable: true }));
    }
    await new Promise(r => setTimeout(r, 80));
    const dashes = document.querySelector('#editor p').textContent;

    // IME 组合期间不介入
    window.__ed.setContent('xyz');
    await new Promise(r => setTimeout(r, 80));
    const p3 = document.querySelector('#editor p');
    const t3 = p3.firstChild;
    const s3 = window.getSelection(), r3 = document.createRange();
    r3.setStart(t3, 3); r3.collapse(true); s3.removeAllRanges(); s3.addRange(r3);
    window.__ed._composing = { data: 'x', done: false };
    p3.dispatchEvent(new InputEvent('beforeinput', { data: '(', inputType: 'insertText', bubbles: true, cancelable: true }));
    window.__ed._composing = null;
    const ime = p3.textContent;

    // 源码模式的自动配对
    document.getElementById('btn-mode').click();
    await new Promise(r => setTimeout(r, 100));
    const ta = document.getElementById('source-view');
    ta.value = 'x'; ta.setSelectionRange(1, 1);
    ta.dispatchEvent(new InputEvent('beforeinput', { data: '[', inputType: 'insertText', bubbles: true, cancelable: true }));
    const source = ta.value;
    document.getElementById('btn-mode').click();

    return { paired, dashes, ime, source,
      prefs: !!document.getElementById('editor-auto-pair') && !!document.getElementById('editor-smart-punct') };
  })()`).catch((e) => ({ error: String(e && e.stack || e) }));
  console.log('详情: ' + JSON.stringify(r));
  if (r.error) check('无运行错误', false, r.error);
  else {
    check('括号自动配对', r.paired === 'abc()', JSON.stringify(r.paired));
    check('双横线转破折号', r.dashes === 'abc\u2014', JSON.stringify(r.dashes));
    check('IME 期间不自动配对', r.ime === 'xyz', JSON.stringify(r.ime));
    check('源码模式同样配对', r.source === 'x[]', JSON.stringify(r.source));
    check('偏好开关存在', r.prefs === true);
  }
  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
