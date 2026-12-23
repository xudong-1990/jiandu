/**
 * verify-copy-markdown.cjs — 验证「复制 Markdown 到 PingCode」修复
 *
 * 覆盖：
 *   1) 全选复制的 Markdown 源码等于文档源码（保留 # / 有序列表 / ``` 围栏 / softbreak）；
 *   2) 代码块语言标签（sql / select a language）不混入复制结果；
 *   3) 跨块选区按块源码拼接，不丢标记；
 *   4) 单块精确选区退回 turndown 仍保留行内标记；
 *   5) selectionToHTML 不含编辑器 UI 元素；
 *   6) Ctrl+C 走 editCopy 时 text/plain 为 Markdown 源码、text/html 为富文本。
 *
 * 运行：
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS electron.exe scripts/verify-copy-markdown.cjs
 */
const { app, BrowserWindow, clipboard } = require('electron');

const USER_DATA = 'D:/Projects/jiandu/.verify-userdata-copymd';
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
  'PCA 系统有一类巡检任务，产生的通知**不要求及时处理**。',
  '',
  '调度查询改为：',
  '',
  '```sql',
  'select * from notice_record where state = 1;',
  '```',
  '',
  '服务单实例部署为前提。',
  '',
  '```',
  'deliver_time = now()',
  '```',
  '',
  '`wx_openid`：varchar(64)，唯一索引',
  '',
  'wx_openid：varchar(64)，唯一索引',
  '',
  'a*b 保留星号转义',
  '',
  '```plantuml',
  'entity "chm_account\\n账号管理" as chm_account {',
  '* id : bigint <<PK>>',
  '--',
  'wx_openid : varchar(255) 微信身份标识',
  '}',
  '```',
].join('\n');

