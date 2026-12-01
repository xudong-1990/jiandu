/**
 * 验证：关闭窗口前有未保存修改时应弹框提醒；三个选项行为正确。
 *
 * 覆盖：
 *   1) 新文档/刚打开时 dirty=false，编辑后 dirty=true，保存后 dirty=false
 *   2) 取消 → 窗口保持打开
 *   3) 不保存 → 窗口关闭、原文件未被改动
 *   4) 保存 → 写入文件后窗口关闭
 *   5) 无修改 → 直接关闭，不弹框
 *   6) 对话框文案字典覆盖（中/英）
 *
 * 运行：
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-close-unsaved.cjs
 */
const { app, BrowserWindow, dialog } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

// 在主进程 require 之前替换对话框：main.js 拿到同一对象引用，属性调用会走到这里。
let mockResponse = 2;
const dialogCalls = [];
dialog.showMessageBox = async (win, opts) => {
  dialogCalls.push(opts || {});
  return { response: mockResponse };
};

require('../src/main/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jiandu-close-'));
const tmpFile = path.join(tmpDir, 'note.md');
fs.writeFileSync(tmpFile, '# 原始内容\n\n第一行\n', 'utf-8');

async function newBlankWindow() {
  const before = BrowserWindow.getAllWindows().length;
  const anyWin = BrowserWindow.getAllWindows()[0];
  await anyWin.webContents.executeJavaScript("require('electron').ipcRenderer.invoke('window.new')");
  for (let i = 0; i < 40; i++) {
    const all = BrowserWindow.getAllWindows();
    if (all.length > before) return all[all.length - 1];
    await wait(100);
  }
  return null;
}
const js = (win, code) => win.webContents.executeJavaScript(code);

app.whenReady().then(async () => {
  await wait(1500);
  const keeper = BrowserWindow.getAllWindows()[0]; // 保底窗口：测试期间不关，避免 app 退出
  if (!keeper) { check('窗口就绪', false); app.exit(1); return; }
  check('窗口就绪', true);

  // 测试窗口 1：脏状态机 + 取消 + 不保存
  let win = await newBlankWindow();
  if (!win) { check('测试窗口就绪', false); app.exit(1); return; }
  await wait(300);

  let st = await js(win, 'window.__docState()');
  check('新文档初始无未保存修改', st && st.dirty === false, JSON.stringify(st));

  await js(win, 'window.__ed.setContent("# 编辑后\\n\\n新内容"); true');
  await wait(200);
  st = await js(win, 'window.__docState()');
  check('编辑后标记为有未保存修改', st && st.dirty === true, JSON.stringify(st));

  // 取消：窗口保持打开
  dialogCalls.length = 0;
  mockResponse = 2;
  win.close();
  await wait(600);
  check('取消时弹出确认框', dialogCalls.length === 1, 'calls=' + dialogCalls.length);
  check('取消后窗口保持打开', !win.isDestroyed());

  // 不保存：原文件不变
  await js(win, `window.__setCurrentFile(${JSON.stringify(tmpFile)}); true`);
  await js(win, 'window.__ed.setContent("# 不该写入磁盘"); true');
  await wait(150);
  st = await js(win, 'window.__docState()');
  check('绑定文件后编辑为脏', st && st.dirty === true, JSON.stringify(st));

  dialogCalls.length = 0;
  mockResponse = 1;
  win.close();
  await wait(700);
  check('不保存时弹出确认框', dialogCalls.length === 1, 'calls=' + dialogCalls.length);
  check('不保存后窗口关闭', win.isDestroyed());
  check('不保存时原文件未被改动', fs.readFileSync(tmpFile, 'utf-8').indexOf('原始内容') >= 0);

  // 测试窗口 2：保存分支
  win = await newBlankWindow();
  if (!win) { check('保存测试窗口就绪', false); app.exit(1); return; }
  await wait(300);
  const target = path.join(tmpDir, 'saved.md');
  fs.writeFileSync(target, '# 旧\n', 'utf-8');
  await js(win, `window.__setCurrentFile(${JSON.stringify(target)}); true`);
  await js(win, 'window.__ed.setContent("# 保存成功\\n\\n内容A"); true');
  await wait(150);

  dialogCalls.length = 0;
  mockResponse = 0;
  win.close();
  await wait(900);
  check('保存时弹出确认框', dialogCalls.length === 1, 'calls=' + dialogCalls.length);
  check('保存后窗口关闭', win.isDestroyed());
  const savedText = fs.existsSync(target) ? fs.readFileSync(target, 'utf-8') : '';
  check('保存分支写入了文件内容', savedText.indexOf('保存成功') >= 0 && savedText.indexOf('内容A') >= 0, savedText.slice(0, 60));

  // 测试窗口 3：无修改直接关闭
  win = await newBlankWindow();
  if (!win) { check('无修改测试窗口就绪', false); app.exit(1); return; }
  await wait(400);
  dialogCalls.length = 0;
  mockResponse = 2;
  win.close();
  await wait(700);
  check('无修改时直接关闭', win.isDestroyed());
  check('无修改时不弹确认框', dialogCalls.length === 0, 'calls=' + dialogCalls.length);

  // 文案字典覆盖（主进程 mt 依赖同一字典）
  const { lookup } = require('../src/renderer/i18n-dict');
  check('字典含关闭提醒英文译文', /unsaved changes/i.test(lookup('文档「{name}」有未保存的修改，是否保存？') || ''));
  check('字典含「不保存」译文', lookup('不保存') === "Don't Save");

  console.log(`\n结果: ${pass} PASS / ${fail} FAIL`);
  if (!keeper.isDestroyed()) keeper.destroy();
  await wait(200);
  app.exit(fail ? 1 : 0);
}).catch((e) => {
  console.error('验证异常:', e && e.stack || e);
  app.exit(1);
});
