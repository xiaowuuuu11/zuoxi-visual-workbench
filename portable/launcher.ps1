$ErrorActionPreference = "Stop"

$AppDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Resolve-Path (Join-Path $AppDir "..")
$RuntimeDir = Join-Path $AppDir "runtime"
$DataDir = Join-Path $AppDir "data"
$LogDir = Join-Path $DataDir "logs"
$NodeExe = Join-Path $RuntimeDir "node.exe"
$PocketBaseExe = Join-Path $RuntimeDir "pocketbase.exe"
$ServerScript = Join-Path $AppDir "server.mjs"
$HooksDir = Join-Path $AppDir "pocketbase\pb_hooks"
$MigrationsDir = Join-Path $AppDir "pocketbase\pb_migrations"

New-Item -ItemType Directory -Force -Path $DataDir, $LogDir, $HooksDir, $MigrationsDir | Out-Null

function Test-Port([int]$Port) {
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $connected = $client.ConnectAsync("127.0.0.1", $Port).Wait(500)
    $client.Dispose()
    return $connected
  } catch {
    return $false
  }
}

function Wait-Health([string]$Url, [string]$Name) {
  for ($i = 0; $i -lt 30; $i++) {
    try {
      $response = Invoke-WebRequest $Url -UseBasicParsing -TimeoutSec 1
      if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500) { return }
    } catch {}
    Start-Sleep -Milliseconds 500
  }
  throw "$Name 启动失败，请关闭占用端口的程序后重试。"
}

if (!(Test-Path $NodeExe)) { throw "便携运行环境不完整：缺少 node.exe" }
if (!(Test-Path $PocketBaseExe)) { throw "便携运行环境不完整：缺少 pocketbase.exe" }
if (!(Test-Path (Join-Path $AppDir "web\index.html"))) { throw "便携应用不完整：缺少 app\web\index.html" }

if (Test-Port 8000) {
  Start-Process "http://127.0.0.1:8000"
  Write-Host "左西电商视觉工作台已经在运行。"
  exit 0
}
if (Test-Port 7000) { throw "端口 7000 已被其他程序占用，请先关闭后重试。" }

$pbArgs = @(
  "serve",
  "--http=127.0.0.1:7000",
  "--dir", $DataDir,
  "--hooksDir", $HooksDir,
  "--migrationsDir", $MigrationsDir
)
$pb = Start-Process -FilePath $PocketBaseExe -ArgumentList $pbArgs -WorkingDirectory $Root `
  -RedirectStandardOutput (Join-Path $LogDir "pocketbase-out.log") `
  -RedirectStandardError (Join-Path $LogDir "pocketbase-error.log") -PassThru -WindowStyle Hidden

try {
  Wait-Health "http://127.0.0.1:7000/api/health" "数据服务"
  Start-Job -ScriptBlock {
    param($Url)
    Start-Sleep -Seconds 2
    Start-Process $Url
  } -ArgumentList "http://127.0.0.1:8000" | Out-Null
  Write-Host "左西电商视觉工作台正在启动..."
  Write-Host "关闭此窗口即可停止本地服务。"
  & $NodeExe $ServerScript
} finally {
  if ($pb -and !$pb.HasExited) { Stop-Process -Id $pb.Id -Force -ErrorAction SilentlyContinue }
}
