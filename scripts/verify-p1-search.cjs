const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(n, ok, d) { if (ok) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + (d ? ' :: ' + d : '')); } }
app.whenReady().then(async () => {
  await wait(1200);
  const win = BrowserWindow.getAllWindows()[0];
  const js = (c) => win.webContents.executeJavaScript(c);
  check('窗口就绪', !!win);

  // 1) 全词匹配：搜索 "cat" 不应匹配 "category"
  const word = await js(`(async () => {
    window.__ed.setContent('# 测试\\n\\ncat category scatter cat.');
    window.__finder.open(false, 'cat');
    await new Promise(r => setTimeout(r, 120));
    const normal = window.__finder.hits.length;
    document.getElementById('searchpanel-word-option-btn').click();
    await new Promise(r => setTimeout(r, 120));
    const whole = window.__finder.hits.length;
    return { normal, whole };
  })()`);
  console.log('全词匹配: ' + JSON.stringify(word));
  check('普通匹配包含子串', word.normal === 4, JSON.stringify(word));
  check('全词匹配只匹配独立词', word.whole === 2, JSON.stringify(word));

  // 2) 正则：\d+ 匹配数字
  const regex = await js(`(async () => {
    document.getElementById('searchpanel-word-option-btn').click(); // 关全词
    window.__ed.setContent('# 测试 123\\n\\ncat 45 category scatter cat 67.');
    window.__finder.setQuery('\\\\d+');
    await new Promise(r => setTimeout(r, 120));
    document.getElementById('searchpanel-regex-option-btn').click();
    await new Promise(r => setTimeout(r, 120));
    return { hits: window.__finder.hits.length, regex: window.__finder.regex };
  })()`);
  console.log('正则: ' + JSON.stringify(regex));
  check('正则模式开启', regex.regex === true);
  check('正则匹配数字', regex.hits === 3, JSON.stringify(regex)); // 123 / 45 / 67

  // 3) 跨文件搜索：注入缓存后搜索
  const fs = require('fs'), path = require('path');
  const dir = path.join(__dirname, '_search_test');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.md'), '第一行\n关键词在这里\n第三行', 'utf-8');
  fs.writeFileSync(path.join(dir, 'b.md'), '没有匹配\n关键词也在\n', 'utf-8');
  const cross = await js(`(async () => {
    const dir = ${JSON.stringify(dir)};
    window.__fileManager.cacheFolder(dir);
    await new Promise(r => setTimeout(r, 600));
    const results = await window.__fileManager.searchContent('关键词');
    return { count: results.length, lines: results.map(r => r.line) };
  })()`);
  console.log('跨文件搜索: ' + JSON.stringify(cross));
  check('跨文件搜索找到匹配', cross.count === 2 && cross.lines.indexOf(2) > -1, JSON.stringify(cross));

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
