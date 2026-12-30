// 左西视觉工作台 - 本地生产服务
// 负责：托管构建后的前端（dist）、代理 PocketBase / RunningHub、启动本地后端与姿势 worker、
//       提供自动更新接口（/api/version、/api/update/check|status|apply|cancel）。
// 开发模式（Vite 热更新）请使用 run-dev.bat，不会走这个文件。
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { spawn } = require('child_process');
const updater = require('./scripts/update-core.cjs');

const ROOT = __dirname;
const APP_PORT = Number(process.env.PORT || 8000);
const PB_PORT = Number(process.env.PB_PORT || 7000);
const DEV_MODE = process.env.NODE_ENV === 'development';

function readPkg() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')); }
  catch { return { version: '0.0.0' }; }
}
const APP_VERSION = readPkg().version || '0.0.0';

const DIST_DIR = path.join(ROOT, 'dist');
const PB_DIR = path.join(ROOT, 'pocketbase');
const PB_BIN = path.join(ROOT, 'vibex-local', 'bin', 'windows', 'pocketbase.exe');
const PB_LOG_DIR = path.join(PB_DIR, 'logs');
const POSE_WORKER_SCRIPT = path.join(ROOT, 'pose-worker', 'server.mjs');
const POSE_WORKER_DATA = path.join(ROOT, 'pose-worker', 'data');

// 读取 .env.local（若存在）注入环境变量，供 PocketBase hooks 使用
function loadEnvFile() {
  const file = path.join(ROOT, '.env.local');
  if (!fs.existsSync(file)) return;
  try {
    for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || !line.includes('=')) continue;
      const idx = line.indexOf('=');
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim().replace(/^"|"$/g, '');
      if (key && process.env[key] === undefined) process.env[key] = val;
    }
  } catch (e) {
    console.warn('[server] 读取 .env.local 失败：', e.message);
  }
}

const children = new Set();
let server = null;
let shuttingDown = false;

function log(...args) { console.log(...args); }

function killChildren() {
  for (const child of children) {
    try { child.kill(); } catch {}
  }
}

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  killChildren();
  try { if (server) server.close(); } catch {}
  if (server && typeof server.closeAllConnections === 'function') {
    try { server.closeAllConnections(); } catch {}
  }
  setTimeout(() => process.exit(code), code === 42 ? 500 : 150);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('uncaughtException', (e) => {
  console.error('[server] 未捕获异常：', e && e.stack ? e.stack : e);
  shutdown(1);
});

/* ----------------------------- 子进程：PocketBase ----------------------------- */

function httpGetJson(url, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const req = http.get(url, { timeout: timeoutMs }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { body += c; });
        res.on('end', () => {
          try { finish({ status: res.statusCode, json: JSON.parse(body) }); }
          catch { finish({ status: res.statusCode, json: null }); }
        });
      });
      req.on('timeout', () => { req.destroy(); finish(null); });
      req.on('error', () => finish(null));
    } catch { finish(null); }
  });
}

async function isPocketBaseHealthy() {
  const r = await httpGetJson(`http://127.0.0.1:${PB_PORT}/api/health`);
  return !!(r && r.json && (r.json.message === 'API is healthy.' || r.json.code === 200));
}

function startPocketBase() {
  if (!fs.existsSync(PB_BIN)) {
    throw new Error(`缺少 PocketBase 运行时：${PB_BIN}`);
  }
  fs.mkdirSync(PB_LOG_DIR, { recursive: true });
  fs.mkdirSync(path.join(PB_DIR, 'pb_hooks'), { recursive: true });
  fs.mkdirSync(path.join(PB_DIR, 'pb_migrations'), { recursive: true });
  const out = fs.openSync(path.join(PB_LOG_DIR, 'stdout.log'), 'a');
  const err = fs.openSync(path.join(PB_LOG_DIR, 'stderr.log'), 'a');
  const args = [
    'serve',
    `--http=127.0.0.1:${PB_PORT}`,
    '--dir', PB_DIR,
    '--hooksDir', path.join(PB_DIR, 'pb_hooks'),
    '--migrationsDir', path.join(PB_DIR, 'pb_migrations'),
  ];
  const child = spawn(PB_BIN, args, { cwd: ROOT, stdio: ['ignore', out, err], windowsHide: true });
  children.add(child);
  child.on('exit', (code) => {
    children.delete(child);
    if (!shuttingDown) {
      console.error(`[server] PocketBase 意外退出（代码 ${code}），请查看 pocketbase\\logs\\stderr.log`);
      shutdown(1);
    }
  });
  child.on('error', (e) => {
    console.error('[server] 启动 PocketBase 失败：', e.message || e);
    shutdown(1);
  });
  return child;
}

