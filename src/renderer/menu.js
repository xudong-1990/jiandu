/**
 * menu.js — Typora 风格顶部菜单栏
 *
 * 菜单分组与文案参考 Typora 1.0.3 的 locales/zh-Hans.lproj/Menu.json：
 * 文件 / 编辑 / 段落 / 格式 / 视图 / 主题 / 帮助。
 * 已有功能通过 handlers 绑定；暂无对应实现的项目点击后显示「待开发」提示。
 */

const { t } = require('./i18n');

// action 约定：
//   'todo'            -> 显示「待开发」
//   'cmd:xxx'         -> document.execCommand('xxx')
//   其他字符串         -> 调用 handlers[action]()
// 每一项：{ label, acc, action, sep, submenu }
// label 一律写中文原文；渲染时统一经 t() 翻译，便于切换语言即时生效。
const MENU = [
  { label: '文件', items: [
    { label: '新建', acc: 'Ctrl+N', action: 'new' },
    { label: '新建窗口', acc: 'Ctrl+Shift+N', action: 'newWindow' },
    { sep: true },
    { label: '打开...', acc: 'Ctrl+O', action: 'open' },
    { label: '打开文件夹...', acc: 'Ctrl+Shift+O', action: 'openFolder' },
    { label: '打开最近文件', dynamic: 'recent' },
    { label: '快速打开', acc: 'Ctrl+P', action: 'quickOpen' },
    { label: '选择编码重新打开', submenu: [
      { label: '自动检测', action: 'encoding:auto', stateKey: 'encoding:auto' },
      { sep: true },
      { label: 'UTF-8', action: 'encoding:utf-8', stateKey: 'encoding:utf-8' },
      { label: 'UTF-8 (含 BOM)', action: 'encoding:utf-8-bom', stateKey: 'encoding:utf-8-bom' },
      { label: 'UTF-16 LE', action: 'encoding:utf-16le', stateKey: 'encoding:utf-16le' },
      { label: 'UTF-16 BE', action: 'encoding:utf-16be', stateKey: 'encoding:utf-16be' },
      { sep: true },
      { label: 'GB18030 / GBK / GB2312', action: 'encoding:gb18030', stateKey: 'encoding:gb18030' },
      { label: 'Big5', action: 'encoding:big5', stateKey: 'encoding:big5' },
      { label: 'Shift-JIS', action: 'encoding:shift_jis', stateKey: 'encoding:shift_jis' },
      { label: 'EUC-JP', action: 'encoding:euc-jp', stateKey: 'encoding:euc-jp' },
      { label: 'EUC-KR', action: 'encoding:euc-kr', stateKey: 'encoding:euc-kr' },
      { label: 'Windows-1252', action: 'encoding:windows-1252', stateKey: 'encoding:windows-1252' }
    ]},
    { sep: true },
    { label: '保存', acc: 'Ctrl+S', action: 'save' },
    { label: '另存为...', acc: 'Ctrl+Shift+S', action: 'saveAs' },
    { label: '全部保存', acc: 'Ctrl+K Ctrl+S', action: 'saveAll' },
    { sep: true },
    { label: '导入', submenu: [
      { label: '导入 Markdown 文件...', action: 'importMarkdown' },
      { label: '导入纯文本...', action: 'importText' }
    ]},
    { label: '导出', submenu: [
      { label: 'HTML 文件...', action: 'exportHTML' },
      { label: 'HTML（无样式）...', action: 'exportHTMLPlain' },
      { label: 'PDF 文件...', action: 'exportPDF' },
      { label: 'Word (.docx)...', action: 'exportDOCX' },
      { label: '图片 (PNG/JPEG)...', action: 'exportImage' },
      { label: 'Markdown 副本...', action: 'exportMarkdown' }
    ]},
    { sep: true },
    { label: '偏好设置...', action: 'preferences' },
    { label: '打印...', action: 'printDoc' },
    { sep: true },
    { label: '关闭', acc: 'Ctrl+W', action: 'closeWindow' }
  ]},
  { label: '编辑', items: [
    { label: '撤消', acc: 'Ctrl+Z', action: 'editUndo', requiresUndo: true },
    { label: '重做', acc: 'Ctrl+Y', action: 'editRedo', requiresRedo: true },
    { sep: true },
    { label: '剪切', acc: 'Ctrl+X', action: 'editCut' },
    { label: '复制', acc: 'Ctrl+C', action: 'editCopy' },
    { label: '复制为 Markdown', acc: 'Ctrl+Shift+C', action: 'copyAsMarkdown' },
    { label: '复制为 HTML 代码', action: 'copyAsHTML' },
    { label: '粘贴', acc: 'Ctrl+V', action: 'editPaste' },
    { label: '粘贴为纯文本', acc: 'Ctrl+Shift+V', action: 'editPastePlain' },
    { label: '全选', acc: 'Ctrl+A', action: 'editSelectAll' },
    { sep: true },
    { label: '拼写检查', action: 'toggleSpellCheck', stateKey: 'spellCheck' },
    { label: '换行符', submenu: [
      { label: 'Windows 换行符 (CRLF)', action: 'lineending:crlf', stateKey: 'lineEnding:crlf' },
      { label: 'Unix 换行符 (LF)', action: 'lineending:lf', stateKey: 'lineEnding:lf' }
    ]},
    { sep: true },
    { label: '查找', acc: 'Ctrl+F', action: 'find' },
    { label: '查找下一个', acc: 'F3', action: 'findNext' },
    { label: '查找上一个', acc: 'Shift+F3', action: 'findPrev' },
    { label: '查找并替换', acc: 'Ctrl+H', action: 'findReplace', submenu: [
      { label: '查找', action: 'find' },
      { label: '查找下一个', action: 'findNext' },
      { label: '查找上一个', action: 'findPrev' },
      { sep: true },
      { label: '替换', action: 'replaceCurrent' },
      { label: '全部替换', action: 'replaceAll' }
    ]},
    { sep: true },
    { label: '跳转到', submenu: [
      { label: '跳转到文首', action: 'jumpTop' },
      { label: '跳转到文末', action: 'jumpBottom' },
      { label: '跳转到所选内容', action: 'findSelection' }
    ]},
    { label: '数学工具', submenu: [
      { label: '刷新所有数学公式', action: 'refreshMath' }
    ]},
    { label: '图像工具', submenu: [
      { label: '插入本地图片', action: 'insertLocalImage' }
    ]}
  ]},
  { label: '段落', items: [
    { label: '一级标题', acc: 'Ctrl+1', action: 'para:heading1' },
    { label: '二级标题', acc: 'Ctrl+2', action: 'para:heading2' },
    { label: '三级标题', acc: 'Ctrl+3', action: 'para:heading3' },
    { label: '四级标题', acc: 'Ctrl+4', action: 'para:heading4' },
    { label: '五级标题', acc: 'Ctrl+5', action: 'para:heading5' },
    { label: '六级标题', acc: 'Ctrl+6', action: 'para:heading6' },
    { sep: true },
    { label: '正文段落', acc: 'Ctrl+0', action: 'para:paragraph' },
    { label: '提升标题级别', action: 'para:headingInc' },
    { label: '降低标题级别', action: 'para:headingDec' },
    { sep: true },
    // Typora 1.0.3：段落 → 表格 是二级菜单，展开后点「插入表格」才弹行列对话框
    { label: '表格', submenu: [
      { label: '插入表格', acc: 'Ctrl+T', action: 'insertTable' },
      { sep: true },
      { label: '删除表格', action: 'table:delete_table', requiresTable: true },
      { sep: true },
      { label: '上方插入行', action: 'table:insert_row_before', requiresTable: true },
      { label: '下方插入行', action: 'table:insert_row_after', requiresTable: true },
      { label: '删除行', action: 'table:delete_table_row', requiresTable: true },
      { sep: true },
      { label: '左侧插入列', action: 'table:insert_col_before', requiresTable: true },
      { label: '右侧插入列', action: 'table:insert_col_after', requiresTable: true },
      { label: '删除列', action: 'table:delete_table_col', requiresTable: true },
      { sep: true },
      { label: '上移该行', action: 'table:move_row_up', requiresTable: true },
      { label: '下移该行', action: 'table:move_row_down', requiresTable: true },
      { label: '左移该列', action: 'table:move_col_left', requiresTable: true },
      { label: '右移该列', action: 'table:move_col_right', requiresTable: true },
      { sep: true },
      { label: '左对齐', action: 'table:align_left', requiresTable: true },
      { label: '居中对齐', action: 'table:align_center', requiresTable: true },
      { label: '右对齐', action: 'table:align_right', requiresTable: true }
    ]},
    { label: '代码块', acc: 'Ctrl+Shift+K', action: 'para:codeBlock' },
    { label: '公式块', acc: 'Ctrl+Shift+M', action: 'para:mathBlock' },
    { sep: true },
    { label: '引用', acc: 'Ctrl+Shift+Q', action: 'para:quote' },
    { label: '有序列表', acc: 'Ctrl+Shift+[', action: 'para:orderedList' },
    { label: '无序列表', acc: 'Ctrl+Shift+]', action: 'para:bulletList' },
    { label: '任务列表', action: 'para:taskList' },
    { label: '任务状态', submenu: [
      { label: '切换任务状态', action: 'para:taskToggle', requiresTask: true },
      { label: '标记为已完成', action: 'para:taskDone', requiresTask: true },
      { label: '标记为未完成', action: 'para:taskUndone', requiresTask: true }
    ]},
    { label: '列表缩进', submenu: [
      { label: '增加缩进', acc: 'Tab', action: 'para:indent', requiresList: true },
      { label: '减少缩进', acc: 'Shift+Tab', action: 'para:outdent', requiresList: true }
    ]},
    { sep: true },
    { label: '水平分割线', action: 'para:hr' },
    { label: '内容目录', action: 'para:toc' },
    { label: 'YAML Front Matter', action: 'para:yaml' },
    { sep: true },
    { label: '在上方插入段落', action: 'para:insertParaBefore' },
    { label: '在下方插入段落', action: 'para:insertParaAfter' }
  ]},
  { label: '格式', items: [
    { label: '粗体', acc: 'Ctrl+B', action: 'cmd:bold' },
    { label: '强调', acc: 'Ctrl+I', action: 'cmd:italic' },
    { label: '下划线', acc: 'Ctrl+U', action: 'cmd:underline' },
    { label: '删除线', action: 'cmd:strikeThrough' },
    { sep: true },
    { label: '代码', action: 'format:code' },
    { label: '行内数学', action: 'format:math' },
    { label: '高亮', action: 'format:highlight' },
    { label: '上标', action: 'format:superscript' },
    { label: '下标', action: 'format:subscript' },
    { label: '注释', action: 'format:comment' },
    { sep: true },
    { label: '超链接', acc: 'Ctrl+K', action: 'format:link' },
    { label: '图片', action: 'insertLocalImage' },
    { sep: true },
    { label: '清除格式', action: 'clearFormat' }
  ]},
  { label: '视图', items: [
    { label: '源码模式', acc: 'Ctrl+/', action: 'toggleMode', stateKey: 'sourceMode' },
    { sep: true },
    { label: '专注模式', action: 'toggleFocusMode', stateKey: 'focusMode' },
    { label: '打字机模式', action: 'toggleTypewriterMode', stateKey: 'typewriterMode' },
    { sep: true },
    { label: '显示侧边栏', acc: 'Ctrl+Shift+L', action: 'toggleSidebar', stateKey: 'sidebarShown' },
    { label: '大纲', action: 'showOutline', stateKey: 'outlineShown' },
    { label: '文件树', action: 'showFiles', stateKey: 'filesShown' },
    { label: '显示状态栏', action: 'toggleStatusbar', stateKey: 'statusbarShown' },
    { sep: true },
    { label: '实际大小', acc: 'Ctrl+0', action: 'zoomReset' },
    { label: '放大', acc: 'Ctrl+=', action: 'zoomIn' },
    { label: '缩小', acc: 'Ctrl+-', action: 'zoomOut' },
    { sep: true },
    { label: '全屏', acc: 'F11', action: 'toggleFullscreen', stateKey: 'fullscreen' },
    { label: '切换开发者工具', action: 'devTools' }
  ]},
  { label: '主题', items: [
    { label: 'GitHub', action: 'theme:github', stateKey: 'theme:github' },
    { label: '白纸 Whitey', action: 'theme:whitey', stateKey: 'theme:whitey' },
    { label: '报纸 Newsprint', action: 'theme:newsprint', stateKey: 'theme:newsprint' },
    { label: 'Pixyll', action: 'theme:pixyll', stateKey: 'theme:pixyll' },
    { label: '夜间 Night', action: 'theme:night', stateKey: 'theme:night' },
    { label: '暗色（VS Code）', action: 'theme:dark', stateKey: 'theme:dark' },
    { label: '明亮（兼容）', action: 'theme:light', stateKey: 'theme:light' },
    { sep: true },
    { label: '跟随系统明暗', action: 'themeFollowSystem', stateKey: 'themeFollowSystem' },
    { label: '管理主题...', action: 'manageThemes' },
    { label: '我的主题', dynamic: 'themes' }
  ]},
  { label: '帮助', items: [
    { label: '检查更新', action: 'checkUpdate' },
    { label: '关于', action: 'about' }
  ]}
];

