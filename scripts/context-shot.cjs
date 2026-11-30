const { app, BrowserWindow } = require('electron');
const fs = require('fs');
require('../src/main/main.js');

app.whenReady().then(async () => {
  await new Promise((r) => setTimeout(r, 1200));
  const win = BrowserWindow.getAllWindows()[0];
  await win.webContents.executeJavaScript(`(() => {
    const p = document.querySelector('#editor p');
    const sel = window.getSelection();
    const r = document.createRange();
    r.selectNodeContents(p);
    sel.removeAllRanges(); sel.addRange(r);
    p.dispatchEvent(new MouseEvent('contextmenu', { clientX: 300, clientY: 260, bubbles: true, cancelable: true }));
    const row = Array.from(document.querySelectorAll('#editor-context-menu > .menu-item.has-sub')).find((e) => e.textContent.indexOf('段落') > -1);
    row.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    return true;
  })()`);
  await new Promise((r) => setTimeout(r, 300));
  const img = await win.webContents.capturePage();
  fs.writeFileSync('D:/Projects/jiandu/context-menu-preview.png', img.toPNG());
  app.exit(0);
});
