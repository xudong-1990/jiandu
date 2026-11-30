const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');
const wait=(ms)=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
  await wait(1200);
  const win=BrowserWindow.getAllWindows()[0];
  const js=(c)=>win.webContents.executeJavaScript(c);
  const r=await js(`(()=>{
    const src='| A | B | C |\\n| --- | --- | --- |\\n| 1 | 2 | 3 |';
    return window.__ed._parseBlocks(src).map(b=>({type:b.type,src:b.src.slice(0,120)}));
  })()`);
  console.log('RESULT '+JSON.stringify(r).slice(0,800));
  app.exit(0);
});
