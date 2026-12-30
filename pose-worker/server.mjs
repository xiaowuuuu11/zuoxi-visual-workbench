/**
 * 姿势迁移本地服务（默认 127.0.0.1:8791）
 * 负责：任务队列（最多同时 3 个）、把图片/提示词交给浏览器自动化执行、保存预览图/最终图、提供前端轮询接口。
 */
import fs from "node:fs"
import path from "node:path"
import http from "node:http"
import crypto from "node:crypto"
import { fileURLToPath } from "node:url"
import {
  BROWSER_PORT,
  WORKFLOW_URL,
  activateWorkflowTab,
  ensureBrowser,
  isBrowserAlive,
  listPages,
} from "./browser.mjs"
import { connectDebugTarget } from "./cdp.mjs"
import { runPoseTask } from "./runner.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(__dirname, "..")
const DATA_DIR = path.join(__dirname, "data")
const STATE_FILE = path.join(DATA_DIR, "state.json")
const UPLOAD_DIR = path.join(DATA_DIR, "uploads")
const OUTPUT_DIR = path.join(DATA_DIR, "outputs")
const PORT = Number(process.env.POSE_WORKER_PORT || 8791)
const MAX_CONCURRENT = 3
const MAX_HISTORY = 60

fs.mkdirSync(UPLOAD_DIR, { recursive: true })
fs.mkdirSync(OUTPUT_DIR, { recursive: true })

/** @type {{tasks: any[]}} */
let state = { tasks: [] }
try {
  if (fs.existsSync(STATE_FILE)) {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"))
    if (raw && Array.isArray(raw.tasks)) state = raw
  }
} catch { /* 状态文件损坏时重建 */ }

// 上次服务退出时还在进行中的任务，标记为中断
for (const t of state.tasks) {
  if (["queued", "preparing", "running"].includes(t.status)) {
    t.status = "failed"
    t.stage = "已中断"
    t.error = "本地服务重启，任务已中断；如页面里任务仍在运行，请到浏览器任务列表手动取消"
    t.finishedAt = Date.now()
    t.updatedAt = Date.now()
  }
}

let saveTimer = null
function saveState() {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    try { fs.writeFileSync(STATE_FILE, JSON.stringify(state)) } catch { /* ignore */ }
  }, 150)
}
function saveStateNow() {
  try { fs.writeFileSync(STATE_FILE, JSON.stringify(state)) } catch { /* ignore */ }
}

const activeRuns = new Map()

function logTask(task, msg) {
  const line = `${new Date().toLocaleTimeString("zh-CN", { hour12: false })} ${msg}`
  task.logs = [...(task.logs || []), line].slice(-50)
  saveState()
  console.log(`[pose][${task.id}] ${msg}`)
}

function publicTask(t) {
  return {
    id: t.id,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    status: t.status,
    stage: t.stage || "",
    prompt: t.prompt || "",
    poseName: t.poseName || "",
    personName: t.personName || "",
    poseFile: t.poseFile || "",
    personFile: t.personFile || "",
    previewFile: t.previewFile || "",
    finalFile: t.finalFile || "",
    previewUrl: t.previewUrl || "",
    finalUrl: t.finalUrl || "",
    previewAt: t.previewAt || 0,
    rhTaskId: t.rhTaskId || "",
    progress: t.progress || "",
    error: t.error || "",
    errorCode: t.errorCode || "",
    stageStartedAt: t.stageStartedAt || 0,
    startedAt: t.startedAt || 0,
    finishedAt: t.finishedAt || 0,
    cancelRequested: Boolean(t.cancelRequested),
    logs: t.logs || [],
  }
}

const dataUrlToBuffer = (dataUrl) => {
  const s = String(dataUrl || "")
  const m = s.match(/^data:([^;,]+)?(?:;base64)?,(.*)$/s)
  if (!m) return null
  const mime = m[1] || "image/png"
  const b64 = m[2] || ""
  try { return { buf: Buffer.from(b64, "base64"), mime } } catch { return null }
}
const extFromMime = (mime) => {
  const m = String(mime || "").toLowerCase()
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg"
  if (m.includes("webp")) return "webp"
  if (m.includes("gif")) return "gif"
  return "png"
}
const MIME_BY_EXT = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" }

