// 左西视觉工作台 - 自动更新器
// 用法: node scripts/update.cjs [--check | --prepare | --apply | --check-and-apply] [--force]
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const core = require('./update-core.cjs');

const args = process.argv.slice(2);
const force = args.includes('--force');
const CACHE = path.join(os.tmpdir(), 'zuoxi-visual-workbench-update');
const PREPARED = path.join(CACHE, 'prepared.json');
const STAGING = path.join(CACHE, 'staging');
const APP_PORT = Number(process.env.PORT || 8000);

// 升级时绝不覆盖的用户数据 / 本机配置（由 zip 解压到暂存目录后逐文件拷贝，按相对路径跳过）
const PROTECTED_RULES = [
  /^\.git(\/|$)/i,
  /^node_modules(\/|$)/i,
  /^backups(\/|$)/i,
  /^release(\/|$)/i,
  /^releases(\/|$)/i,
  /^portable-output(\/|$)/i,
  /^\.runow-probe(\/|$)/i,
  /^\.env$/i,
  /^\.env\.local$/i,
  /^pocketbase\/data\.db$/i,
  /^pocketbase\/data\.db-/i,
  /^pocketbase\/auxiliary\.db/i,
  /^pocketbase\/pb_data(\/|$)/i,
  /^pocketbase\/logs(\/|$)/i,
  /^pocketbase\/\.notify(\/|$)/i,
  /^pocketbase\/types\.d\.ts$/i,
  /^pose-worker\/data(\/|$)/i,
  /^pose-worker\/_tmp_/i,
  /^vibex-local\/rh-browser-profile(\/|$)/i,
  /^update-history\.json$/i,
];
function isProtected(rel) {
  const p = rel.replace(/\\/g, '/');
  return PROTECTED_RULES.some((re) => re.test(p));
}

