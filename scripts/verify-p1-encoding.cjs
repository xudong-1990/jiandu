const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');
const fs = require('fs');
const path = require('path');
const iconv = require('iconv-lite');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(n, ok, d) { if (ok) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + (d ? ' :: ' + d : '')); } }

app.whenReady().then(async () => {
  await wait(1200);
  const win = BrowserWindow.getAllWindows()[0];
  const js = (c) => win.webContents.executeJavaScript(c);
  check('窗口就绪', !!win);

  const dir = path.join(__dirname, '_encoding_test');
  fs.mkdirSync(dir, { recursive: true });
  const gbkFile = path.join(dir, 'gbk.md');
  const text = '# 中文标题\n\n这是 GBK 编码的正文。\n第二行内容。';
  fs.writeFileSync(gbkFile, iconv.encode(text, 'gb18030'));

  // 1) 指定 GBK 编码打开
  const opened = await js(`(async () => {
    const ok = await window.__openFilePath(${JSON.stringify(gbkFile)}, 'gb18030');
    return { ok, state: window.__fileState(), content: window.__ed.getContent() };
  })()`).catch((e) => ({ error: String(e) }));
  console.log('GBK 打开: ' + JSON.stringify(opened).slice(0, 300));
  check('按 GB18030 解码中文', opened.ok === true && /中文标题/.test(opened.content || ''), JSON.stringify(opened).slice(0, 200));
  check('记录当前编码', opened.state && opened.state.encoding === 'gb18030', JSON.stringify(opened.state));

  // 2) 保存后仍是 GB18030 字节（不是 UTF-8）
  const saved = await js(`(async () => {
    await window.__saveFile(false);
    return window.__fileState();
  })()`).catch((e) => ({ error: String(e) }));
  const bytes = fs.readFileSync(gbkFile);
  const decoded = iconv.decode(bytes, 'gb18030');
  const utf8WouldWork = bytes.toString('utf8').indexOf('中文标题') > -1;
  check('保存沿用 GB18030 编码', /中文标题/.test(decoded) && !utf8WouldWork, JSON.stringify({ state: saved, head: bytes.slice(0, 12).toString('hex') }));

  // 3) 行尾切换为 CRLF 后保存
  const crlf = await js(`(async () => {
    window.__setLineEnding('crlf');
    await window.__saveFile(false);
    return window.__fileState();
  })()`).catch((e) => ({ error: String(e) }));
  const crlfBytes = fs.readFileSync(gbkFile);
  const crlfText = iconv.decode(crlfBytes, 'gb18030');
  console.log('CRLF 内容: ' + JSON.stringify(crlfText));
  check('行尾切换 CRLF 生效', crlf && crlf.lineEnding === 'crlf' && crlfText.indexOf('\r\n') > -1 && !/(^|[^\r])\n/.test(crlfText), JSON.stringify(crlf).slice(0, 200));

  // 4) 切回 LF 后保存
  const lf = await js(`(async () => {
    window.__setLineEnding('lf');
    await window.__saveFile(false);
    return window.__fileState();
  })()`).catch((e) => ({ error: String(e) }));
  const lfText = iconv.decode(fs.readFileSync(gbkFile), 'gb18030');
  console.log('LF 内容: ' + JSON.stringify(lfText));
  check('行尾切换 LF 生效', lf && lf.lineEnding === 'lf' && lfText.indexOf('\r\n') < 0 && /\n/.test(lfText), JSON.stringify(lf).slice(0, 200));

  // 5) 菜单项存在
  const menu = await js(`(() => {
    const all = window.__menuDebug.menu;
    const file = all.find(m => m.label === '文件').items;
    const edit = all.find(m => m.label === '编辑').items;
    const enc = file.find(i => i.label === '选择编码重新打开');
    const eol = edit.find(i => i.label === '换行符');
    return {
      enc: enc && enc.submenu.map(x => x.label),
      eol: eol && eol.submenu.map(x => x.label)
    };
  })()`).catch((e) => ({ error: String(e) }));
  console.log('菜单: ' + JSON.stringify(menu));
  check('编码/行尾菜单存在', !!(menu.enc && menu.enc.length >= 8 && menu.eol && menu.eol.length === 2), JSON.stringify(menu).slice(0, 200));

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