function pruneHistory() {
  if (state.tasks.length <= MAX_HISTORY) return
  const sorted = [...state.tasks].sort((a, b) => b.createdAt - a.createdAt)
  const keep = new Set(sorted.slice(0, MAX_HISTORY).map((t) => t.id))
  for (const t of state.tasks) {
    if (!keep.has(t.id) && !activeRuns.has(t.id)) {
      removeTaskFiles(t)
    }
  }
  state.tasks = state.tasks.filter((t) => keep.has(t.id))
}

function removeTaskFiles(t) {
  try { fs.rmSync(path.join(UPLOAD_DIR, t.id), { recursive: true, force: true }) } catch { /* ignore */ }
  try { fs.rmSync(path.join(OUTPUT_DIR, t.id), { recursive: true, force: true }) } catch { /* ignore */ }
}

/* ------------------------------ 任务调度 ------------------------------ */

function pump() {
  while (activeRuns.size < MAX_CONCURRENT) {
    const next = state.tasks
      .filter((t) => t.status === "queued" && !activeRuns.has(t.id))
      .sort((a, b) => a.createdAt - b.createdAt)[0]
    if (!next) break
    startTask(next)
  }
}

function startTask(task) {
  activeRuns.set(task.id, true)
  const ctx = {
    task,
    dataDir: DATA_DIR,
    log: (m) => logTask(task, m),
    isCancelled: () => Boolean(task.cancelRequested),
    update: (patch) => {
      Object.assign(task, patch)
      if (patch.stage && !patch.stageStartedAt) task.stageStartedAt = Date.now()
      task.updatedAt = Date.now()
      saveState()
    },
  }
  void (async () => {
    try {
      await ensureBrowser(PROJECT_ROOT, BROWSER_PORT)
    } catch (e) {
      task.status = "failed"
      task.stage = "失败"
      task.error = String(e?.message || e)
      task.errorCode = "browser_failed"
      task.finishedAt = Date.now()
      task.updatedAt = Date.now()
      saveStateNow()
      return
    }
    try {
      await runPoseTask(ctx)
    } catch (e) {
      task.status = "failed"
      task.stage = "失败"
      task.error = String(e?.message || e || "未知错误")
      task.updatedAt = Date.now()
      saveStateNow()
    }
  })().finally(() => {
    activeRuns.delete(task.id)
    task.updatedAt = Date.now()
    pruneHistory()
    saveStateNow()
    pump()
  })
}

/* ------------------------------ 浏览器登录状态探测 ------------------------------ */

let loginProbeCache = { at: 0, value: null }
async function probeLogin(timeoutMs = 2500) {
  const now = Date.now()
  if (now - loginProbeCache.at < 4000) return loginProbeCache.value
  let value = null
  try {
    const pages = await listPages(BROWSER_PORT)
    const page = pages.find((p) => p.url.includes(`/comfy/workflow/`))
    if (page) {
      const cdp = await connectDebugTarget(BROWSER_PORT, page.id)
      try {
        const r = await cdp.send("Runtime.evaluate", {
          expression: `(function(){try{var av=document.querySelector("#editor-user-avatar");var title=av&&av.getAttribute("title");if(title)return "yes";var body=document.body?document.body.innerText:"";if(/登录 \\/ 注册|未登录/.test(body))return "no";var w=window.frames[0];if(w&&w.app&&w.app.graph&&(w.app.graph._nodes||[]).length>0)return "yes";return "unknown"}catch(e){return "unknown"}})()`,
          returnByValue: true,
        }, timeoutMs)
        value = { yes: true, no: false, unknown: null }[r.result?.value] ?? null
      } finally { cdp.close() }
    }
  } catch { value = null }
  loginProbeCache = { at: Date.now(), value }
  return value
}