let _handlers = {};
let _context = {};
let _openTop = null;
let _globalBound = false;

function showToast(text) {
  let t = document.getElementById('menu-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'menu-toast';
    document.body.appendChild(t);
  }
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 1800);
}
function showTodo(label) { showToast(t(label) + t('：待开发')); }

/** 上下文敏感项：表格操作需光标在表格内、任务/缩进操作需光标在对应列表内 */
function refreshAvailability() {
  const tableOk = typeof _context.isTableSelected !== 'function' || _context.isTableSelected();
  document.querySelectorAll('.menu-item[data-requires-table="1"]').forEach((row) => {
    row.classList.toggle('disabled', !tableOk);
  });
  const taskOk = typeof _context.isTaskSelected !== 'function' || _context.isTaskSelected();
  document.querySelectorAll('.menu-item[data-requires-task="1"]').forEach((row) => {
    row.classList.toggle('disabled', !taskOk);
  });
  const listOk = typeof _context.isListSelected !== 'function' || _context.isListSelected();
  document.querySelectorAll('.menu-item[data-requires-list="1"]').forEach((row) => {
    row.classList.toggle('disabled', !listOk);
  });
  const undoOk = typeof _context.canUndo !== 'function' || _context.canUndo();
  document.querySelectorAll('.menu-item[data-requires-undo="1"]').forEach((row) => {
    row.classList.toggle('disabled', !undoOk);
  });
  const redoOk = typeof _context.canRedo !== 'function' || _context.canRedo();
  document.querySelectorAll('.menu-item[data-requires-redo="1"]').forEach((row) => {
    row.classList.toggle('disabled', !redoOk);
  });
  const selectionOk = typeof _context.hasSelection !== 'function' || _context.hasSelection();
  document.querySelectorAll('.menu-item[data-requires-selection="1"]').forEach((row) => {
    row.classList.toggle('disabled', !selectionOk);
  });
  // Typora 的菜单 state：视图/主题项用勾选标记当前状态
  document.querySelectorAll('.menu-item[data-state-key]').forEach((row) => {
    const key = row.dataset.stateKey;
    const on = typeof _context.getMenuState === 'function' && !!_context.getMenuState(key);
    row.classList.toggle('checked', on);
  });
}

