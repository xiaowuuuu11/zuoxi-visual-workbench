$ErrorActionPreference = "Stop"

# Keep Windows PowerShell output compatible with the UTF-8 console code page.
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

# 某些桌面工具会同时注入 Path 和 PATH，Windows PowerShell 的 Start-Process
# 会把它们视为重复键并拒绝启动子进程。统一为一个标准 Path。
$processPath = $env:Path
foreach ($key in @([Environment]::GetEnvironmentVariables("Process").Keys)) {
  $keyName = [string]$key
  if ($keyName -ieq "Path") {
    [Environment]::SetEnvironmentVariable($keyName, $null, "Process")
  }
}
[Environment]::SetEnvironmentVariable("Path", $processPath, "Process")

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Resolve-Path (Join-Path $ScriptDir "..")
Set-Location $Root

$LocalDir = Join-Path $Root "vibex-local"
$PbDir = Join-Path $Root "pocketbase"
$PbLogDir = Join-Path $PbDir "logs"
$PbBin = Join-Path $LocalDir "bin\windows\pocketbase.exe"
New-Item -ItemType Directory -Force -Path $PbDir, (Join-Path $PbDir "pb_data"), (Join-Path $PbDir "pb_hooks"), (Join-Path $PbDir "pb_migrations"), $PbLogDir, (Split-Path -Parent $PbBin) | Out-Null

$EnvFile = Join-Path $Root ".env.local"
$EnvExample = Join-Path $LocalDir ".env.local.example"
if (!(Test-Path $EnvFile) -and (Test-Path $EnvExample)) {
  Copy-Item $EnvExample $EnvFile
}
if (Test-Path $EnvFile) {
  Get-Content $EnvFile | ForEach-Object {
    $line = $_.Trim()
    if (!$line -or $line.StartsWith("#") -or !$line.Contains("=")) { return }
    $idx = $line.IndexOf("=")
    $name = $line.Substring(0, $idx).Trim()
    $value = $line.Substring($idx + 1).Trim().Trim('"')
    if ($name) { [Environment]::SetEnvironmentVariable($name, $value, "Process") }
  }
}
if (!$env:VIBEX_APP_ID) { $env:VIBEX_APP_ID = "app-90eebd229c094879877cff83d73a2b91" }

function Ensure-PocketBase {
  if (Test-Path $PbBin) {
    try {
      & $PbBin --version *> $null
      if ($LASTEXITCODE -eq 0) { return }
    } catch {}
    Remove-Item $PbBin -Force
  }
  Write-Host "Downloading PocketBase for Windows..."
  $release = Invoke-RestMethod "https://api.github.com/repos/pocketbase/pocketbase/releases/latest"
  $asset = $release.assets | Where-Object { $_.name -match "windows_amd64.zip$" } | Select-Object -First 1
  if (!$asset) { throw "Could not resolve PocketBase windows_amd64 release asset." }
  $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("vibex-pb-" + [System.Guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  $zip = Join-Path $tmp "pocketbase.zip"
  Invoke-WebRequest $asset.browser_download_url -OutFile $zip
  Expand-Archive $zip -DestinationPath $tmp -Force
  Move-Item (Join-Path $tmp "pocketbase.exe") $PbBin -Force
  Remove-Item $tmp -Recurse -Force
}

function Assert-NodeVersion {
  $parts = (& node -p "process.versions.node").Trim().Split(".")
  $major = [int]$parts[0]
  $minor = [int]$parts[1]
  $ok = (($major -eq 20 -and $minor -ge 19) -or ($major -eq 22 -and $minor -ge 12) -or ($major -gt 22))
  if (!$ok) {
    throw "Node.js 20.19+ or 22.12+ is required by this export. Install a newer Node.js, then run this script again."
  }
}

function Ensure-NodePm {
  $packageNode = Join-Path $LocalDir "runtime\node\node.exe"
  $viteCli = Join-Path $Root "node_modules\vite\bin\vite.js"
  if ((Test-Path $packageNode) -and (Test-Path $viteCli)) {
    $env:Path = (Split-Path $packageNode) + ";" + (Join-Path $Root "node_modules\.bin") + ";" + $env:Path
    return @($packageNode, $viteCli)
  }
  $bundledNode = Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin"
  if (!(Get-Command node -ErrorAction SilentlyContinue) -and (Test-Path (Join-Path $bundledNode "node.exe"))) {
    $env:Path = $bundledNode + ";" + $env:Path
  }
  if (!(Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js 20.19+ or 22.12+ is required. Install Node.js, then run this script again."
  }
  Assert-NodeVersion
  if (Test-Path (Join-Path $Root "pnpm-lock.yaml")) {
    if (!(Get-Command pnpm -ErrorAction SilentlyContinue)) {
      if (Get-Command corepack -ErrorAction SilentlyContinue) {
        & corepack enable
        & corepack prepare pnpm@latest --activate
      } else {
        throw "pnpm is required for this project. Install pnpm, then run again."
      }
    }
    & pnpm install | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "pnpm install failed with exit code $LASTEXITCODE." }
    return @("pnpm", "exec", "vite")
  }
  & npm install | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE." }
  return @("npx", "vite")
}

function Show-PocketBaseLogTail {
  $stderr = Join-Path $PbLogDir "stderr.log"
  if (Test-Path $stderr) { Get-Content $stderr -Tail 80 | ForEach-Object { Write-Host $_ } }
}

function Test-PocketBaseHealth {
  try {
    $health = Invoke-RestMethod "http://127.0.0.1:7000/api/health" -TimeoutSec 1
    return ($health.message -eq "API is healthy." -or $health.code -eq 200)
  } catch {
    return $false
  }
}

function Test-AppHealth {
  try {
    $response = Invoke-WebRequest "http://127.0.0.1:8000" -UseBasicParsing -TimeoutSec 2
    return ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500)
  } catch {
    return $false
  }
}

function Test-AppPort {
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $async = $client.BeginConnect("127.0.0.1", 8000, $null, $null)
    $connected = $async.AsyncWaitHandle.WaitOne(500)
    if ($connected -and $client.Connected) {
      $client.EndConnect($async)
      $client.Close()
      return $true
    }
    $client.Close()
    return $false
  } catch {
    return $false
  }
}