async function getStatus() {
  const browserAlive = await isBrowserAlive(BROWSER_PORT)
  const running = state.tasks.filter((t) => t.status === "preparing" || t.status === "running" || activeRuns.has(t.id)).length
  const queued = state.tasks.filter((t) => t.status === "queued").length
  const loggedIn = browserAlive ? await probeLogin() : false
  return {
    ok: true,
    browserAlive,
    loggedIn,
    running,
    queued,
    activeCount: activeRuns.size,
    maxConcurrent: MAX_CONCURRENT,
    workflowUrl: WORKFLOW_URL,
  }
}

/* ------------------------------ HTTP 工具 ------------------------------ */

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  })
  res.end(body)
}

function readJsonBody(req, limit = 80 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on("data", (c) => {
      total += c.length
      if (total > limit) { reject(new Error("请求体过大")); req.destroy(); return }
      chunks.push(c)
    })
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")) } catch { reject(new Error("请求格式错误")) }
    })
    req.on("error", (e) => reject(e))
  })
}

const MIME_MAP = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml" }

function serveFile(res, filePath, mime) {
  try {
    if (!fs.existsSync(filePath)) { res.writeHead(404); res.end("not found"); return }
    const stat = fs.statSync(filePath)
    res.writeHead(200, {
      "Content-Type": mime || "application/octet-stream",
      "Content-Length": stat.size,
      "Cache-Control": "no-cache",
      "Access-Control-Allow-Origin": "*",
    })
    fs.createReadStream(filePath).pipe(res)
  } catch {
    res.writeHead(500); res.end("error")
  }
}

