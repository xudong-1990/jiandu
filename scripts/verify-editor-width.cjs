/**
 * 验证：正文宽度响应式（对齐 Typora 各主题宽屏断点）
 * 覆盖：各主题基准宽度、≥1400 / ≥1700 / ≥1800 断点、切换主题后重算、窄屏回归基准。
 * 运行：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-editor-width.cjs
 */
const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, ok, d) => { if (ok) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + (d ? ' :: ' + d : '')); } };

// 期望：主题 -> { 基准, 1400, 1700, 1800 }
const EXPECT = {
  github:    { base: 860, w1400: 1024, w1700: 1024, w1800: 1200 },
  light:     { base: 860, w1400: 1024, w1700: 1024, w1800: 1200 },
  whitey:    { base: 960, w1400: 1100, w1700: 1100, w1800: 1100 },
  newsprint: { base: 860, w1400: 914,  w1700: 914,  w1800: 914  },
  pixyll:    { base: 914, w1400: 1100, w1700: 1200, w1800: 1200 },
  night:     { base: 914, w1400: 1024, w1700: 1024, w1800: 1200 },
  dark:      { base: 860, w1400: 1024, w1700: 1024, w1800: 1200 },
};

// 用 CDP 设备指标覆盖视口宽度，返回 #editor 的计算 max-width（px）
async function measureAt(win, width) {
  const cdp = win.webContents.debugger;
  try { cdp.attach('1.2'); } catch (e) { /* 已附加 */ }
  await cdp.sendCommand('Emulation.setDeviceMetricsOverride', {
    width, height: 900, deviceScaleFactor: 1, mobile: false,
  });
  await wait(120);
  const v = await win.webContents.executeJavaScript(
    `parseFloat(getComputedStyle(document.getElementById('editor')).maxWidth)`
  );
  return Math.round(v);
}

app.whenReady().then(async () => {
  await wait(1600);
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { console.log('FAIL 无窗口'); app.exit(1); return; }
  const js = (c) => win.webContents.executeJavaScript(c);

  const orig = (await js(`JSON.stringify((function(){try{return JSON.parse(localStorage.getItem('preferences')||'{}')}catch(e){return {}}})())`));
  const setTheme = (t) => js(`document.body.dataset.theme=${JSON.stringify(t)}`);

  for (const [theme, exp] of Object.entries(EXPECT)) {
    await setTheme(theme);
    await wait(80);
    const base = await measureAt(win, 1280);
    const w1400 = await measureAt(win, 1400);
    const w1700 = await measureAt(win, 1700);
    const w1800 = await measureAt(win, 1850);
    check(`${theme} 基准(1280px)=${exp.base}px`, base === exp.base, `got ${base}`);
    check(`${theme} ≥1400px=${exp.w1400}px`, w1400 === exp.w1400, `got ${w1400}`);
    check(`${theme} ≥1700px=${exp.w1700}px`, w1700 === exp.w1700, `got ${w1700}`);
    check(`${theme} ≥1800px=${exp.w1800}px`, w1800 === exp.w1800, `got ${w1800}`);
  }

  // 主题切换后重算：github 在宽屏下应放大，night 同样放大
  await setTheme('github');
  const back = await measureAt(win, 1850);
  check('切换回 github 宽屏重算=1200px', back === 1200, `got ${back}`);

  // 清理 CDP 覆盖
  try { win.webContents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride'); } catch (e) {}

  console.log(`\n总计 PASS=${pass} FAIL=${fail}`);
  app.exit(fail === 0 ? 0 : 1);
}).catch((e) => { console.error('FATAL', e); app.exit(1); });
