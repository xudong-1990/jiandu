/**
 * 验证 Typora 式标题标记两态与标题降级/重建：
 *   1) 常态（打开文档、失焦或失焦后再点击）显示左侧 hN 徽标，不挤占正文；
 *   2) 刚输入 ### + 空格触发标题时显示浅灰 ### 语法态，失焦后切回 hN 徽标；
 *   3) 光标在标题正文开头按 Backspace，仅移除标题样式、正文首字符不丢；
 *   4) 再次输入 ### + 空格重新触发标题；
 *   5) 「聚焦时显示源码」偏好关闭时隐藏标记，且任何状态切换都不产生正文位移。
 *
 * 运行：
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-heading-marker.cjs
 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const USER_DATA = 'D:/Projects/jiandu/.verify-userdata-headingmk';
app.setPath('userData', USER_DATA);
fs.rmSync(USER_DATA, { recursive: true, force: true });
require('../src/main/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + JSON.stringify(detail) : '')); }
}

const DOC = [
  '### 1 研发任务流程复活/退回',
  '',
  '**对接系统：**PingCode',
  '',
  '## 二级标题',
  '',
  '正文段落'
].join('\n');

app.whenReady().then(async () => {
  await wait(1400);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { check('窗口就绪', false); app.exit(1); return; }
  const js = (code) => win.webContents.executeJavaScript(code);
  check('窗口就绪', true);

  // 1) 常态徽标：绝对定位、不挤正文、聚焦前后不位移
  const r1 = await js(`(async () => {
    window.__ed.setContent(${JSON.stringify(DOC)});
    await new Promise(r => setTimeout(r, 250));
    const h3 = document.querySelector('#editor h3[data-marker]');
    const block = h3.closest('.md-block');
    const cs = getComputedStyle(h3, '::before');
    const editorPad = parseFloat(getComputedStyle(document.querySelector('#editor')).paddingLeft);
    const textLeft = () => {
      const node = Array.from(h3.childNodes).find(n => n.nodeType === 3 && n.textContent.trim());
      const rg = document.createRange(); rg.selectNodeContents(node);
      return rg.getBoundingClientRect().left;
    };
    const bodyLeft = document.querySelector('#editor p').getBoundingClientRect().left;
    block.blur();
    await new Promise(r => setTimeout(r, 60));
    const blurX = textLeft();
    const blur = { content: getComputedStyle(h3, '::before').content, opacity: getComputedStyle(h3, '::before').opacity };
    block.focus();
    await new Promise(r => setTimeout(r, 60));
    const focusX = textLeft();
    const focus = { content: getComputedStyle(h3, '::before').content, opacity: getComputedStyle(h3, '::before').opacity };
    return {
      position: cs.position, left: cs.left, editorPad, bodyLeft,
      blurX, focusX, blur, focus,
      h2Badge: document.querySelector('#editor h2').dataset.badge
    };
  })()`).catch((e) => ({ error: String(e && e.message || e) }));
  if (r1.error) check('常态徽标检查无异常', false, r1.error);
  else {
    check('徽标使用绝对定位', r1.position === 'absolute', r1.position);
    check('徽标位于左侧留白区', parseFloat(r1.left) < 0 && Math.abs(parseFloat(r1.left)) < r1.editorPad, r1);
    check('常态显示 h3 徽标', r1.blur.content === '"h3"' && r1.blur.opacity === '1', r1.blur);
    check('失焦后再点击仍显示 h3 徽标', r1.focus.content === '"h3"' && r1.focus.opacity === '1', r1.focus);
    check('各级标题徽标正确', r1.h2Badge === 'h2', r1.h2Badge);
    check('标题正文与段落左对齐', Math.abs(r1.focusX - r1.bodyLeft) < 0.5, { focusX: r1.focusX, bodyLeft: r1.bodyLeft });
    check('聚焦前后标题正文不位移', Math.abs(r1.blurX - r1.focusX) < 0.5, { blurX: r1.blurX, focusX: r1.focusX });
  }

  // 2) 输入 ### + 空格触发语法态 -> 失焦切回徽标态
  const r2 = await js(`(async () => {
    window.__ed.setContent('测试标题\\n\\n第二段');
    await new Promise(r => setTimeout(r, 180));
    const block = document.querySelector('#editor .md-block');
    block.focus();
    const node = block.querySelector('p').firstChild;
    const rg = document.createRange(); rg.setStart(node, 0); rg.collapse(true);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(rg);
    // 模拟输入 ### + 空格，走统一 input 同步与就地转换
    document.execCommand('insertText', false, '### ');
    block.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 180));
    const h = document.querySelector('#editor h3[data-marker]');
    const active = h && h.closest('.md-block');
    const syntaxState = {
      exists: !!active,
      attr: active && active.dataset.headingSyntax,
      focused: active && active.matches(':focus'),
      activeEl: document.activeElement && document.activeElement.className,
      marker: h && h.dataset.marker,
      badge: h && h.dataset.badge,
      content: h && getComputedStyle(h, '::before').content,
      opacity: h && getComputedStyle(h, '::before').opacity,
      source: window.__ed.getContent()
    };
    // 切换到别的块，触发 focusout 离开语法态
    document.querySelectorAll('#editor .md-block')[1].focus();
    await new Promise(r => setTimeout(r, 80));
    const badgeState = {
      attr: active.dataset.headingSyntax,
      content: getComputedStyle(h, '::before').content,
      opacity: getComputedStyle(h, '::before').opacity
    };
    active.focus();
    await new Promise(r => setTimeout(r, 80));
    return { syntaxState, badgeState, refocusContent: getComputedStyle(h, '::before').content };
  })()`).catch((e) => ({ error: String(e && e.message || e) }));
  if (r2.error) check('### 触发态检查无异常', false, r2.error);
  else {
    check('### + 空格触发 h3', r2.syntaxState.exists && /^### 测试标题/.test(r2.syntaxState.source), r2.syntaxState);
    check('触发时显示浅灰 ### 语法态', r2.syntaxState.attr === '1' && r2.syntaxState.content === '"### "' && r2.syntaxState.opacity === '1', r2.syntaxState);
    check('失焦后切回 h3 徽标', !r2.badgeState.attr && r2.badgeState.content === '"h3"', r2.badgeState);
    check('失焦后再点击仍为 h3 徽标', r2.refocusContent === '"h3"', r2.refocusContent);
  }

  // 3) 标题正文开头按 Backspace：移除标题样式，正文首字符保留
  const r3 = await js(`(async () => {
    const h = document.querySelector('#editor h3');
    const node = Array.from(h.childNodes).find(n => n.nodeType === 3);
    const rg = document.createRange(); rg.setStart(node, 0); rg.collapse(true);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(rg);
    const ev = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
    h.dispatchEvent(ev);
    await new Promise(r => setTimeout(r, 180));
    const block = document.querySelector('#editor .md-block');
    return {
      prevented: ev.defaultPrevented,
      type: block.dataset.type,
      text: block.textContent,
      source: window.__ed.getContent(),
      caretOffset: sel.anchorOffset
    };
  })()`).catch((e) => ({ error: String(e && e.message || e) }));
  if (r3.error) check('标题开头退格检查无异常', false, r3.error);
  else {
    check('标题开头退格已被拦截', r3.prevented, r3);
    check('降级为普通段落', r3.type === 'paragraph_open', r3);
    check('正文首字符未丢失', r3.text === '测试标题' && r3.source === '测试标题\n\n第二段', r3);
    check('光标保持在正文开头', r3.caretOffset === 0, r3.caretOffset);
  }

  // 4) 重新输入 ### + 空格又生效
  const r4 = await js(`(async () => {
    const block = document.querySelector('#editor .md-block');
    block.focus();
    const node = block.querySelector('p').firstChild;
    const rg = document.createRange(); rg.setStart(node, 0); rg.collapse(true);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(rg);
    document.execCommand('insertText', false, '### ');
    block.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 180));
    const h = document.querySelector('#editor h3');
    return { source: window.__ed.getContent(), marker: h && getComputedStyle(h, '::before').content };
  })()`).catch((e) => ({ error: String(e && e.message || e) }));
  if (r4.error) check('重新触发标题检查无异常', false, r4.error);
  else {
    check('重新输入 ### + 空格恢复 h3', /^### 测试标题/.test(r4.source), r4.source);
    check('重新触发后显示 ### 语法态', r4.marker === '"### "', r4.marker);
  }

  // 5) 「聚焦时显示源码」偏好关闭：隐藏标记，正文仍不位移
  const r5 = await js(`(async () => {
    document.body.classList.add('hide-source-marker');
    const h3 = document.querySelector('#editor h3[data-marker]');
    const block = h3.closest('.md-block');
    const node = Array.from(h3.childNodes).find(n => n.nodeType === 3 && n.textContent.trim());
    const rg = document.createRange(); rg.selectNodeContents(node);
    block.blur();
    await new Promise(r => setTimeout(r, 60));
    const blurX = rg.getBoundingClientRect().left;
    block.focus();
    await new Promise(r => setTimeout(r, 60));
    const focusX = rg.getBoundingClientRect().left;
    const opacity = getComputedStyle(h3, '::before').opacity;
    document.body.classList.remove('hide-source-marker');
    return { blurX, focusX, opacity };
  })()`).catch((e) => ({ error: String(e && e.message || e) }));
  if (r5.error) check('隐藏源码偏好检查无异常', false, r5.error);
  else {
    check('隐藏源码偏好下标记不可见', r5.opacity === '0', r5.opacity);
    check('隐藏源码偏好下正文不位移', Math.abs(r5.blurX - r5.focusX) < 0.5, r5);
  }

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