/** 供顶部菜单与编辑器右键菜单共用的可用性判断 */
function menuItemDisabled(it) {
  if (!it) return false;
  if (it.requiresTable && typeof _context.isTableSelected === 'function' && !_context.isTableSelected()) return true;
  if (it.requiresTask && typeof _context.isTaskSelected === 'function' && !_context.isTaskSelected()) return true;
  if (it.requiresList && typeof _context.isListSelected === 'function' && !_context.isListSelected()) return true;
  if (it.requiresUndo && typeof _context.canUndo === 'function' && !_context.canUndo()) return true;
  if (it.requiresRedo && typeof _context.canRedo === 'function' && !_context.canRedo()) return true;
  if (it.requiresSelection && typeof _context.hasSelection === 'function' && !_context.hasSelection()) return true;
  return false;
}

/** 点击禁用项时的提示文案 */
function disabledHint(it) {
  if (it.requiresTable) return t('请先选中表格');
  if (it.requiresTask) return t('请先选中任务列表项');
  if (it.requiresList) return t('请先选中列表项');
  if (it.requiresUndo) return t('没有可撤消的操作');
  if (it.requiresRedo) return t('没有可重做的操作');
  if (it.requiresSelection) return t('请先选中文本');
  return t('当前不可使用');
}

function closeAll() {
  document.querySelectorAll('#menubar .menu-dropdown').forEach((d) => { d.hidden = true; });
  document.querySelectorAll('#menubar .menu-top').forEach((b) => b.classList.remove('open'));
  document.querySelectorAll('#menubar .has-sub.open').forEach((b) => b.classList.remove('open'));
  document.querySelectorAll('#menubar .submenu').forEach((s) => { s.hidden = true; });
  _openTop = null;
}

