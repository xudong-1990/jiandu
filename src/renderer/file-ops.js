/**
 * file-ops.js — 文件树操作与最近文件（对应 Typora 文件树右键菜单 / Open Recent）
 */
'use strict';
const { ipcRenderer } = require('electron');
const path = require('path');
const { t, tf } = require('./i18n');

function initFileOps(options) {
  const hooks = options || {};
  const treeEl = hooks.treeEl || document.getElementById('file-tree');
  const recentEl = document.getElementById('recent-list');
  let context = null; // 当前右键的文件/文件夹

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  // ---- 最近文件：供「文件 → 打开最近文件」菜单使用 ----
  let recentFiles = [];
  function getRecentItems() {
    // 菜单渲染是同步的，这里返回内存缓存；列表变更时由 refreshRecent 更新。
    return recentFiles.slice(0, 20).map((f) => ({
      label: path.basename(f),
      title: f,
      action: 'recent:' + f
    }));
  }
  async function refreshRecent() {
    const res = await ipcRenderer.invoke('recent.list');
    recentFiles = (res && res.files) || [];
    if (!recentEl) return; // 侧边栏区块已移除，兼容旧版 DOM
    recentEl.innerHTML = '';
    if (!recentFiles.length) {
      recentEl.appendChild(el('div', 'recent-empty', t('（暂无最近文件）')));
      return;
    }
    recentFiles.slice(0, 20).forEach((f) => {
      const row = el('div', 'recent-item', path.basename(f));
      row.title = f;
      row.onclick = () => hooks.onOpenFile && hooks.onOpenFile(f);
      recentEl.appendChild(row);
    });
  }
  async function addRecent(file) {
    if (!file) return;
    await ipcRenderer.invoke('recent.add', file);
    await refreshRecent();
  }
  async function clearRecent() {
    await ipcRenderer.invoke('recent.clear');
    await refreshRecent();
  }

  // ---- 文件树右键菜单 ----
  let menu = null;
  function ensureMenu() {
    if (menu) return menu;
    menu = el('div', 'context-menu file-ops-menu');
    menu.hidden = true;
    document.body.appendChild(menu);
    document.addEventListener('mousedown', (e) => {
      if (menu && !menu.hidden && !menu.contains(e.target)) menu.hidden = true;
    });
    return menu;
  }
  function addItem(parent, label, fn) {
    const row = el('div', 'menu-item');
    row.appendChild(el('span', 'menu-label', label));
    row.onclick = (e) => { e.stopPropagation(); menu.hidden = true; fn(); };
    parent.appendChild(row);
  }
  function showMenu(x, y, target) {
    const m = ensureMenu();
    context = target;
    m.innerHTML = '';
    addItem(m, t('打开文件'), () => { if (!target.isDir) hooks.onOpenFile && hooks.onOpenFile(target.path); });
    if (target.isDir) {
      addItem(m, t('在此新建文件'), () => createIn(target, false));
      addItem(m, t('在此新建文件夹'), () => createIn(target, true));
    }
    addItem(m, t('重命名'), () => rename(target));
    addItem(m, t('删除（移到回收站）'), () => remove(target));
    m.hidden = false;
    m.style.left = Math.max(4, Math.min(x, window.innerWidth - m.offsetWidth - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(y, window.innerHeight - m.offsetHeight - 4)) + 'px';
  }

  async function createIn(dir, isDir) {
    const name = window.prompt(isDir ? t('新文件夹名称：') : t('新文件名称（如 note.md）：'), isDir ? t('新建文件夹') : t('未命名.md'));
    if (!name) return;
    const target = path.join(dir.path, name);
    const res = await ipcRenderer.invoke('fs.create', { path: target, isDir });
    if (!res.ok) { alert(t('创建失败：') + res.error); return; }
    if (hooks.onChanged) hooks.onChanged();
    if (!isDir && hooks.onOpenFile) hooks.onOpenFile(target);
  }
  async function rename(target) {
    const name = window.prompt(t('重命名为：'), path.basename(target.path));
    if (!name || name === path.basename(target.path)) return;
    const to = path.join(path.dirname(target.path), name);
    const res = await ipcRenderer.invoke('fs.rename', { from: target.path, to });
    if (!res.ok) { alert(t('重命名失败：') + res.error); return; }
    if (hooks.onRenamed) hooks.onRenamed(target.path, res.to);
    if (hooks.onChanged) hooks.onChanged();
  }
  async function remove(target) {
    if (!window.confirm(tf('确定删除 {name}？文件将移到回收站，可恢复。', { name: path.basename(target.path) }))) return;
    const res = await ipcRenderer.invoke('fs.moveToTrash', target.path);
    if (!res.ok) { alert(t('删除失败：') + res.error); return; }
    if (hooks.onDeleted) hooks.onDeleted(target.path);
    if (hooks.onChanged) hooks.onChanged();
  }

  if (treeEl) {
    treeEl.addEventListener('contextmenu', (e) => {
      const node = e.target && e.target.closest ? e.target.closest('.tree-node,.tree-root') : null;
      if (!node) return;
      e.preventDefault();
      const target = {
        path: node.dataset.path || hooks.getMountFolder && hooks.getMountFolder(),
        isDir: node.classList.contains('tree-root') || !!node.dataset.isDir
      };
      if (!target.path) return;
      showMenu(e.clientX, e.clientY, target);
    });
  }

  refreshRecent().catch(() => {});
  return { refreshRecent, addRecent, clearRecent, getRecentItems, showMenu };
}

module.exports = { initFileOps };
