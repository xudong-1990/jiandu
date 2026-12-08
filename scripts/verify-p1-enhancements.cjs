/**
 * verify-p1-enhancements.cjs — P1 体验增强验证
 *
 * 覆盖：
 *   1) 图片文件名中的方括号/空格不会生成坏 Markdown 链接；
 *   2) 插入本地图片支持一次选择多张；
 *   3) 查找替换支持正则捕获组（$1 / $2）；
 *   4) 导出 HTML 时本地图片被内嵌为 data URL，远程图片保持不变；
 *   5) macOS 通用包配置与性能基准脚本已就位。
 *
 * 运行：
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-p1-enhancements.cjs
 */
const { app, BrowserWindow } = require('electron');

const USER_DATA = 'D:/Projects/jiandu/.verify-userdata-p1';
app.setPath('userData', USER_DATA);
const fs = require('fs');
const os = require('os');
const path = require('path');

fs.rmSync(USER_DATA, { recursive: true, force: true });
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jiandu-p1-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/wFfQ4kAAAAASUVORK5CYII=', 'base64');
fs.writeFileSync(path.join(TMP_DIR, 'test.png'), PNG);

require('../src/main/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + JSON.stringify(detail) : '')); }
}

app.whenReady().then(async () => {
  await wait(1200);
  const win = BrowserWindow.getAllWindows()[0];
  check('窗口就绪', !!win);
  const js = (code) => win.webContents.executeJavaScript(code);

  // ---- 1. 图片路径转义 ----
  const escaped = await js(`(() => {
    const s = window.__imageSettings;
    return {
      alt: s.escapeAltText('a[b]c'),
      dest: s.formatDestination('C:/图片/a b.png'),
      plain: s.formatDestination('C:/图片/a-b.png')
    };
  })()`);
  check('方括号在链接文本中转义', escaped.alt === 'a\\[b\\]c', escaped);
  check('含空格路径用尖括号包裹', escaped.dest === '<C:/图片/a b.png>', escaped);
  check('普通路径不加尖括号', escaped.plain === 'C:/图片/a-b.png', escaped);

  // ---- 2. 多图插入开关（源码断言） ----
  const imageSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'image-settings.js'), 'utf8');
  check('本地图片支持多选', /properties:\s*\['openFile',\s*'multiSelections'\]/.test(imageSource), null);

  // ---- 3. 正则捕获组替换 ----
  const replaced = await js(`(() => {
    window.__ed.setContent('abc 123');
    const f = window.__findReplace;
    f.regex = true;
    f.input.value = '(\\\\w+)\\\\s+(\\\\d+)';
    f.replaceInput.value = '$2-$1';
    f.search();
    const hits = f.hits.length;
    const ok = f.replaceCurrent();
    return { hits, ok, content: window.__ed.getContent() };
  })()`);
  check('正则命中', replaced.hits === 1, replaced);
  check('替换结果支持 $2-$1', replaced.ok === true && replaced.content.indexOf('123-abc') !== -1, replaced);

  // ---- 4. 导出图片内嵌 ----
  const inlined = await js(`(async () => {
    const html = '<img src="test.png"><img src="https://example.com/a.png">';
    const r = await require('electron').ipcRenderer.invoke('export.inlineImages', {
      html, baseDir: ${JSON.stringify(TMP_DIR)}
    });
    return r;
  })()`);
  check('导出内嵌接口成功', inlined.ok === true, inlined);
  check('本地图片转为 data URL', /data:image\/png;base64,/.test(inlined.html || ''), inlined);
  check('远程图片保持不变', /https:\/\/example\.com\/a\.png/.test(inlined.html || ''), inlined);

  const appSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
  check('HTML 标题已转义', /function escapeHTMLText/.test(appSource) && /const title = escapeHTMLText/.test(appSource), null);

  // ---- 5. 平台与基准配置 ----
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const arches = (pkg.build.mac.target || []).map((t) => t.arch || []).flat();
  check('macOS 同时构建 x64/arm64', arches.indexOf('x64') !== -1 && arches.indexOf('arm64') !== -1, arches);
  check('macOS 开启 hardenedRuntime', pkg.build.mac.hardenedRuntime === true, pkg.build.mac);
  check('存在通用包脚本', !!pkg.scripts['dist:mac:universal'], pkg.scripts);
  check('存在大文档基准脚本', fs.existsSync(path.join(__dirname, 'bench-large-file.cjs')), null);

  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
}).catch((e) => { console.error(e); app.exit(1); });
