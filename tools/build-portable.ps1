param(
  [string]$OutputDir = ""
)

$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
if (!$OutputDir) {
  $OutputDir = Join-Path (Split-Path $Root -Parent) "左西电商视觉工作台-便携版"
}
$OutputDir = [System.IO.Path]::GetFullPath($OutputDir)
$AppDir = Join-Path $OutputDir "app"
$RuntimeDir = Join-Path $AppDir "runtime"

$NodeExe = Join-Path $Root "vibex-local\runtime\node\node.exe"
$PocketBaseExe = Join-Path $Root "vibex-local\bin\windows\pocketbase.exe"

if (!(Test-Path (Join-Path $Root "dist\index.html"))) { throw "请先运行生产构建，缺少 dist\index.html。" }
if (!(Test-Path $NodeExe)) { throw "缺少内置 Node.js：$NodeExe" }
if (!(Test-Path $PocketBaseExe)) { throw "缺少内置 PocketBase：$PocketBaseExe" }
if ($OutputDir -eq $Root -or $OutputDir.StartsWith("$Root\")) { throw "便携版输出目录不能位于源码目录内部。" }

if (Test-Path $OutputDir) { Remove-Item -LiteralPath $OutputDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path `
  $OutputDir, $AppDir, $RuntimeDir, (Join-Path $AppDir "data"), `
  (Join-Path $AppDir "pocketbase\pb_hooks"), (Join-Path $AppDir "pocketbase\pb_migrations") | Out-Null

Copy-Item (Join-Path $Root "portable\run.bat") (Join-Path $OutputDir "run.bat")
Copy-Item (Join-Path $Root "portable\使用说明.txt") (Join-Path $OutputDir "使用说明.txt")
Copy-Item (Join-Path $Root "portable\launcher.ps1") (Join-Path $AppDir "launcher.ps1")
Copy-Item (Join-Path $Root "portable\server.mjs") (Join-Path $AppDir "server.mjs")
Copy-Item (Join-Path $Root "dist") (Join-Path $AppDir "web") -Recurse
Copy-Item $NodeExe (Join-Path $RuntimeDir "node.exe")
Copy-Item $PocketBaseExe (Join-Path $RuntimeDir "pocketbase.exe")
Copy-Item (Join-Path $Root "pocketbase\pb_hooks\*") (Join-Path $AppDir "pocketbase\pb_hooks") -Recurse
if (Test-Path (Join-Path $Root "pocketbase\pb_migrations")) {
  Copy-Item (Join-Path $Root "pocketbase\pb_migrations\*") (Join-Path $AppDir "pocketbase\pb_migrations") -Recurse -ErrorAction SilentlyContinue
}

$forbidden = @('.env.local', 'data.db', 'auxiliary.db', 'pb_data', 'node_modules', 'logs')
foreach ($name in $forbidden) {
  if (Get-ChildItem $OutputDir -Recurse -Force | Where-Object { $_.Name -eq $name }) {
    throw "便携版包含禁止交付的个人数据或开发目录：$name"
  }
}

$size = (Get-ChildItem $OutputDir -Recurse -File | Measure-Object Length -Sum).Sum
Write-Host "便携版已生成：$OutputDir"
Write-Host ("文件数：{0}，大小：{1:N1} MB" -f ((Get-ChildItem $OutputDir -Recurse -File).Count), ($size / 1MB))