function runAction(item) {
  const a = item.action;
  if (!a || a === 'todo') { showTodo(item.label); return; }
  if (a.indexOf('cmd:') === 0) {
    try { document.execCommand(a.slice(4)); } catch (e) { showTodo(item.label); }
    return;
  }
  if (a.indexOf('table:') === 0) {
    const fn = _handlers.tableCommand;
    if (typeof fn === 'function') fn(a.slice(6));
    else showTodo(item.label);
    return;
  }
  if (a.indexOf('para:') === 0) {
    const fn = _handlers.paragraphCommand;
    if (typeof fn === 'function') fn(a.slice(5));
    else showTodo(item.label);
    return;
  }
  if (a.indexOf('format:') === 0) {
    const fn = _handlers.formatCommand;
    if (typeof fn === 'function') fn(a.slice(7));
    else showTodo(item.label);
    return;
  }
  if (a.indexOf('theme:') === 0) {
    const fn = _handlers.applyTheme;
    if (typeof fn === 'function') fn(a.slice(6));
    else showTodo(item.label);
    return;
  }
  if (a.indexOf('encoding:') === 0) {
    const fn = _handlers.reopenWithEncoding;
    if (typeof fn === 'function') fn(a.slice(9));
    else showTodo(item.label);
    return;
  }
  if (a.indexOf('lineending:') === 0) {
    const fn = _handlers.setLineEnding;
    if (typeof fn === 'function') fn(a.slice(11));
    else showTodo(item.label);
    return;
  }
  if (a.indexOf('recent:') === 0) {
    const fn = _handlers.openRecentFile;
    if (typeof fn === 'function') fn(a.slice(7));
    else showTodo(item.label);
    return;
  }
  const fn = _handlers[a];
  if (typeof fn === 'function') fn();
  else showTodo(item.label);
}

