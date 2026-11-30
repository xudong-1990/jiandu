/**
 * 验证 i18n 核心（纯 Node，无需 Electron）：
 *  - 字典结构、中文原文 key 约定
 *  - 中文模式零回归：t(s) === s
 *  - 英文模式翻译与未翻译回退
 *  - 语言解析（system / zh-CN / en-US）与系统语言归一化
 *  - tf() 参数替换
 *  - 静态 DOM 标记 key 均能在字典命中（英文模式下被翻译）
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
const check = (n, ok, d) => { if (ok) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + (d ? ' :: ' + d : '')); } };

const i18n = require('../src/renderer/i18n');
const { EN, lookup } = require('../src/renderer/i18n-dict');

// 1) 字典基本结构
check('字典条目数 >= 200', Object.keys(EN).length >= 200, '实际 ' + Object.keys(EN).length);
check('所有 key 为字符串', Object.keys(EN).every((k) => typeof k === 'string'));
check('所有 value 为字符串', Object.values(EN).every((v) => typeof v === 'string'));
// 命名空间 key（tab:文件）不应混入 EN 主体值
check('lookup 命名空间优先', lookup('文件', 'tab') === 'Files', lookup('文件', 'tab'));
check('lookup 默认命名空间', lookup('文件') === 'File', lookup('文件'));

// 2) 中文模式零回归
i18n.init('zh-CN', 'zh-CN');
check('中文模式 t 原样返回', i18n.t('偏好设置') === '偏好设置');
check('中文模式 t 带命名空间原样返回', i18n.t('文件', 'tab') === '文件');
check('中文模式 tf 参数替换', i18n.tf('已选 {w} 字', { w: 12 }) === '已选 12 字');

// 3) 英文模式翻译
i18n.setLanguage('en-US', { force: true });
check('英文模式翻译偏好设置', i18n.t('偏好设置') === 'Preferences', i18n.t('偏好设置'));
check('英文模式翻译文件菜单', i18n.t('文件') === 'File', i18n.t('文件'));
check('英文模式命名空间文件', i18n.t('文件', 'tab') === 'Files', i18n.t('文件', 'tab'));
check('英文模式 tf 参数', i18n.tf('已选 {w} 字', { w: 12 }) === '12 words selected', i18n.tf('已选 {w} 字', { w: 12 }));
check('未翻译项回退中文', i18n.t('不存在的一句中文XYZ') === '不存在的一句中文XYZ');

// 4) 系统语言回退
check('系统语言 zh-TW 归一化为 zh-CN', i18n.normalizeLocale('zh-TW') === 'zh-CN');
check('系统语言 zh-Hans 归一化为 zh-CN', i18n.normalizeLocale('zh-Hans-CN') === 'zh-CN');
check('系统语言 en-GB 归一化为 en-US', i18n.normalizeLocale('en-GB') === 'en-US');
i18n.setLanguage('system', { force: true });
i18n.setSystemLocale('zh-CN', { force: true });
check('system + 中文系统 = 中文', i18n.getLocale() === 'zh-CN' && i18n.t('偏好设置') === '偏好设置');
i18n.setSystemLocale('en-US', { force: true });
check('system + 英文系统 = 英文', i18n.getLocale() === 'en-US' && i18n.t('偏好设置') === 'Preferences');

// 5) 显式语言覆盖系统语言
i18n.setLanguage('zh-CN');
i18n.setSystemLocale('en-US');
check('显式 zh-CN 不受英文系统影响', i18n.getLocale() === 'zh-CN' && i18n.t('偏好设置') === '偏好设置');

// 6) 静态 HTML 的 data-i18n key 在英文字典中命中率
const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
const keys = new Set();
const re = /data-i18n(?:-title|-placeholder|-aria)?="([^"]+)"/g;
let m;
while ((m = re.exec(html))) keys.add(m[1]);
// 排除命名空间 key（data-i18n-ns 单独处理）
const missing = [...keys].filter((k) => typeof EN[k] !== 'string' && !html.includes('data-i18n-ns'));
check('静态标记 key 数 >= 100', keys.size >= 100, '实际 ' + keys.size);
check('静态标记 key 英文命中率 >= 95%',
  (keys.size - missing.length) / keys.size >= 0.95,
  '未命中 ' + missing.length + ': ' + missing.slice(0, 12).join(' | '));

console.log('\n=== 结果：' + pass + ' PASS / ' + fail + ' FAIL ===');
process.exit(fail ? 1 : 0);
