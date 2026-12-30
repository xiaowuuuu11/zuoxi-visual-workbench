import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { AlertTriangle, CheckCircle2, Download, Loader2, RefreshCw, Sparkles, X } from "lucide-react"
import { cn } from "@/lib/utils"

interface UpdateInfo {
  ok: boolean
  currentVersion: string
  latestVersion: string | null
  updateAvailable: boolean
  htmlUrl?: string
  releaseNotes?: string
  publishedAt?: string | null
  error?: string | null
  canApply?: boolean
}

interface UpdateStatus {
  ok?: boolean
  state: "idle" | "running" | "restarting" | "failed" | "uptodate" | "cancelled" | string
  stage?: string
  message?: string
  received?: number
  total?: number
  percent?: number
  speed?: number
  error?: string | null
  currentVersion?: string
}

interface VersionInfo {
  ok: boolean
  version: string
  updateRepo?: string
  canApply?: boolean
}

const DISMISS_KEY = "zxsj_dismiss_update"
const EVENT_CHECK = "zxsj-check-update"
const EVENT_STATE = "zxsj-update-state"

function sleep(ms: number) {
  return new Promise((r) => window.setTimeout(r, ms))
}

function compareVersions(a: string, b: string) {
  const parse = (v: string) => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v || "").trim())
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0]
  }
  const x = parse(a)
  const y = parse(b)
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1
  }
  return 0
}

function fmtBytes(n: number) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${Math.max(0, Math.round(n))} B`
}

function fmtSpeed(n: number) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB/s`
  if (n >= 1024) return `${Math.round(n / 1024)} KB/s`
  return `${Math.max(0, Math.round(n))} B/s`
}

interface NoteLine {
  type: "heading" | "item" | "text"
  text: string
}