/** 二级菜单的悬停展开 + 边缘翻转定位（顶部菜单与动态菜单共用） */
function bindSubHover(row, sub, dd) {
  row.addEventListener('mouseenter', () => {
    dd.querySelectorAll('.has-sub.open').forEach((b) => {
      if (b !== row) { b.classList.remove('open'); b.querySelector('.submenu').hidden = true; }
    });
    refreshAvailability();
    row.classList.add('open');
    sub.hidden = false;
    const rect = row.getBoundingClientRect();
    const subW = sub.offsetWidth;
    const subH = sub.offsetHeight;
    const flipLeft = window.innerWidth - rect.right < subW + 6;
    sub.style.left = flipLeft ? 'auto' : '100%';
    sub.style.right = flipLeft ? '100%' : 'auto';
    sub.style.top = (window.innerHeight - rect.top < subH + 10)
      ? Math.max(4 - rect.top, Math.min(-5, window.innerHeight - rect.top - subH - 4)) + 'px'
      : '-5px';
  });
  row.addEventListener('mouseleave', () => {
    row.classList.remove('open');
    sub.hidden = true;
  });
}

/** 动态菜单：「我的主题」与「打开最近文件」，每次打开菜单时从 context 重新拉取条目 */
function refreshDynamicMenus() {
  document.querySelectorAll('.submenu[data-dynamic="themes"]').forEach((sub) => {
    sub.innerHTML = '';
    const items = (typeof _context.getThemeItems === 'function' ? _context.getThemeItems() : []) || [];
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'menu-item disabled';
      empty.textContent = t('（尚未导入主题）');
      sub.appendChild(empty);
    } else {
      items.forEach((it) => sub.appendChild(buildDropdown([it]).firstChild));
    }
  });
  document.querySelectorAll('.submenu[data-dynamic="recent"]').forEach((sub) => {
    sub.innerHTML = '';
    const items = (typeof _context.getRecentItems === 'function' ? _context.getRecentItems() : []) || [];
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'menu-item disabled';
      empty.textContent = t('（暂无最近文件）');
      sub.appendChild(empty);
    } else {
      items.forEach((it) => sub.appendChild(buildDropdown([it]).firstChild));
      const sep = document.createElement('div');
      sep.className = 'menu-sep';
      sub.appendChild(sep);
    }
    sub.appendChild(buildDropdown([{ label: t('清空最近文件列表'), action: 'recentClear', noTranslate: true }]).firstChild);
  });
  refreshAvailability();
}