/* ------------------------------ HTTP 服务 ------------------------------ */

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`)
    const pathname = url.pathname
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      })
      res.end()
      return
    }

    if (req.method === "GET" && pathname === "/health") {
      return sendJson(res, 200, { ok: true, service: "pose-worker", port: PORT })
    }

    if (req.method === "GET" && pathname === "/status") {
      return sendJson(res, 200, await getStatus())
    }

    if (req.method === "GET" && pathname === "/tasks") {
      const tasks = [...state.tasks].sort((a, b) => b.createdAt - a.createdAt).map(publicTask)
      const status = await getStatus()
      return sendJson(res, 200, { ok: true, tasks, status })
    }

    if (req.method === "POST" && pathname === "/tasks") {
      let body
      try { body = await readJsonBody(req) } catch (e) { return sendJson(res, 400, { ok: false, error: String(e.message || e) }) }
      const pose = dataUrlToBuffer(body.poseData)
      const person = dataUrlToBuffer(body.personData)
      if (!pose || !pose.buf.length) return sendJson(res, 400, { ok: false, error: "请先上传姿势参考图" })
      if (!person || !person.buf.length) return sendJson(res, 400, { ok: false, error: "请先上传人物图" })
      if (pose.buf.length > 30 * 1024 * 1024 || person.buf.length > 30 * 1024 * 1024) {
        return sendJson(res, 400, { ok: false, error: "图片过大，请压缩后再上传" })
      }
      const id = `pm-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`
      const upDir = path.join(UPLOAD_DIR, id)
      fs.mkdirSync(upDir, { recursive: true })
      const poseExt = extFromMime(pose.mime)
      const personExt = extFromMime(person.mime)
      const poseFile = `pose.${poseExt}`
      const personFile = `person.${personExt}`
      fs.writeFileSync(path.join(upDir, poseFile), pose.buf)
      fs.writeFileSync(path.join(upDir, personFile), person.buf)
      const now = Date.now()
      const task = {
        id,
        createdAt: now,
        updatedAt: now,
        status: "queued",
        stage: "排队中",
        prompt: String(body.prompt ?? "").slice(0, 4000),
        poseName: String(body.poseName || `姿势参考图.${poseExt}`).slice(0, 120),
        personName: String(body.personName || `人物图.${personExt}`).slice(0, 120),
        poseFile,
        personFile,
        posePath: path.join(upDir, poseFile),
        personPath: path.join(upDir, personFile),
        logs: [],
      }
      state.tasks.push(task)
      logTask(task, "任务已加入队列")
      saveStateNow()
      pump()
      return sendJson(res, 200, { ok: true, task: publicTask(task), status: await getStatus() })
    }

    const cancelMatch = pathname.match(/^\/tasks\/([^/]+)\/cancel$/)
    if (req.method === "POST" && cancelMatch) {
      const task = state.tasks.find((t) => t.id === cancelMatch[1])
      if (!task) return sendJson(res, 404, { ok: false, error: "任务不存在" })
      if (task.status === "queued") {
        task.status = "cancelled"
        task.stage = "已取消"
        task.error = ""
        task.finishedAt = Date.now()
        task.updatedAt = Date.now()
        logTask(task, "排队中的任务已取消")
        saveStateNow()
        return sendJson(res, 200, { ok: true, task: publicTask(task) })
      }
      if (task.status === "preparing" || task.status === "running") {
        task.cancelRequested = true
        task.updatedAt = Date.now()
        logTask(task, "收到取消请求")
        saveState()
        return sendJson(res, 200, { ok: true, task: publicTask(task) })
      }
      return sendJson(res, 200, { ok: true, task: publicTask(task) })
    }

    const taskMatch = pathname.match(/^\/tasks\/([^/]+)$/)
    if (req.method === "DELETE" && taskMatch) {
      const idx = state.tasks.findIndex((t) => t.id === taskMatch[1])
      if (idx < 0) return sendJson(res, 404, { ok: false, error: "任务不存在" })
      const task = state.tasks[idx]
      if (activeRuns.has(task.id) || task.status === "queued") {
        return sendJson(res, 409, { ok: false, error: "任务正在进行中，请先取消" })
      }
      state.tasks.splice(idx, 1)
      removeTaskFiles(task)
      saveStateNow()
      return sendJson(res, 200, { ok: true })
    }

    const fileMatch = pathname.match(/^\/files\/([^/]+)\/([^/]+)$/)
    if (req.method === "GET" && fileMatch) {
      const taskId = decodeURIComponent(fileMatch[1])
      const name = decodeURIComponent(fileMatch[2])
      if (!/^[a-zA-Z0-9_.-]+$/.test(taskId) || !/^[a-zA-Z0-9_.-]+$/.test(name)) { res.writeHead(400); res.end("bad path"); return }
      const ext = path.extname(name).toLowerCase()
      const candidates = [
        path.join(OUTPUT_DIR, taskId, name),
        path.join(UPLOAD_DIR, taskId, name),
      ]
      for (const f of candidates) {
        if (fs.existsSync(f)) return serveFile(res, f, MIME_MAP[ext] || MIME_BY_EXT[ext.slice(1)] || "application/octet-stream")
      }
      res.writeHead(404); res.end("not found"); return
    }

    if (req.method === "POST" && pathname === "/browser/open") {
      try {
        await ensureBrowser(PROJECT_ROOT, BROWSER_PORT)
        await activateWorkflowTab(BROWSER_PORT)
        loginProbeCache = { at: 0, value: null }
        return sendJson(res, 200, { ok: true, status: await getStatus() })
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: String(e?.message || e) })
      }
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
    res.end("not found")
  } catch (e) {
    console.error("[pose] server error", e)
    try { sendJson(res, 500, { ok: false, error: String(e?.message || e) }) } catch { /* ignore */ }
  }
})

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[pose-worker] listening on http://127.0.0.1:${PORT} (max concurrent ${MAX_CONCURRENT})`)
  // 空闲时也保证浏览器可用（已登录的专用配置会保留）
  void ensureBrowser(PROJECT_ROOT, BROWSER_PORT).catch((e) => console.warn("[pose] browser ensure failed:", e?.message || e))
  // 启动时如果有排队任务继续跑
  setTimeout(() => pump(), 800)
})
