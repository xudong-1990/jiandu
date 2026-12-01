/**
 * 验证：启动时不再显示欢迎文档，且旧版遗留的欢迎草稿会被自动清理。
 *
 * 覆盖：
 *   1) 启动窗口内容为空白，标题为「未命名 - 简牍」
 *   2) 不会弹出「恢复草稿」确认框
 *   3) 旧版欢迎草稿被删除
 *   4) 真实未保存草稿不受影响
 *
 * 运行：
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-no-welcome.cjs
 */
const { app, BrowserWindow } = require('electron');

const USER_DATA = 'D:/Projects/jiandu/.verify-userdata-nowelcome';
app.setPath('userData', USER_DATA);

const fs = require('fs');
const path = require('path');

fs.rmSync(USER_DATA, { recursive: true, force: true });
const draftsDir = path.join(app.getPath('userData'), 'jiandu', 'drafts');
fs.mkdirSync(draftsDir, { recursive: true });

const legacyDraft = {
  filePath: '',
  content: [
    '# 欢迎',
    '',
    '这是一个**学习用途**的 Markdown 编辑器重建版。预览区可以直接编辑。',
    '',
    '## 已复现的核心行为',
    '',
    '- 同页块级所见即所得渲染'
  ].join('\n'),
  title: '未命名 - 简牍',
  savedAt: Date.now()
};
fs.writeFileSync(path.join(draftsDir, 'untitled.json'), JSON.stringify(legacyDraft, null, 2), 'utf-8');

const realDraftPath = path.join(app.getPath('userData'), 'real-note.md');
fs.writeFileSync(realDraftPath, '# 原始文档\n', 'utf-8');
const realDraft = {
  filePath: realDraftPath,
  content: '# 我自己的未保存草稿\n\n这段内容必须保留。',
  title: 'real-note.md',
  savedAt: Date.now()
};
const crypto = require('crypto');
function fileKey(p) {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}
const realKey = crypto.createHash('md5').update(fileKey(realDraftPath)).digest('hex');
fs.writeFileSync(path.join(draftsDir, realKey + '.json'), JSON.stringify(realDraft, null, 2), 'utf-8');

// 在任何窗口创建前注册，尽早覆盖 renderer 的 confirm，避免残留草稿阻塞自动化。
app.on('browser-window-created', (event, win) => {
  win.webContents.once('dom-ready', () => {
    win.webContents.executeJavaScript(`
      window.__confirmCount = 0;
      window.confirm = () => { window.__confirmCount += 1; return true; };
      true
    `).catch(() => {});
  });
});

require('../src/main/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}

app.whenReady().then(async () => {
  await wait(1800);
  const win = BrowserWindow.getAllWindows()[0];
  check('启动窗口就绪', !!win);
  if (!win) { app.exit(1); return; }

  const state = await win.webContents.executeJavaScript(`(() => ({
    title: document.title,
    source: window.__ed ? window.__ed.source : null,
    editorText: document.getElementById('editor').textContent,
    heading: !!document.querySelector('#editor h1'),
    confirmCount: window.__confirmCount || 0
  }))()`).catch((e) => ({ error: e.message }));
  console.log('启动状态: ' + JSON.stringify(state));

  check('启动为空白文档', state.source === '' && !state.heading, JSON.stringify(state));
  check('标题为未命名', /未命名/.test(state.title || ''), String(state.title));
  check('未弹出草稿恢复确认框', state.confirmCount === 0, 'confirmCount=' + state.confirmCount);

  const legacyGone = !fs.existsSync(path.join(draftsDir, 'untitled.json'));
  const realKept = fs.existsSync(path.join(draftsDir, realKey + '.json'));
  check('旧欢迎草稿已清理', legacyGone);
  check('真实草稿未被清理', realKept);

  const list = await win.webContents.executeJavaScript(
    `require('electron').ipcRenderer.invoke('draft.list')`
  ).catch(() => null);
  const drafts = list && list.drafts ? list.drafts : [];
  check('草稿列表不含旧欢迎草稿', !drafts.some((d) => /学习用途|已复现的核心行为/.test(d.title || '')), JSON.stringify(drafts));

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
