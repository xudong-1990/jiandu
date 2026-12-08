/**
 * verify-p0-hardening.cjs — P0 稳定性加固验证
 *
 * 覆盖：
 *   1) 主进程 fs.writeFile / draft.save 走原子写（临时文件 + rename），目录内不残留 .tmp；
 *   2) 编码与行尾在原子写后仍然保持正确；
 *   3) 撤销/重做使用同一套历史入口，组合输入不会污染历史；
 *   4) 源码层面确认 IME 组合期历史保护与 compositionend 补记存在。
 *
 * 运行：
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-p0-hardening.cjs
 */
const { app, BrowserWindow, ipcMain } = require('electron');

const USER_DATA = 'D:/Projects/jiandu/.verify-userdata-hardening';
app.setPath('userData', USER_DATA);

const fs = require('fs');
const os = require('os');
const path = require('path');
const iconv = require('iconv-lite');

fs.rmSync(USER_DATA, { recursive: true, force: true });
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jiandu-hardening-'));

// 必须在隔离 userData 之后再加载主进程，避免草稿恢复弹窗/污染真实配置。
require('../src/main/main.js');

// 不允许自动更新/关闭提醒弹窗干扰自动化
app.on('browser-window-created', (event, win) => {
  win.webContents.once('dom-ready', () => {
    win.webContents.executeJavaScript(`
      window.confirm = () => true;
      window.alert = () => {};
    `).catch(() => {});
  });
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + JSON.stringify(detail) : '')); }
}
function tempFiles(dir) {
  try { return fs.readdirSync(dir).filter((n) => /\.tmp$/i.test(n)); } catch (_) { return []; }
}

app.whenReady().then(async () => {
  await wait(1200);
  const win = BrowserWindow.getAllWindows()[0];
  const js = (code) => win.webContents.executeJavaScript(code);
  check('窗口就绪', !!win);

  // ---- 1. 原子保存：普通文档 ----
  const target = path.join(TMP_DIR, '原子保存.md');
  fs.writeFileSync(target, '旧内容', 'utf-8');
  const first = await js(`(async () => {
    const r = await require('electron').ipcRenderer.invoke('fs.writeFile', ${JSON.stringify(target)}, '第一行\\n第二行', { encoding: 'utf-8', lineEnding: 'lf' });
    return r;
  })()`);
  check('首次原子写入成功', first.ok === true, first);
  check('内容正确且旧内容已替换', fs.readFileSync(target, 'utf-8') === '第一行\n第二行', fs.readFileSync(target, 'utf-8'));
  check('首次写入无临时文件残留', tempFiles(TMP_DIR).length === 0, tempFiles(TMP_DIR));

  const second = await js(`(async () => {
    const r = await require('electron').ipcRenderer.invoke('fs.writeFile', ${JSON.stringify(target)}, '中文\\nGBK', { encoding: 'gbk', lineEnding: 'crlf' });
    return r;
  })()`);
  check('覆盖写入成功', second.ok === true, second);
  const gbkBytes = fs.readFileSync(target);
  check('GBK 编码保持正确', iconv.decode(gbkBytes, 'gbk').replace(/\r\n/g, '\n') === '中文\nGBK', iconv.decode(gbkBytes, 'gbk'));
  check('覆盖写入无临时文件残留', tempFiles(TMP_DIR).length === 0, tempFiles(TMP_DIR));

  // ---- 2. 原子保存：草稿 ----
  const draftPayload = { filePath: path.join(TMP_DIR, '草稿.md'), content: '# 草稿内容\n', title: '草稿.md' };
  const draftRes = await js(`(async () => {
    return await require('electron').ipcRenderer.invoke('draft.save', ${JSON.stringify(draftPayload)});
  })()`);
  check('草稿原子写入成功', draftRes.ok === true, draftRes);
  const draftsDir = path.join(app.getPath('userData'), 'jiandu', 'drafts');
  const draftFiles = fs.readdirSync(draftsDir).filter((n) => n.endsWith('.json'));
  check('草稿文件已落盘', draftFiles.length === 1, draftFiles);
  check('草稿写入无临时文件残留', tempFiles(draftsDir).length === 0, tempFiles(draftsDir));

  // ---- 3. 撤销 / 重做 ----
  const historyReady = await js(`(() => {
    window.__ed.setContent('# 历史测试\\n\\n原始内容');
    window.__history.reset();
    return { hasHistory: !!window.__history, canUndo: window.__history.canUndo() };
  })()`);
  check('历史调试入口可用', historyReady.hasHistory === true && historyReady.canUndo === false, historyReady);

  const mutated = await js(`(() => {
    window.__ed.setContent('# 历史测试\\n\\n原始内容 + 新增');
    return window.__ed.getContent();
  })()`);
  await wait(400);
  const beforeUndo = await js(`({ canUndo: window.__history.canUndo(), content: window.__ed.getContent() })`);
  check('修改进入撤销栈', beforeUndo.canUndo === true && /新增/.test(beforeUndo.content), beforeUndo);

  const undone = await js(`(() => {
    const ok = window.__history.undo();
    return { ok, content: window.__ed.getContent(), canRedo: window.__history.canRedo() };
  })()`);
  check('撤消恢复到上一快照', undone.ok === true && !/新增/.test(undone.content) && undone.canRedo === true, undone);

  const redone = await js(`(() => {
    const ok = window.__history.redo();
    return { ok, content: window.__ed.getContent(), canUndo: window.__history.canUndo() };
  })()`);
  check('重做恢复到修改后快照', redone.ok === true && /新增/.test(redone.content) && redone.canUndo === true, redone);

  // ---- 4. IME 历史保护（源码断言） ----
  const appSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
  check('组合期跳过历史记录', /if\s*\(!force\s*&&\s*isComposing\(\)\)/.test(appSource), null);
  check('compositionend 后补记历史', /addEventListener\('compositionend'[\s\S]{0,160}scheduleHistory/.test(appSource), null);
  const mainSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  check('文档保存使用原子写', /await atomicWriteFile\(filePath, encodeText/.test(mainSource), null);
  check('草稿保存使用原子写', /await atomicWriteFile\(target, JSON\.stringify/.test(mainSource), null);

  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
}).catch((e) => {
  console.error(e);
  app.exit(1);
});