app.whenReady().then(async () => {
  await wait(1200);
  const win = BrowserWindow.getAllWindows()[0];
  const js = (code) => win.webContents.executeJavaScript(code);
  check('窗口就绪', !!win);

  const r = await js(`(async () => {
    const ed = window.__ed;
    ed.setContent(${JSON.stringify(DOC)});
    await new Promise(r => setTimeout(r, 200));
    const container = ed.container;
    const sel = window.getSelection();
    const fullRange = document.createRange();
    fullRange.selectNodeContents(container);

    // 全选
    sel.removeAllRanges(); sel.addRange(fullRange);
    const selAll = ed.selectionToMarkdown();
    const htmlAll = ed.selectionToHTML();
    const source = ed.getContent();

    // 跨块选区：第 0 块到第 4 块（标题 + 元信息 + 背景标题）
    const b0 = container.querySelector('.md-block[data-index="0"]');
    const b4 = container.querySelector('.md-block[data-index="4"]');
    const cross = document.createRange();
    cross.setStart(b0, 0);
    cross.setEnd(b4, b4.childNodes.length);
    sel.removeAllRanges(); sel.addRange(cross);
    const selCross = ed.selectionToMarkdown();

    // 单块精确选区：第 2 块整块
    const b2 = container.querySelector('.md-block[data-index="2"]');
    const one = document.createRange();
    one.selectNodeContents(b2);
    sel.removeAllRanges(); sel.addRange(one);
    const selOne = ed.selectionToMarkdown();

    // 7) 单块部分选区：字面下划线不额外转义，其他字符的默认转义仍保留
    function selectTextInBlock(block, needle) {
      if (!block) return false;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) {
        const i = n.nodeValue.indexOf(needle);
        if (i >= 0) {
          const rg = document.createRange();
          rg.setStart(n, i);
          rg.setEnd(n, i + needle.length);
          sel.removeAllRanges(); sel.addRange(rg);
          return true;
        }
      }
      return false;
    }
    const allBlocks = Array.prototype.slice.call(container.querySelectorAll('.md-block'));
    const wxTargets = allBlocks.filter(b => (b.textContent || '').indexOf('wx_openid：varchar') >= 0);
    const codeBlock = wxTargets.find(b => b.querySelector('code'));
    const plainBlock = wxTargets.find(b => !b.querySelector('code'));
    let codeInner = '', plainInner = '', codeWhole = '', starPart = '';
    if (selectTextInBlock(codeBlock, 'wx_openid')) codeInner = ed.selectionToMarkdown();
    if (selectTextInBlock(plainBlock, 'wx_openid')) plainInner = ed.selectionToMarkdown();
    if (codeBlock) {
      const rg = document.createRange();
      rg.selectNodeContents(codeBlock);
      sel.removeAllRanges(); sel.addRange(rg);
      codeWhole = ed.selectionToMarkdown();
    }
    const starBlock = allBlocks.find(b => (b.textContent || '').indexOf('a*b') >= 0);
    if (selectTextInBlock(starBlock, 'a*b')) starPart = ed.selectionToMarkdown();

    // 8) PlantUML 代码块内部分选区：代码宿主内为字面文本，不做 Markdown 转义
    const pumlCode = container.querySelector('pre[data-lang="plantuml"] > code');
    let pumlPart = '', pumlExpected = '';
    if (pumlCode) {
      const walker = document.createTreeWalker(pumlCode, NodeFilter.SHOW_TEXT);
      let txt;
      while ((txt = walker.nextNode())) {
        if (txt.nodeValue.indexOf('entity "chm_account') >= 0) {
          const s = txt.nodeValue.indexOf('entity "chm_account');
          const e = txt.nodeValue.indexOf('wx_openid');
          const rg = document.createRange();
          rg.setStart(txt, s); rg.setEnd(txt, e);
          sel.removeAllRanges(); sel.addRange(rg);
          pumlExpected = rg.toString();
          pumlPart = ed.selectionToMarkdown();
          break;
        }
      }
    }

    sel.removeAllRanges();
    return { selAll, htmlAll, source, selCross, selOne, codeInner, plainInner, codeWhole, starPart, pumlPart, pumlExpected };
  })()`);

  // 1) 全选源码
  check('全选复制保留标题标记', r.selAll.indexOf('# 通知模块改进方案') === 0, r.selAll.slice(0, 40));
  check('全选复制保留有序列表', r.selAll.indexOf('\n1. 背景与需求\n') >= 0);
  check('全选复制保留代码围栏', r.selAll.indexOf('```sql\n') >= 0 && r.selAll.indexOf('```\ndeliver_time') >= 0);
  check('全选复制保留 softbreak（元信息分三行）',
    r.selAll.indexOf('状态：方案讨论稿（未实施）\n日期：2026-12-18\n涉及模块：') >= 0,
    r.selAll.slice(0, 120));
  check('全选复制等于文档源码', r.selAll === r.source);

  // 2) UI 文字不混入
  check('不混入 select a language', r.selAll.indexOf('select a language') < 0);
  const sqlLabelMix = /```[\s\S]*?```\s*\nsql\s*\n/.test(r.selAll);
  check('不混入代码块语言标签 sql', !sqlLabelMix);

  // 3) 跨块选区
  check('跨块选区保留标题', r.selCross.indexOf('# 通知模块改进方案') >= 0, r.selCross);
  check('跨块选区保留有序列表标记', r.selCross.indexOf('1. 背景与需求') >= 0);

  // 4) 单块精确选区（turndown 兜底）
  check('单块选区返回非空', !!r.selOne.trim(), r.selOne);

  // 5) HTML 不含 UI 元素
  check('HTML 不含 code-lang-label', r.htmlAll.indexOf('code-lang-label') < 0);
  check('HTML 不含 select a language', r.htmlAll.indexOf('select a language') < 0);

  // 5b) 部分选区：字面下划线不额外转义，其他字符转义不受影响
  check('行内代码内部选区不出现 wx\\_openid', r.codeInner === 'wx_openid', r.codeInner);
  check('普通文本下划线选区不出现 wx\\_openid', r.plainInner === 'wx_openid', r.plainInner);
  check('整块选中行内代码保留反引号', r.codeWhole.indexOf('`wx_openid`') === 0, r.codeWhole);
  check('其他字符默认转义仍保留（*）', r.starPart === 'a\\*b', r.starPart);

  // 5c) PlantUML 代码块部分选区：字面文本原样复制，无 \* 与 \\n
  check('PlantUML 部分选区不出现 \\*', r.pumlPart.indexOf('\\*') < 0, r.pumlPart);
  check('PlantUML 部分选区不出现 \\\\n 双反斜杠', r.pumlPart.indexOf('\\\\n') < 0, r.pumlPart);
  check('PlantUML 部分选区等于字面原文', r.pumlPart === r.pumlExpected && r.pumlExpected.length > 20, r.pumlPart);
  check('PlantUML 部分选区保留 * 与 <<PK>>', r.pumlPart.indexOf('* id : bigint <<PK>>') >= 0, r.pumlPart);

  // 6) editCopy 双格式写入剪贴板（无头环境系统剪贴板可能不可写，此时跳过）
  const viaUI = await js(`(async () => {
    const ed = window.__ed;
    ed.setContent(${JSON.stringify(DOC)});
    await new Promise(r => setTimeout(r, 150));
    const container = ed.container;
    const sel = window.getSelection();
    const full = document.createRange();
    full.selectNodeContents(container);
    sel.removeAllRanges(); sel.addRange(full);
    // 经菜单/快捷键入口触发 editCopy（window.__menuHandlers 暴露）
    const app = window.__menuHandlers || {};
    const { clipboard: clip } = require('electron');
    const PROBE = 'JIAN_DU_CLIP_PROBE';
    clip.writeText(PROBE);
    const clipboardWritable = clip.readText() === PROBE;
    let called = false;
    if (typeof app.editCopy === 'function') { app.editCopy(); called = true; }
    sel.removeAllRanges();
    return { called, clipboardWritable };
  })()`);
  check('editCopy 入口可调用', viaUI.called === true);
  if (viaUI.called && !viaUI.clipboardWritable) {
    console.log('SKIP 剪贴板双格式写入（当前无头环境系统剪贴板不可写）');
  } else if (viaUI.called) {
    await wait(100);
    const plain = clipboard.readText();
    check('剪贴板 text/plain 为 Markdown 源码', plain.indexOf('# 通知模块改进方案') >= 0 && plain.indexOf('```sql') >= 0, plain.slice(0, 80));
    const formats = clipboard.availableFormats();
    check('剪贴板含 text/html 富文本', formats.some((f) => /text\/html/i.test(f)), formats);
  }

  console.log('\n结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
