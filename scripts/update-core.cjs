// 左西视觉工作台 - 更新核心：GitHub Releases 查询、版本比较、代理兼容的 HTTP 下载
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const https = require('https');
const tls = require('tls');
const { URL } = require('url');

const APP_ROOT = path.resolve(__dirname, '..');
const PKG_FILE = path.join(APP_ROOT, 'package.json');
const UPDATE_CACHE = path.join(os.tmpdir(), 'zuoxi-visual-workbench-update');
const PROGRESS_FILE = path.join(UPDATE_CACHE, 'progress.json');

function writeProgress(obj) {
  try {
    fs.mkdirSync(UPDATE_CACHE, { recursive: true });
    fs.writeFileSync(PROGRESS_FILE, JSON.stringify(Object.assign({ updatedAt: Date.now() }, obj)), 'utf8');
  } catch {}
}
function readProgress(maxAgeMs = 10 * 60 * 1000) {
  try {
    const raw = fs.readFileSync(PROGRESS_FILE, 'utf8');
    const p = JSON.parse(raw);
    if (maxAgeMs && Date.now() - Number(p.updatedAt || 0) > maxAgeMs) return null;
    return p;
  } catch { return null; }
}
function clearProgress() {
  try { fs.unlinkSync(PROGRESS_FILE); } catch {}
}

function getPkg() {
  try { return JSON.parse(fs.readFileSync(PKG_FILE, 'utf8')); }
  catch { return { version: '0.0.0', update: {} }; }
}
function getVersion() { return getPkg().version || '0.0.0'; }
function getRepo() {
  const fromEnv = (process.env.UPDATE_REPO || '').trim();
  if (fromEnv) return fromEnv.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  const repo = getPkg().update?.repo || '';
  return String(repo).replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
}
function getUpdateConfig() {
  return Object.assign({ channel: 'stable', autoCheckOnStart: true, assetPrefix: 'zuoxi-visual-workbench-' }, getPkg().update || {});
}

function parseSemver(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
}
function compareVersions(a, b) {
  const x = parseSemver(a), y = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  }
  return 0;
}

function getProxyFor(targetUrl, options = {}) {
  if (options.noProxy) return '';
  const isHttps = String(targetUrl).startsWith('https:');
  const env = process.env;
  const value = isHttps
    ? (env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy)
    : (env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy);
  return value ? String(value).trim() : '';
}