function log(obj) {
  process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
}
function fail(msg, code = 1) {
  core.writeProgress({ stage: 'failed', error: msg, message: '更新失败' });
  log({ ok: false, error: msg });
  process.exit(code);
}
// 用 Windows 自带 PowerShell 解压，避免替换正在运行的内置 node.exe 时发生文件占用
function expandZip(zipPath, dest) {
  const cmd = `$ProgressPreference='SilentlyContinue'; Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`;
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', cmd], {
    encoding: 'utf8', cwd: core.APP_ROOT, windowsHide: true, maxBuffer: 10 * 1024 * 1024
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || '解压更新包失败').trim().slice(-600));
}
function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function copyTree(src, dst, base = '') {
  for (const name of fs.readdirSync(src)) {
    const rel = base ? `${base}/${name}` : name;
    if (isProtected(rel)) continue;
    const s = path.join(src, name);
    const d = path.join(dst, name);
    const st = fs.statSync(s);
    if (st.isDirectory()) {
      fs.mkdirSync(d, { recursive: true });
      copyTree(s, d, rel);
    } else {
      fs.mkdirSync(path.dirname(d), { recursive: true });
      // 覆盖前去掉只读属性（部分旧文件可能被标记只读）
      try { fs.chmodSync(d, 0o666); } catch {}
      fs.copyFileSync(s, d);
    }
  }
}
function isServerRunning() {
  return core.httpGet(`http://127.0.0.1:${APP_PORT}/api/version`, { timeoutMs: 1500 })
    .then(r => r.status === 200)
    .catch(() => false);
}
async function prepare() {
  const startedAt = Date.now();
  core.clearProgress();
  core.writeProgress({ stage: 'checking', message: '正在检查最新版本信息', startedAt });
  const info = await core.buildUpdateInfo();
  if (!info.ok) throw new Error(info.error || '检查更新失败');
  if (!force && !info.updateAvailable) {
    core.writeProgress({ stage: 'uptodate', currentVersion: info.currentVersion, latestVersion: info.latestVersion, message: '当前已是最新版本', startedAt });
    return { ok: true, upToDate: true, currentVersion: info.currentVersion, latestVersion: info.latestVersion };
  }
  if (!info.asset) throw new Error('最新版本没有可下载的 Windows 安装包（zip）');
  fs.mkdirSync(CACHE, { recursive: true });
  const zipPath = path.join(CACHE, path.basename(info.asset.downloadUrl.split('?')[0]) || `update-${info.latestVersion}.zip`);
  const downloadUrl = info.asset.downloadUrl;
  const version = info.latestVersion;
  const totalHint = Number(info.asset.size) || 0;

  core.writeProgress({ stage: 'downloading', version, received: 0, total: totalHint, percent: 0, speed: 0, message: '正在下载安装包', startedAt });

  let expectedHash = null;
  if (info.checksumAsset) {
    try {
      const cr = await core.httpGet(info.checksumAsset, { timeoutMs: 15000 });
      if (cr.status === 200) {
        const text = cr.body.toString('utf8');
        const line = text.split(/\r?\n/).find(l => l.trim().endsWith(info.asset.name));
        if (line) expectedHash = line.trim().split(/\s+/)[0].toLowerCase();
      }
    } catch {}
  }

  // 多线路下载：GitHub 官方直连 / 代理 / 备用加速线路，低速或失败自动切换，避免一直卡住
  const candidates = [];
  if (/^https:\/\/github\.com\//i.test(downloadUrl)) {
    candidates.push({ url: downloadUrl, label: 'GitHub 官方', noProxy: true });
    candidates.push({ url: downloadUrl, label: 'GitHub 官方（代理）' });
    candidates.push({ url: 'https://ghproxy.net/' + downloadUrl, label: '备用线路 1' });
    candidates.push({ url: 'https://cdn.gh-proxy.com/' + downloadUrl, label: '备用线路 2' });
  } else {
    candidates.push({ url: downloadUrl, label: 'GitHub 官方' });
  }

  const dlStart = Date.now();
  let dl = null, lastErr = null;
  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    let lastProgressAt = 0;
    core.writeProgress({
      stage: 'downloading', version, received: 0, total: totalHint, percent: 0, speed: 0,
      message: i ? `主线路较慢，正在切换${cand.label}` : '正在下载安装包', startedAt
    });
    try {
      const r = await core.httpRequest(cand.url, {
        timeoutMs: 60000,
        minSpeedBps: 30000,
        minSpeedAfterMs: 25000,
        noProxy: !!cand.noProxy,
        onProgress: (received, total) => {
          const now = Date.now();
          if (now - lastProgressAt < 180) return;
          lastProgressAt = now;
          const tot = Number(total) || totalHint || 0;
          const percent = tot ? Math.min(99, Math.floor(received / tot * 100)) : 0;
          const speed = Math.round(received / Math.max(0.2, (now - dlStart) / 1000));
          core.writeProgress({ stage: 'downloading', version, received, total: tot, percent, speed, message: '正在下载安装包', startedAt });
        }
      });
      if (r.status !== 200) throw new Error(`${cand.label}返回 HTTP ${r.status}`);
      dl = r;
      break;
    } catch (e) {
      lastErr = e;
      console.error(`[update] ${cand.label}下载失败：`, e.message || String(e));
    }
  }
  if (!dl) throw new Error(`下载更新包失败：${lastErr?.message || '网络异常'}；也可直接打开发布页手动下载 ${downloadUrl}`);
  core.writeProgress({ stage: 'verifying', version, received: dl.body.length, total: totalHint || dl.body.length, percent: 100, speed: 0, message: '正在校验文件完整性', startedAt });
  fs.writeFileSync(zipPath, dl.body);
  const actualHash = sha256File(zipPath);
  if (expectedHash && expectedHash !== actualHash) {
    fs.unlinkSync(zipPath);
    throw new Error('更新包校验失败（SHA256 不匹配），已取消安装');
  }
  core.writeProgress({ stage: 'ready', version, received: dl.body.length, total: dl.body.length, percent: 100, speed: 0, message: '下载并校验完成，准备安装', startedAt });
  const prepared = {
    ok: true, version: info.latestVersion, previousVersion: info.currentVersion,
    zipPath, sha256: actualHash, assetName: info.asset.name,
    releaseNotes: info.releaseNotes, htmlUrl: info.htmlUrl,
    preparedAt: new Date().toISOString()
  };
  fs.writeFileSync(PREPARED, JSON.stringify(prepared, null, 2), 'utf8');
  return prepared;
}
async function apply() {
  if (!fs.existsSync(PREPARED)) throw new Error('没有待安装的更新包，请先执行 --prepare');
  const prepared = JSON.parse(fs.readFileSync(PREPARED, 'utf8'));
  const current = core.getVersion();
  if (!force && core.compareVersions(prepared.version, current) <= 0) {
    fs.unlinkSync(PREPARED);
    return { ok: true, upToDate: true, currentVersion: current };
  }
  if (await isServerRunning()) {
    throw new Error('工作台仍在运行，请先关闭工作台窗口后再安装更新');
  }
  if (!fs.existsSync(prepared.zipPath)) throw new Error('更新包文件不存在：' + prepared.zipPath);

  const startedAt = Date.now();
  core.writeProgress({ stage: 'extracting', version: prepared.version, message: '正在解压更新包', percent: 100, startedAt });
  fs.rmSync(STAGING, { recursive: true, force: true });
  fs.mkdirSync(STAGING, { recursive: true });
  expandZip(prepared.zipPath, STAGING);

  let sourceRoot = STAGING;
  const inner = path.join(STAGING, 'zuoxi-visual-workbench');
  if (fs.existsSync(inner)) sourceRoot = inner;

  core.writeProgress({ stage: 'replacing', version: prepared.version, message: '正在替换程序文件', percent: 100, startedAt });
  copyTree(sourceRoot, core.APP_ROOT);

  // 记录更新历史（用户数据目录不受影响）
  const histFile = path.join(core.APP_ROOT, 'update-history.json');
  let history = [];
  try { history = JSON.parse(fs.readFileSync(histFile, 'utf8')); } catch {}
  if (!Array.isArray(history)) history = [];
  history.unshift({ from: prepared.previousVersion || current, to: prepared.version, at: new Date().toISOString(), asset: prepared.assetName });
  try { fs.writeFileSync(histFile, JSON.stringify(history.slice(0, 30), null, 2), 'utf8'); } catch {}

  fs.rmSync(STAGING, { recursive: true, force: true });
  try { fs.unlinkSync(PREPARED); } catch {}
  core.writeProgress({ stage: 'done', version: prepared.version, message: '更新完成，正在重启工作台', percent: 100, startedAt });
  return { ok: true, updated: true, from: prepared.previousVersion || current, to: prepared.version };
}

(async () => {
  try {
    if (args.includes('--check')) {
      return log(await core.buildUpdateInfo());
    }
    if (args.includes('--prepare')) {
      const r = await prepare();
      log(r);
      if (args.includes('--require-update') && r.upToDate) process.exit(2);
      return;
    }
    if (args.includes('--apply')) {
      return log(await apply());
    }
    if (args.includes('--check-and-apply')) {
      const p = await prepare();
      if (p.upToDate) return log(p);
      return log(await apply());
    }
    log({ ok: true, usage: 'node scripts/update.cjs [--check | --prepare | --apply | --check-and-apply] [--force]' });
  } catch (e) {
    fail(e.message || String(e));
  }
})();
