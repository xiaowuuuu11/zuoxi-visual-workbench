import { useEffect, useMemo, useRef, useState } from "react"
import { TaskProgress } from "@/components/workbench/common/TaskProgress"
import { ImageLightbox } from "@/components/workbench/common/ImageLightbox"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { Check, ChevronDown, Copy, Download, ImageOff, ImagePlus, Loader2, Clock, Images, Sparkles, Repeat2, Scissors, Square, Palette, Shirt, Trees, UserSquare2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { copyImageToClipboard, downloadImage, downloadImages, materializeImageFile } from "@/lib/download"
import { recordDownload } from "@/components/workbench/dashboard/Dashboard"
import { proxiedImageUrl } from "@/lib/imageProxy"

interface Props {
  p: WorkbenchProps
  /** 自定义空态文案（高清放大用「暂无智能修图记录」） */
  emptyTitle?: string
  emptyHint?: string
  /** 纯文字空态：不要图标和虚线卡片，直接居中一行字 */
  plainEmpty?: boolean
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  if (m <= 0) return `${s}s`
  return `${m}m${s.toString().padStart(2, "0")}s`
}

function safeUserError(raw: unknown, fallback = "生成失败，请稍后重试"): string {
  const msg = String(raw || "").trim()
  if (!msg) return fallback
  if (/^(?:多人模式|固定背景多人)?请上传|^缺少.+图片|至少上传\s*\d+/i.test(msg)) return msg
  if (/421|queue limit|并发数已达|并发.*上限|请降低并发|rate limit|too many requests/i.test(msg)) {
    return "当前生成较忙，请稍后再试"
  }
  if (/任务执行失败|任务失败|工作流运行失败|exception_message|节点[：: ]|node_name|traceback|workflow.*failed/i.test(msg)) {
    return /^RunningHub\s+任务执行失败/i.test(msg) ? msg : `RunningHub 执行失败：${msg}`
  }
  if (/401|403|unauthorized|invalid.*key|api.?key|token/i.test(msg)) {
    return "云端账号无效或未配置，请稍后重试或联系管理员"
  }
  if (/余额|balance|insufficient|quota/i.test(msg)) return "账户余额或额度不足，请充值后再试"
  if (/timeout|超时|deadline|ETIMEDOUT/i.test(msg)) return "处理时间较长，请缩小图片或稍后重试"
  if (/审核|违规|nsfw|sensitive|content policy/i.test(msg)) return "内容未通过审核，请调整图片或描述后再试"
  if (/upload|file not found|LoadImage|empty image|Invalid image|上传|空图/i.test(msg)) {
    return "图片读取失败，请重新上传 JPG 或 PNG 图片后再试"
  }
  if (/没有产出图片|没有图片|未返回成片|no image|empty result/i.test(msg)) {
    return "任务已完成，但没有返回成片，请重新生成"
  }
  if (/network|failed to fetch|fetch failed|ECONN|NetworkError/i.test(msg)) {
    return "网络连接不稳定，请检查网络后重试"
  }
  // RunningHub 提交阶段错误包含 HTTP、工作流或节点信息时，保留脱敏后的
  // 真实原因，便于区分 Key、节点映射和上游接口错误；不能再统一吞成 fallback。
  if (/HTTP|status code|nodeId|node_not_found|NODE_INFO_MISMATCH|workflow|stack|TypeError|SyntaxError|\/api\//i.test(msg)) {
    return msg
  }
  return /^[一-鿿，。；：「」！（）\s\d/]+$/.test(msg) ? msg : fallback
}

export function ResultPanel({ p, emptyTitle, emptyHint, plainEmpty }: Props) {
  const {
    resultUrl, isGenerating, jobDisplayStatus, errorMsg, resultTaskId, runningTaskId, resultOutputs, elapsedSec, previewMode,
    sendFilesToTool, tool, activeToolKey, slots, multiSlots, genHistory, resultBeforeUrl,
  } = p
  const panelToolKey = String(tool?.toolKey || activeToolKey || '')
  const forceSingleResult =
    panelToolKey === 'outdoor-shoot' ||
    panelToolKey === 'color-swap' ||
    panelToolKey === 'person-three-view'
  const previewTaskMismatch = previewMode === "active-run" && resultTaskId !== runningTaskId
  const visibleResultUrl = previewTaskMismatch ? null : resultUrl
  const previewIsRunning = previewMode === "active-run" && isGenerating && !previewTaskMismatch
  const [viewIndex, setViewIndex] = useState(0)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [copying, setCopying] = useState(false)
  const [downloadHint, setDownloadHint] = useState<string>("")
  const [sending, setSending] = useState<string>("")
  /** 送至下一功能：勾选要传的成片（与下载/预览分离） */
  const [sendSelectMode, setSendSelectMode] = useState(false)
  const [selectedSendKeys, setSelectedSendKeys] = useState<string[]>([])
  /** 加载失败的 URL，避免一直显示浏览器裂图图标 */
  const [brokenUrls, setBrokenUrls] = useState<Record<string, true>>({})
  /** 远程裂图后，用代理拉到的本地 blob URL 替换 */
  const [healedUrls, setHealedUrls] = useState<Record<string, string>>({})
  const healingRef = useRef<Record<string, true>>({})
  const resultImgRef = useRef<HTMLImageElement | null>(null)
  const downloadHintTimer = useRef<number | null>(null)
  const healedBlobUrlsRef = useRef<string[]>([])

  const flashHint = (msg: string) => {
    setDownloadHint(msg)
    if (downloadHintTimer.current) window.clearTimeout(downloadHintTimer.current)
    downloadHintTimer.current = window.setTimeout(() => setDownloadHint(""), 2200)
  }

  useEffect(() => {
    return () => {
      if (downloadHintTimer.current) window.clearTimeout(downloadHintTimer.current)
      healedBlobUrlsRef.current.forEach((u) => {
        try { URL.revokeObjectURL(u) } catch { /* ignore */ }
      })
      healedBlobUrlsRef.current = []
    }
  }, [])

  // 批量结果：优先用带 status 的 resultOutputs（边生成边出图）
  const batchItems = useMemo(() => {
    if (Array.isArray(resultOutputs) && resultOutputs.length > 0) {
      return resultOutputs.map((o) => {
        const url = o.url || ""
        // done 但 url 暂不可用：标 unavailable（展示「成片暂不可用」），绝不当「生成失败」
        // 真正 failed 仅当生成链路显式报错
        let itemStatus: "pending" | "processing" | "done" | "failed" | "unavailable" | undefined =
          o.status || (url ? ("done" as const) : undefined)
        if ((itemStatus === "done" || !itemStatus) && !url) {
          itemStatus = "unavailable"
        }
        return {
          url,
          status: itemStatus,
          elapsed: o.elapsed || 0,
          error: (o as { error?: string }).error || "",
        }
      })
    }
    return [] as Array<{
      url: string
      status?: "pending" | "processing" | "done" | "failed" | "unavailable"
      elapsed?: number
      error?: string
    }>
  }, [resultOutputs])

  const resolveUrl = (url: string) => {
    if (!url) return ""
    // blob/data 原样；本机 Comfy 保持 127.0.0.1 直连（浏览器能访问用户本机）
    const display = proxiedImageUrl(url) || url
    if (healedUrls[url]) return healedUrls[url]
    if (healedUrls[display]) return healedUrls[display]
    // 只有明确标坏且没有 healed 时才隐藏
    if (brokenUrls[url] && !healedUrls[url]) return ""
    if (display !== url && brokenUrls[display] && !healedUrls[display]) return ""
    return display
  }

  const images = useMemo(() => {
    // 已有成片 outputs 时只信 batch，避免 resultUrl=远程链、outputs=blob 被当成两张
    // 空 url 的 processing/pending 槽不算可见图；done 槽按展示 URL 去重
    const fromBatch: string[] = []
    const seen = new Set<string>()
    for (const o of batchItems) {
      if (!o.url) continue
      if (o.status && o.status !== "done") continue
      const u = resolveUrl(o.url)
      if (!u || seen.has(u)) continue
      // 同源不同形态（http vs 已 heal 的 blob）resolveUrl 后应已统一；再按 basename 兜底去重
      seen.add(u)
      fromBatch.push(u)
    }
    let list = fromBatch.length > 0 ? fromBatch : ([] as string[])
    if (!list.length && visibleResultUrl) {
      const u = resolveUrl(visibleResultUrl)
      if (u) list = [u]
    }
    // 外景/换色：展示层硬限制 1 张（旧任务或节点双输出时不再并排 2/2）
    if (forceSingleResult && list.length > 1) list = list.slice(0, 1)
    return list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchItems, visibleResultUrl, brokenUrls, healedUrls, forceSingleResult])

  // 新任务时清 broken / healed（blob 要 revoke）
  useEffect(() => {
    setBrokenUrls({})
    setViewIndex(0)
    setSendSelectMode(false)
    setSelectedSendKeys([])
    healingRef.current = {}
    setHealedUrls((prev) => {
      Object.values(prev).forEach((u) => {
        if (u.startsWith("blob:")) {
          try { URL.revokeObjectURL(u) } catch { /* ignore */ }
        }
      })
      healedBlobUrlsRef.current = []
      return {}
    })
  }, [resultTaskId])

  // resultUrl / outputs 变化时只重置视角，不整表清 broken（避免重拉中闪空）
  useEffect(() => {
    setViewIndex(0)
  }, [resultUrl, resultOutputs])

  const markBroken = (url: string) => {
    if (!url) return
    // healed 出来的 blob 也可能坏；找到原始 remote key
    let source = url
    for (const [src, healed] of Object.entries(healedUrls)) {
      if (healed === url) {
        source = src
        break
      }
    }
    // blob/data 裂了没法再救
    if (source.startsWith("blob:") || source.startsWith("data:")) {
      setBrokenUrls((prev) => (prev[source] ? prev : { ...prev, [source]: true }))
      return
    }
    const canHeal = /^https?:\/\//i.test(source) || source.startsWith("/__comfy_view")
    setBrokenUrls((prev) => (prev[source] || prev[url] ? prev : {
      ...prev,
      [source]: true,
      ...(source !== url ? { [url]: true } : {}),
    }))

    // 远程图裂了：再物化一次转 blob；本机 Comfy 也走浏览器直连 fetch
    if (canHeal && !healingRef.current[source] && !healedUrls[source]) {
      healingRef.current[source] = true
      void (async () => {
        try {
          const file = await materializeImageFile(source, "result-heal.png")
          if (!file) return
          const local = URL.createObjectURL(file)
          healedBlobUrlsRef.current.push(local)
          setHealedUrls((prev) => ({ ...prev, [source]: local }))
          setBrokenUrls((prev) => {
            const next = { ...prev }
            delete next[source]
            delete next[url]
            return next
          })
        } catch {
          /* 保持 broken */
        } finally {
          delete healingRef.current[source]
        }
      })()
    }
  }

  const currentUrl = images[viewIndex] || images[0] || null

  // 放大预览对比：外景=主参考；换装=待换装图；换脸=待换脸图
  const compareMeta = (() => {
    if (panelToolKey === 'outdoor-shoot') {
      return { multiKey: null as string | null, singleKey: 'sceneImage', label: '主参考图' }
    }
    if (panelToolKey === 'outfit-change') {
      return { multiKey: 'personImages', singleKey: 'personImage', label: '待换装图片' }
    }
    if (panelToolKey === 'face-swap') {
      return { multiKey: 'poseBgImages', singleKey: 'poseBgImage', label: '待换脸图片' }
    }
    return null
  })()

  const [snapCompareUrls, setSnapCompareUrls] = useState<Array<string | null>>([])
  const snapCompareBlobRefs = useRef<string[]>([])
  useEffect(() => {
    let cancelled = false
    for (const u of snapCompareBlobRefs.current) {
      try { URL.revokeObjectURL(u) } catch { /* ignore */ }
    }
    snapCompareBlobRefs.current = []
    setSnapCompareUrls([])
    if (!compareMeta) {
      return () => { cancelled = true }
    }

    const hit = (genHistory || []).find((h: any) => h?.id === resultTaskId)
    const multiKey = compareMeta.multiKey
    const singleKey = compareMeta.singleKey

    // 优先当前表单多图（与结果索引对齐）
    const liveMulti = multiKey
      ? (((multiSlots as any)?.[multiKey] || []) as Array<{ previewUrl?: string }>)
          .map((it) => (typeof it?.previewUrl === 'string' && it.previewUrl ? it.previewUrl : null))
      : []
    if (liveMulti.some(Boolean)) {
      if (!cancelled) setSnapCompareUrls(liveMulti)
      return () => { cancelled = true }
    }

    // 单槽 live
    const liveSingle =
      (typeof (slots as any)?.[singleKey]?.previewUrl === 'string' && (slots as any)[singleKey].previewUrl) ||
      (typeof resultBeforeUrl === 'string' && resultBeforeUrl) ||
      ''
    if (liveSingle) {
      if (!cancelled) setSnapCompareUrls([liveSingle])
      return () => { cancelled = true }
    }

    // 历史快照：多图 blob
    const created: string[] = []
    if (multiKey) {
      const arr = hit?.paramsSnapshot?.multiUploadedImages?.[multiKey] as Array<{ blob?: Blob }> | undefined
      if (Array.isArray(arr) && arr.length) {
        const urls = arr.map((img) => {
          const blob = img?.blob
          if (blob && blob.size >= 32) {
            try {
              const u = URL.createObjectURL(blob)
              created.push(u)
              return u
            } catch { return null }
          }
          return null
        })
        snapCompareBlobRefs.current = created
        if (!cancelled) setSnapCompareUrls(urls)
        return () => {
          cancelled = true
          for (const u of snapCompareBlobRefs.current) {
            try { URL.revokeObjectURL(u) } catch { /* ignore */ }
          }
          snapCompareBlobRefs.current = []
        }
      }
    }

    // 历史快照：单图 blob
    const snapImg = hit?.paramsSnapshot?.uploadedImages?.[singleKey]
    const blob = snapImg?.blob
    if (blob && blob.size >= 32) {
      try {
        const u = URL.createObjectURL(blob)
        created.push(u)
        snapCompareBlobRefs.current = created
        if (!cancelled) setSnapCompareUrls([u])
      } catch { /* ignore */ }
    }

    return () => {
      cancelled = true
      for (const u of snapCompareBlobRefs.current) {
        try { URL.revokeObjectURL(u) } catch { /* ignore */ }
      }
      snapCompareBlobRefs.current = []
    }
  }, [panelToolKey, compareMeta?.multiKey, compareMeta?.singleKey, slots, multiSlots, resultBeforeUrl, resultTaskId, genHistory])

  const lightboxCompareUrls = (() => {
    if (!compareMeta) return null as Array<string | null> | null
    if (snapCompareUrls.some(Boolean)) {
      // 与结果张数对齐：缺的用第一张对比图兜底
      const fallback = snapCompareUrls.find(Boolean) || null
      const n = Math.max(images.length, snapCompareUrls.length, 1)
      return Array.from({ length: n }, (_, i) => snapCompareUrls[i] || fallback)
    }
    return null
  })()
  const lightboxCompareUrl =
    !compareMeta
      ? null
      : (
          (lightboxCompareUrls && lightboxCompareUrls[viewIndex]) ||
          lightboxCompareUrls?.[0] ||
          (typeof resultBeforeUrl === 'string' && resultBeforeUrl) ||
          null
        )
  const lightboxCompareLabel = compareMeta?.label || '对比图'


  const multi = images.length > 1
  const statusText = String(jobDisplayStatus || "")
  // 只有正在预览「当前在跑的那一单」时，pending/processing 槽才算「还在生成」
  // 否则点已完成历史时，残留的 pending 槽会把整页锁成生成中、无法下载
  const batchStillRunning =
    previewIsRunning &&
    batchItems.some((it) => it.status === "pending" || it.status === "processing")
  const statusLooksBusy =
    /生成中|处理中|提交|上传|等待|running|queued|排队/i.test(statusText)
  const looksSucceeded =
    !previewIsRunning &&
    !batchStillRunning &&
    (
      statusText.toLowerCase().startsWith("succeeded") || statusText.startsWith("已完成") ||
      statusText.includes("成功") ||
      statusText === "生成完成" ||
      // 有成片 + 非失败/非忙碌文案 → 直接当成功（历史回看）
      (!!currentUrl && !errorMsg && !statusLooksBusy && !statusText.includes("失败"))
    )
  // 整批失败：仅终态且无成片时；批量进行中出现「其中 N 张失败」不算整批失败
  const looksFailed =
    !previewIsRunning &&
    !batchStillRunning &&
    (
      !!errorMsg ||
      statusText.includes("失败") ||
      statusText.toLowerCase().startsWith("failed") ||
      statusText.includes("已取消") ||
      statusText.toLowerCase().startsWith("cancelled")
    )
  // 硬规则：不是预览中的那一单在跑，就绝不以「生成中」盖住结果区
  const showAsGenerating =
    !!previewIsRunning &&
    !looksSucceeded &&
    !looksFailed &&
    (batchStillRunning || statusLooksBusy || !currentUrl)

  // 只有「真的多张 / 批量进行中 / 有失败格」才走批量网格；
  // 单张任务即使 resultOutputs 里短暂有 1 个槽，也走单图，避免 1 张显示成 2/2
  const hasBatchUi =
    !forceSingleResult && (
      batchItems.length > 1 ||
      batchItems.some((it) => it.status === "failed") ||
      (showAsGenerating && batchItems.length > 1)
    )

  // 状态已成功 / 有地址但可见图还没出来：不要标「生成完成」空壳
  // 批量格子（生成中/排队中）已经在下面展示时，不要再盖一层「成片加载中」空壳
  const healingPending = Object.keys(brokenUrls).some((u) => /^https?:\/\//i.test(u) && !healedUrls[u])
  const waitingResult =
    !currentUrl &&
    !looksFailed &&
    !batchStillRunning &&
    batchItems.length === 0 &&
    (looksSucceeded || healingPending || (!!visibleResultUrl && images.length === 0))
  const jobStatus: "idle" | "running" | "success" | "failed" =
    showAsGenerating || waitingResult ? "running" :
    currentUrl ? "success" :
    looksFailed || errorMsg ? "failed" : "idle"

  const progressText = showAsGenerating
    ? (statusText && !looksSucceeded
        ? statusText
        : batchItems.length > 1
          ? `生成中（第 1 张处理，其余 ${batchItems.length - 1} 张排队）…`
          : "AI 生成中…")
    : waitingResult
      ? "成片加载中…"
      : ""

  // 只用任务 id + 序号作统计键；不要拼 blob/url（每次物化都会变，会把下载量刷爆）
  const downloadStatKey = (_url: string, index = 0) =>
    resultTaskId ? `${resultTaskId}#${index}` : `result-anon#${index}`

  const handleDownloadOne = async () => {
    if (!currentUrl || downloading) return
    setDownloading(true)
    flashHint("正在准备下载…")
    try {
      await downloadImage(
        currentUrl,
        `result-${resultTaskId?.slice(0, 8) || "image"}-${viewIndex + 1}.png`,
        { imgEl: resultImgRef.current },
      )
      // 成功才记；同一张图重复点下载不计多次
      recordDownload(downloadStatKey(currentUrl, viewIndex))
      flashHint("已开始下载")
    } catch (e) {
      const rawMsg = e instanceof Error ? e.message : "下载失败，请重试"
      // 用户主动取消不当错误刷屏
      if (/取消/.test(rawMsg)) {
        flashHint("已取消")
      } else {
        const msg = "图片下载失败，请稍后重试；也可以打开大图后保存"
        flashHint(msg)
        p.setErrorMsg?.(msg)
      }
    } finally {
      setDownloading(false)
    }
  }

  const handleCopyImage = async (url?: string | null, imgEl?: HTMLImageElement | null) => {
    const target = url || currentUrl
    if (!target || copying) return
    setCopying(true)
    flashHint("正在复制图片…")
    try {
      const mode = await copyImageToClipboard(target, {
        imgEl: imgEl || (target === currentUrl ? resultImgRef.current : null),
      })
      flashHint(mode === "image" ? "已复制图片，可到 AI 聊天粘贴" : "已复制图片链接")
    } catch {
      flashHint("复制图片失败，请改用下载")
    } finally {
      setCopying(false)
    }
  }

  const downloadAll = async () => {
    if (downloading || images.length === 0) return
    setDownloading(true)
    flashHint(`正在下载 ${images.length} 张…`)
    try {
      const res = await downloadImages(
        images.map((url, i) => ({
          url,
          filename: `result-${resultTaskId?.slice(0, 8) || "image"}-${i + 1}.png`,
        })),
      )
      // 只给真正下成功的图计数
      res.successIndexes.forEach((i) => recordDownload(downloadStatKey(images[i], i)))
      flashHint(res.ok < images.length ? `已下载 ${res.ok}/${images.length} 张` : "下载完成")
    } catch {
      const msg = "部分图片下载失败，请稍后重试"
      flashHint(msg)
      p.setErrorMsg?.(msg)
    } finally {
      setDownloading(false)
    }
  }

  // 可送出的成片清单（稳定 key，与下载/预览分离）
  type SendCandidate = {
    key: string
    /** 物化优先用的源（尽量原始/data） */
    sourceUrl: string
    /** 格子上展示用 */
    displayUrl: string
    index: number
  }
  const sendCandidates = useMemo(() => {
    const out: SendCandidate[] = []
    const seen = new Set<string>()
    const push = (sourceUrl: string, index: number) => {
      const src = String(sourceUrl || "").trim()
      if (!src || seen.has(src)) return
      const display = resolveUrl(src) || src
      if (!display) return
      seen.add(src)
      out.push({
        key: `${index}::${src}`,
        sourceUrl: src,
        displayUrl: display,
        index,
      })
    }
    // 批量：按格子顺序，只收成功成片
    if (batchItems.length > 0) {
      batchItems.forEach((o, i) => {
        if (o.status && o.status !== "done") return
        if (!o.url) return
        push(o.url, i)
      })
    }
    // 单图 / 缩略条：images 展示列表
    if (out.length === 0) {
      images.forEach((u, i) => push(u, i))
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchItems, images, healedUrls, brokenUrls, resultTaskId])

  const sendableKeys = useMemo(() => sendCandidates.map((c) => c.key), [sendCandidates])
  const multiSendable = sendCandidates.length > 1

  // 成片列表变化：只剔除已失效勾选，默认不选（不要自动全选）
  useEffect(() => {
    setSelectedSendKeys((prev) => {
      if (sendableKeys.length === 0) return []
      return prev.filter((k) => sendableKeys.includes(k))
    })
  }, [sendableKeys.join("|")])

  // 生成中退出选图模式
  useEffect(() => {
    if (showAsGenerating) {
      setSendSelectMode(false)
      setSelectedSendKeys([])
    }
  }, [showAsGenerating])

  const selectedCount = selectedSendKeys.filter((k) => sendableKeys.includes(k)).length
  const allSendSelected = multiSendable && selectedCount === sendableKeys.length && sendableKeys.length > 0

  const toggleSendKey = (key: string) => {
    setSelectedSendKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    )
  }
  const selectAllSend = () => setSelectedSendKeys(sendableKeys.slice())
  const clearSendSelection = () => setSelectedSendKeys([])

  const enterSendSelectMode = () => {
    if (sendCandidates.length === 0) return
    // 进入选图：默认全部不勾选，由用户主动点选
    setSelectedSendKeys([])
    setSendSelectMode(true)
  }
  const exitSendSelectMode = () => setSendSelectMode(false)

  // 把结果图作为 File 送到目标工具。
  // 多张成片 + 目标支持多图：只送勾选的，未勾选不默认全送。
  // 只有 1 张成片：不论目标是否 multi，直接送当前这张（不必先勾选）。
  // 先物化 File，再切工具；取图失败时留在当前页并明确提示。
  const sendToTool = async (
    targetTool: string,
    slotKey: string,
    opts?: { multi?: boolean; targetScalars?: Record<string, string | boolean> },
  ) => {
    const selectedSet = new Set(selectedSendKeys)
    const wantsMulti = !!opts?.multi
    // 多张成片且目标支持多图：必须先勾选
    if (wantsMulti && multiSendable) {
      if (!sendSelectMode) {
        // 未进入选图就点目标：先进入选图，提示勾选
        enterSendSelectMode()
        flashHint("请先勾选要送出的图片")
        return
      }
      if (selectedCount === 0) {
        flashHint("请先勾选要送出的图片")
        return
      }
    }

    let list: SendCandidate[] = []
    if (wantsMulti && multiSendable) {
      // 多选模式：只送勾选
      list = sendCandidates.filter((c) => selectedSet.has(c.key))
    } else if (selectedCount > 0) {
      // 有勾选优先送勾选；单图目标只取第一张
      const picked = sendCandidates.filter((c) => selectedSet.has(c.key))
      list = wantsMulti ? picked : picked.slice(0, 1)
    } else if (sendCandidates.length === 1) {
      // 只有 1 张成片：直接送，不强制勾选
      // （目标按钮上 multi=true 时，旧逻辑会走空 picked，误报「没有可送出的图片」）
      list = sendCandidates.slice(0, 1)
    } else if (currentUrl) {
      // 兜底：当前预览这张
      const hit = sendCandidates.find(
        (c) => c.displayUrl === currentUrl || c.sourceUrl === currentUrl,
      )
      list = hit
        ? [hit]
        : [{
            key: `cur::${currentUrl}`,
            sourceUrl: currentUrl,
            displayUrl: currentUrl,
            index: viewIndex,
          }]
    }

    if (list.length === 0) {
      flashHint(multiSendable ? "请先勾选要送出的图片" : "没有可送出的图片")
      if (multiSendable && !sendSelectMode) enterSendSelectMode()
      return
    }
    setSending(`${targetTool}-${slotKey}`)
    try {
      const files: File[] = []
      // 只物化用户当前看到/勾选的图片。读取失败就停止，绝不按任务序号拿另一张图顶替。
      for (let i = 0; i < list.length; i++) {
        const item = list[i]
        const url = item.sourceUrl
        const display = item.displayUrl || resolveUrl(url) || url
        const candidates = Array.from(new Set([
          url.startsWith("data:") ? url : "",
          display,
          resolveUrl(url) || "",
          url,
          healedUrls[url] || "",
        ].filter(Boolean))).sort((a, b) => {
          const rank = (u: string) => (u.startsWith("data:") ? 0 : u.startsWith("blob:") ? 1 : 2)
          return rank(a) - rank(b)
        })
        let file: File | null = null
        const thumb =
          document.querySelector<HTMLImageElement>(`img[data-result-index="${item.index}"]`) ||
          document.querySelectorAll<HTMLImageElement>("img[alt^='结果 ']")[item.index] ||
          null
        const useImg =
          (display === currentUrl || url === currentUrl || candidates.includes(currentUrl || "")
            ? resultImgRef.current
            : null) || thumb
        for (const cand of candidates) {
          file = await materializeImageFile(
            cand,
            `result-${resultTaskId?.slice(0, 8) || "img"}-${item.index + 1}.png`,
            { imgEl: useImg },
          )
          if (file && file.size >= 32) break
          file = null
        }
        if (file) files.push(file)
      }

      if (files.length === 0) {
        const msg = "结果图读取失败，未切换页面。请重新打开这条任务后再试"
        flashHint(msg)
        p.setErrorMsg?.(msg)
        return
      }

      const targetLabel =
        targetTool === "face-upscale" ? "高清放大"
        : targetTool === "freeform-gen" ? "一句话改图"
        : targetTool === "face-swap" ? "AI换脸"
        : targetTool === "outfit-change" ? "AI换装"
        : targetTool === "outdoor-shoot" ? "外景图生成"
        : targetTool === "product-shoot" ? "棚拍图生成"
        : targetTool === "color-swap" ? "一键换色"
        : targetTool === "person-three-view" ? "人物三视图"
        : "目标工具"
      if (list.length > 1 && files.length < list.length) {
        flashHint(`已送出 ${files.length}/${list.length} 张到${targetLabel}（部分图读取失败）`)
      } else if (files.length > 1) {
        flashHint(`已送出 ${files.length} 张到${targetLabel}`)
      } else {
        flashHint(`已送出 1 张到${targetLabel}`)
      }

      // freeform / face-upscale 必须在切页前写好 pending，挂载时才能吃到
      if (targetTool === "freeform-gen") {
        try {
          ;(window as any).__freeform_import_files = files
          ;(window as any).__freeform_import_ts = Date.now()
          sessionStorage.setItem("freeform_import", "1")
        } catch { /* ignore */ }
      }
      await sendFilesToTool(
        targetTool,
        opts?.multi ? { [slotKey]: files.slice() } : { [slotKey]: files[0] },
        {
          targetScalars: opts?.targetScalars,
        },
      )

      // 高清放大与其它目标统一走 sendFilesToTool 的传送快照，
      // 不再通过 window/sessionStorage 重写目标槽位。
      if (targetTool === "freeform-gen") {
        const reassertFf = () => {
          try {
            ;(window as any).__freeform_import_files = files.slice()
            ;(window as any).__freeform_import_ts = Date.now()
            sessionStorage.setItem("freeform_import", "1")
          } catch { /* ignore */ }
          window.dispatchEvent(new Event("freeform_import_request"))
          window.dispatchEvent(new Event("freeform_import"))
        }
        // 含「本模块 → 本模块」：组件已挂载，多次派发确保一定吃到
        reassertFf()
        window.setTimeout(reassertFf, 0)
        window.setTimeout(reassertFf, 80)
        window.setTimeout(reassertFf, 200)
      }
      setSendSelectMode(false)
    } catch {
      p.setErrorMsg?.("结果图读取失败，请重新打开成片后再试")
    } finally {
      setSending("")
    }
  }

  const items = batchItems
  const successCount = items.filter((it) => it.status === "done" && it.url).length
  // 只有真正生成失败才计入失败；地址失效 / unavailable 不算失败
  const failedCount = items.filter((it) => it.status === "failed").length
  const unavailableCount = items.filter(
    (it) => it.status === "unavailable" || (it.status === "done" && !it.url),
  ).length
  const finishedCount = successCount + failedCount
  const batchProgressLabel = (() => {
    if (!items.length) return "生成中"
    if (failedCount > 0) {
      return `生成中（${finishedCount}/${items.length}，成功 ${successCount} · 失败 ${failedCount}）`
    }
    return `生成中（${successCount}/${items.length}）`
  })()
  const batchDoneBadge = (() => {
    if (!items.length) return ""
    if (failedCount > 0) return `成功 ${successCount} · 失败 ${failedCount} / 共 ${items.length}`
    if (unavailableCount > 0 && successCount === 0) return `共 ${items.length} 张`
    if (unavailableCount > 0) return `${successCount}/${items.length} 张`
    return `${successCount}/${items.length} 张`
  })()

  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {hasBatchUi && items.length > 0 && !showAsGenerating && (
          <Badge variant="outline" className="gap-1 text-xs">
            {batchDoneBadge}
          </Badge>
        )}
        {showAsGenerating && (
          <div className="mr-auto flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
            <span className="truncate font-medium text-foreground">
              {hasBatchUi ? batchProgressLabel : "生成中"}
            </span>
            <span className="shrink-0 tabular-nums text-xs">
              {formatDuration(elapsedSec)}
            </span>
          </div>
        )}
        {showAsGenerating && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1 rounded-full border-destructive/35 px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => void p.cancelGenerate?.()}
          >
            <Square className="h-3 w-3 fill-current" />
            取消
          </Button>
        )}
        {multi && !showAsGenerating && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1 rounded-full text-xs"
            disabled={downloading}
            onClick={() => void downloadAll()}
          >
            <Images className="h-3 w-3" />
            下载全部 ({images.length})
          </Button>
        )}
      </div>

      {(showAsGenerating || waitingResult) && !currentUrl && !hasBatchUi && (
        <div className="flex h-full min-h-[420px] flex-col items-center justify-center rounded-2xl border border-border/80 bg-gradient-to-b from-card to-muted/20 p-8 text-center shadow-[var(--elev-ring)]">
          <div className="relative mb-5">
            <div className="absolute inset-0 animate-ping rounded-full bg-primary/25" />
            <div className="relative flex h-16 w-16 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_12px_28px_hsl(var(--primary)/0.35)]">
              <Loader2 className="h-7 w-7 animate-spin" />
            </div>
          </div>
          <p className="text-base font-semibold text-foreground">
            {waitingResult ? "结果加载中…" : "生成中…"}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            请稍候
          </p>
        </div>
      )}

      {/* 批量并发生成视图：网格，先完成可预览下载；选图模式仅影响「送至」 */}
      {hasBatchUi && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {items.map((it, i) => {
            if (it.status === "done" && it.url && !brokenUrls[it.url]) {
              const display = resolveUrl(it.url) || it.url
              const cand = sendCandidates.find((c) => c.index === i) ||
                sendCandidates.find((c) => c.sourceUrl === it.url || c.displayUrl === display)
              const sendKey = cand?.key || `${i}::${it.url}`
              const isChecked = selectedSendKeys.includes(sendKey)
              return (
                <div
                  key={i}
                  className={cn(
                    "group relative overflow-hidden rounded-xl border bg-card shadow-sm transition-all",
                    sendSelectMode && isChecked
                      ? "border-primary ring-2 ring-primary/35"
                      : "border-border",
                  )}
                >
                  <img
                    src={display}
                    alt={`结果 ${i + 1}`}
                    data-result-index={i}
                    className={cn(
                      "aspect-square w-full object-contain p-2",
                      sendSelectMode ? "cursor-pointer" : "cursor-zoom-in",
                    )}
                    onError={() => markBroken(it.url)}
                    onClick={() => {
                      if (sendSelectMode) {
                        toggleSendKey(sendKey)
                        return
                      }
                      const idx = images.indexOf(display)
                      setViewIndex(idx >= 0 ? idx : Math.max(0, images.indexOf(it.url)))
                      setLightboxOpen(true)
                    }}
                  />
                  {/* 选图模式：左上角勾选（送至专用，和右上角下载分开） */}
                  {sendSelectMode && !showAsGenerating && (
                    <button
                      type="button"
                      title={isChecked ? "取消选择" : "选择送出"}
                      className={cn(
                        "absolute left-2 top-2 flex h-8 w-8 items-center justify-center rounded-full shadow transition-colors",
                        isChecked
                          ? "bg-primary text-primary-foreground"
                          : "bg-background/90 text-muted-foreground hover:bg-background",
                      )}
                      onClick={(e) => {
                        e.stopPropagation()
                        toggleSendKey(sendKey)
                      }}
                    >
                      <Check className={cn("h-4 w-4", !isChecked && "opacity-40")} />
                    </button>
                  )}
                  {/* 复制 / 下载：右上角，选图模式不隐藏 */}
                  <div className="absolute right-2 top-2 flex items-center gap-1">
                    <button
                      type="button"
                      title="复制图片"
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-background/90 text-foreground shadow hover:bg-background disabled:opacity-70"
                      disabled={copying}
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleCopyImage(display)
                      }}
                    >
                      {copying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
                    </button>
                    <button
                      type="button"
                      title="下载"
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-background/90 text-foreground shadow hover:bg-background"
                      onClick={(e) => {
                        e.stopPropagation()
                        void downloadImage(display, `result-${resultTaskId?.slice(0, 8) || "image"}-${i + 1}.png`).then(() => {
                          recordDownload(downloadStatKey(it.url, i))
                        }).catch(() => {
                          p.setErrorMsg?.("图片下载失败，请稍后重试；也可以打开大图后保存")
                        })
                      }}
                    >
                      <Download className="h-4 w-4" />
                    </button>
                  </div>
                  {sendSelectMode && isChecked && (
                    <span className="pointer-events-none absolute bottom-2 left-2 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground shadow">
                      将送出
                    </span>
                  )}
                </div>
              )
            }
            if (it.status === "processing") {
              return (
                <div key={i} className="flex aspect-square flex-col items-center justify-center gap-2 rounded-xl border border-primary/30 bg-primary/[0.04] p-4 text-primary">
                  <Loader2 className="h-7 w-7 animate-spin" />
                  <p className="text-sm font-medium">生成中</p>
                </div>
              )
            }
            // 真失败：仅 status=failed（生成时报错）
            if (it.status === "failed") {
              return (
                <div key={i} className="flex aspect-square flex-col items-center justify-center gap-2 rounded-xl border border-destructive/30 bg-destructive/[0.04] p-4 text-center">
                  <ImageOff className="h-6 w-6 text-destructive/80" />
                  <p className="text-sm font-medium text-destructive">第 {i + 1} 张失败</p>
                  {it.error ? (() => {
                    const safeError = safeUserError(it.error, "该图片生成失败，请稍后重试")
                    return (
                      <p className="line-clamp-3 max-w-[90%] text-[11px] leading-snug text-muted-foreground" title={safeError}>
                        {safeError}
                      </p>
                    )
                  })() : null}
                </div>
              )
            }
            // 成片地址失效 / 回看丢图：不是生成失败
            if (
              it.status === "unavailable" ||
              (it.status === "done" && (!it.url || brokenUrls[it.url]))
            ) {
              return (
                <div key={i} className="flex aspect-square flex-col items-center justify-center gap-2 rounded-xl border border-border/70 bg-muted/20 p-4 text-center">
                  <ImageOff className="h-6 w-6 text-muted-foreground/70" />
                  <p className="text-sm font-medium text-foreground">第 {i + 1} 张暂不可用</p>
                  <p className="max-w-[90%] text-[11px] leading-snug text-muted-foreground">
                    预览地址失效了，可重新生成或从历史记录打开
                  </p>
                </div>
              )
            }
            // pending
            return (
              <div key={i} className="flex aspect-square flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border/70 bg-muted/20 p-4">
                <Clock className="h-6 w-6 text-muted-foreground/70" />
                <p className="text-sm text-muted-foreground">
                  {showAsGenerating ? `排队中（${i + 1}/${items.length}）` : `第 ${i + 1} 张`}
                </p>
              </div>
            )
          })}
        </div>
      )}

      {/* 结果区只显示成片；对比仅在点击放大预览时左右并排 */}
      {!hasBatchUi && currentUrl && (
        <div
          className="relative flex min-h-[420px] cursor-zoom-in items-center justify-center overflow-hidden rounded-xl border border-border bg-card shadow-[var(--elev-ring)]"
          onClick={() => setLightboxOpen(true)}
          title="点击查看大图对比"
        >
          <img
            ref={resultImgRef}
            src={currentUrl}
            alt="生成结果"
            className="max-h-[70vh] w-full object-contain"
            onError={() => markBroken(currentUrl)}
            crossOrigin="anonymous"
          />
          {!showAsGenerating && (
            <div className="absolute right-3 top-3 flex items-center gap-1.5">
              <button
                type="button"
                title={copying ? "复制中…" : "复制图片"}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-background/90 text-foreground shadow hover:bg-background disabled:opacity-70"
                disabled={copying || downloading}
                onClick={(e) => {
                  e.stopPropagation()
                  void handleCopyImage(currentUrl)
                }}
              >
                {copying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
              </button>
              <button
                type="button"
                title={downloading ? "下载中…" : "下载"}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-background/90 text-foreground shadow hover:bg-background disabled:opacity-70"
                disabled={downloading}
                onClick={(e) => {
                  e.stopPropagation()
                  void handleDownloadOne()
                }}
              >
                {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              </button>
            </div>
          )}
          {downloadHint && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-foreground/85 px-3 py-1.5 text-xs font-medium text-background shadow">
              {downloadHint}
            </div>
          )}
        </div>
      )}

      {/* 点了历史任务但成片还在从本地库回填：显示加载，不要空态「还没有生成结果」 */}
      {!showAsGenerating && !waitingResult && !currentUrl && resultTaskId && batchItems.some((it) => it.status === "pending") && (
        <div className="flex min-h-[420px] flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card/60 p-8 text-center shadow-[var(--elev-ring)]">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm font-medium text-foreground">正在找回成片…</p>
          <p className="max-w-xs text-xs text-muted-foreground">
            从本地记录恢复图片，请稍候
          </p>
        </div>
      )}

      {!showAsGenerating && !waitingResult && !currentUrl && !looksFailed && !errorMsg && !(resultTaskId && batchItems.some((it) => it.status === "pending")) && (
        plainEmpty ? (
          <div className="flex min-h-[420px] items-center justify-center text-[12px] text-muted-foreground">
            {emptyTitle || "还没有生成结果"}
          </div>
        ) : (
          <div className="flex min-h-[420px] flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-card/60 p-8 text-center shadow-[var(--elev-ring)]">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <ImageOff className="h-6 w-6" />
            </div>
            <p className="text-sm font-medium text-foreground">{emptyTitle || "还没有生成结果"}</p>
            <p className="max-w-xs text-xs text-muted-foreground">
              {emptyHint || "上传参考图后，点击「开始生成」，AI 成片会显示在这里"}
            </p>
          </div>
        )
      )}

      {!showAsGenerating && !waitingResult && !currentUrl && (looksFailed || Boolean(errorMsg)) && (
        <div className="flex min-h-[420px] flex-col items-center justify-center gap-3 rounded-xl border border-destructive/25 bg-destructive/[0.03] p-8 text-center shadow-[var(--elev-ring)]">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <ImageOff className="h-6 w-6" />
          </div>
          <p className="text-sm font-medium text-foreground">本次没有生成出可用图片</p>
          <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
            {safeUserError(errorMsg, "请检查上传图片后重新生成")}
          </p>
        </div>
      )}

      {/* 送至：按图片语义写入目标功能的具体输入槽。 */}
      {currentUrl && !showAsGenerating && (() => {
        type TransferAction = {
          id: string
          group: string
          key: string
          slot: string
          label: string
          description: string
          icon: React.ReactNode
          multi?: boolean
          targetScalars?: Record<string, string | boolean>
        }
        const actions: TransferAction[] = [
          { id: "upscale", group: "高清放大", key: "face-upscale", slot: "images", label: "高清放大", description: "作为待高清图片", icon: <Sparkles />, multi: true },
          { id: "freeform", group: "一句话改图", key: "freeform-gen", slot: "refImages", label: "一句话改图", description: "作为参考图片", icon: <ImagePlus />, multi: true },

          { id: "face-target", group: "AI 换脸", key: "face-swap", slot: "poseBgImages", label: "AI 换脸 · 待换脸图", description: "作为待换脸图片", icon: <Repeat2 />, multi: true },
          { id: "face-person", group: "AI 换脸", key: "face-swap", slot: "personImage", label: "AI 换脸", description: "作为人物脸部参考", icon: <Repeat2 /> },
          { id: "face-angle-1", group: "AI 换脸", key: "face-swap", slot: "personAngleImage1", label: "AI 换脸", description: "作为其他角度参考 1", icon: <Repeat2 /> },
          { id: "face-angle-2", group: "AI 换脸", key: "face-swap", slot: "personAngleImage2", label: "AI 换脸", description: "作为其他角度参考 2", icon: <Repeat2 /> },
          { id: "face-angle-3", group: "AI 换脸", key: "face-swap", slot: "personAngleImage3", label: "AI 换脸", description: "作为其他角度参考 3", icon: <Repeat2 /> },

          { id: "outfit-person-top", group: "AI 换装", key: "outfit-change", slot: "personImages", label: "AI 换装 · 待换人物", description: "作为单件上装待换人物", icon: <Scissors />, multi: true, targetScalars: { outfitMode: "single", singlePart: "top", modelVariant: "top" } },
          { id: "outfit-person-bottom", group: "AI 换装", key: "outfit-change", slot: "personImages", label: "AI 换装", description: "作为单件下装待换人物", icon: <Scissors />, multi: true, targetScalars: { outfitMode: "single", singlePart: "bottom", modelVariant: "bottom" } },
          { id: "outfit-person-multi", group: "AI 换装", key: "outfit-change", slot: "personImages", label: "AI 换装", description: "作为多件换装待换人物", icon: <Scissors />, multi: true, targetScalars: { outfitMode: "multi", singlePart: "top", modelVariant: "multi" } },
          { id: "outfit-top-ref", group: "AI 换装", key: "outfit-change", slot: "topImage", label: "AI 换装", description: "作为上衣参考", icon: <Scissors />, targetScalars: { outfitMode: "single", singlePart: "top", modelVariant: "top" } },
          { id: "outfit-bottom-ref", group: "AI 换装", key: "outfit-change", slot: "bottomImage", label: "AI 换装", description: "作为下装参考", icon: <Scissors />, targetScalars: { outfitMode: "single", singlePart: "bottom", modelVariant: "bottom" } },
          { id: "outfit-top-detail", group: "AI 换装", key: "outfit-change", slot: "topDetailImage", label: "AI 换装", description: "作为多件上装细节", icon: <Scissors />, targetScalars: { outfitMode: "multi", singlePart: "top", modelVariant: "multi" } },
          { id: "outfit-bottom-detail", group: "AI 换装", key: "outfit-change", slot: "bottomDetailImage", label: "AI 换装", description: "作为多件下装细节", icon: <Scissors />, targetScalars: { outfitMode: "multi", singlePart: "top", modelVariant: "multi" } },

          { id: "outdoor-scene-free", group: "外景图生成", key: "outdoor-shoot", slot: "sceneImage", label: "外景图", description: "作为自由外景主参考", icon: <Trees />, targetScalars: { outdoorSceneMode: "free", personMode: "single" } },
          { id: "outdoor-person-free", group: "外景图生成", key: "outdoor-shoot", slot: "poseImage", label: "外景图", description: "作为自由外景替换人物", icon: <Trees />, targetScalars: { outdoorSceneMode: "free", personMode: "single" } },
          { id: "outdoor-scene-fixed", group: "外景图生成", key: "outdoor-shoot", slot: "sceneImage", label: "外景图", description: "作为固定外景主参考", icon: <Trees />, targetScalars: { outdoorSceneMode: "fixed", personMode: "single" } },
          { id: "outdoor-person-fixed", group: "外景图生成", key: "outdoor-shoot", slot: "poseImage", label: "外景图", description: "作为固定外景替换人物", icon: <Trees />, targetScalars: { outdoorSceneMode: "fixed", personMode: "single" } },
          { id: "outdoor-people-free", group: "外景图生成", key: "outdoor-shoot", slot: "poseImages", label: "外景图", description: "作为自由外景多人参考", icon: <Trees />, multi: true, targetScalars: { outdoorSceneMode: "free", personMode: "multi" } },
          { id: "outdoor-people-fixed", group: "外景图生成", key: "outdoor-shoot", slot: "poseImages", label: "外景图", description: "作为固定外景多人参考", icon: <Trees />, multi: true, targetScalars: { outdoorSceneMode: "fixed", personMode: "multi" } },

          { id: "product-pose", group: "棚拍图生成", key: "product-shoot", slot: "poseImages", label: "棚拍图", description: "作为姿势参考", icon: <Shirt />, multi: true },
          { id: "product-person", group: "棚拍图生成", key: "product-shoot", slot: "personImage", label: "棚拍图", description: "作为人物形象", icon: <Shirt /> },
          { id: "product-figure", group: "棚拍图生成", key: "product-shoot", slot: "figureImage", label: "棚拍图", description: "作为身材比例", icon: <Shirt /> },
          { id: "product-bg", group: "棚拍图生成", key: "product-shoot", slot: "bgImage", label: "棚拍图", description: "作为棚拍背景", icon: <Shirt /> },
          { id: "product-top", group: "棚拍图生成", key: "product-shoot", slot: "styleImage", label: "棚拍图", description: "作为上装参考", icon: <Shirt /> },
          { id: "product-bottom", group: "棚拍图生成", key: "product-shoot", slot: "outfitImage", label: "棚拍图", description: "作为下装参考", icon: <Shirt />, targetScalars: { hasOutfit: true } },

          { id: "color-garment", group: "一键换色", key: "color-swap", slot: "garmentImage", label: "一键换色", description: "作为待换色款式", icon: <Palette /> },
          { id: "color-reference", group: "一键换色", key: "color-swap", slot: "colorRefImage", label: "一键换色", description: "作为参考颜色", icon: <Palette /> },

          { id: "three-person", group: "人物三视图", key: "person-three-view", slot: "personImage", label: "人物三视图", description: "作为人物形象", icon: <UserSquare2 /> },
          { id: "three-ratio", group: "人物三视图", key: "person-three-view", slot: "ratioImage", label: "人物三视图", description: "作为身材比例", icon: <UserSquare2 /> },
          { id: "three-outfit", group: "人物三视图", key: "person-three-view", slot: "outfitImages", label: "人物三视图", description: "作为服装参考", icon: <UserSquare2 />, multi: true },
        ]
        const recommendedIds = panelToolKey === "color-swap"
          ? ["outfit-top-ref", "outfit-bottom-ref", "product-top", "three-outfit"]
          : panelToolKey === "person-three-view"
            ? ["upscale", "freeform"]
            : ["upscale", "freeform", "face-target", "outfit-person-top"]
        const recommended = recommendedIds
          .map((id) => actions.find((action) => action.id === id))
          .filter(Boolean) as TransferAction[]
        const moreActions = actions.filter((action) => action.id !== "upscale" && action.id !== "freeform")
        const groups = Array.from(new Set(moreActions.map((action) => action.group)))
        const canPick = multiSendable
        // 多张成片才要求先勾选；只有 1 张时直接可送
        const sendDisabled = !!sending || (canPick && sendSelectMode && selectedCount === 0)
        return (
          <div className="space-y-2 rounded-xl border border-primary/20 bg-primary/[0.03] p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-primary">送至下一功能</span>
              {canPick ? (
                <span className="text-[11px] text-muted-foreground">
                  {sendSelectMode
                    ? `已选 ${selectedCount}/${sendCandidates.length} 张 · 点图片勾选后再送出`
                    : `共 ${sendCandidates.length} 张 · 请先选择要送的图`}
                </span>
              ) : (
                <span className="text-[11px] text-muted-foreground">将送出当前这张成片</span>
              )}
              {downloadHint && (
                <span className="ml-auto rounded-full bg-foreground/85 px-2.5 py-0.5 text-[11px] font-medium text-background">
                  {downloadHint}
                </span>
              )}
            </div>

            {canPick && (
              <div className="flex flex-wrap items-center gap-2">
                {!sendSelectMode ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="h-8 gap-1.5 rounded-lg"
                    onClick={enterSendSelectMode}
                  >
                    <Check className="h-3.5 w-3.5" />
                    选择要送的图
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="h-8 rounded-lg"
                      onClick={selectAllSend}
                      disabled={allSendSelected}
                    >
                      全选
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 rounded-lg"
                      onClick={clearSendSelection}
                      disabled={selectedCount === 0}
                    >
                      清空
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 rounded-lg text-muted-foreground"
                      onClick={exitSendSelectMode}
                    >
                      完成选择
                    </Button>
                    <Badge variant="outline" className="h-7 gap-1 rounded-full px-2.5 text-xs">
                      将送出 {selectedCount} 张
                    </Badge>
                  </>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {recommended.map((action) => {
                const sendingKey = `${action.key}-${action.slot}`
                const countLabel = action.multi
                  ? (canPick ? selectedCount : 1)
                  : 1
                return (
                  <Button
                    key={action.id}
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={sendDisabled}
                    onClick={() => void sendToTool(action.key, action.slot, {
                      multi: action.multi,
                      targetScalars: action.targetScalars,
                    })}
                    className="gap-1.5 border-primary/25 bg-background hover:bg-primary/10 hover:text-primary"
                    title={action.description}
                  >
                    {sending === sendingKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : action.icon}
                    {action.label}
                    {action.multi && countLabel > 0 ? (
                      <span className="rounded-full bg-primary/15 px-1.5 text-[10px] font-semibold text-primary">
                        {countLabel}
                      </span>
                    ) : null}
                  </Button>
                )
              })}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={sendDisabled}
                    className="gap-1.5 border-primary/25 bg-background hover:bg-primary/10 hover:text-primary"
                  >
                    更多用途
                    <ChevronDown className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuLabel>选择目标功能和图片用途</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {groups.map((group) => {
                    const groupActions = moreActions.filter((action) => action.group === group)
                    return (
                      <DropdownMenuSub key={group}>
                        <DropdownMenuSubTrigger>
                          {groupActions[0]?.icon}
                          {group}
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="w-64">
                          {groupActions.map((action) => (
                            <DropdownMenuItem
                              key={action.id}
                              onSelect={() => void sendToTool(action.key, action.slot, {
                                multi: action.multi,
                                targetScalars: action.targetScalars,
                              })}
                              className="items-start"
                            >
                              <span className="flex min-w-0 flex-col">
                                <span>{action.description}</span>
                                <span className="text-[11px] text-muted-foreground">
                                  {action.multi ? "支持传送多张" : "使用当前或首张图片"}
                                </span>
                              </span>
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                    )
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        )
      })()}

      <TaskProgress
        jobStatus={jobStatus === "failed" && /421|queue limit|并发数已达|并发.*上限|请降低并发|rate limit|队列/i.test(String(errorMsg || "")) ? "idle" : jobStatus}
        progressText={progressText}
        errorText={
          /421|queue limit|并发数已达|并发.*上限|请降低并发|rate limit|api queue/i.test(String(errorMsg || ""))
            ? ""
            : (errorMsg ? safeUserError(errorMsg) : "")
        }
      />

      {lightboxOpen && currentUrl && (
        <ImageLightbox
          images={images}
          index={viewIndex}
          open={lightboxOpen}
          onClose={() => setLightboxOpen(false)}
          onIndexChange={setViewIndex}
          compareUrl={lightboxCompareUrl}
          compareUrls={lightboxCompareUrls || undefined}
          compareLabel={lightboxCompareLabel}
          resultLabel="生成结果"
        />
      )}
    </div>
  )
}