function cleanInline(s: string) {
  return s
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/`/g, "")
    .replace(/\*\*/g, "")
    .trim()
}

/** 把 GitHub Release body 整理成可读的更新日志（跳过安装/运行等说明段落） */
function parseReleaseNotes(notes?: string): NoteLine[] {
  if (!notes) return []
  const out: NoteLine[] = []
  let skipSection = false
  for (const raw of notes.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim()
    if (!line) continue
    const heading = /^#{1,6}\s+(.+)$/.exec(line)
    if (heading) {
      const title = cleanInline(heading[1])
      if (/^左西视觉工作台\s*v?\d/i.test(title)) { skipSection = false; continue }
      skipSection = /安装|运行|下载|升级指南|使用说明/i.test(title)
      if (!skipSection) out.push({ type: "heading", text: title })
      continue
    }
    const bullet = /^(?:[-*•]\s+|\d+\.\s+)(.+)$/.exec(line)
    if (bullet) {
      if (!skipSection && bullet[1].trim()) out.push({ type: "item", text: cleanInline(bullet[1]) })
      continue
    }
    if (!/^https?:/i.test(line) && line.length <= 20 && !/[。；：,.!?]$/.test(line)) {
      if (/安装|运行|下载|升级/i.test(line)) { skipSection = true; continue }
      out.push({ type: "heading", text: cleanInline(line) })
      continue
    }
    if (!skipSection) out.push({ type: "text", text: cleanInline(line) })
  }
  return out.slice(0, 40)
}

function fmtDate(s?: string | null) {
  if (!s) return ""
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" })
}

function emitState(detail: { ready: boolean; version?: string; updateAvailable?: boolean; checking?: boolean }) {
  try {
    window.dispatchEvent(new CustomEvent(EVENT_STATE, { detail }))
  } catch { /* ignore */ }
}

/** 侧栏底部的版本号 + 检查更新入口。仅在通过 server.js（run.bat / Release 安装包）运行时显示。 */
export function UpdateVersionChip({ compact = false }: { compact?: boolean }) {
  const [ready, setReady] = useState(false)
  const [version, setVersion] = useState("")
  const [hasUpdate, setHasUpdate] = useState(false)
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    fetch("/api/version", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: VersionInfo | null) => {
        if (d && d.ok && d.version) {
          setVersion(d.version)
          setReady(true)
          emitState({ ready: true, version: d.version, updateAvailable: false, checking: false })
        }
      })
      .catch(() => { /* 开发模式（Vite）没有该接口，不显示版本入口 */ })

    const onState = (e: Event) => {
      const detail = (e as CustomEvent<{ ready: boolean; version?: string; updateAvailable?: boolean; checking?: boolean }>).detail
      if (!detail) return
      if (detail.version) setVersion(detail.version)
      if (typeof detail.updateAvailable === "boolean") setHasUpdate(detail.updateAvailable)
      if (typeof detail.checking === "boolean") setChecking(detail.checking)
      if (detail.ready) setReady(true)
    }
    window.addEventListener(EVENT_STATE, onState)
    return () => window.removeEventListener(EVENT_STATE, onState)
  }, [])

  if (!ready) return null

  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(EVENT_CHECK))}
      title="点击检查更新"
      className={cn(
        "relative inline-flex items-center gap-1 rounded px-1 py-0.5 text-[11px] text-muted-foreground/70 transition-colors hover:bg-muted/60 hover:text-foreground",
        compact && "justify-center",
      )}
    >
      <span className="tabular-nums">v{version}</span>
      <RefreshCw className={cn("h-3 w-3", checking && "animate-spin")} />
      {hasUpdate && (
        <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-[#D97706]" />
      )}
    </button>
  )
}

interface ProgressState {
  stage?: string
  message?: string
  received: number
  total: number
  percent: number
  speed: number
}

type Phase = "idle" | "downloading" | "restarting" | "done" | "failed"

/** 更新检测横幅 + 下载进度弹窗。挂在 App 根部，全站生效。 */
export function AppUpdater() {
  const [apiReady, setApiReady] = useState(false)
  const [version, setVersion] = useState("")
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [, setChecking] = useState(false)
  const [dismissed, setDismissed] = useState<string>(() => {
    try { return sessionStorage.getItem(DISMISS_KEY) || "" } catch { return "" }
  })
  const [notesOpen, setNotesOpen] = useState(false)
  const [bannerClosed, setBannerClosed] = useState(false)
  const [phase, setPhase] = useState<Phase>("idle")
  const [target, setTarget] = useState("")
  const [progress, setProgress] = useState<ProgressState | null>(null)
  const [error, setError] = useState("")
  const [cancelling, setCancelling] = useState(false)
  const checkingRef = useRef(false)
  const phaseRef = useRef<Phase>("idle")
  useEffect(() => { phaseRef.current = phase }, [phase])

  const checkUpdate = useCallback(async (manual: boolean) => {
    if (checkingRef.current) return
    checkingRef.current = true
    setChecking(true)
    emitState({ ready: true, version, updateAvailable: false, checking: true })
    try {
      const r = await fetch("/api/update/check", { cache: "no-store" })
      const d = (await r.json()) as UpdateInfo
      setInfo(d)
      if (d.currentVersion) setVersion(d.currentVersion)
      emitState({ ready: true, version: d.currentVersion || version, updateAvailable: !!d.updateAvailable, checking: false })
      setBannerClosed(false)
      if (d.ok && d.updateAvailable && d.latestVersion && (manual || dismissed !== d.latestVersion)) {
        setNotesOpen(true)
      }
      if (manual) {
        if (!d.ok) toast.error(`检查更新失败：${d.error || "无法连接 GitHub"}`)
        else if (d.updateAvailable) toast.message(`发现新版本 v${d.latestVersion}`, { description: "可在弹窗中查看本次更新内容并一键更新" })
        else toast.success(`当前已是最新版本 v${d.currentVersion}`)
      }
    } catch (e) {
      emitState({ ready: true, version, updateAvailable: false, checking: false })
      if (manual) toast.error(`检查更新失败：${e instanceof Error ? e.message : "网络异常"}`)
    } finally {
      checkingRef.current = false
      setChecking(false)
    }
  }, [version, dismissed])

  // 启动检测：仅在通过本地服务（run.bat / 安装包）运行时才有 /api/version
  useEffect(() => {
    let alive = true
    fetch("/api/version", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: VersionInfo | null) => {
        if (!alive) return
        if (d && d.ok && d.version) {
          setVersion(d.version)
          setApiReady(true)
          emitState({ ready: true, version: d.version, updateAvailable: false, checking: false })
          window.setTimeout(() => { if (alive) void checkUpdate(false) }, 1200)
        }
      })
      .catch(() => { /* dev 模式忽略 */ })

    const onCheck = () => { void checkUpdate(true) }
    window.addEventListener(EVENT_CHECK, onCheck)
    return () => {
      alive = false
      window.removeEventListener(EVENT_CHECK, onCheck)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const startUpdate = async () => {
    if (!info?.latestVersion) return
    const nextVersion = info.latestVersion
    setTarget(nextVersion)
    setNotesOpen(false)
    setPhase("downloading")
    setProgress({ received: 0, total: 0, percent: 0, speed: 0, message: "正在准备更新包" })
    setError("")
    setCancelling(false)

    let started = false
    try {
      const r = await fetch("/api/update/apply", { method: "POST" })
      const d = await r.json()
      if (!d || d.ok === false) {
        setPhase("failed")
        setError((d && d.error) || "无法开始更新")
        return
      }
      started = true
    } catch (e) {
      setPhase("failed")
      setError(e instanceof Error ? e.message : "无法开始更新")
      return
    }
    if (!started) return

    const deadline = Date.now() + 20 * 60 * 1000
    let sawRestarting = false
    while (Date.now() < deadline) {
      await sleep(900)
      try {
        const sr = await fetch("/api/update/status", { cache: "no-store" })
        if (!sr.ok) continue
        const st = (await sr.json()) as UpdateStatus
        if (st.state === "failed") {
          setPhase("failed")
          setError(st.error || "更新失败")
          return
        }
        if (st.state === "uptodate") {
          setInfo((prev) => (prev ? { ...prev, updateAvailable: false } : prev))
          setPhase("idle")
          toast.success("当前已是最新版本")
          return
        }
        if (st.state === "running") {
          const p: ProgressState = {
            stage: st.stage,
            message: st.message || "正在下载更新包",
            received: Number(st.received) || 0,
            total: Number(st.total) || 0,
            percent: Number(st.percent) || 0,
            speed: Number(st.speed) || 0,
          }
          setProgress((prev) => {
            // 防止新一次下载从头开始时进度闪回
            if (prev && p.received === 0 && prev.received > 0 && !sawRestarting) return prev
            return p
          })
          continue
        }
        if (st.state === "restarting") {
          sawRestarting = true
          setPhase("restarting")
          continue
        }
        // 状态回到 idle：说明服务已经重启，检查版本是否到位
        const vr = await fetch("/api/version", { cache: "no-store" })
          .then((x) => (x.ok ? (x.json() as Promise<VersionInfo>) : null))
          .catch(() => null)
        if (vr && vr.ok && compareVersions(vr.version, nextVersion) >= 0) {
          setVersion(vr.version)
          setPhase("done")
          emitState({ ready: true, version: vr.version, updateAvailable: false, checking: false })
          await sleep(1300)
          window.location.reload()
          return
        }
      } catch {
        // 服务正在退出/重启，连接失败属正常，继续轮询
        if (phaseRef.current !== "failed") setPhase("restarting")
      }
    }
    setPhase("failed")
    setError("更新超时，请手动前往发布页下载最新安装包")
  }

  const cancelUpdate = async () => {
    if (cancelling) return
    setCancelling(true)
    try {
      const r = await fetch("/api/update/cancel", { method: "POST" })
      const d = await r.json()
      if (d && d.ok) {
        setPhase("idle")
        setProgress(null)
        toast.message("已取消更新")
      } else {
        toast.error((d && d.error) || "当前阶段无法取消更新")
      }
    } catch {
      toast.error("取消失败，请稍后重试")
    } finally {
      setCancelling(false)
    }
  }

  const closeOverlay = () => {
    if (phase === "downloading" || phase === "restarting") return
    setPhase("idle")
    setProgress(null)
    setError("")
  }

  const dismissUpdate = () => {
    const latest = info?.latestVersion || ""
    setDismissed(latest)
    setNotesOpen(false)
    setBannerClosed(true)
    try { if (latest) sessionStorage.setItem(DISMISS_KEY, latest) } catch { /* ignore */ }
  }

  if (!apiReady) return null

  const hasNewVersion =
    phase === "idle" &&
    info &&
    info.ok &&
    info.updateAvailable &&
    !!info.latestVersion

  const showNotes = hasNewVersion && notesOpen
  const showBanner = hasNewVersion && !bannerClosed
  const noteLines = parseReleaseNotes(info?.releaseNotes)

  const percent = progress ? Math.max(0, Math.min(100, progress.percent || 0)) : 0
  const busy = phase === "downloading" || phase === "restarting"

  return (
    <>
      {showNotes && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/35 px-4 backdrop-blur-[2px]">
          <div className="flex max-h-[min(86vh,640px)] w-full max-w-[560px] flex-col overflow-hidden rounded-2xl border border-[#E6D6B4] bg-[#FCFAF5] text-[#5A4A2E] shadow-[0_24px_70px_rgba(40,30,10,0.22)] dark:border-border dark:bg-card dark:text-foreground">
            <div className="flex items-start gap-3 border-b border-[#EEE3CB] px-5 py-4 dark:border-border">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F3E5C4] text-[#A8772C] dark:bg-muted dark:text-[#D9C08B]">
                <Sparkles className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[15px] font-semibold">发现新版本 v{info.latestVersion}</span>
                  <span className="rounded-full bg-[#F3E5C4] px-2 py-0.5 text-[10.5px] font-medium text-[#8A6B33] dark:bg-muted dark:text-[#D9C08B]">
                    当前 v{version}
                  </span>
                </div>
                <div className="mt-1 text-[11.5px] text-muted-foreground">
                  本次更新内容{fmtDate(info.publishedAt) ? ` · ${fmtDate(info.publishedAt)} 发布` : ""}
                </div>
              </div>
              <button
                type="button"
                onClick={dismissUpdate}
                aria-label="关闭"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              {noteLines.length ? (
                <div className="space-y-1.5">
                  {noteLines.map((line, idx) =>
                    line.type === "heading" ? (
                      <div
                        key={idx}
                        className="pt-2 text-[12px] font-semibold text-[#8A6B33] first:pt-0 dark:text-[#D9C08B]"
                      >
                        {line.text}
                      </div>
                    ) : line.type === "item" ? (
                      <div key={idx} className="flex gap-2 text-[12.5px] leading-[1.65]">
                        <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#C89B4F]" />
                        <span>{line.text}</span>
                      </div>
                    ) : (
                      <div key={idx} className="text-[12.5px] leading-[1.65] text-foreground/80">
                        {line.text}
                      </div>
                    ),
                  )}
                </div>
              ) : (
                <div className="text-[12.5px] leading-relaxed text-muted-foreground">
                  本次版本优化了功能体验并修复了若干问题，点击下方「查看完整说明」可浏览全部更新记录。
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#EEE3CB] px-5 py-3.5 dark:border-border">
              {info.htmlUrl && (
                <a
                  href={info.htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mr-auto text-[11.5px] text-[#8A6B33] underline-offset-2 hover:underline dark:text-[#D9C08B]"
                >
                  查看完整说明
                </a>
              )}
              <button
                type="button"
                onClick={dismissUpdate}
                className="h-8 rounded-lg border border-[#E5E4DC] bg-white px-3.5 text-[12px] font-medium text-foreground/75 transition-colors hover:bg-[#F7F6F1] dark:border-border dark:bg-muted dark:text-foreground"
              >
                稍后提醒
              </button>
              <button
                type="button"
                onClick={() => void startUpdate()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#B98A3E] px-3.5 text-[12px] font-semibold text-white transition-colors hover:bg-[#A8772C]"
              >
                <Download className="h-3.5 w-3.5" />
                立即更新
              </button>
            </div>
          </div>
        </div>
      )}

      {showBanner && (
        <div className="fixed left-1/2 top-[72px] z-[95] w-[min(92vw,520px)] -translate-x-1/2 rounded-xl border border-[#E6D6B4] bg-[#FCFAF5] px-4 py-3 text-[#5A4A2E] shadow-[0_10px_30px_rgba(60,45,20,0.14)] dark:border-border dark:bg-card dark:text-foreground">
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F3E5C4] text-[#A8772C] dark:bg-muted">
              <Download className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold leading-5">
                发现新版本 v{info.latestVersion}
                <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">当前 v{version}</span>
              </div>
              <div className="truncate text-[11px] leading-4 text-muted-foreground">
                点击「立即更新」自动下载并替换，配置和历史记录不受影响
              </div>
            </div>
            <button
              type="button"
              onClick={dismissUpdate}
              title="稍后提醒"
              aria-label="关闭"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-2.5 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => { setNotesOpen(true); setBannerClosed(true) }}
              className="mr-auto text-[11px] text-[#8A6B33] underline-offset-2 hover:underline dark:text-[#D9C08B]"
            >
              查看更新内容
            </button>
            <button
              type="button"
              onClick={dismissUpdate}
              className="h-7 rounded-lg border border-[#E5E4DC] bg-white px-3 text-[11px] font-medium text-foreground/75 transition-colors hover:bg-[#F7F6F1] dark:border-border dark:bg-muted dark:text-foreground"
            >
              稍后
            </button>
            <button
              type="button"
              onClick={() => void startUpdate()}
              className="h-7 rounded-lg bg-[#B98A3E] px-3 text-[11px] font-semibold text-white transition-colors hover:bg-[#A8772C]"
            >
              立即更新
            </button>
          </div>
        </div>
      )}

      {phase !== "idle" && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/25 px-4 backdrop-blur-[2px]">
          <div className="w-full max-w-[400px] rounded-2xl border border-border bg-card p-5 text-foreground shadow-[0_20px_60px_rgba(0,0,0,0.18)]">
            <div className="flex items-start gap-3">
              <span
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
                  phase === "failed" ? "bg-[#FBE7E3] text-[#B5472F] dark:bg-muted" : "bg-[#F1E6CE] text-[#8A6B33] dark:bg-muted dark:text-[#D9C08B]",
                )}
              >
                {phase === "failed" ? (
                  <AlertTriangle className="h-4 w-4" />
                ) : phase === "done" ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold leading-5">
                  {phase === "failed"
                    ? "更新失败"
                    : phase === "done"
                      ? "更新完成"
                      : phase === "restarting"
                        ? `正在重启工作台`
                        : `正在更新到 v${target}`}
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  {phase === "failed"
                    ? "当前版本和本地数据未受影响"
                    : phase === "done"
                      ? `已升级到 v${target}，正在刷新页面…`
                      : phase === "restarting"
                        ? "正在解压并替换程序文件，完成后会自动重新打开"
                        : `v${version} → v${target}`}
                </div>
              </div>
              {!busy && (
                <button
                  type="button"
                  onClick={closeOverlay}
                  aria-label="关闭"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {phase === "failed" ? (
              <>
                <div className="mt-3 rounded-lg border border-[#F2D6CF] bg-[#FDF4F1] px-3 py-2 text-[11.5px] leading-relaxed text-[#9B3B27] dark:border-border dark:bg-muted dark:text-foreground">
                  {error || "未知错误"}
                </div>
                <div className="mt-4 flex items-center justify-end gap-2">
                  {info?.htmlUrl && (
                    <a
                      href={info.htmlUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mr-auto text-[11px] text-[#8A6B33] underline-offset-2 hover:underline dark:text-[#D9C08B]"
                    >
                      手动下载安装包
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={closeOverlay}
                    className="h-8 rounded-lg border border-border bg-background px-3.5 text-[12px] text-foreground/80 transition-colors hover:bg-muted/60"
                  >
                    关闭
                  </button>
                  <button
                    type="button"
                    onClick={() => void startUpdate()}
                    className="h-8 rounded-lg bg-[#B98A3E] px-3.5 text-[12px] font-semibold text-white transition-colors hover:bg-[#A8772C]"
                  >
                    重试
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="mt-4">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        "h-full rounded-full bg-[#B98A3E] transition-[width] duration-300",
                        phase === "downloading" && percent === 0 && "w-1/3 animate-pulse",
                      )}
                      style={phase === "downloading" && percent > 0 ? { width: `${percent}%` } : undefined}
                    />
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span className="truncate">
                      {phase === "downloading"
                        ? progress?.message || "正在下载安装包"
                        : phase === "restarting"
                          ? "正在替换文件并重启，请稍候"
                          : "即将刷新页面"}
                    </span>
                    {phase === "downloading" && (
                      <span className="shrink-0 tabular-nums">
                        {progress?.total
                          ? `${fmtBytes(progress.received)} / ${fmtBytes(progress.total)} · ${percent}%`
                          : fmtBytes(progress?.received || 0)}
                        {progress?.speed ? ` · ${fmtSpeed(progress.speed)}` : ""}
                      </span>
                    )}
                  </div>
                </div>
                {phase === "downloading" && (
                  <div className="mt-4 flex justify-end">
                    <button
                      type="button"
                      disabled={cancelling}
                      onClick={() => void cancelUpdate()}
                      className="h-8 rounded-lg border border-border bg-background px-3.5 text-[12px] text-foreground/80 transition-colors hover:bg-muted/60 disabled:opacity-50"
                    >
                      {cancelling ? "正在取消…" : "取消更新"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
