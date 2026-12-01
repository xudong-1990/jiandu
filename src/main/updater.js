/**
 * updater.js — 基于 GitHub Releases 的版本检查与在线升级
 *
 * 设计原则：
 *  - 只访问本项目公开的 GitHub 仓库，不读取用户其它数据；
 *  - 使用 Electron net（Chromium 网络栈）以尊重系统代理设置；
 *  - 检查与下载分离：检查只返回元数据，用户确认后才下载安装包；
 *  - 安装包下载到「下载」目录，启动时可由环境变量切换 API 地址便于自动化验证。
 */
'use strict';

const { app, net, shell } = require('electron');
const fs = require('fs');
const fsExtra = require('fs-extra');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const REPO = 'xudong-1990/jiandu';
const DEFAULT_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;
const USER_AGENT = 'Jiandu-Updater/1.0';

function apiUrl() {
  return process.env.JIANDU_UPDATE_API || DEFAULT_API;
}

/** 从 tag / 版本号中提取 x.y.z */
function normalizeVersion(value) {
  const m = String(value || '').match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : '0.0.0';
}

/** 返回 >0 表示 a 比 b 新 */
function compareVersions(a, b) {
  const pa = normalizeVersion(a).split('.').map(Number);
  const pb = normalizeVersion(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/** 底层请求：返回 Buffer，手动跟随最多 5 次重定向 */
function requestBuffer(url, options) {
  const opts = options || {};
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = net.request({
        url,
        method: opts.method || 'GET',
        headers: Object.assign({
          'User-Agent': USER_AGENT,
          'Accept': opts.accept || 'application/vnd.github+json'
        }, opts.headers || {})
      });
    } catch (e) { return reject(e); }

    const chunks = [];
    req.on('response', (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, url).href;
        if ((opts.redirects || 0) >= 5) return reject(new Error('too many redirects'));
        return requestBuffer(next, Object.assign({}, opts, { redirects: (opts.redirects || 0) + 1 })).then(resolve, reject);
      }
      if (status < 200 || status >= 300) {
        res.resume();
        return reject(new Error('HTTP ' + status));
      }
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

/** 查找 Windows 安装包资产 */
function pickWindowsAsset(assets) {
  const list = Array.isArray(assets) ? assets : [];
  return list.find((a) => /^Jiandu-.*\.exe$/i.test(a.name || '') && !/blockmap/i.test(a.name || ''))
    || list.find((a) => /\.exe$/i.test(a.name || '') && !/blockmap/i.test(a.name || ''))
    || null;
}

/** 检查最新版本；永不抛错，错误以 ok:false 返回 */
async function checkForUpdates(currentVersion, options) {
  const current = normalizeVersion(currentVersion);
  try {
    const buffer = await requestBuffer(apiUrl());
    const data = JSON.parse(buffer.toString('utf8'));
    const latest = normalizeVersion(data.tag_name);
    const asset = pickWindowsAsset(data.assets);
    return {
      ok: true,
      currentVersion: current,
      latestVersion: latest,
      updateAvailable: compareVersions(latest, current) > 0,
      releaseName: data.name || data.tag_name || '',
      releaseUrl: data.html_url || RELEASES_URL,
      publishedAt: data.published_at || '',
      notes: String(data.body || '').slice(0, 4000),
      asset: asset ? {
        name: asset.name,
        size: asset.size || 0,
        browserDownloadUrl: asset.browser_download_url || '',
        apiUrl: asset.url || ''
      } : null,
      checkedAt: Date.now()
    };
  } catch (e) {
    return {
      ok: false,
      currentVersion: current,
      latestVersion: '',
      updateAvailable: false,
      error: String(e && e.message || e),
      checkedAt: Date.now()
    };
  }
}

/** 下载安装报到「下载」目录；onProgress({percent, received, total}) */
function downloadUpdate(info, onProgress) {
  return new Promise((resolve, reject) => {
    const asset = info && info.asset;
    const url = asset && (asset.browserDownloadUrl || asset.apiUrl);
    if (!url) return reject(new Error('no download url'));

    let dir;
    try { dir = app.getPath('downloads'); } catch (_) { dir = os.tmpdir(); }
    const dest = path.join(dir, asset.name || 'Jiandu-update.exe');
    fsExtra.ensureDirSync(dir);

    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { fs.unlinkSync(dest); } catch (_) {}
      reject(err);
    };
    const done = () => {
      if (settled) return;
      settled = true;
      resolve({ ok: true, path: dest, size: fs.existsSync(dest) ? fs.statSync(dest).size : 0 });
    };

    const streamTo = (target, redirects) => {
      const req = net.request({
        url: target,
        method: 'GET',
        headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/octet-stream' }
      });
      req.on('response', (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers && res.headers.location) {
          res.resume();
          if (redirects >= 5) return fail(new Error('too many redirects'));
          return streamTo(new URL(res.headers.location, target).href, redirects + 1);
        }
        if (status < 200 || status >= 300) {
          res.resume();
          return fail(new Error('HTTP ' + status));
        }
        const total = Number(res.headers['content-length'] || 0) || 0;
        let received = 0;
        const ws = fs.createWriteStream(dest);
        ws.on('error', fail);
        ws.on('finish', done);
        res.on('data', (chunk) => {
          received += chunk.length;
          if (!ws.write(chunk)) res.pause();
          if (typeof onProgress === 'function') {
            onProgress({ percent: total ? Math.min(99, Math.round(received * 100 / total)) : 0, received, total });
          }
        });
        res.on('end', () => ws.end());
        res.on('error', fail);
        ws.on('drain', () => res.resume());
      });
      req.on('error', fail);
      req.end();
    };

    streamTo(url, 0);
  });
}

/** 启动安装包。测试环境返回 dryRun，不实际执行。 */
function installUpdate(filePath) {
  if (process.env.JIANDU_UPDATE_TEST === '1') {
    return { ok: true, dryRun: true, path: filePath };
  }
  if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: 'installer not found' };
  if (process.platform === 'win32') {
    try {
      const child = spawn(filePath, [], { detached: true, stdio: 'ignore', windowsHide: false });
      child.unref();
      return { ok: true, pid: child.pid };
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
  }
  shell.openPath(filePath).catch(() => {});
  return { ok: true, pid: 0 };
}

module.exports = {
  REPO,
  RELEASES_URL,
  apiUrl,
  normalizeVersion,
  compareVersions,
  checkForUpdates,
  downloadUpdate,
  installUpdate
};
