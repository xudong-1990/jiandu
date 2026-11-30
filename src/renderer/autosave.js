/**
 * autosave.js — 自动保存草稿与恢复（对应 Typora 的 Auto Save / Recover Unsaved Drafts）
 *
 * 草稿保存在应用自己的 userData 目录，不改动用户文档本身。
 * 手动保存成功或用户放弃草稿后清除对应草稿。
 */
'use strict';

const { t, tf } = require('./i18n');

function initAutoSave(options) {
  const hooks = options || {};
  let enabled = hooks.isEnabled ? hooks.isEnabled() : true;
  let intervalSec = hooks.getInterval ? hooks.getInterval() : 30;
  let timer = null;
  let dirty = false;
  let saving = false;
  let lastSaved = '';

  function filePath() { return hooks.getFilePath ? hooks.getFilePath() : ''; }
  function content() { return hooks.getContent ? hooks.getContent() : ''; }

  async function saveNow(force) {
    if (saving) return false;
    if (!enabled && !force) return false;
    const md = content();
    if (!force && md === lastSaved) return false;
    saving = true;
    try {
      const res = await hooks.saveDraft({
        filePath: filePath(),
        content: md,
        title: hooks.getTitle ? hooks.getTitle() : ''
      });
      if (res && res.ok) { lastSaved = md; dirty = false; return true; }
      return false;
    } finally { saving = false; }
  }

  function schedule() {
    dirty = true;
    if (!enabled) return;
    clearTimeout(timer);
    timer = setTimeout(() => { saveNow(false); }, Math.max(5, intervalSec) * 1000);
  }

  function configure(on, sec) {
    enabled = on !== false;
    intervalSec = Math.max(5, Number(sec) || 30);
    clearTimeout(timer);
    if (enabled && dirty) timer = setTimeout(() => { saveNow(false); }, intervalSec * 1000);
  }

  function reset(md) {
    clearTimeout(timer);
    dirty = false;
    lastSaved = typeof md === 'string' ? md : content();
  }

  /** 若存在比当前文档更新的草稿，弹确认框让用户恢复；返回是否恢复 */
  async function offerRestore() {
    if (hooks.shouldRecover && !hooks.shouldRecover()) return false;
    const res = await hooks.loadDraft(filePath());
    if (!res || !res.ok || !res.draft) return false;
    const d = res.draft;
    const current = content();
    // 欢迎页等初始内容被误存为草稿时，草稿与当前内容完全一致，
    // 不需要弹确认框；顺手清掉，避免每次启动都提示。
    if (d.content === current) {
      await clearDraft();
      return false;
    }
    // 空文档有草稿时直接恢复；已有内容时让用户确认，避免覆盖
    const label = d.title || d.filePath || t('未命名');
    const savedAt = new Date(d.savedAt).toLocaleString();
    const msg = tf('草稿 {label} 保存于 {time}，是否恢复？', { label, time: savedAt });
    const ok = !current.trim()
      || (typeof hooks.confirm === 'function' ? hooks.confirm(msg) : true);
    if (ok && typeof d.content === 'string') {
      if (hooks.applyContent) hooks.applyContent(d.content);
      // 已恢复到编辑器，草稿使命完成；不清掉会每次启动重复提示。
      await clearDraft();
      return true;
    }
    return false;
  }

  async function clearDraft() {
    const res = await hooks.clearDraft(filePath());
    return !!(res && res.ok);
  }

  return {
    schedule, saveNow, configure, reset, offerRestore, clearDraft,
    get enabled() { return enabled; },
    get dirty() { return dirty; },
    dispose() { clearTimeout(timer); }
  };
}

module.exports = { initAutoSave };
