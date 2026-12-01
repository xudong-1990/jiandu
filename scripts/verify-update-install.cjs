/**
 * verify-update-install.cjs — 在线升级「启动安装程序」验证
 *
 * 用 Node + mock electron.shell 覆盖 installUpdate 的各类返回：
 *  - Windows 上必须走 shell.openPath（ShellExecute，可触发 UAC），不能用 spawn；
 *  - 任何失败都以 { ok:false } 返回，绝不抛出未捕获异常。
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jiandu-updater-'));
const FAKE_EXE = path.join(TMP, 'Jiandu-test.exe');
fs.writeFileSync(FAKE_EXE, 'fake installer');

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + JSON.stringify(detail) : '')); }
}

// --- mock electron 模块，使 updater.js 可在纯 Node 下加载 ---
const opened = [];
let openPathImpl = async () => '';
const electronMock = {
  app: { getPath: () => TMP },
  net: { request: () => { throw new Error('net should not be used by installUpdate'); } },
  shell: {
    openPath: (p) => { opened.push(p); return openPathImpl(p); }
  }
};
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return electronMock;
  return origLoad.apply(this, arguments);
};
const updaterPath = require.resolve('../src/main/updater');
delete require.cache[updaterPath];
const updater = require('../src/main/updater');
Module._load = origLoad;

(async () => {
  try {
    // 测试模式仍走 dryRun，保证既有端到端脚本不受影响
    process.env.JIANDU_UPDATE_TEST = '1';
    let r = await updater.installUpdate(FAKE_EXE);
    check('测试模式返回 dryRun', r.ok === true && r.dryRun === true, r);
    delete process.env.JIANDU_UPDATE_TEST;

    // 文件不存在
    r = await updater.installUpdate(path.join(TMP, 'not-found.exe'));
    check('文件不存在返回失败', r.ok === false && /not found/.test(r.error), r);

    // 正常启动：必须调用 shell.openPath
    opened.length = 0;
    openPathImpl = async () => '';
    r = await updater.installUpdate(FAKE_EXE);
    check('成功时调用 shell.openPath', r.ok === true && opened.length === 1 && opened[0] === FAKE_EXE, { r, opened });

    // 源码层面确认不再使用 spawn（CreateProcess 会因 UAC 清单报 EACCES）
    const source = fs.readFileSync(path.join(ROOT, 'src/main/updater.js'), 'utf8');
    check('不再使用 spawn 启动安装包', !/\bspawn\s*\(/.test(source), null);

    // 系统返回错误字符串（如 UAC 被取消）
    openPathImpl = async () => 'The operation was canceled by the user';
    r = await updater.installUpdate(FAKE_EXE);
    check('系统错误以 ok:false 返回', r.ok === false && /canceled/.test(r.error), r);

    // 异常被吞掉并转成返回值
    openPathImpl = async () => { throw new Error('boom'); };
    r = await updater.installUpdate(FAKE_EXE);
    check('异常不向外抛出', r.ok === false && /boom/.test(r.error), r);

    // 新增译文存在
    const dict = require('../src/renderer/i18n-dict');
    check('启动失败译文存在', dict.lookup('启动安装程序失败') === 'Failed to launch installer', null);
  } catch (e) {
    fail++;
    console.log('ERROR: ' + (e && e.stack || e));
  } finally {
    console.log('RESULT: ' + pass + ' PASS / ' + fail + ' FAIL');
    process.exit(fail ? 1 : 0);
  }
})();
