/**
 * 验证：把 .md 拖入已运行的软件窗口
 *  - 首次打开：走编辑器流程（菜单、预览模式、渲染、标题）
 *  - 重复打开同一文件：只显示原窗口，不新增实例
 *  - 不同文件：正常新开窗口
 *  - 拖放/页面导航触发的 file:// 默认行为被拦截
 */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const docA = path.join(os.tmpdir(), 'jiandu-drop-verify-a.md');
const docB = path.join(os.tmpdir(), 'jiandu-drop-verify-b.md');
fs.writeFileSync(docA, '# 拖放验证 A\n\n这是 **测试** 内容。\n', 'utf-8');
fs.writeFileSync(docB, '# 拖放验证 B\n\n第二个文档。\n', 'utf-8');

require('../src/main/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}
function windows() { return BrowserWindow.getAllWindows(); }
function urls() { return windows().map((w) => w.webContents.getURL()); }

async function dropFile(win, filePath, name) {
  await win.webContents.executeJavaScript(`(async () => {
    const file = new File([''], ${JSON.stringify(name)}, { type: 'text/markdown' });
    Object.defineProperty(file, 'path', { value: ${JSON.stringify(filePath)} });
    const dt = new DataTransfer();
    dt.items.add(file);
    document.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 200));
    return true;
  })()`);
  await wait(1000);
}

app.whenReady().then(async () => {
  await wait(1200);
  const startup = windows()[0];
  check('启动窗口存在', !!startup);
  if (!startup) { app.quit(); return; }

  // 1) 首次拖入：新开编辑器窗口并正确加载
  await startup.webContents.executeJavaScript(`(() => {
    const { ipcRenderer } = require('electron');
    const orig = ipcRenderer.invoke.bind(ipcRenderer);
    window.__invokes = [];
    ipcRenderer.invoke = (ch, ...a) => { window.__invokes.push(ch); return orig(ch, ...a); };
    return true;
  })()`);
  await dropFile(startup, docA, 'jiandu-drop-verify-a.md');
  check('首次拖入新开窗口', windows().length === 2, '窗口数=' + windows().length + ' ' + JSON.stringify(urls()));
  const editorWin = windows().find((w) => /blank=1/.test(w.webContents.getURL()));
  if (editorWin) {
    const state = await editorWin.webContents.executeJavaScript(`(() => ({
      title: document.title,
      url: location.href,
      menu: document.querySelectorAll('#menubar .menu-item, #menubar button').length,
      editorVisible: !document.getElementById('editor').hidden,
      sourceVisible: !document.getElementById('source-view').hidden,
      heading: document.querySelector('#editor h1') && document.querySelector('#editor h1').textContent,
      strong: document.querySelector('#editor strong') && document.querySelector('#editor strong').textContent,
      mode: document.getElementById('mode-label').textContent
    }))()`).catch((e) => ({ error: e.message }));
    console.log('新窗口状态: ' + JSON.stringify(state));
    check('新窗口仍是应用页面', /index\.html/.test(state.url || ''), state.url);
    check('菜单已渲染', state.menu > 0, 'menu=' + state.menu);
    check('预览模式而非源码', state.editorVisible === true && state.sourceVisible === false);
    check('标题为文档名', /jiandu-drop-verify-a\.md/.test(state.title || ''), state.title);
    check('Markdown 已渲染', /拖放验证 A/.test(state.heading || '') && state.strong === '测试', JSON.stringify(state));
  }
  console.log('首次拖入 IPC 通道: ' + JSON.stringify(await startup.webContents.executeJavaScript('window.__invokes')));

  // 2) 再次拖入同一文件：不新增实例
  await dropFile(startup, docA, 'jiandu-drop-verify-a.md');
  check('重复拖入不新增窗口', windows().length === 2, '窗口数=' + windows().length);
  const headingA = await editorWin.webContents.executeJavaScript(
    "document.querySelector('#editor h1') && document.querySelector('#editor h1').textContent"
  ).catch(() => '');
  check('重复拖入内容未被清空', /拖放验证 A/.test(headingA || ''), headingA);

  // 3) 文件关联/第二实例路径（IPC）再次打开同一文件：也不新增实例
  const opened = await startup.webContents.executeJavaScript(`require('electron').ipcRenderer.invoke('window.openFile', ${JSON.stringify(docA)})`);
  check('IPC 重复打开命中原窗口', opened.id === editorWin.id, JSON.stringify(opened) + ' vs ' + editorWin.id);
  check('IPC 重复打开不新增窗口', windows().length === 2, '窗口数=' + windows().length);

  // 4) 菜单打开路径切换当前文档：再次拖入也只显示原窗口
  await editorWin.webContents.executeJavaScript(`window.__setCurrentFile(${JSON.stringify(docB)})`);
  await dropFile(startup, docB, 'jiandu-drop-verify-b.md');
  check('菜单打开过的文档不重复开窗', windows().length === 2, '窗口数=' + windows().length);

  // 5) 真正不同的文档仍新开窗口
  const docC = path.join(os.tmpdir(), 'jiandu-drop-verify-c.md');
  fs.writeFileSync(docC, '# 文档 C\n', 'utf-8');
  await dropFile(startup, docC, 'jiandu-drop-verify-c.md');
  check('不同文档新开窗口', windows().length === 3, '窗口数=' + windows().length);

  // 6) 页面发起的 file:// 导航被拦截；已打开的文档不会重复开窗
  const beforeNav = windows().length;
  await startup.webContents.executeJavaScript(`location.href = 'file:///${docC.replace(/\\/g, '/')}'`).catch(() => {});
  await wait(1000);
  const firstStillApp = await startup.webContents.executeJavaScript('location.href').catch(() => '');
  check('file:// 导航被拦截', /index\.html/.test(firstStillApp), firstStillApp);
  check('导航到已打开文档不新增窗口', windows().length === beforeNav, beforeNav + ' -> ' + windows().length);

  try { [docA, docB, docC].forEach((f) => fs.unlinkSync(f)); } catch (e) {}
  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
