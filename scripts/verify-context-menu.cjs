/**
 * 验证编辑器内右键菜单对齐 Typora 1.0.3 的结构与行为
 */
const { app, BrowserWindow } = require('electron');
require('../src/main/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}
let win;

app.whenReady().then(async () => {
  await wait(1200);
  win = BrowserWindow.getAllWindows()[0];
  check('编辑窗口就绪', !!win);
  if (!win) { app.exit(1); return; }

  const js = (code) => win.webContents.executeJavaScript(code);

  // 1) 普通文本右键：顺序、文案、快捷键、样式按钮与 Typora 一致
  const menuState = await js(`(() => {
    const p = document.querySelector('#editor p');
    const sel = window.getSelection();
    const r = document.createRange();
    r.selectNodeContents(p);
    sel.removeAllRanges(); sel.addRange(r);
    p.dispatchEvent(new MouseEvent('contextmenu', { clientX: 120, clientY: 160, bubbles: true, cancelable: true }));
    const m = document.getElementById('editor-context-menu');
    const top = Array.from(m.children).filter((e) => e.style.display !== 'none');
    return {
      hidden: m.hidden,
      labels: Array.from(m.querySelectorAll(':scope > .menu-item > .menu-label')).map((e) => e.textContent),
      order: top.map((e) => e.querySelector(':scope > .menu-label') ? e.querySelector(':scope > .menu-label').textContent : (e.querySelector(':scope > .menu-style-btn') ? '[icons]' : '[sep]')),
      accs: Array.from(m.querySelectorAll(':scope > .menu-item > .menu-acc')).map((e) => e.textContent),
      iconTitles: Array.from(m.querySelectorAll(':scope > .menu-icons .menu-style-btn')).map((e) => e.title),
      searchShown: getComputedStyle(m.querySelector('[data-search-only]')).display !== 'none',
      copyDisabled: m.querySelector('.menu-item[data-requires-selection]').classList.contains('disabled'),
      tableMenuHidden: document.getElementById('table-context-menu').hidden
    };
  })()`);
  console.log('右键菜单状态: ' + JSON.stringify(menuState));
  check('右键菜单可见', menuState.hidden === false);
  check('首项为使用 Google 搜索', menuState.labels[0] === '使用 Google 搜索', JSON.stringify(menuState.labels));
  check('包含剪切/复制/粘贴/复制粘贴为', ['剪切', '复制', '粘贴', '复制 / 粘贴为…'].every((s) => menuState.labels.indexOf(s) > -1), JSON.stringify(menuState.labels));
  check('包含段落与插入，且无撤消/删除/源码模式/格式', ['段落', '插入'].every((s) => menuState.labels.indexOf(s) > -1) && ['撤消', '重做', '删除', '全选', '源码模式', '格式'].every((s) => menuState.labels.indexOf(s) < 0), JSON.stringify(menuState.labels));
  check('有选区时显示 Google 搜索且复制可用', menuState.searchShown === true && menuState.copyDisabled === false);
  check('显示 Ctrl+X/C/V 快捷键', ['Ctrl+X', 'Ctrl+C', 'Ctrl+V'].every((s) => menuState.accs.indexOf(s) > -1), JSON.stringify(menuState.accs));
  check('两排共 8 个样式按钮', menuState.iconTitles.length === 8, JSON.stringify(menuState.iconTitles));
  check('表格菜单互斥隐藏', menuState.tableMenuHidden === true);

  // 2) 无选区时隐藏 Google 搜索（Typora 行为）
  const noSelection = await js(`(() => {
    const p = document.querySelector('#editor p');
    const sel = window.getSelection();
    const r = document.createRange();
    r.setStart(p.firstChild, 0); r.collapse(true);
    sel.removeAllRanges(); sel.addRange(r);
    p.dispatchEvent(new MouseEvent('contextmenu', { clientX: 120, clientY: 160, bubbles: true, cancelable: true }));
    const m = document.getElementById('editor-context-menu');
    return { hidden: getComputedStyle(m.querySelector('[data-search-only]')).display === 'none' };
  })()`);
  check('无选区时隐藏 Google 搜索', noSelection.hidden === true, JSON.stringify(noSelection));

  // 3) 段落 -> 一级标题，作用到右键所在段落
  const applied = await js(`(async () => {
    const p = document.querySelector('#editor p');
    const sel = window.getSelection();
    const r = document.createRange(); r.selectNodeContents(p);
    sel.removeAllRanges(); sel.addRange(r);
    p.dispatchEvent(new MouseEvent('contextmenu', { clientX: 120, clientY: 160, bubbles: true, cancelable: true }));
    const m = document.getElementById('editor-context-menu');
    const row = Array.from(m.querySelectorAll(':scope > .menu-item.has-sub')).find((r) => r.textContent.indexOf('段落') > -1);
    row.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    const subVisible = !row.querySelector('.submenu').hidden;
    const labels = Array.from(row.querySelectorAll('.submenu .menu-item > .menu-label')).map((e) => e.textContent);
    const heading = Array.from(row.querySelectorAll('.submenu .menu-item')).find((r) => r.textContent.indexOf('一级标题') > -1);
    heading.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 200));
    return { subVisible, labels, h1: Array.from(document.querySelectorAll('#editor h1')).map((e) => e.textContent).join('|') };
  })()`);
  console.log('段落子菜单结果: ' + JSON.stringify(applied));
  check('段落子菜单可展开', applied.subVisible === true);
  check('段落子菜单仅块样式', ['一级标题', '二级标题', '三级标题', '四级标题', '五级标题', '六级标题', '正文段落'].every((s) => applied.labels.indexOf(s) > -1) && applied.labels.length === 7, JSON.stringify(applied.labels));
  check('段落命令作用到右键位置', /这是一个/.test(applied.h1 || ''), applied.h1);

  // 4) 复制／粘贴为… -> 复制为 Markdown，保留 **粗体** 语法
  const copied = await js(`(async () => {
    window.__ed.setContent('# 测试\\n\\n这是 **学习用途** 的正文。\\n');
    await new Promise((r) => setTimeout(r, 100));
    const strong = document.querySelector('#editor strong');
    if (!strong) return { skipped: true };
    const sel = window.getSelection();
    const r = document.createRange(); r.selectNodeContents(strong);
    sel.removeAllRanges(); sel.addRange(r);
    strong.dispatchEvent(new MouseEvent('contextmenu', { clientX: 200, clientY: 200, bubbles: true, cancelable: true }));
    const m = document.getElementById('editor-context-menu');
    const row = Array.from(m.querySelectorAll(':scope > .menu-item.has-sub')).find((r) => r.textContent.indexOf('复制 / 粘贴为') > -1);
    row.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    const labels = Array.from(row.querySelectorAll('.submenu .menu-item > .menu-label')).map((e) => e.textContent);
    const item = Array.from(row.querySelectorAll('.submenu .menu-item')).find((r) => r.textContent.indexOf('复制为 Markdown') > -1);
    item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 200));
    return { labels, text: require('electron').clipboard.readText(), hidden: m.hidden };
  })()`);
  console.log('复制为 Markdown: ' + JSON.stringify(copied));
  check('复制粘贴为子菜单完整', ['复制为 Markdown', '粘贴为纯文本'].every((s) => (copied.labels || []).indexOf(s) > -1), JSON.stringify(copied.labels));
  check('复制为 Markdown 生效', /学习用途/.test(copied.text || '') && /\*\*/.test(copied.text || ''), JSON.stringify(copied));
  check('点击后菜单收起', copied.hidden === true);

  // 5) 两排样式按钮：点击加粗写回 Markdown 源码
  const bolded = await js(`(async () => {
    window.__ed.setContent('## 加粗测试\\n\\n普通文字。\\n');
    await new Promise((r) => setTimeout(r, 100));
    const p = Array.from(document.querySelectorAll('#editor p')).find((e) => e.textContent.indexOf('普通文字') > -1);
    const sel = window.getSelection();
    const r = document.createRange(); r.selectNodeContents(p);
    sel.removeAllRanges(); sel.addRange(r);
    p.dispatchEvent(new MouseEvent('contextmenu', { clientX: 220, clientY: 220, bubbles: true, cancelable: true }));
    const btn = document.querySelector('#editor-context-menu .menu-style-btn[data-action="formatCommand:strong"]');
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 250));
    return { strong: !!document.querySelector('#editor strong'), hidden: document.getElementById('editor-context-menu').hidden };
  })()`);
  console.log('图标按钮结果: ' + JSON.stringify(bolded));
  check('加粗按钮生效', bolded.strong === true, JSON.stringify(bolded));
  check('按钮点击后菜单收起', bolded.hidden === true);

  // 6) 第一排剩余按钮：行内代码与超链接
  const inlineButtons = await js(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = {};
    for (const cmd of ['code', 'link']) {
      window.__ed.setContent('## 行内按钮测试\\n\\n目标文字\\n');
      await sleep(80);
      const p = Array.from(document.querySelectorAll('#editor p')).find((e) => e.textContent.indexOf('目标文字') > -1);
      const sel = window.getSelection();
      const r = document.createRange(); r.selectNodeContents(p);
      sel.removeAllRanges(); sel.addRange(r);
      p.dispatchEvent(new MouseEvent('contextmenu', { clientX: 220, clientY: 220, bubbles: true, cancelable: true }));
      const btn = document.querySelector('#editor-context-menu .menu-style-btn[data-action="formatCommand:' + cmd + '"]');
      const found = !!btn;
      if (btn) btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await sleep(200);
      if (cmd === 'code') out.code = { found, applied: !!document.querySelector('#editor code') };
      else {
        const dialog = document.getElementById('link-dialog');
        out.link = { found, dialog: !!dialog && dialog.hidden === false };
        if (dialog && !dialog.hidden) dialog.querySelector('.modal-btn.cancel').click();
      }
    }
    return out;
  })()`);
  console.log('第一排按钮结果: ' + JSON.stringify(inlineButtons));
  check('行内代码按钮生效', inlineButtons.code && inlineButtons.code.found && inlineButtons.code.applied, JSON.stringify(inlineButtons.code));
  check('超链接按钮生效并弹出地址框', inlineButtons.link && inlineButtons.link.found && inlineButtons.link.dialog, JSON.stringify(inlineButtons.link));

  // 7) 第二排四个按钮：引用 / 有序列表 / 无序列表 / 任务列表都要作用到右键所在段落
  const blockButtons = await js(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const cases = [
      ['quote', 'blockquote'], ['orderedList', 'ol'], ['bulletList', 'ul'], ['taskList', 'checkbox']
    ];
    const out = {};
    for (const [cmd, marker] of cases) {
      window.__ed.setContent('## 块按钮测试\\n\\n目标段落文字\\n');
      await sleep(80);
      const p = Array.from(document.querySelectorAll('#editor p')).find((e) => e.textContent.indexOf('目标段落文字') > -1);
      const sel = window.getSelection();
      const r = document.createRange(); r.selectNodeContents(p);
      sel.removeAllRanges(); sel.addRange(r);
      p.dispatchEvent(new MouseEvent('contextmenu', { clientX: 220, clientY: 220, bubbles: true, cancelable: true }));
      const btn = document.querySelector('#editor-context-menu .menu-style-btn[data-action="paragraphCommand:' + cmd + '"]');
      const found = !!btn;
      if (btn) btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await sleep(200);
      const scope = document.querySelector('#editor blockquote, #editor ol, #editor ul');
      out[cmd] = {
        found,
        marker: marker === 'checkbox' ? !!document.querySelector('#editor input[type=checkbox]') : !!document.querySelector('#editor ' + marker),
        text: (scope ? scope.textContent : document.querySelector('#editor').textContent).indexOf('目标段落文字') > -1
      };
    }
    return out;
  })()`);
  console.log('第二排按钮结果: ' + JSON.stringify(blockButtons));
  for (const cmd of ['quote', 'orderedList', 'bulletList', 'taskList']) {
    const r = blockButtons[cmd] || {};
    check('样式按钮 ' + cmd + ' 生效', r.found === true && r.marker === true && r.text === true, JSON.stringify(r));
  }

  // 7) 表格单元格右键：仍由表格菜单接管
  const tableState = await js(`(() => {
    window.__ed.setContent('# 表格\\n\\n| A | B |\\n| --- | --- |\\n| 1 | 2 |\\n');
    const td = document.querySelector('#editor td');
    td.dispatchEvent(new MouseEvent('contextmenu', { clientX: 240, clientY: 240, bubbles: true, cancelable: true }));
    return {
      tableHidden: document.getElementById('table-context-menu').hidden,
      editorHidden: document.getElementById('editor-context-menu').hidden,
      tableLabels: Array.from(document.querySelectorAll('#table-context-menu .menu-label')).map((e) => e.textContent)
    };
  })()`);
  console.log('表格右键状态: ' + JSON.stringify(tableState));
  check('表格右键菜单接管', tableState.tableHidden === false);
  check('表格右键不弹通用菜单', tableState.editorHidden === true);
  check('表格菜单项完整', ['上方插入行', '删除行', '删除表格'].every((s) => (tableState.tableLabels || []).indexOf(s) > -1));

  // 7) 图片右键：出现图片操作项
  const imageState = await js(`(() => {
    window.__ed.setContent('# 图片\\n\\n![示例](test.png)\\n');
    const img = document.querySelector('#editor img');
    img.dispatchEvent(new MouseEvent('contextmenu', { clientX: 300, clientY: 300, bubbles: true, cancelable: true }));
    const m = document.getElementById('editor-context-menu');
    return {
      hidden: m.hidden,
      labels: Array.from(m.querySelectorAll(':scope > .menu-item > .menu-label')).map((e) => e.textContent)
    };
  })()`);
  console.log('图片右键状态: ' + JSON.stringify(imageState));
  check('图片右键菜单可见', imageState.hidden === false);
  check('图片操作项存在', ['编辑图片路径', '复制图片地址'].every((s) => (imageState.labels || []).indexOf(s) > -1), JSON.stringify(imageState.labels));

  // 8) 源码模式：编辑器右键监听不可见，不弹自定义菜单
  const sourceState = await js(`(() => {
    document.getElementById('btn-mode').click();
    const m = document.getElementById('editor-context-menu');
    return { hidden: m.hidden, sourceVisible: !document.getElementById('source-view').hidden };
  })()`);
  check('切到源码模式正常', sourceState.sourceVisible === true);
  check('切模式后菜单收起', sourceState.hidden === true);

  console.log('结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  app.exit(fail ? 1 : 0);
});
