// 左西视觉工作台 - 打包 Windows 发行版 zip 与 checksums.txt
// 用法: node scripts/pack.cjs
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version;
const TOP = 'zuoxi-visual-workbench';
const RELEASE_DIR = path.join(ROOT, 'release');
const STAGE_ROOT = path.join(RELEASE_DIR, '.stage');
const STAGE_APP = path.join(STAGE_ROOT, TOP);
const ZIP_NAME = `${TOP}-${version}-win-x64.zip`;
const ZIP_PATH = path.join(RELEASE_DIR, ZIP_NAME);

function die(obj) {
  console.log(JSON.stringify(Object.assign({ ok: false }, obj), null, 2));
  process.exit(1);
}

function copyFile(rel) {
  const src = path.join(ROOT, rel);
  if (!fs.existsSync(src) || !fs.statSync(src).isFile()) die({ error: `缺少打包文件: ${rel}` });
  const dst = path.join(STAGE_APP, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}
function copyDir(relDir, filter) {
  const srcDir = path.join(ROOT, relDir);
  if (!fs.existsSync(srcDir)) die({ error: `缺少打包目录: ${relDir}` });
  let count = 0;
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const rel = path.relative(ROOT, full).replace(/\\/g, '/');
      const st = fs.statSync(full);
      if (st.isDirectory()) { walk(full); continue; }
      if (filter && !filter(rel, name)) continue;
      const dst = path.join(STAGE_APP, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(full, dst);
      count++;
    }
  };
  walk(srcDir);
  return count;
}

// 1) 准备暂存目录
fs.rmSync(STAGE_ROOT, { recursive: true, force: true });
fs.mkdirSync(RELEASE_DIR, { recursive: true });
fs.mkdirSync(STAGE_APP, { recursive: true });

const SINGLE_FILES = [
  'package.json',
  'README.md',
  'run.bat',
  'check-update.bat',
  'server.cjs',
  '.env.example',
  'scripts/update-core.cjs',
  'scripts/update.cjs',
  'scripts/start-windows.ps1',
  'vibex-local/bin/windows/pocketbase.exe',
  'pose-worker/server.mjs',
  'pose-worker/browser.mjs',
  'pose-worker/cdp.mjs',
  'pose-worker/runner.mjs',
];
for (const f of SINGLE_FILES) copyFile(f);

const stats = {};
stats.hooks = copyDir('pocketbase/pb_hooks', (rel, name) => name.endsWith('.js'));
stats.runtime = copyDir('vibex-local/runtime');
stats.dist = copyDir('dist', (rel, name) => !name.endsWith('.map'));

if (!fs.existsSync(path.join(STAGE_APP, 'dist', 'index.html'))) {
  die({ error: 'dist/index.html 不存在，请先构建前端（node scripts/build.js 或 pnpm exec vite build）' });
}

// 2) 用 .NET ZipFile 压缩（比 Compress-Archive 快很多）
const ps = [
  "$ErrorActionPreference='Stop'",
  "Add-Type -AssemblyName System.IO.Compression.FileSystem",
  `$stage = '${STAGE_ROOT.replace(/'/g, "''")}'`,
  `$zip = '${ZIP_PATH.replace(/'/g, "''")}'`,
  "if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }",
  "[System.IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip, [System.IO.Compression.CompressionLevel]::Optimal, $false)",
].join('; ');
const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], {
  encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024,
});
if (r.error || r.status !== 0) die({ error: `压缩失败: ${(r.stderr || r.stdout || (r.error && r.error.message) || '').trim().slice(-500)}` });

// 3) 计算 SHA256 并写 checksums.txt
const hash = crypto.createHash('sha256');
const fd = fs.openSync(ZIP_PATH, 'r');
try {
  const buf = Buffer.alloc(1024 * 1024);
  let n;
  while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
} finally { fs.closeSync(fd); }
const sha = hash.digest('hex');
fs.writeFileSync(path.join(RELEASE_DIR, 'checksums.txt'), `${sha}  ${ZIP_NAME}\n`, 'utf8');

// 4) 清理暂存
fs.rmSync(STAGE_ROOT, { recursive: true, force: true });

console.log(JSON.stringify({
  ok: true, version, zipPath: ZIP_PATH, zipName: ZIP_NAME,
  size: fs.statSync(ZIP_PATH).size, sha256: sha,
  counts: stats,
}, null, 2));
