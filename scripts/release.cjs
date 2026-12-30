// 左西视觉工作台 - 一键发版
// 用法:
//   node scripts/release.cjs 1.0.1 --notes "更新说明"
//   node scripts/release.cjs 1.0.0 --skip-pack   （只重新上传已有安装包）
// 流程：升版本号 -> 打包 zip -> git commit/tag/push -> 创建或更新 GitHub Release 并上传 zip + checksums.txt
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const core = require('./update-core.cjs');

const args = process.argv.slice(2);
const version = args[0] && !args[0].startsWith('--') ? args[0].replace(/^v/i, '') : '';
const dryRun = args.includes('--dry-run');
const skipPack = args.includes('--skip-pack');
const notesIdx = args.indexOf('--notes');
const tokenIdx = args.indexOf('--token');
let token = (tokenIdx >= 0 ? args[tokenIdx + 1] : process.env.GITHUB_TOKEN || '').trim();
if (!token) {
  try {
    const r = spawnSync('git', ['credential', 'fill'], {
      input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8', cwd: core.APP_ROOT,
    });
    const m = /^password=(.+)$/m.exec(r.stdout || '');
    if (m) token = m[1].trim();
  } catch {}
}
const explicitNotes = notesIdx >= 0 ? args[notesIdx + 1] : '';
let notes = '';

// 未手写更新说明时，从上一个 git 标签以来的提交自动生成「本次更新」清单，供客户端更新弹窗展示
function notesFromCommits(ver) {
  try {
    let range = 'HEAD';
    const tags = run('git', ['tag', '--list', 'v*', '--sort=-v:refname']).split('\n').map(s => s.trim()).filter(Boolean);
    const prev = tags.find(t => core.compareVersions(String(t).replace(/^v/i, ''), ver) < 0);
    if (prev) range = `${prev}..HEAD`;
    const log = run('git', ['log', '--pretty=format:%s', range]);
    const subjects = log.split('\n').map(s => s.trim()).filter(Boolean);
    if (!subjects.length) return '';
    return `左西视觉工作台 v${ver}\n\n本次更新\n${subjects.map(s => `- ${s}`).join('\n')}\n`;
  } catch { return ''; }
}

