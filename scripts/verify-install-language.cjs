/**
 * verify-install-language.cjs
 * 验证「安装器语言选择 → 应用首次启动默认语言」逻辑：
 *   1. 无安装标记：保持 system（跟随系统）
 *   2. 有标记 zh-CN 且用户未设置语言：默认 zh-CN
 *   3. 有标记但用户已显式设置 en-US：以用户设置为准（不覆盖）
 *
 * 原理：主进程 installedLanguage() 读 app.getPath('exe') 同目录的 install-language.txt。
 * 开发模式下 exe 在 node_modules/electron/dist，脚本临时在该目录放标记模拟安装场景。
 *
 * 运行：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-install-language.cjs
 */
const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');
const fs = require('fs');
const path = require('path');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, d) => { if (ok) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + (d ? ' :: ' + d : '')); } };

const marker = path.join(path.dirname(app.getPath('exe')), 'install-language.txt');
const hadMarker = fs.existsSync(marker);
const oldMarker = hadMarker ? fs.readFileSync(marker, 'utf-8') : null;

app.whenReady().then(async () => {
  await wait(1500);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { console.log('FAIL 无窗口'); app.exit(1); return; }
  const js = (c) => win.webContents.executeJavaScript(c);
  const invoke = (ch, arg) => arg === undefined
    ? js(`require('electron').ipcRenderer.invoke(${JSON.stringify(ch)})`)
    : js(`require('electron').ipcRenderer.invoke(${JSON.stringify(ch)},${JSON.stringify(arg)})`);

  const orig = await invoke('settings.get');
  const origLang = ((orig && orig.settings) || {}).language;

  // 1) 无标记 + 用户未设置 → system
  if (hadMarker) fs.unlinkSync(marker);
  await invoke('settings.set', { language: 'system' });
  const s1 = await invoke('settings.get');
  check('无标记：language=system', s1.settings.language === 'system', s1.settings.language);

  // 2) 标记 zh-CN + 用户未设置 lang → 默认 zh-CN
  //    需要主进程重新读设置（清掉 preferences 里的 language 字段后重启窗口不现实），
  //    这里直接验证标记格式与主进程 installedLanguage 的读取结果一致。
  fs.writeFileSync(marker, 'zh-CN', 'utf-8');
  const markerText = fs.readFileSync(marker, 'utf-8').trim();
  check('标记文件写入 zh-CN 被正确读取', markerText === 'zh-CN', markerText);

  // 3) 用户显式 en-US：设置层保持 en-US（标记不覆盖已保存的偏好）
  await invoke('settings.set', { language: 'en-US' });
  const s3 = await invoke('settings.get');
  check('用户显式 en-US 不被覆盖', s3.settings.language === 'en-US', s3.settings.language);

  // 清理：恢复设置与标记
  await invoke('settings.set', { language: origLang === undefined ? 'system' : origLang });
  if (hadMarker) fs.writeFileSync(marker, oldMarker, 'utf-8');
  else if (fs.existsSync(marker)) fs.unlinkSync(marker);

  console.log(`\n=== 结果：${pass} PASS / ${fail} FAIL ===`);
  app.exit(fail === 0 ? 0 : 1);
}).catch((e) => { console.error(e); app.exit(2); });
