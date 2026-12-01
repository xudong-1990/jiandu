const { app, BrowserWindow } = require('electron');
// 独立 userData，避免草稿恢复弹窗阻塞渲染进程
app.setPath('userData', 'D:/Projects/jiandu/.verify-userdata-delete');
require('../src/main/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fs = require('fs');
const LOG = 'D:/Projects/jiandu/scripts/_verify-delete.log';
const log = (s) => { fs.appendFileSync(LOG, s + '\n'); };
fs.writeFileSync(LOG, '');
setTimeout(() => { log('FORCE EXIT'); app.exit(9); }, 30000);

let pass = 0, fail = 0;
function check(n, ok, d) {
  if (ok) { pass++; log('PASS ' + n); }
  else { fail++; log('FAIL ' + n + (d ? ' :: ' + d : '')); }
}

app.whenReady().then(async () => {
  await wait(1400);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { log('no window'); app.exit(1); return; }
  const js = (c) => win.webContents.executeJavaScript(c);

  // ===== 1) 标题删空：选区全选标题文字，range.deleteContents + input =====
  await js(`window.__ed.setContent('# 一级标题\\n\\n正文段落'); true`);
  await wait(150);
  const head = await js(`(function(){
    const h = document.querySelector('#editor .md-block h1');
    const host = h.closest('.md-block'); host.focus();
    const r = document.createRange(); r.selectNodeContents(h);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    r.deleteContents();
    host.dispatchEvent(new InputEvent('input', { bubbles: true }));
    return true;
  })()`);
  await wait(250);
  const headRes = await js(`JSON.stringify({
    src: window.__ed.getContent(),
    types: Array.from(document.querySelectorAll('#editor .md-block')).map(b=>b.dataset.type)
  })`);
  const hr = JSON.parse(headRes);
  check('标题删空后降级为段落', hr.types[0] === 'paragraph_open', JSON.stringify(hr));
  check('标题删空后不再有 # 标记', !/^#/.test(hr.src), hr.src);

  // ===== 2) 跨块选区删除：模拟 keydown Delete（合成事件，走我们新增的拦截路径）=====
  await js(`window.__ed.setContent('段落一\\n\\n段落二\\n\\n段落三'); true`);
  await wait(150);
  // 直接验证源码层的跨块删除合并逻辑（真实场景由 keydown 从 Range 提取参数后调用）
  const delRes = await js(`(function(){
    // 「段落一」「段落二」「段落三」：保留首块「段」，尾块保留末字「三」
    return window.__ed._deleteBlockRangeByOffset(0, 2, '段', '三');
  })()`);
  await wait(250);
  const delOut = await js(`JSON.stringify({
    src: window.__ed.getContent(),
    blocks: document.querySelectorAll('#editor .md-block').length
  })`);
  const dr = JSON.parse(delOut);
  check('跨块删除返回成功', delRes === true, String(delRes));
  check('跨块删除合并为单块', dr.blocks === 1, JSON.stringify(dr));
  check('跨块删除保留首尾文字', dr.src === '段三', JSON.stringify(dr));

  // 验证 keydown 拦截：非跨块选区不拦截
  await js(`window.__ed.setContent('段落一\\n\\n段落二'); true`);
  await wait(150);
  const singleBlock = await js(`(function(){
    const b = document.querySelector('#editor .md-block');
    const r = document.createRange(); r.selectNodeContents(b.firstChild);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    const evt = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true });
    b.dispatchEvent(evt);
    return evt.defaultPrevented;
  })()`);
  check('单块内选区不触发跨块拦截', singleBlock === false, String(singleBlock));

  // ===== 3) 单行普通文本 Backspace 不受影响 =====
  await js(`window.__ed.setContent('第一行\\n\\n第二行'); true`);
  await wait(150);
  const single = await js(`(function(){
    const blocks = Array.from(document.querySelectorAll('#editor .md-block'));
    const b = blocks[1];
    const r = document.createRange(); r.selectNodeContents(b.firstChild);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    const evt = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
    b.dispatchEvent(evt);
    return { prevented: evt.defaultPrevented };
  })()`);
  check('单块内删除不触发跨块拦截', single.prevented === false, JSON.stringify(single));

  log('RESULT: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