function buildDropdown(items) {
  const dd = document.createElement('div');
  dd.className = 'menu-dropdown';
  dd.hidden = true;
  items.forEach((it) => {
    if (it.sep) {
      const s = document.createElement('div');
      s.className = 'menu-sep';
      dd.appendChild(s);
      return;
    }
    const row = document.createElement('div');
    row.className = 'menu-item';
    if (it.requiresTable) row.dataset.requiresTable = '1';
    if (it.requiresTask) row.dataset.requiresTask = '1';
    if (it.requiresList) row.dataset.requiresList = '1';
    if (it.requiresUndo) row.dataset.requiresUndo = '1';
    if (it.requiresRedo) row.dataset.requiresRedo = '1';
    if (it.stateKey) row.dataset.stateKey = it.stateKey;
    const label = document.createElement('span');
    label.className = 'menu-label';
    label.textContent = it.noTranslate ? it.label : t(it.label);
    row.appendChild(label);
    if (it.title) row.title = it.title;
    if (it.acc) {
      const acc = document.createElement('span');
      acc.className = 'menu-acc';
      acc.textContent = it.acc;
      row.appendChild(acc);
    }
    if (it.dynamic === 'themes' || it.dynamic === 'recent') {
      row.classList.add('has-sub');
      const sub = document.createElement('div');
      sub.className = 'menu-dropdown submenu';
      sub.dataset.dynamic = it.dynamic;
      sub.hidden = true;
      row.appendChild(sub);
      bindSubHover(row, sub, dd);
      refreshDynamicMenus();
    } else if (it.submenu) {
      row.classList.add('has-sub');
      const sub = buildDropdown(it.submenu);
      sub.classList.add('submenu');
      row.appendChild(sub);
      bindSubHover(row, sub, dd);
    } else {
      row.addEventListener('click', (e) => {
        e.stopPropagation();
        closeAll();
        if (menuItemDisabled(it)) { showToast(disabledHint(it)); return; }
        runAction(it);
      });
    }
    dd.appendChild(row);
  });
  return dd;
}

function initMenu(handlers, context) {
  _handlers = handlers || {};
  _context = context || {};
  window.__menuDebug = { menu: MENU, get handlers() { return _handlers; }, get context() { return _context; } };
  window.__refreshDynamicMenus = refreshDynamicMenus;
  const bar = document.getElementById('menubar');
  if (!bar) return;
  bar.innerHTML = '';
  MENU.forEach((m) => {
    const top = document.createElement('div');
    top.className = 'menu-top';
    top.textContent = t(m.label);
    const dd = buildDropdown(m.items);
    const wrap = document.createElement('div');
    wrap.className = 'menu-group';
    wrap.appendChild(top);
    wrap.appendChild(dd);
    bar.appendChild(wrap);

    top.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = dd.hidden;
      closeAll();
      if (willOpen) {
        refreshDynamicMenus();
        dd.hidden = false;
        top.classList.add('open');
        _openTop = top;
      }
    });
    // 已有菜单展开时，鼠标移到其他顶级项直接切换（Typora/原生菜单手感）
    top.addEventListener('mouseenter', () => {
      if (_openTop && _openTop !== top) {
        closeAll();
        refreshDynamicMenus();
        dd.hidden = false;
        top.classList.add('open');
        _openTop = top;
      }
    });
  });

  if (!_globalBound) {
    _globalBound = true;
    document.addEventListener('mousedown', (e) => {
      const bar = document.getElementById('menubar');
      if (bar && !bar.contains(e.target)) closeAll();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAll();
    });
  }
}

/** 语言切换后：用已保存的 handlers/context 重建整个菜单 */
function rebuildForLanguage() {
  if (typeof _handlers === 'object' && typeof _context === 'object') {
    initMenu(_handlers, _context);
    refreshAvailability();
  }
}

module.exports = { initMenu, refreshAvailability, refreshDynamicMenus, buildDropdown, runAction, menuItemDisabled, rebuildForLanguage };