function die(msg) { console.error('[release] 错误:', msg); process.exit(1); }
function run(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, Object.assign({ encoding: 'utf8', cwd: core.APP_ROOT }, opts));
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} ${argv.join(' ')} 失败：${(r.stderr || r.stdout || '').trim().slice(-500)}`);
  return (r.stdout || '').trim();
}
async function api(url, method, body, extraHeaders = {}) {
  const headers = Object.assign({
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'zuoxi-visual-workbench-releaser'
  }, extraHeaders);
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await core.httpRequest(url, {
    method, headers,
    body: body ? (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body), 'utf8')) : null,
    timeoutMs: 600000
  });
  let parsed = null;
  try { parsed = JSON.parse(r.body.toString('utf8')); } catch {}
  if (r.status < 200 || r.status >= 300) {
    throw new Error(`GitHub API ${method} ${url} 返回 ${r.status}：${parsed?.message || r.body.toString('utf8').slice(0, 300)}`);
  }
  return parsed;
}

(async () => {
  if (!/^\d+\.\d+\.\d+$/.test(version)) die('请提供 semver 版本号，例如：node scripts/release.cjs 1.0.1');
  const repo = core.getRepo();
  if (!repo) die('未配置 package.json 的 update.repo');
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) die('update.repo 格式应为 owner/repo');
  if (!dryRun && !token) die('缺少 GitHub Token：请设置环境变量 GITHUB_TOKEN 或传入 --token <token>（需 repo 权限）');

  const pkg = core.getPkg();
  notes = explicitNotes || notesFromCommits(version) || `左西视觉工作台 v${version}\n\n- 常规功能优化与问题修复\n`;
  console.log(`[release] ${pkg.version} -> ${version} (${repo})${dryRun ? ' [DRY RUN]' : ''}`);

  if (dryRun) {
    console.log('[release] dry-run 通过，未做任何修改');
    return;
  }

  // 1) 版本号写入 package.json
  if (pkg.version !== version) {
    pkg.version = version;
    fs.writeFileSync(path.join(core.APP_ROOT, 'package.json'), JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  }

  // 2) 打包
  let info;
  if (skipPack) {
    const zipName = `zuoxi-visual-workbench-${version}-win-x64.zip`;
    const zipPath = path.join(core.APP_ROOT, 'release', zipName);
    info = { ok: true, zipPath, zipName };
  } else {
    const packed = run(process.execPath, [path.join(__dirname, 'pack.cjs')]);
    console.log(packed);
    info = JSON.parse(packed);
  }
  if (!info.ok) die(info.error || '打包失败');
  const checksumPath = path.join(core.APP_ROOT, 'release', 'checksums.txt');
  if (!fs.existsSync(checksumPath)) die('缺少 release/checksums.txt');

  // 3) git 提交、打标签并推送
  if (fs.existsSync(path.join(core.APP_ROOT, '.git'))) {
    run('git', ['add', '-A']);
    const status = run('git', ['status', '--porcelain']);
    if (status) run('git', ['commit', '-m', `chore: release v${version}`]);
    const tag = `v${version}`;
    try { run('git', ['tag', '-d', tag]); } catch {}
    run('git', ['tag', '-a', tag, '-m', `v${version}`]);
    try { run('git', ['push', 'origin', 'HEAD']); console.log('[release] 已推送代码'); } catch (e) { console.warn('[release] 推送代码失败:', e.message); }
    try { run('git', ['push', '--force', 'origin', tag]); console.log('[release] 已推送标签'); } catch (e) { console.warn('[release] 推送标签失败:', e.message); }
  }

  // 4) 创建或更新 Release（v1.0.0 这类已存在的 Release 会复用并替换同名资产）
  const tagName = `v${version}`;
  let release = null;
  try {
    release = await api(`https://api.github.com/repos/${repo}/releases/tags/${tagName}`, 'GET');
  } catch {}
  if (release) {
    console.log('[release] 复用已有 Release:', release.html_url);
    if (explicitNotes || !release.body) {
      try {
        release = await api(`https://api.github.com/repos/${repo}/releases/${release.id}`, 'PATCH', { name: `左西视觉工作台 v${version}`, body: notes });
      } catch (e) { console.warn('[release] 更新 Release 说明失败:', e.message); }
    }
  } else {
    release = await api(`https://api.github.com/repos/${repo}/releases`, 'POST', {
      tag_name: tagName,
      name: `左西视觉工作台 v${version}`,
      body: notes,
      draft: false,
      prerelease: false,
      make_latest: 'true',
    });
    console.log('[release] 已创建 Release:', release.html_url);
  }

  // 5) 上传资产（同名资产先删除再上传）
  const uploadBase = String(release.upload_url || '').replace(/\{.*$/, '');
  const assets = [
    { file: info.zipPath, name: info.zipName, type: 'application/zip' },
    { file: checksumPath, name: 'checksums.txt', type: 'text/plain' },
  ];
  const existing = Array.isArray(release.assets) ? release.assets : [];
  for (const a of assets) {
    const old = existing.find(x => x.name === a.name);
    if (old) {
      try {
        await api(`https://api.github.com/repos/${repo}/releases/assets/${old.id}`, 'DELETE');
        console.log('[release] 已移除旧资产:', a.name);
      } catch (e) { console.warn('[release] 移除旧资产失败:', e.message); }
    }
    const buf = fs.readFileSync(a.file);
    await api(`${uploadBase}?name=${encodeURIComponent(a.name)}`, 'POST', buf, { 'Content-Type': a.type });
    console.log('[release] 已上传:', a.name, `(${(buf.length / 1024 / 1024).toFixed(2)} MB)`);
  }
  console.log('[release] 完成！用户启动工作台后会自动检测到 v' + version);
})().catch(e => die(e.message || String(e)));
