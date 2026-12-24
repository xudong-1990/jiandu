/**
 * 验证：中文/全角标点紧跟闭合 ** 时仍渲染加粗，且源码往返稳定。
 * 例如 PingCode / Typora 粘贴出的「**对接系统：**PingCode」。
 *
 * 运行：
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-cjk-emphasis.cjs
 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const USER_DATA = 'D:/Projects/jiandu/.verify-userdata-cjkem';
app.setPath('userData', USER_DATA);
fs.rmSync(USER_DATA, { recursive: true, force: true });
require('../src/main/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + JSON.stringify(detail) : '')); }
}

const SRC = [
  '**对接系统：**PingCode',
  '',
  '**appId（PingCode 专用）：**APPID_EXAMPLE_0001',
  '',
  '**说明，**后续内容；**注意。**末尾'
].join('\n\n');

const HTML = '<p><strong>对接系统：</strong>PingCode</p><p><strong>appId（PingCode 专用）：</strong>APPID_EXAMPLE_0001</p>';

app.whenReady().then(async () => {
  await wait(1400);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { check('窗口就绪', false); app.exit(1); return; }
  const js = (code) => win.webContents.executeJavaScript(code);
  check('窗口就绪', true);

  // 1) 直接载入源码渲染
  const r1 = await js(`(async () => {
    const EXPECT = ${JSON.stringify(SRC)};
    window.__ed.setContent(EXPECT);
    await new Promise(r => setTimeout(r, 250));
    return {
      source: window.__ed.getContent(),
      html: document.querySelector('#editor').innerHTML,
      expect: EXPECT,
      strong: Array.from(document.querySelectorAll('#editor strong')).map(n => n.textContent)
    };
  })()`).catch((e) => ({ error: String(e && e.message || e) }));
  if (r1.error) check('中文标点加粗渲染无异常', false, r1.error);
  else {
    check('中文冒号后闭合 ** 渲染为 strong', r1.strong.includes('对接系统：'), r1.strong);
    check('中文括号+冒号后闭合 ** 渲染为 strong', r1.strong.includes('appId（PingCode 专用）：'), r1.strong);
    check('中文逗号/句号后闭合 ** 渲染为 strong', r1.strong.includes('说明，') && r1.strong.includes('注意。'), r1.strong);
    check('源码保持原样', r1.source === r1.expect, r1.source);
    check('DOM 无残留字面 **', !/\*\*/.test(r1.html), r1.html);
  }

  // 2) 编辑后源码往返稳定（在块内触发一次同步）
  const r2 = await js(`(async () => {
    const EXPECT = ${JSON.stringify(SRC)};
    const block = document.querySelector('#editor .md-block');
    block.focus();
    const range = document.createRange(); range.selectNodeContents(block); range.collapse(false);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    window.__ed._syncBlock(block, false);
    await new Promise(r => setTimeout(r, 120));
    return { source: window.__ed.getContent(), expect: EXPECT };
  })()`).catch((e) => ({ error: String(e && e.message || e) }));
  if (r2.error) check('源码往返无异常', false, r2.error);
  else check('DOM -> 源码往返不产生反斜杠', r2.source === r2.expect, r2);

  // 3) HTML-only 粘贴路径（PingCode 富文本）
  const r3 = await js(`(async () => {
    window.__ed.setContent('');
    await new Promise(r => setTimeout(r, 150));
    const block = document.querySelector('#editor .md-block');
    block.focus();
    const dt = new DataTransfer();
    dt.setData('text/html', ${JSON.stringify(HTML)});
    block.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
    await new Promise(r => setTimeout(r, 400));
    return {
      source: window.__ed.getContent(),
      strong: Array.from(document.querySelectorAll('#editor strong')).map(n => n.textContent)
    };
  })()`).catch((e) => ({ error: String(e && e.message || e) }));
  if (r3.error) check('HTML-only 粘贴无异常', false, r3.error);
  else {
    check('HTML-only 粘贴保留加粗标记', /\*\*对接系统：\*\*PingCode/.test(r3.source), r3.source);
    check('HTML-only 粘贴渲染为 strong', r3.strong.includes('对接系统：') && r3.strong.includes('appId（PingCode 专用）：'), r3.strong);
  }

  // 4) 不误伤 CommonMark 原有规则（英文标点/星号乘法仍需字面显示）
  const r4 = await js(`(async () => {
    const cases = ['2 * 3 * 4', '**bold**, next', '**bold!**text', '**中文：**内容'];
    const out = {};
    for (const c of cases) {
      window.__ed.setContent(c);
      await new Promise(r => setTimeout(r, 80));
      out[c] = document.querySelector('#editor .md-block').innerHTML;
    }
    return out;
  })()`).catch((e) => ({ error: String(e && e.message || e) }));
  if (r4.error) check('CommonMark 兼容性检查无异常', false, r4.error);
  else {
    check('星号乘法不误判为强调', !/<em>/.test(r4['2 * 3 * 4']) && !/<strong>/.test(r4['2 * 3 * 4']), r4['2 * 3 * 4']);
    check('英文标点后加粗正常', /<strong>bold<\/strong>, next/.test(r4['**bold**, next']), r4['**bold**, next']);
    check('ASCII 标点后仍遵循 CommonMark 严格规则', !/<strong>/.test(r4['**bold!**text']), r4['**bold!**text']);
    check('中文冒号后加粗正常', /<strong>中文：<\/strong>内容/.test(r4['**中文：**内容']), r4['**中文：**内容']);
  }

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
