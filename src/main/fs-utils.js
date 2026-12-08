/**
 * fs-utils.js — 原子文件写入工具
 *
 * 直接 writeFile 目标文件存在两个风险：
 *  1. 写入过程中崩溃/断电会留下半截文件；
 *  2. 杀毒软件可能在写入中途读取到不完整内容。
 *
 * 这里先在目标目录写入隐藏临时文件，再 rename 覆盖目标。
 * 同一目录保证 rename 是原子操作；失败时清理临时文件，目标文件保持原样。
 */
'use strict';

const fs = require('fs');
const path = require('path');

function tempPathFor(target) {
  const dir = path.dirname(target);
  const base = path.basename(target);
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  return path.join(dir, '.' + base + '.' + process.pid + '.' + stamp + '.' + rand + '.tmp');
}

/**
 * 原子写入文件。
 * @param {string} filePath 目标文件
 * @param {string|Buffer} data 内容
 * @param {{preserveMode?: boolean, mode?: number}} [options]
 * @returns {Promise<string>} 目标路径
 */
async function atomicWriteFile(filePath, data, options) {
  const target = path.resolve(String(filePath || ''));
  if (!target || target === path.resolve('') || target === path.dirname(target)) {
    throw new Error('invalid file path');
  }
  const opts = options || {};
  await fs.promises.mkdir(path.dirname(target), { recursive: true });

  // 读取原文件权限，覆盖时保留（Windows 上 chmod 通常无效，忽略失败即可）。
  let originalMode = null;
  if (opts.preserveMode !== false) {
    try { originalMode = (await fs.promises.stat(target)).mode; } catch (_) { /* 新文件 */ }
  }

  const tmp = tempPathFor(target);
  try {
    await fs.promises.writeFile(tmp, data, typeof opts.mode === 'number' ? { mode: opts.mode } : undefined);
    if (originalMode != null) {
      try { await fs.promises.chmod(tmp, originalMode); } catch (_) { /* 忽略 */ }
    }
    await fs.promises.rename(tmp, target);
    return target;
  } catch (error) {
    await fs.promises.unlink(tmp).catch(() => {});
    throw error;
  }
}

module.exports = { atomicWriteFile, tempPathFor };
