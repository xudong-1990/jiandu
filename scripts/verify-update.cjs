/**
 * verify-update.cjs — 在线更新功能端到端验证
 *
 * 用本地 HTTP 服务模拟 GitHub Releases API 与安装包下载，
 * 验证「检查更新 → 发现新版本 → 下载 → 安装（测试模式）」整条链路。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const ROOT = path.resolve(__dirname, '..');
const USERDATA = path.join(ROOT, '.verify-userdata-update');
const DOWNLOADS = path.join(USERDATA, 'downloads');
const FAKE_EXE = Buffer.from('MZ-JIANDU-FAKE-INSTALLER-for-verification');

fs.rmSync(USERDATA, { recursive: true, force: true });
fs.mkdirSync(DOWNLOADS, { recursive: true });
app.setPath('userData', USERDATA);
app.setPath('downloads', DOWNLOADS);

let releasePayload = null;
const server = http.createServer((req, res) => {
  if (req.url === '/releases/latest') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(releasePayload));
    return;
  }
  if (req.url === '/Jiandu-9.9.9.exe') {
    res.writeHead(200, { 'Content-Type': 'application/x-msdownload', 'Content-Length': FAKE_EXE.length });
    res.end(FAKE_EXE);
    return;
  }
  res.writeHead(404);
  res.end();
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + JSON.stringify(detail) : '')); }
}

server.listen(0, '127.0.0.1', async () => {
  const port = server.address().port;
  const base = 'http://127.0.0.1:' + port;
  releasePayload = {
    tag_name: 'v9.9.9',
    name: ' Jiandu v9.9.9（测试）',
    html_url: base + '/releases/tag/v9.9.9',
    published_at: '2026-12-01T00:00:00Z',
    body: '测试发行说明',
    assets: [{
      name: 'Jiandu-9.9.9.exe',
      size: FAKE_EXE.length,
      browser_download_url: base + '/Jiandu-9.9.9.exe'
    }]
  };
  process.env.JIANDU_UPDATE_API = base + '/releases/latest';
  process.env.JIANDU_UPDATE_TEST = '1';
  process.env.JIANDU_NO_AUTO_UPDATE = '1';

  require('../src/main/main.js');

  await app.whenReady();
  await wait(1500);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { console.log('FAIL no browser window'); server.close(); app.exit(1); return; }
  const js = (code) => win.webContents.executeJavaScript(code);

  try {
    const initial = await js(`(() => ({
      button: !!document.getElementById('update-check'),
      status: document.getElementById('update-status').textContent,
      installHidden: document.getElementById('update-install').hidden,
      autoPref: !!document.getElementById('general-auto-update')
    }))()`);
    check('关于弹窗含检查更新按钮', initial.button === true, initial);
    check('关于弹窗含自动检查偏好项', initial.autoPref === true, initial);
    check('初始状态文案正确', initial.status === '尚未检查更新。', initial);
    check('未检查时升级按钮隐藏', initial.installHidden === true, initial);

    await js(`document.getElementById('update-check').click(); true`);
    await wait(1000);
    const found = await js(`(() => ({
      status: document.getElementById('update-status').textContent,
      latest: document.getElementById('update-latest').textContent,
      current: document.getElementById('update-current').textContent,
      installHidden: document.getElementById('update-install').hidden,
      link: document.getElementById('update-release').href
    }))()`);
    check('发现新版本提示', found.status === '发现新版本 9.9.9', found);
    check('版本号已更新', found.latest === '9.9.9' && /^\d+\.\d+\.\d+$/.test(found.current), found);
    check('升级按钮显示', found.installHidden === false, found);
    check('发行说明链接来自接口', found.link.includes('/releases/tag/v9.9.9'), found);

    await js(`document.getElementById('update-install').click(); true`);
    await wait(1200);
    const installed = await js(`document.getElementById('update-status').textContent`);
    check('下载安装完成状态', installed === '安装程序已启动，简牍即将退出。', installed);
    const target = path.join(DOWNLOADS, 'Jiandu-9.9.9.exe');
    check('安装包下载到下载目录', fs.existsSync(target) && fs.readFileSync(target).equals(FAKE_EXE), {
      exists: fs.existsSync(target), size: fs.existsSync(target) ? fs.statSync(target).size : 0
    });

    // 版本不更新时：隐藏升级按钮并提示已是最新版本
    releasePayload = Object.assign({}, releasePayload, { tag_name: 'v0.0.1' });
    await js(`document.getElementById('update-check').click(); true`);
    await wait(900);
    const upToDate = await js(`(() => ({
      status: document.getElementById('update-status').textContent,
      installHidden: document.getElementById('update-install').hidden
    }))()`);
    check('旧版本提示已是最新', upToDate.status === '已是最新版本', upToDate);
    check('无更新时升级按钮隐藏', upToDate.installHidden === true, upToDate);

    // 英文文案存在（静态字典检查）
    const dict = require('../src/renderer/i18n-dict');
    check('英文译文完整', dict.lookup('检查更新') === 'Check for Updates'
      && dict.lookup('下载并升级') === 'Download & Upgrade'
      && dict.lookup('发现新版本 {version}', '').includes('{version}'), null);

    console.log('RESULT: ' + pass + ' PASS / ' + fail + ' FAIL');
  } catch (e) {
    console.log('ERROR: ' + (e && e.stack || e));
    fail++;
  } finally {
    server.close();
    app.exit(fail ? 1 : 0);
  }
});
