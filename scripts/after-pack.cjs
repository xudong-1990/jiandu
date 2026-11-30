/**
 * after-pack.cjs — electron-builder 打包后裁剪无用文件，减小安装包体积。
 *
 * 裁剪项：
 *  1) locales：Electron 自带 55 种语言包约 37MB，本应用是中文界面，
 *     仅保留 en-US（Chromium 回退语言）与 zh-CN；其余 53 个约 36MB 删除。
 *  2) locales 目录里的 pak 由 Chromium 按需加载，保留这两种即可覆盖
 *     中文系统与英文系统；其它语言的用户界面会回退到 en-US。
 */
'use strict';

const fs = require('fs');
const path = require('path');

module.exports = async function afterPack(context) {
  const out = context && context.appOutDir;
  if (!out) return;

  const localesDir = path.join(out, 'locales');
  const keep = new Set(['en-US.pak', 'zh-CN.pak']);
  let removed = 0;
  let bytes = 0;

  if (fs.existsSync(localesDir)) {
    for (const name of fs.readdirSync(localesDir)) {
      if (!name.endsWith('.pak') || keep.has(name)) continue;
      const full = path.join(localesDir, name);
      try {
        bytes += fs.statSync(full).size;
        fs.unlinkSync(full);
        removed++;
      } catch (_) { /* 忽略无法删除的文件 */ }
    }
  }

  console.log(`[afterPack] locales: 保留 en-US/zh-CN，删除 ${removed} 个语言包，约 ${(bytes / 1024 / 1024).toFixed(1)} MB`);
};