async function waitPocketBase(timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await isPocketBaseHealthy()) return true;
    await new Promise((r) => setTimeout(r, 450));
  }
  return false;
}

/* ----------------------------- 子进程：pose-worker ----------------------------- */

function startPoseWorker() {
  if (!fs.existsSync(POSE_WORKER_SCRIPT)) return;
  try {
    fs.mkdirSync(POSE_WORKER_DATA, { recursive: true });
    const out = fs.openSync(path.join(POSE_WORKER_DATA, 'worker.stdout.log'), 'a');
    const err = fs.openSync(path.join(POSE_WORKER_DATA, 'worker.stderr.log'), 'a');
    const child = spawn(process.execPath, [POSE_WORKER_SCRIPT], {
      cwd: ROOT,
      env: Object.assign({}, process.env, { POSE_WORKER_PORT: process.env.POSE_WORKER_PORT || '8791' }),
      stdio: ['ignore', out, err],
      windowsHide: true,
    });
    children.add(child);
    child.on('exit', () => children.delete(child));
    child.on('error', () => children.delete(child));
  } catch (e) {
    console.warn('[server] 启动姿势 worker 失败（不影响主服务）：', e.message);
  }
}

/* ----------------------------- 静态资源托管 ----------------------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function serveFile(res, filePath, method) {
  let stat;
  try { stat = fs.statSync(filePath); } catch { return false; }
  if (!stat.isFile()) return false;
  const ext = path.extname(filePath).toLowerCase();
  const rel = path.relative(DIST_DIR, filePath).replace(/\\/g, '/');
  const isHashedAsset = rel.startsWith('assets/');
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': isHashedAsset ? 'public, max-age=31536000, immutable' : (ext === '.html' ? 'no-cache' : 'public, max-age=3600'),
  };
  res.writeHead(200, headers);
  if (method === 'HEAD') { res.end(); return true; }
  fs.createReadStream(filePath).pipe(res);
  return true;
}

function serveStatic(req, res, pathname) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { decoded = pathname; }
  if (decoded.includes('\0')) { res.writeHead(400); res.end('Bad Request'); return; }
  const safePath = path.normalize(decoded).replace(/^([/\\])+/, '');
  let filePath = path.resolve(DIST_DIR, safePath);
  if (!filePath.startsWith(DIST_DIR)) { res.writeHead(403); res.end('Forbidden'); return; }

  if (serveFile(res, filePath, method)) return;

  // 目录 / 无扩展名路由 → SPA 回退到 index.html
  const hasExt = path.extname(decoded) !== '';
  if (!hasExt) {
    const indexFile = path.join(DIST_DIR, 'index.html');
    if (serveFile(res, indexFile, method)) return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
}

/* ----------------------------- 反向代理 ----------------------------- */

function proxyTo(req, res, { prefix, protocol, hostname, port, basePath }) {
  const rawUrl = req.url || '/';
  const queryIdx = rawUrl.indexOf('?');
  const rawPath = queryIdx >= 0 ? rawUrl.slice(0, queryIdx) : rawUrl;
  const query = queryIdx >= 0 ? rawUrl.slice(queryIdx) : '';
  const rest = rawPath.startsWith(prefix) ? rawPath.slice(prefix.length) || '/' : rawPath;
  const targetPath = `${basePath}${rest.startsWith('/') ? rest : '/' + rest}${query}`;

  const headers = Object.assign({}, req.headers);
  delete headers.host;
  delete headers.connection;
  delete headers['accept-encoding']; // 让上游返回未压缩内容，透传更稳
  headers.host = port ? `${hostname}:${port}` : hostname;

  const client = (protocol === 'https:' ? https : http).request({
    protocol, hostname, port: port || (protocol === 'https:' ? 443 : 80),
    path: targetPath, method: req.method || 'GET', headers,
  }, (up) => {
    const respHeaders = Object.assign({}, up.headers);
    delete respHeaders['transfer-encoding'];
    res.writeHead(up.statusCode || 502, respHeaders);
    up.pipe(res);
  });
  client.setTimeout(300000, () => client.destroy(new Error('上游请求超时')));
  client.on('error', (e) => {
    if (res.headersSent) { try { res.end(); } catch {} return; }
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'proxy_error', message: String(e && e.message || e) }));
  });
  req.pipe(client);
}