function Show-Welcome {
  Write-Host ""
  Write-Host "============================================================" -ForegroundColor DarkCyan
  Write-Host "              左西视觉工作台欢迎你" -ForegroundColor Cyan
  Write-Host "                    小吴 · Wu Studio" -ForegroundColor Magenta
  Write-Host "============================================================" -ForegroundColor DarkCyan
  Write-Host ""
}

# ?????? run.bat???????????????????? Vite?
Show-Welcome
$portBusy = Test-AppPort
if ($portBusy -eq $true) {
  # 前端 8000 已在跑时也要确保后端存活：PocketBase 检测到 hooks 文件变化会自动退出，
  # 旧逻辑在这里直接 return，导致页面能开但上传/生成全部 502。
  Ensure-PocketBase
  if (-not (Test-PocketBaseHealth)) {
    $pbArgsBusy = @(
      "serve", "--http=127.0.0.1:7000",
      "--dir", $PbDir,
      "--hooksDir", (Join-Path $PbDir "pb_hooks"),
      "--migrationsDir", (Join-Path $PbDir "pb_migrations")
    )
    $pbBusy = Start-Process -FilePath $PbBin -ArgumentList $pbArgsBusy -WorkingDirectory $Root -WindowStyle Hidden -RedirectStandardOutput (Join-Path $PbLogDir "stdout.log") -RedirectStandardError (Join-Path $PbLogDir "stderr.log") -PassThru
    for ($i = 0; $i -lt 30; $i++) {
      if ($pbBusy.HasExited) { break }
      if (Test-PocketBaseHealth) { break }
      Start-Sleep -Seconds 1
    }
    if (-not (Test-PocketBaseHealth)) { Show-PocketBaseLogTail }
  }
  Start-Process "http://127.0.0.1:8000"
  Write-Host "工作台已在运行：http://127.0.0.1:8000" -ForegroundColor Green
  return
}

function Wait-PocketBase($Process) {
  for ($i = 0; $i -lt 30; $i++) {
    if ($Process.HasExited) {
      Show-PocketBaseLogTail
      throw "PocketBase failed to start. Check that port 7000 is free, then retry."
    }
    if (Test-PocketBaseHealth) { return }
    Start-Sleep -Seconds 1
  }
  Show-PocketBaseLogTail
  throw "PocketBase did not become healthy at http://127.0.0.1:7000/api/health."
}

function Test-PoseWorkerHealth {
  try {
    $h = Invoke-RestMethod "http://127.0.0.1:8791/health" -TimeoutSec 1
    return ($h.ok -eq $true)
  } catch {
    return $false
  }
}

function Start-PoseWorker {
  $workerScript = Join-Path $Root "pose-worker\server.mjs"
  $workerNode = Join-Path $LocalDir "runtime\node\node.exe"
  if (!(Test-Path $workerScript) -or !(Test-Path $workerNode)) { return }
  if (Test-PoseWorkerHealth) { return }
  $dataDir = Join-Path $Root "pose-worker\data"
  New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
  Start-Process -FilePath $workerNode -ArgumentList ('"' + $workerScript + '"') -WorkingDirectory $Root -WindowStyle Hidden -RedirectStandardOutput (Join-Path $dataDir "worker.stdout.log") -RedirectStandardError (Join-Path $dataDir "worker.stderr.log") | Out-Null
}

Ensure-PocketBase
$pbArgs = @(
  "serve", "--http=127.0.0.1:7000",
  "--dir", $PbDir,
  "--hooksDir", (Join-Path $PbDir "pb_hooks"),
  "--migrationsDir", (Join-Path $PbDir "pb_migrations")
)
$pb = Start-Process -FilePath $PbBin -ArgumentList $pbArgs -WorkingDirectory $Root -WindowStyle Hidden -RedirectStandardOutput (Join-Path $PbLogDir "stdout.log") -RedirectStandardError (Join-Path $PbLogDir "stderr.log") -PassThru
try {
  Wait-PocketBase $pb
  $vite = Ensure-NodePm
  Start-PoseWorker
  $env:Path = (Join-Path $Root "node_modules\.bin") + ";" + $env:Path
  Start-Job -ScriptBlock { Start-Sleep -Seconds 3; Start-Process "http://127.0.0.1:8000" } | Out-Null
  Write-Host "工作台正在启动：http://127.0.0.1:8000" -ForegroundColor Green
  Write-Host "本地服务地址：http://127.0.0.1:7000" -ForegroundColor DarkGray
  $cmd = $vite[0]
  $args = @()
  if ($vite.Length -gt 1) { $args += $vite[1..($vite.Length - 1)] }
  $args += @("--config", "vibex-local/vite.local.config.ts", "--host", "127.0.0.1", "--port", "8000")
  $portBusyBeforeVite = Test-AppPort
  if ($portBusyBeforeVite -eq $true) {
    Write-Host "Port 8000 is already in use. Close the other app and try again."
    return
  }
  $viteStarted = $true
  & $cmd @args
} finally {
  # Vite ???????????????????? PocketBase?
  if ($viteStarted -and $pb -and !$pb.HasExited) { Stop-Process -Id $pb.Id -Force }
}