// 返回 { status, headers, body: Buffer }；支持 http(s) 代理与重定向
function httpRequest(url, options = {}) {
  const maxRedirects = options.maxRedirects ?? 5;
  const method = options.method || 'GET';
  const body = options.body ? (Buffer.isBuffer(options.body) ? options.body : Buffer.from(options.body)) : null;
  const headers = Object.assign({ 'User-Agent': 'zuoxi-visual-workbench-updater', Accept: '*/*' }, options.headers || {});
  if (body && !headers['Content-Length']) headers['Content-Length'] = String(body.length);
  const target = new URL(url);
  const startedAt = Date.now();
  const state = options._state || (options._state = { socket: null });
  const minSpeedBps = Number(options.minSpeedBps) || 0;
  const minSpeedAfterMs = Number(options.minSpeedAfterMs) || 25000;
  const reportProgress = (received, total, abort) => {
    if (minSpeedBps && Date.now() - startedAt >= minSpeedAfterMs) {
      const speed = received / Math.max(0.1, (Date.now() - startedAt) / 1000);
      if (speed < minSpeedBps) {
        abort(new Error(`下载速度过慢（${Math.round(speed / 1024)} KB/s），自动切换线路`));
        return false;
      }
    }
    if (typeof options.onProgress === 'function') { try { options.onProgress(received, total); } catch {} }
    return true;
  };

  return new Promise((resolve, reject) => {
    const proxy = getProxyFor(url, options);
    let req;
    const onResponse = (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (maxRedirects <= 0) return reject(new Error('重定向次数过多'));
        const next = new URL(res.headers.location, url).toString();
        return httpRequest(next, Object.assign({}, options, { maxRedirects: maxRedirects - 1, _state: state })).then(resolve, reject);
      }
      const chunks = [];
      const total = Number(res.headers['content-length']) || 0;
      let received = 0;
      res.on('data', c => {
        chunks.push(c);
        received += c.length;
        if (!reportProgress(received, total, e => req.destroy(e))) return;
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    };

    if (proxy && target.protocol === 'https:') {
      const p = new URL(proxy);
      const connect = http.request({
        host: p.hostname,
        port: Number(p.port) || 80,
        method: 'CONNECT',
        path: `${target.hostname}:${target.port || 443}`,
        headers: { Host: `${target.hostname}:${target.port || 443}` }
      });
      connect.on('connect', (res, socket) => {
        if (res.statusCode !== 200) { socket.destroy(); return reject(new Error('代理 CONNECT 失败: ' + res.statusCode)); }
        const secure = tls.connect({ socket, servername: target.hostname });
        state.socket = secure;
        if (options.timeoutMs) secure.setTimeout(options.timeoutMs, () => secure.destroy(new Error('代理下载超时')));
        const raw = [
          `${method} ${target.pathname}${target.search} HTTP/1.1`,
          `Host: ${target.host}`,
          'Connection: close',
          ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
          '', ''
        ].join('\r\n');
        const payload = body ? Buffer.concat([Buffer.from(raw, 'utf8'), body]) : Buffer.from(raw, 'utf8');
        const onSecure = () => secure.write(payload);
        let respBuf = Buffer.alloc(0);
        const onData = (data) => {
          respBuf = Buffer.concat([respBuf, data]);
          const idx = respBuf.indexOf('\r\n\r\n');
          if (idx === -1) return;
          const head = respBuf.slice(0, idx).toString('utf8');
          const lines = head.split('\r\n');
          const status = Number(lines[0].split(' ')[1]);
          const respHeaders = {};
          for (const line of lines.slice(1)) {
            const ci = line.indexOf(':');
            if (ci > 0) respHeaders[line.slice(0, ci).toLowerCase().trim()] = line.slice(ci + 1).trim();
          }
          let respBody = respBuf.slice(idx + 4);
          secure.removeListener('data', onData);
          if (status >= 300 && status < 400 && respHeaders.location) {
            secure.destroy();
            if (maxRedirects <= 0) return reject(new Error('重定向次数过多'));
            return httpRequest(new URL(respHeaders.location, url).toString(), Object.assign({}, options, { maxRedirects: maxRedirects - 1, _state: state })).then(resolve, reject);
          }
          const total = Number(respHeaders['content-length']) || 0;
          let received = respBody.length;
          if (!reportProgress(received, total, e => secure.destroy(e))) return;
          secure.on('data', d => {
            respBody = Buffer.concat([respBody, d]);
            received += d.length;
            if (!reportProgress(received, total, e => secure.destroy(e))) return;
          });
          secure.on('end', () => resolve({ status, headers: respHeaders, body: respBody }));
        };
        secure.on('secureConnect', onSecure);
        secure.on('data', onData);
        secure.on('error', reject);
      });
      connect.on('error', reject);
      if (options.timeoutMs) connect.setTimeout(options.timeoutMs, () => connect.destroy(new Error('代理连接超时')));
      connect.end();
      return;
    }

    const transport = target.protocol === 'https:' ? https : http;
    req = transport.request(target, { method, headers, timeout: options.timeoutMs || 0 }, onResponse);
    state.socket = req;
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
function httpGet(url, options = {}) {
  return httpRequest(url, Object.assign({}, options, { method: 'GET' }));
}

async function fetchLatestRelease(repo = getRepo(), token = process.env.GITHUB_TOKEN) {
  if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) throw new Error('未配置 GitHub 更新源（package.json 的 update.repo 或 UPDATE_REPO）');
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await httpGet(`https://api.github.com/repos/${repo}/releases/latest`, { headers, timeoutMs: 12000 });
  if (r.status !== 200) {
    let msg = '';
    try { msg = JSON.parse(r.body.toString('utf8')).message || ''; } catch {}
    throw new Error(`获取最新版本失败（HTTP ${r.status}）${msg ? '：' + msg : ''}`);
  }
  return JSON.parse(r.body.toString('utf8'));
}

function pickAsset(release, cfg = getUpdateConfig()) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const prefix = cfg.assetPrefix || 'zuoxi-visual-workbench-';
  const zip = assets.filter(a => String(a.name || '').toLowerCase().endsWith('.zip'));
  return zip.find(a => String(a.name).startsWith(prefix))
    || zip.find(a => /win|x64|windows/i.test(a.name))
    || zip[0]
    || null;
}

async function buildUpdateInfo(options = {}) {
  const currentVersion = getVersion();
  const repo = options.repo || getRepo();
  const base = {
    ok: false, currentVersion, latestVersion: null, updateAvailable: false,
    repo, channel: getUpdateConfig().channel, checkedAt: new Date().toISOString(),
    canApply: process.env.ZUOXI_SUPERVISOR === '1', error: null
  };
  try {
    const release = await fetchLatestRelease(repo, options.token);
    const latestVersion = String(release.tag_name || '').replace(/^v/i, '');
    const asset = pickAsset(release);
    return Object.assign(base, {
      ok: true,
      latestVersion,
      updateAvailable: !!latestVersion && compareVersions(latestVersion, currentVersion) > 0,
      releaseNotes: release.body || '',
      publishedAt: release.published_at || null,
      htmlUrl: release.html_url || `https://github.com/${repo}/releases/latest`,
      prerelease: !!release.prerelease,
      asset: asset ? { name: asset.name, size: asset.size, downloadUrl: asset.browser_download_url } : null,
      checksumAsset: (release.assets || []).find(a => a.name === 'checksums.txt')?.browser_download_url || null
    });
  } catch (e) {
    base.error = e.message || String(e);
    return base;
  }
}

module.exports = {
  APP_ROOT, getPkg, getVersion, getRepo, getUpdateConfig,
  parseSemver, compareVersions, httpRequest, httpGet, fetchLatestRelease, pickAsset, buildUpdateInfo,
  UPDATE_CACHE, PROGRESS_FILE, writeProgress, readProgress, clearProgress
};