/* ----------------------------- 自动更新 ----------------------------- */

let updateTask = { state: 'idle', version: null, error: null, child: null, startedAt: 0, exiting: false };

function buildUpdateStatus() {
  const base = {
    ok: true, state: updateTask.state, version: updateTask.version, error: updateTask.error,
    startedAt: updateTask.startedAt, currentVersion: APP_VERSION,
    canApply: process.env.ZUOXI_SUPERVISOR === '1',
  };
  if (updateTask.state === 'running') {
    const p = updater.readProgress(15 * 60 * 1000);
    if (p && p.stage !== 'cancelled') {
      return Object.assign(base, {
        stage: p.stage, message: p.message || '', received: Number(p.received) || 0,
        total: Number(p.total) || 0, percent: Number(p.percent) || 0, speed: Number(p.speed) || 0,
        startedAt: p.startedAt || updateTask.startedAt,
      });
    }
    return Object.assign(base, { stage: 'starting', message: '正在准备下载更新包', received: 0, total: 0, percent: 0, speed: 0 });
  }
  if (updateTask.state === 'restarting') {
    return Object.assign(base, { stage: 'restarting', message: '下载完成，正在替换文件并重启工作台', received: 0, total: 0, percent: 100, speed: 0 });
  }
  return base;
}

function send(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(body);
}

async function handleApi(req, res, pathname) {
  if (pathname === '/api/version' && req.method === 'GET') {
    return send(res, 200, { ok: true, version: APP_VERSION, updateRepo: updater.getRepo(), canApply: process.env.ZUOXI_SUPERVISOR === '1' });
  }
  if (pathname === '/api/update/check' && req.method === 'GET') {
    const info = await updater.buildUpdateInfo();
    return send(res, 200, info);
  }
  if (pathname === '/api/update/status' && req.method === 'GET') {
    return send(res, 200, buildUpdateStatus());
  }
  if (pathname === '/api/update/apply' && req.method === 'POST') {
    if (process.env.ZUOXI_SUPERVISOR !== '1') {
      return send(res, 200, { ok: false, error: '请通过 run.bat 启动工作台以启用自动更新' });
    }
    if (updateTask.state === 'running' || updateTask.state === 'restarting') {
      return send(res, 200, { ok: true, already: true, restarting: true, message: '更新正在进行中' });
    }
    updater.clearProgress();
    updateTask = { state: 'running', version: null, error: null, child: null, startedAt: Date.now(), exiting: false };
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'update.cjs'), '--prepare', '--require-update'], {
      cwd: ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: Object.assign({}, process.env),
    });
    updateTask.child = child;
    let out = '', err = '';
    child.stdout.on('data', (b) => { out = (out + b.toString('utf8')).slice(-8000); });
    child.stderr.on('data', (b) => { err = (err + b.toString('utf8')).slice(-8000); });
    child.on('error', (e) => {
      if (updateTask.state !== 'running') return;
      updateTask.state = 'failed';
      updateTask.error = '无法启动更新进程：' + (e.message || String(e));
      updateTask.child = null;
    });
    child.on('close', (code) => {
      if (updateTask.state === 'cancelled' || updateTask.state === 'failed') return;
      if (code === 2) {
        updateTask.state = 'uptodate';
        updateTask.error = '当前已是最新版本';
        updateTask.child = null;
        return;
      }
      if (code !== 0) {
        const prog = updater.readProgress(10 * 60 * 1000);
        let msg = prog && prog.stage === 'failed' ? prog.error : '';
        if (!msg) { try { const j = JSON.parse(out.trim()); if (j && j.error) msg = j.error; } catch {} }
        if (!msg) msg = (err || out || '').trim().slice(-300);
        if (!msg) msg = `下载更新包失败（退出码 ${code}）`;
        updateTask.state = 'failed';
        updateTask.error = msg;
        updateTask.child = null;
        console.error('[update] 更新失败：', msg);
        return;
      }
      updateTask.state = 'restarting';
      updateTask.exiting = true;
      updateTask.child = null;
      console.log('[update] 更新包已下载，正在退出以替换文件...');
      setTimeout(() => shutdown(42), 800);
    });
    return send(res, 200, { ok: true, restarting: true, started: true, message: '已开始下载更新包' });
  }
  if (pathname === '/api/update/cancel' && req.method === 'POST') {
    if (updateTask.state !== 'running' || !updateTask.child) {
      return send(res, 200, { ok: false, error: '当前阶段无法取消更新' });
    }
    const child = updateTask.child;
    updateTask.state = 'cancelled';
    updateTask.child = null;
    updateTask.error = '已取消更新';
    try { child.kill(); } catch {}
    updater.writeProgress({ stage: 'cancelled', message: '已取消更新', error: '已取消更新' });
    return send(res, 200, { ok: true, cancelled: true });
  }
  // 其他 /api 路径：保持 404 JSON，避免被静态回退当成页面
  return send(res, 404, { ok: false, error: 'not_found' });
}

