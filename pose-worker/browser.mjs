/**
 * 姿势迁移自动化浏览器管理：复用/启动本机 Edge（独立配置目录，保存 RunningHub 登录态）。
 */
import fs from "node:fs"
import path from "node:path"
import { spawn } from "node:child_process"
import { connectBrowser, connectDebugTarget, sleep } from "./cdp.mjs"

export const BROWSER_PORT = 9334
export const WORKFLOW_ID = "2135925795146260481"
export const WORKFLOW_URL = `https://www.runninghub.cn/comfy/workflow/${WORKFLOW_ID}?source=workspace`

const EDGE_CANDIDATES = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
]

export function resolveBrowserExe() {
  for (const p of EDGE_CANDIDATES) {
    try { if (fs.existsSync(p)) return p } catch { /* ignore */ }
  }
  return EDGE_CANDIDATES[0]
}

export function browserProfileDir(rootDir) {
  return path.join(rootDir, "vibex-local", "rh-browser-profile")
}

export async function isBrowserAlive(port = BROWSER_PORT) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) })
    return r.ok
  } catch {
    return false
  }
}

export async function listPages(port = BROWSER_PORT) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(3000) })).json()
    return list.filter((x) => x.type === "page")
  } catch {
    return []
  }
}

/** 启动（或复用）带调试端口的浏览器；返回是否成功就绪 */
export async function ensureBrowser(rootDir, port = BROWSER_PORT) {
  if (await isBrowserAlive(port)) return true
  const exe = resolveBrowserExe()
  if (!fs.existsSync(exe)) throw new Error("未找到可用的 Edge / Chrome 浏览器")
  const profileDir = browserProfileDir(rootDir)
  fs.mkdirSync(profileDir, { recursive: true })
  const args = [
    // 无头模式：完全后台运行，不弹窗口、不抢前台
    "--headless=new",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--mute-audio",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-features=msEdgeSyncConfirmationDialog",
    "--window-size=1500,950",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    WORKFLOW_URL,
  ]
  const child = spawn(exe, args, { detached: true, stdio: "ignore", windowsHide: false })
  child.unref()
  for (let i = 0; i < 40; i++) {
    await sleep(500)
    if (await isBrowserAlive(port)) {
      // 首次启动可能弹出「同步确认」独立页，顺手关掉
      try {
        const pages = await listPages(port)
        const browser = await connectBrowser(port)
        for (const p of pages) {
          if (p.url.startsWith("edge://sync-confirmation")) {
            await browser.send("Target.closeTarget", { targetId: p.id }).catch(() => {})
          }
        }
        browser.close()
      } catch { /* ignore */ }
      return true
    }
  }
  throw new Error("浏览器启动超时，请双击 run.bat 后重试")
}

/** 打开新的后台标签页并导航到工作流；返回 { targetId, cdp } */
export async function openWorkflowTab(port = BROWSER_PORT) {
  const browser = await connectBrowser(port)
  let targetId = ""
  try {
    const r = await browser.send("Target.createTarget", { url: "about:blank", background: true, newWindow: false })
    targetId = r.targetId
  } finally {
    browser.close()
  }
  if (!targetId) throw new Error("新建浏览器标签页失败")
  const cdp = await connectDebugTarget(port, targetId)
  await cdp.send("Page.enable")
  await cdp.send("DOM.enable")
  await cdp.send("Page.setInterceptFileChooserDialog", { enabled: true })
  await cdp.send("Page.navigate", { url: WORKFLOW_URL })
  return { targetId, cdp }
}

export async function closeTab(targetId, port = BROWSER_PORT) {
  if (!targetId) return
  try {
    const browser = await connectBrowser(port)
    try { await browser.send("Target.closeTarget", { targetId }) } finally { browser.close() }
  } catch { /* ignore */ }
}

export async function activateWorkflowTab(port = BROWSER_PORT) {
  // 登录/查看用：优先激活已有的工作流标签，没有就新开
  const browser = await connectBrowser(port)
  try {
    const list = await listPages(port)
    const exist = list.find((p) => p.url.includes(`/comfy/workflow/${WORKFLOW_ID}`))
    if (exist) {
      await browser.send("Target.activateTarget", { targetId: exist.id })
      return exist.id
    }
  } finally {
    browser.close()
  }
  const { targetId } = await openWorkflowTab(port)
  return targetId
}
