/**
 * image-settings.js — 图片粘贴与偏好设置（行为参照 Typora 1.0.3）
 *
 * 证据：
 *  - frame.js clipboard.readImage()：剪贴板图片写到目标图片目录或
 *    userData/typora-user-images，文件名 image-<yyyyMMddHHmmssSSS>.png；
 *  - page-dist Preferences chunk：image_save_location / custom_image_save_location /
 *    no_image_move_for_local / apply_image_move_for_web / use_relative_path_for_img /
 *    allow_image_upload / autoEscapeImageURL / image_uploader。
 *
 * 这里是独立实现，不复制 Typora 代码；配置保存在本重建版自己的 userData 下。
 */
(function () {
'use strict';

const { ipcRenderer, clipboard } = require('electron');
const { t } = require('./i18n');
const path = require('path');
const fs = require('fs');
const os = require('os');

const DEFAULT_SETTINGS = {
  image_save_location: '',
  custom_image_save_location: './${filename}',
  no_image_move_for_local: false,
  apply_image_move_for_web: false,
  use_relative_path_for_img: false,
  allow_image_upload: true,
  autoEscapeImageURL: false,
  image_uploader: '',
  customImageUploader: ''
};

let cfg = Object.assign({}, DEFAULT_SETTINGS);
let meta = { userImageDir: '' };
let editor = null;
let hooks = {};
let readyPromise = null;
let modal = null;
let extraPrefs = null; // prefs.js：常规/编辑器/Markdown/导出四页
let lastImagePasteAt = 0;
let navNoticeTimer = null;

function pad(n, len) { return String(n).padStart(len || 2, '0'); }

/** Typora 的 dateToNumberString：yyyyMMddHHmmssSSS */
function timestamp(d) {
  const x = d || new Date();
  return '' + x.getFullYear() + pad(x.getMonth() + 1) + pad(x.getDate())
    + pad(x.getHours()) + pad(x.getMinutes()) + pad(x.getSeconds()) + pad(x.getMilliseconds(), 3);
}

function baseNameWithoutExt(file) {
  const b = path.basename(file || '');
  return b.replace(/\.[^.]+$/, '');
}

function notify(text) {
  if (typeof hooks.notify === 'function') hooks.notify(text);
  else console.log('[image-settings]', text);
}

function documentPath() {
  return typeof hooks.getDocumentPath === 'function' ? hooks.getDocumentPath() : null;
}

/** 当前文档所在目录；未保存文档返回 null */
function documentDir() {
  const p = documentPath();
  return p ? path.dirname(p) : null;
}

/** YAML front matter 中按 Typora 约定指定的上传命令（需 allow_image_upload 开启） */
function yamlUploadCommand() {
  if (!cfg.allow_image_upload || !editor || typeof editor.getContent !== 'function') return '';
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(editor.getContent() || '');
  if (!m) return '';
  const u = /^imageUploader\s*:\s*(.+)$/im.exec(m[1]);
  return u ? u[1].trim().replace(/^['"]|['"]$/g, '') : '';
}

function uploadCommand() {
  if (cfg.image_save_location === 'upload') return cfg.customImageUploader || '';
  if (cfg.image_uploader === 'custom') return cfg.customImageUploader || '';
  return yamlUploadCommand();
}

/** 图片保存目录：未保存文档 / 未配置保存位置时回退本重建版自己的用户图片目录 */
function targetDirectory() {
  const docDir = documentDir();
  const doc = documentPath();
  const loc = cfg.image_save_location || '';
  if (!loc || loc === 'upload') return meta.userImageDir;
  if (loc === 'custom') {
    let custom = String(cfg.custom_image_save_location || './${filename}');
    custom = custom.replace(/\$\{filename\}/g, doc ? baseNameWithoutExt(doc) : 'image');
    // 绝对目录与当前文档无关：未保存文档时也必须按用户选择保存
    if (path.isAbsolute(custom) || /^[a-zA-Z]:[\\/]/.test(custom)) return custom;
    if (!docDir) return path.resolve(meta.userImageDir, custom);
    return path.resolve(docDir, custom);
  }
  // 下面这些是“相对当前文档”的规则；未保存文档没有文档目录，回退用户图片目录
  if (!docDir) return meta.userImageDir;
  if (loc === 'folder') return docDir;
  if (loc === 'per-file-assert') {
    return path.join(docDir, baseNameWithoutExt(doc) + '.assets');
  }
  return meta.userImageDir;
}

/** 写进 Markdown 的图片路径：按偏好设置使用相对路径 / URL 转义 */
function markdownDestination(absFile) {
  let dest = absFile;
  if (cfg.use_relative_path_for_img && documentDir()) {
    // Typora resolveImagePath：相对路径统一使用 / 分隔
    dest = path.relative(documentDir(), absFile).split(path.sep).join('/');
  }
  if (cfg.autoEscapeImageURL) {
    dest = dest.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');
  }
  return dest;
}

/** Markdown 链接文本里的 [ ] \ 与换行必须转义，否则文件名里出现方括号会生成坏链接 */
function escapeAltText(text) {
  return String(text || '').replace(/([\\\[\]])/g, '\\$1').replace(/\r?\n/g, ' ');
}

/** 含空格/括号的路径用尖括号包裹，避免生成 `![x](path with space)` 这种坏链接 */
function formatDestination(dest) {
  const value = String(dest || '');
  if (/[\s()<>]/.test(value) && !/^<[\s\S]*>$/.test(value)) {
    return '<' + value.replace(/</g, '%3C').replace(/>/g, '%3E') + '>';
  }
  return value;
}

function imageMarkdown(file, alt) {
  const name = alt || baseNameWithoutExt(file);
  return '![' + escapeAltText(name) + '](' + formatDestination(markdownDestination(file)) + ')';
}

/** 在当前光标处插入 Markdown 文本（预览模式走编辑器就地渲染，源码模式走 textarea） */
function insertMarkdown(text) {
  const view = hooks.getSourceView ? hooks.getSourceView() : null;
  if (typeof hooks.isSourceMode === 'function' && hooks.isSourceMode()) {
    if (!view) return false;
    const a = view.selectionStart;
    const b = view.selectionEnd;
    view.setRangeText(text, a, b, 'end');
    view.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  if (!editor) return false;
  const container = editor.container;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !sel.anchorNode || !container.contains(sel.anchorNode)) {
    editor._focusBlockEdge(editor.blocks.length ? editor.blocks.length - 1 : 0, true);
  }
  const caretBefore = typeof editor._getCaret === 'function' ? editor._getCaret() : null;
  document.execCommand('insertText', false, text);
  const node = window.getSelection() && window.getSelection().anchorNode;
  const block = node ? editor._closestBlock(node) : null;
  if (block) editor._syncBlock(block, false);
  if (caretBefore && typeof editor._setCaret === 'function') {
    editor._setCaret({ index: caretBefore.index, offset: (caretBefore.offset || 0) + text.length });
  }
  return true;
}

function uniqueFilename(dir, wanted) {
  const ext = path.extname(wanted) || '.png';
  const stem = baseNameWithoutExt(wanted);
  let candidate = path.basename(wanted);
  let i = 1;
  while (fs.existsSync(path.join(dir, candidate))) {
    candidate = stem + '-' + (i++) + ext;
  }
  return candidate;
}

async function uploadTo(urlCommand, imageBuffer, filename) {
  const tmp = path.join(os.tmpdir(), filename);
  await fs.promises.writeFile(tmp, imageBuffer);
  const res = await ipcRenderer.invoke('image.upload', { file: tmp, command: urlCommand });
  fs.promises.unlink(tmp).catch(() => {});
  if (!res || !res.ok) throw new Error((res && res.error) || t('上传失败'));
  return res.url;
}

/** 剪贴板有图片时保存/上传并插入 Markdown；无图片返回 false */
async function pasteClipboardImage() {
  if (!readyPromise) return false;
  await readyPromise;
  const img = clipboard.readImage();
  if (!img || img.isEmpty()) return false;
  if (Date.now() - lastImagePasteAt < 400) return true; // 键盘事件与 paste 事件只处理一次
  lastImagePasteAt = Date.now();

  const filename = 'image-' + timestamp() + '.png';
  const alt = baseNameWithoutExt(filename);
  const png = img.toPNG();
  try {
    const command = uploadCommand();
    if (command) {
      const url = await uploadTo(command, png, filename);
      return insertMarkdown('![' + escapeAltText(alt) + '](' + url + ')');
    }
    const dir = targetDirectory();
    const res = await ipcRenderer.invoke('image.saveClipboard', { dir, filename });
    if (!res || !res.ok) { notify(t('保存图片失败：') + ((res && res.error) || t('未知错误'))); return false; }
    return insertMarkdown(imageMarkdown(res.path, alt));
  } catch (e) {
    notify(t('粘贴图片失败：') + e.message);
    return false;
  }
}

/** 编辑 → 图像工具 → 插入本地图片（支持一次选择多张） */
async function insertLocalImage() {
  await readyPromise;
  const res = await ipcRenderer.invoke('dialog.showOpenDialog', {
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: t('图片'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'] },
      { name: t('所有文件'), extensions: ['*'] }
    ]
  });
  if (res.canceled || !res.filePaths || !res.filePaths.length) return false;

  const parts = [];
  const command = uploadCommand();
  const dir = command || cfg.no_image_move_for_local ? null : targetDirectory();
  // 多图时提前确定文件名，避免同一毫秒内粘贴/插入互相覆盖。
  const used = new Set();
  for (const source of res.filePaths) {
    try {
      const alt = baseNameWithoutExt(source);
      // Typora：no_image_move_for_local=true 时不应用上面的保存规则
      if (cfg.no_image_move_for_local) {
        parts.push(imageMarkdown(source, alt));
        continue;
      }
      if (command) {
        const buf = fs.readFileSync(source);
        const url = await uploadTo(command, buf, path.basename(source));
        parts.push('![' + escapeAltText(alt) + '](' + url + ')');
        continue;
      }
      const wanted = path.basename(source);
      let filename = uniqueFilename(dir, wanted);
      while (used.has(filename)) filename = uniqueFilename(dir, filename.replace(/\.[^.]+$/, '') + '-copy' + path.extname(filename));
      used.add(filename);
      const saved = await ipcRenderer.invoke('image.saveLocalFile', { source, dir, filename, move: false });
      if (!saved || !saved.ok) { notify(t('插入图片失败：') + ((saved && saved.error) || t('未知错误'))); continue; }
      parts.push(imageMarkdown(saved.path, baseNameWithoutExt(filename)));
    } catch (e) {
      notify(t('插入图片失败：') + e.message);
    }
  }
  if (!parts.length) return false;
  return insertMarkdown(parts.join('\n\n'));
}

/** 粘贴网络图片 URL：按「应用到网络图片」设置决定是否下载到本地 */
async function insertWebImage(url) {
  await readyPromise;
  if (!cfg.apply_image_move_for_web) return false;
  try {
    const u = new URL(url);
    let ext = path.extname(u.pathname).toLowerCase();
    if (!ext) ext = '.png';
    const command = uploadCommand();
    if (command) {
      const res = await fetch(url);
      const buf = Buffer.from(await res.arrayBuffer());
      const name = 'image-' + timestamp() + ext;
      const link = await uploadTo(command, buf, name);
      return insertMarkdown('![' + escapeAltText(baseNameWithoutExt(name)) + '](' + link + ')');
    }
    const dir = targetDirectory();
    const filename = uniqueFilename(dir, 'image-' + timestamp() + ext);
    const saved = await ipcRenderer.invoke('image.download', { url, dir, filename });
    if (!saved || !saved.ok) return false;
    return insertMarkdown(imageMarkdown(saved.path, baseNameWithoutExt(filename)));
  } catch (e) {
    notify(t('下载网络图片失败：') + e.message);
    return false;
  }
}

// ---------- 偏好设置面板 ----------

function field(id) { return document.getElementById(id); }

function fillForm() {
  const defaultDir = field('image-default-dir');
  if (defaultDir) defaultDir.textContent = meta.userImageDir || '';
  const sel = field('image-save-location');
  if (sel) sel.value = cfg.image_save_location || '';
  const custom = field('image-custom-path');
  if (custom) custom.value = cfg.custom_image_save_location || './${filename}';
  const checks = {
    'image-apply-local': !cfg.no_image_move_for_local,
    'image-apply-web': !!cfg.apply_image_move_for_web,
    'image-relative': !!cfg.use_relative_path_for_img,
    'image-allow-upload': !!cfg.allow_image_upload,
    'image-escape-url': !!cfg.autoEscapeImageURL
  };
  Object.keys(checks).forEach((id) => { const el = field(id); if (el) el.checked = checks[id]; });
  const uploader = field('image-uploader');
  if (uploader) uploader.value = cfg.image_uploader || '';
  const cmd = field('image-upload-command');
  if (cmd) cmd.value = cfg.customImageUploader || '';
  syncFormVisibility();
}

function syncFormVisibility() {
  const loc = field('image-save-location');
  const row = field('image-custom-row');
  if (row) row.hidden = !loc || loc.value !== 'custom';
  const uploader = field('image-uploader');
  const cmdRow = field('image-upload-command-row');
  if (cmdRow) cmdRow.hidden = !uploader || uploader.value !== 'custom';
  const err = field('image-path-error');
  if (err) err.textContent = '';
}

function validCustomPath(p) {
  if (!p) return false;
  return /^\.\.?[\\/]/.test(p) || /^[\\/]/.test(p) || /^[a-zA-Z]:[\\/]/.test(p);
}

async function saveForm() {
  const loc = field('image-save-location').value;
  const custom = field('image-custom-path').value.trim();
  if (loc === 'custom' && !validCustomPath(custom)) {
    field('image-path-error').textContent = t('请填写以 ./ 或 ../ 开头的相对路径，或绝对路径（可用 ${filename}）。');
    return false;
  }
  const next = {
    image_save_location: loc,
    custom_image_save_location: custom || './${filename}',
    no_image_move_for_local: !field('image-apply-local').checked,
    apply_image_move_for_web: field('image-apply-web').checked,
    use_relative_path_for_img: field('image-relative').checked,
    allow_image_upload: field('image-allow-upload').checked,
    autoEscapeImageURL: field('image-escape-url').checked,
    image_uploader: field('image-uploader').value,
    customImageUploader: field('image-upload-command').value.trim()
  };
  // 合并「常规 / 编辑器 / Markdown / 导出」四页（若注入了 prefs 模块）
  if (extraPrefs && typeof extraPrefs.collect === 'function') Object.assign(next, extraPrefs.collect());
  const res = await ipcRenderer.invoke('settings.set', next);
  const saved = res && res.settings ? res.settings : res;
  if (saved) {
    cfg = saved;
    if (extraPrefs && typeof extraPrefs.apply === 'function') extraPrefs.apply(saved);
  }
  return true;
}

function closePreferences() {
  if (modal) modal.hidden = true;
}

function openPreferences() {
  if (!modal) return;
  fillForm();
  if (extraPrefs && typeof extraPrefs.fill === 'function') extraPrefs.fill(cfg);
  modal.hidden = false;
  const sel = field('image-save-location');
  if (sel) setTimeout(() => sel.focus(), 0);
}

async function testUpload() {
  const cmd = field('image-upload-command');
  const out = field('image-upload-test-result');
  if (!out) return;
  if (!cmd || !cmd.value.trim()) { out.textContent = t('请先填写上传命令'); return; }
  out.textContent = t('正在测试…');
  // 1x1 透明 PNG
  const tiny = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
  const tmp = path.join(os.tmpdir(), 'md-learning-upload-test.png');
  fs.writeFileSync(tmp, tiny);
  const res = await ipcRenderer.invoke('image.upload', { file: tmp, command: cmd.value.trim() });
  fs.promises.unlink(tmp).catch(() => {});
  out.textContent = res && res.ok ? t('成功：') + res.url : t('失败：') + ((res && res.error) || t('未知错误'));
}

function initImageSettings(editorInstance, options) {
  editor = editorInstance;
  hooks = options || {};
  extraPrefs = hooks.extraPrefs || null;
  modal = field('preferences-modal');
  readyPromise = ipcRenderer.invoke('settings.get').then((res) => {
    if (res && res.settings) cfg = res.settings;
    if (res && res.userImageDir) meta.userImageDir = res.userImageDir;
    return true;
  });

  ipcRenderer.on('settings.changed', (e, next) => {
    if (next) {
      cfg = Object.assign({}, DEFAULT_SETTINGS, next);
      if (!modal || modal.hidden) return;
      fillForm();
      if (extraPrefs && typeof extraPrefs.fill === 'function') extraPrefs.fill(cfg);
    }
  });

  if (modal) {
    modal.querySelectorAll('[data-pref-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.prefNav;
        modal.querySelectorAll('[data-pref-nav]').forEach((b) => b.classList.toggle('active', b === btn));
        modal.querySelectorAll('[data-pref-panel]').forEach((p) => { p.hidden = p.dataset.prefPanel !== key; });
        // 所有分类均已实现，无需「暂未实现」提示
        const notice = field('pref-nav-notice');
        if (notice) notice.textContent = '';
      });
    });
    const loc = field('image-save-location');
    if (loc) loc.addEventListener('change', syncFormVisibility);
    const up = field('image-uploader');
    if (up) up.addEventListener('change', syncFormVisibility);
    // 用 id 精确定位底部「取消 / 确定」，避免误选到面板内同样带
    // .modal-btn.cancel 的「测试上传 / 导入主题 / 删除主题」等按钮。
    const cancelBtn = field('pref-cancel') || modal.querySelector('.modal-footer .modal-btn.cancel');
    const confirmBtn = field('pref-confirm') || modal.querySelector('.modal-footer .modal-btn.primary');
    if (cancelBtn) cancelBtn.addEventListener('click', closePreferences);
    if (confirmBtn) confirmBtn.addEventListener('click', async () => {
      if (await saveForm()) closePreferences();
    });
    const folderBtn = field('image-select-folder');
    if (folderBtn) folderBtn.addEventListener('click', async () => {
      const res = await ipcRenderer.invoke('dialog.selectFolder', meta.userImageDir);
      if (!res.canceled && res.filePaths[0]) field('image-custom-path').value = res.filePaths[0];
    });
    const resetBtn = field('image-reset-folder');
    if (resetBtn) resetBtn.addEventListener('click', () => { field('image-custom-path').value = './${filename}'; });
    const testBtn = field('image-upload-test');
    if (testBtn) testBtn.addEventListener('click', testUpload);
    modal.addEventListener('mousedown', (e) => { if (e.target === modal) closePreferences(); });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal && !modal.hidden) { e.preventDefault(); closePreferences(); }
  });

  return {
    get settings() { return Object.assign({}, cfg); },
    ready: readyPromise,
    openPreferences,
    closePreferences,
    isOpen: () => !!(modal && !modal.hidden),
    pasteClipboardImage,
    insertLocalImage,
    insertWebImage,
    targetDirectory,
    markdownDestination,
    escapeAltText,
    formatDestination
  };
}

module.exports = { initImageSettings, timestamp };
})();