/* ----------------------------- 主流程 ----------------------------- */

function handleRequest(req, res) {
  let pathname = '/';
  try { pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname; } catch {}

  if (pathname === '/api/version' || pathname.startsWith('/api/update/')) {
    return handleApi(req, res, pathname);
  }
  if (pathname.startsWith('/__pb')) {
    return proxyTo(req, res, { prefix: '/__pb', protocol: 'http:', hostname: '127.0.0.1', port: PB_PORT, basePath: '' });
  }
  if (pathname.startsWith('/__rh-ai')) {
    return proxyTo(req, res, { prefix: '/__rh-ai', protocol: 'https:', hostname: 'www.runninghub.ai', port: 443, basePath: '/openapi/v2' });
  }
  if (pathname.startsWith('/__rh')) {
    return proxyTo(req, res, { prefix: '/__rh', protocol: 'https:', hostname: 'www.runninghub.cn', port: 443, basePath: '/openapi/v2' });
  }
  // 账号管理：RunningHub 账户信息（/uc/openapi/accountStatus 等不在 /openapi/v2 下）
  if (pathname.startsWith('/__rh-account')) {
    return proxyTo(req, res, { prefix: '/__rh-account', protocol: 'https:', hostname: 'www.runninghub.cn', port: 443, basePath: '' });
  }
  if (pathname.startsWith('/__rh-ai-account')) {
    return proxyTo(req, res, { prefix: '/__rh-ai-account', protocol: 'https:', hostname: 'www.runninghub.ai', port: 443, basePath: '' });
  }
  return serveStatic(req, res, pathname);
}

async function main() {
  loadEnvFile();
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    console.error('[server] 未找到 dist/index.html，请先执行构建（或在开发时使用 run-dev.bat）');
    process.exit(1);
  }
  console.log(`[server] 左西视觉工作台 v${APP_VERSION}`);
  console.log('[server] 正在启动本地后端 PocketBase…');
  startPocketBase();
  const ok = await waitPocketBase();
  if (!ok) {
    console.error('[server] PocketBase 启动超时，请查看 pocketbase\\logs\\stderr.log');
    shutdown(1);
    return;
  }
  console.log(`[server] 本地后端已就绪：http://127.0.0.1:${PB_PORT}`);
  startPoseWorker();

  server = http.createServer((req, res) => {
    try { handleRequest(req, res); }
    catch (e) {
      console.error('[server] 请求处理异常：', e && e.stack ? e.stack : e);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      try { res.end('Internal Server Error'); } catch {}
    }
  });
  server.on('error', (e) => {
    if (e && e.code === 'EADDRINUSE') {
      console.error(`[server] 端口 ${APP_PORT} 已被占用，请关闭占用该端口的程序后重试。`);
    } else {
      console.error('[server] HTTP 服务启动失败：', e && e.message ? e.message : e);
    }
    shutdown(1);
  });
  server.listen(APP_PORT, '127.0.0.1', () => {
    console.log(`[server] 工作台已启动：http://127.0.0.1:${APP_PORT}`);
    console.log('[server] 使用期间请保持此窗口开启，关闭窗口即停止服务。');
  });
}

if (require.main === module) {
  main().catch((e) => {
    console.error('[server] 启动失败：', e && e.stack ? e.stack : e);
    process.exit(1);
  });
}

module.exports = { main };
