/**
 * verify-drag-selection.cjs — 验证鼠标拖选跨块建立选区与复制
 *
 * 覆盖：
 *   1) 用真实鼠标事件从标题块拖到段落块，选区确实跨块；
 *   2) 跨块拖选的 selectionToMarkdown 保留各块源码与空行分隔、无 UI 文字混入；
 *   3) 反向跨块拖选（末块 → 标题块）；
 *   4) 单块内拖选仍正常；
 *   5) 全选复制仍等于源码。
 *
 * 运行：
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-drag-selection.cjs
 */
const { app, BrowserWindow } = require('electron');

const USER_DATA = 'D:/Projects/jiandu/.verify-userdata-drag';
app.setPath('userData', USER_DATA);
require('fs').rmSync(USER_DATA, { recursive: true, force: true });

require('../src/main/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + JSON.stringify(detail) : '')); }
}

const DOC = [
  '# 通知模块改进方案：按工作时间投递',
  '状态：方案讨论稿（未实施）',
  '日期：2026-12-18',
  '涉及模块：sdk、server/notice、server/master-data',
  '',
  '1. 背景与需求',
  '',
  'PCA 系统有一类巡检任务，产生的通知不要求及时处理，在工作时间送达即可。',
  '',
  '```sql',
  'select * from notice_record where state = 1;',
  '```',
  '',
  '服务单实例部署为前提。',
].join('\n');

app.whenReady().then(async () => {
  await wait(1200);
  const win = BrowserWindow.getAllWindows()[0];
  const js = (code) => win.webContents.executeJavaScript(code);
  check('窗口就绪', !!win);

  await js(`(async () => {
    window.__ed.setContent(${JSON.stringify(DOC)});
    await new Promise(r => setTimeout(r, 250));
  })()`);

  const pts = await js(`(() => {
    const blocks = Array.from(window.__ed.container.querySelectorAll('.md-block'));
    function pointIn(block, offset) {
      const w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        if (n.nodeValue.trim().length > 10) {
          const r = document.createRange();
          r.setStart(n, offset); r.setEnd(n, offset + 1);
          const b = r.getBoundingClientRect();
          return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), text: n.nodeValue.slice(0, 20) };
        }
      }
      return null;
    }
    return {
      blockCount: blocks.length,
      from: pointIn(blocks[0], 5),
      mid: pointIn(blocks[1], 1),
      mid2: pointIn(blocks[1], 14),
      to: pointIn(blocks[3], 6),
      last: pointIn(blocks[blocks.length - 1], 4),
    };
  })()`);
  check('渲染出多个块', pts.blockCount >= 4, pts.blockCount);

  async function drag(a, b) {
    await js('window.getSelection().removeAllRanges()');
    await wait(80);
    const input = win.webContents;
    input.sendInputEvent({ type: 'mouseMove', x: a.x, y: a.y, buttons: [] });
    await wait(40);
    input.sendInputEvent({ type: 'mouseDown', x: a.x, y: a.y, button: 'left', clickCount: 1 });
    const steps = 14;
    for (let i = 1; i <= steps; i++) {
      const x = Math.round(a.x + (b.x - a.x) * i / steps);
      const y = Math.round(a.y + (b.y - a.y) * i / steps);
      input.sendInputEvent({ type: 'mouseMove', x, y, buttons: ['left'] });
      await wait(18);
    }
    input.sendInputEvent({ type: 'mouseUp', x: b.x, y: b.y, button: 'left', clickCount: 1 });
    await wait(120);
    return js(`(() => {
      const sel = window.getSelection();
      const range = sel.rangeCount ? sel.getRangeAt(0) : null;
      const blk = (node) => {
        if (!node) return null;
        const el = node.nodeType === 3 ? node.parentElement : node;
        return el && el.closest ? (el.closest('.md-block') || {}).dataset?.index ?? null : null;
      };
      return {
        collapsed: sel.isCollapsed,
        selLen: (sel.toString() || '').length,
        startBlock: range ? blk(range.startContainer) : null,
        endBlock: range ? blk(range.endContainer) : null,
        md: window.__ed.selectionToMarkdown(),
      };
    })()`);
  }

  // 1) 正向跨块拖选：标题块 → 段落块
  const forward = await drag(pts.from, pts.to);
  check('正向拖选非折叠', forward.collapsed === false && forward.selLen > 10, forward);
  check('正向拖选跨出起始块', forward.startBlock !== null && forward.endBlock !== null && Number(forward.endBlock) > Number(forward.startBlock), forward);
  check('正向拖选复制出多块源码', forward.md.indexOf('# 通知模块改进方案') >= 0 && forward.md.indexOf('日期：2026-12-18') >= 0 && forward.md.indexOf('\n\n') >= 0, forward.md);
  check('正向拖选无 UI 文字混入', forward.md.indexOf('select a language') < 0 && forward.md.indexOf('code-lang-label') < 0, forward.md);

  // 2) 反向跨块拖选：末块 → 标题块（浏览器按文档顺序规范化 start/end）
  const backward = await drag(pts.last, pts.from);
  check('反向拖选非折叠', backward.collapsed === false && backward.selLen > 10, backward);
  check('反向拖选跨出起始块', backward.startBlock !== null && backward.endBlock !== null && Number(backward.endBlock) > Number(backward.startBlock), backward);
  check('反向拖选复制出多块源码', backward.md.indexOf('# 通知模块改进方案') >= 0 && backward.md.indexOf('服务单实例部署为前提') >= 0, backward.md);

  // 3) 单块内拖选仍正常
  const single = await drag(pts.mid, pts.mid2);
  check('单块内拖选仍可建立选区', single.collapsed === false && single.selLen > 0 && single.startBlock === single.endBlock, single);

  // 4) 全选仍等于源码
  const all = await js(`(() => {
    const ed = window.__ed;
    const sel = window.getSelection();
    const r = document.createRange();
    r.selectNodeContents(ed.container);
    sel.removeAllRanges(); sel.addRange(r);
    return { md: ed.selectionToMarkdown(), source: ed.getContent() };
  })()`);
  check('全选复制仍等于源码', all.md === all.source, { mdLen: all.md.length, srcLen: all.source.length });

  console.log(`结果: ${pass} PASS / ${fail} FAIL`);
  app.exit(fail ? 1 : 0);
}).catch((e) => { console.error(e); app.exit(1); });
