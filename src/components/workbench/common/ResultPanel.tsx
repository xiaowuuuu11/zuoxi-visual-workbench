import { useEffect, useMemo, useRef, useState } from "react"
import { TaskProgress } from "@/components/workbench/common/TaskProgress"
import { ImageLightbox } from "@/components/workbench/common/ImageLightbox"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { Copy, Download, ImageOff, Loader2, Clock, Images } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { copyImageToClipboard, downloadImage, downloadImages, materializeImageFile } from "@/lib/download"
import { recordDownload } from "@/lib/downloadStats"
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
    tool, activeToolKey, slots, multiSlots, genHistory, resultBeforeUrl,
  } = p
  const panelToolKey = String(tool?.toolKey || activeToolKey || '')
  /** 已下线的单图工具（外景/换色/三视图）不再有入口，恒为 false */
  const forceSingleResult = false
  const previewTaskMismatch = previewMode === "active-run" && resultTaskId !== runningTaskId
  const visibleResultUrl = previewTaskMismatch ? null : resultUrl
  const previewIsRunning = previewMode === "active-run" && isGenerating && !previewTaskMismatch
  const [viewIndex, setViewIndex] = useState(0)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [copying, setCopying] = useState(false)
  const [downloadHint, setDownloadHint] = useState<string>("")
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

      {/* 批量并发生成视图：网格，先完成可预览下载 */}
      {hasBatchUi && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {items.map((it, i) => {
            if (it.status === "done" && it.url && !brokenUrls[it.url]) {
              const display = resolveUrl(it.url) || it.url
              return (
                <div
                  key={i}
                  className="group relative overflow-hidden rounded-xl border border-border bg-card shadow-sm transition-all"
                >
                  <img
                    src={display}
                    alt={`结果 ${i + 1}`}
                    data-result-index={i}
                    className="aspect-square w-full cursor-zoom-in object-contain p-2"
                    onError={() => markBroken(it.url)}
                    onClick={() => {
                      const idx = images.indexOf(display)
                      setViewIndex(idx >= 0 ? idx : Math.max(0, images.indexOf(it.url)))
                      setLightboxOpen(true)
                    }}
                  />
                  {/* 复制 / 下载：右上角 */}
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
