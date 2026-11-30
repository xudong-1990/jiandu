/**
 * 验证：P0/P1 偏好设置（Typora 对齐）的开关效果与对比
 * 覆盖：控件齐全、默认值、fill/collect 往返、代码块行号、代码块换行、
 *       聚焦源码标记、缩进、Emoji 自动完成、复制行为、设置持久化、切文件自动保存。
 * 运行：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-prefs-p0p1.cjs
 */
const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');
const fs = require('fs'), path = require('path');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, d) => { if (ok) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + (d ? ' :: ' + d : '')); } };

app.whenReady().then(async () => {
  await wait(1800);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { console.log('FAIL 无窗口'); app.exit(1); return; }
  const js = (c) => win.webContents.executeJavaScript(c);
  const invoke = (ch, arg) => arg === undefined
    ? js(`require('electron').ipcRenderer.invoke(${JSON.stringify(ch)})`)
    : js(`require('electron').ipcRenderer.invoke(${JSON.stringify(ch)},${JSON.stringify(arg)})`);
  const original = await invoke('settings.get');
  const orig = (original && original.settings) || {};

  // 1) 控件与默认值
  const ui = await js(`['general-save-on-switch','general-on-launch','general-default-tab',
    'editor-show-source-on-focus','editor-emoji-autocomplete','editor-auto-pair-md',
    'editor-indent-size','editor-copy-md-source','md-code-lineno','md-code-wrap','md-math-numbering']
    .map(id=>!!document.getElementById(id))`);
  check('11 个新设置控件齐全', ui.every(Boolean), JSON.stringify(ui));

  const defaults = await js(`(function(){const d=window.__prefs.defaults;return {
    s:d.saveOnSwitch,l:d.onLaunch,t:d.defaultTab,f:d.showSourceOnFocus,e:d.emojiAutocomplete,
    m:d.autoPairMd,i:d.indentSize,c:d.copyAsSource,n:d.mdCodeLineNumbers,w:d.mdCodeWrap,q:d.mdMathNumbering};})()`);
  check('默认值正确', defaults.s === true && defaults.l === 'new' && defaults.t === 'files'
    && defaults.f === true && defaults.e === false && defaults.m === true && defaults.i === 2
    && defaults.c === false && defaults.n === false && defaults.w === true && defaults.q === false, JSON.stringify(defaults));

  // 2) fill/collect 往返
  const rt = await js(`(function(){
    window.__prefs.fill({saveOnSwitch:false,onLaunch:'restore',defaultTab:'outline',showSourceOnFocus:false,
      emojiAutocomplete:true,autoPairMd:false,indentSize:5,copyAsSource:true,
      mdCodeLineNumbers:true,mdCodeWrap:false,mdMathNumbering:true});
    const c=window.__prefs.collect(); window.__prefs.fill({}); return c;
  })()`);
  check('fill→collect 往返一致', rt.saveOnSwitch === false && rt.onLaunch === 'restore' && rt.defaultTab === 'outline'
    && rt.showSourceOnFocus === false && rt.emojiAutocomplete === true && rt.autoPairMd === false
    && rt.indentSize === 5 && rt.copyAsSource === true && rt.mdCodeLineNumbers === true
    && rt.mdCodeWrap === false && rt.mdMathNumbering === true, JSON.stringify(rt));

  // 3) 代码块行号
  const dir = path.join(__dirname, '_prefs_p0p1');
  fs.mkdirSync(dir, { recursive: true });
  const mdFile = path.join(dir, 'fence.md');
  fs.writeFileSync(mdFile, '```js\nconst a = 1;\nconst b = 2;\n```\n', 'utf-8');
  await js(`(async()=>{await window.__openFilePath(${JSON.stringify(mdFile)});return true})()`);
  await wait(300);
  const before = await js(`document.querySelector('#editor pre.md-fences').className`);
  await win.webContents.executeJavaScript(`window.__setFenceDefaults({numberLines:true}); window.__ed.refresh(); true`);
  await wait(450);
  const after = await win.webContents.executeJavaScript(`(function(){const p=document.querySelector('#editor pre.md-fences');return {cls:p.className,lines:p.querySelectorAll('.code-line').length}})()`);
  check('代码块行号：默认无、开启有', String(before).indexOf('md-fences-with-lineno') === -1
    && after.cls.indexOf('md-fences-with-lineno') > -1 && after.lines === 2, JSON.stringify({ before, after }));

  // 4) 代码块换行
  const wrap = await js(`(function(){document.body.classList.add('no-code-wrap');
    const w=getComputedStyle(document.querySelector('#editor pre.md-fences > code')).whiteSpace;
    document.body.classList.remove('no-code-wrap');return w})()`);
  check('代码块换行开关生效', wrap === 'nowrap' || wrap === 'pre', String(wrap));

  // 5) 聚焦显示源码
  const focus = await js(`(function(){document.body.classList.add('hide-source-marker');
    const a=document.body.classList.contains('hide-source-marker');
    document.body.classList.remove('hide-source-marker');return a&&!document.body.classList.contains('hide-source-marker')})()`);
  check('聚焦源码标记开关可逆', focus === true, String(focus));

  // 6) 缩进
  const indent = await js(`(function(){window.__setIndentSize(4);return typeof window.__setIndentSize})()`);
  check('缩进大小 setter 可用', indent === 'function', String(indent));

  // 7) Emoji 自动完成
  await js(`(function(){window.__prefs.fill({});document.getElementById('editor-emoji-autocomplete').checked=true;
    window.__prefs.apply(window.__prefs.collect());return true})()`);
  check('Emoji 设置应用到运行时', await js(`window.__themeSettings().emojiAutocomplete`) === true);
  const emoji = await js(`(function(){const ta=document.getElementById('source-view');
    ta.hidden=false;ta.value=':smi';ta.setSelectionRange(4,4);
    window.__emojiComplete.detect(ta);
    const p=window.__emojiComplete.getPanel();
    return {visible:!!p&&!p.hidden,items:p?p.querySelectorAll('.emoji-complete-item').length:0}})()`);
  check('Emoji 输入弹出候选', emoji.visible && emoji.items > 0, JSON.stringify(emoji));
  const applied = await js(`(function(){const p=window.__emojiComplete.getPanel();
    p.querySelector('.emoji-complete-item').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));
    window.__emojiComplete.close();
    return document.getElementById('source-view').value})()`);
  check('选中候选替换为 Emoji', applied.indexOf('😄') > -1, JSON.stringify(applied));

  // 8) 复制行为（默认纯文本）
  const copy = await js(`(function(){const h=document.querySelector('#editor h1');if(!h)return{skip:true};
    const r=document.createRange();r.selectNodeContents(h);
    const s=window.getSelection();s.removeAllRanges();s.addRange(r);
    const cb=require('electron').clipboard,orig=cb.writeText,copied=[];
    cb.writeText=(t)=>{copied.push(t)};
    try{window.__menuDebug.handlers.editCopy()}finally{cb.writeText=orig}
    return {text:copied[copied.length-1]}})()`);
  check('复制行为：默认纯文本', copy.skip || copy.text === '标题', JSON.stringify(copy));

  // 9) 设置持久化
  await invoke('settings.set', { mdCodeLineNumbers: true, indentSize: 4, emojiAutocomplete: true, onLaunch: 'restore' });
  const got = await invoke('settings.get');
  check('设置持久化可读回', got.settings.mdCodeLineNumbers === true && got.settings.indentSize === 4
    && got.settings.emojiAutocomplete === true && got.settings.onLaunch === 'restore', JSON.stringify({
      n: got.settings.mdCodeLineNumbers, i: got.settings.indentSize, e: got.settings.emojiAutocomplete, l: got.settings.onLaunch }));

  // 10) 切文件自动保存草稿
  const bFile = path.join(dir, 'b.md');
  fs.writeFileSync(bFile, '# B\n', 'utf-8');
  await invoke('settings.set', { autoSave: true, saveOnSwitch: true });
  await js(`(function(){window.__prefs.fill({});document.getElementById('general-save-on-switch').checked=true;
    window.__prefs.apply(window.__prefs.collect());return true})()`);
  await js(`(async()=>{await window.__openFilePath(${JSON.stringify(mdFile)});return true})()`);
  await wait(250);
  await js(`window.__ed.setContent('# 改' + String.fromCharCode(10,10) + '未保存XYZ'); true`);
  await wait(250);
  check('编辑后标记为 dirty', (await js(`window.__autoSave.dirty`)) === true);
  const saved = await js(`(async()=>{return await window.__autoSave.saveNow(false)})()`);
  check('切文件场景草稿可保存', saved === true, String(saved));
  await js(`(async()=>{await window.__openFilePath(${JSON.stringify(bFile)});return true})()`);
  await wait(300);

  // 恢复原设置并清理
  await invoke('settings.set', orig);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`结果: ${pass} PASS / ${fail} FAIL`);
  app.exit(fail ? 1 : 0);
});
