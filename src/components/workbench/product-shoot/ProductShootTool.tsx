import { useEffect, useMemo, useRef, useState } from "react"
import type { WorkbenchProps, LocalHistoryItem } from "@/pages/Workbench/useWorkbench"
import { listAssets, deleteAssets, type AssetRecord } from "@/lib/assetStore"
import {
  canFetchLoopbackImageUrl,
  isLightThumbDataUrl,
  isLoopbackHttpUrl,
  makeThumbDataUrl,
} from "@/lib/imageThumb"
import { ParamsForm } from "./ParamsForm"
import { GenerateBar } from "./GenerateBar"
import { StickyParamsPanel } from "@/components/workbench/common/StickyParamsPanel"
import { ResultPanel } from "./ResultPanel"
import { Shirt, Plus, Loader2, AlertCircle, XCircle, X, ChevronRight, Clock, Images } from "lucide-react"
import { cn } from "@/lib/utils"
import { ToolParamsHeader } from "@/components/workbench/common/ToolGuide"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"

/** 最近任务栏：优先从 IndexedDB（资产库）读，blob 封面 Comfy 离线也能显示；
 *  同时合并 genHistory 里的 running/failed 条目（这些只有内存里有）。
 *  runningTaskId：本地串行模块「真正在跑」的那一单；云端并发请传 allowMultiRunning。 */
export function RecentTasks({ p, filterToolKey, filterMatch, onDeleteTask, onViewAll, runningTaskId, runningTaskIds, allowMultiRunning, activeTaskIdOverride, onSelectTask, onNewTask }: {
  p: WorkbenchProps
  filterToolKey?: string
  /**
   * 额外筛选（同工具下再分子模式，如外景 free/fixed）。
   * 资产与内存历史都会过这一关；不传则不过滤。
   */
  filterMatch?: (item: {
    toolKey?: string
    title?: string
    prompt?: string
    scalars?: Record<string, string | boolean>
    paramsSnapshot?: { scalars?: Record<string, string | boolean> } | null
  }) => boolean
  onDeleteTask?: (id: string) => void
  onViewAll?: () => void
  /** 覆盖 p.runningTaskId；本地串行工具可显式传入 */
  runningTaskId?: string | null
  /** 云端并发：当前页面真正在跑的 id 列表；不在列表里的 running 视为刷新残留 */
  runningTaskIds?: string[] | null
  /** 云端并发（如一句话改图 RH）：允许多条 running 同时展示，不折叠成排队 */
  allowMultiRunning?: boolean
  /** 外部手动选中的任务（点侧栏只定位、不整卡回填时用） */
  activeTaskIdOverride?: string | null
  /** 传了就替代默认的 handleRestoreHistory：换衣/换脸点侧栏只滚动定位 */
  onSelectTask?: (id: string) => void
  onNewTask?: () => void
}) {
  const { genHistory, handleNewTask, handleRestoreHistory, activeTaskId } = p
  // 真实在跑 id：
  // - 传了 runningTaskIds（含空数组）→ 只认列表，绝不回落到其它工具的 p.runningTaskId
  //   （一句话改图 API 并发 vs 外景本地串行必须隔离；空列表=本工具当前无在跑）
  // - 只传 runningTaskId → 用该值
  // - 都没传 → 才用工作台当前模块的 p.runningTaskId
  const liveRunningSet = new Set<string>(
    (runningTaskIds != null
      ? runningTaskIds
      : runningTaskId !== undefined
        ? (runningTaskId ? [runningTaskId] : [])
        : p.runningTaskId
          ? [p.runningTaskId]
          : []
    ).filter(Boolean) as string[],
  )
  const liveRunningId =
    runningTaskIds != null
      ? (runningTaskIds.find(Boolean) || null)
      : runningTaskId !== undefined
        ? runningTaskId || null
        : p.runningTaskId || null
  const multiRunning = Boolean(allowMultiRunning)
  const matchItem = (item: {
    toolKey?: string
    title?: string
    prompt?: string
    scalars?: Record<string, string | boolean>
    paramsSnapshot?: { scalars?: Record<string, string | boolean> } | null
  }) => {
    if (filterToolKey && item.toolKey && item.toolKey !== filterToolKey) return false
    if (filterMatch && !filterMatch(item)) return false
    return true
  }
  const [assets, setAssets] = useState<AssetRecord[]>([])
  const [pendingDelete, setPendingDelete] = useState<LocalHistoryItem | null>(null)
  const [, setRefreshTick] = useState(0)
  /** jobId → 侧栏轻量 JPEG dataURL，避免 2K 原图塞进 80px 方格 */
  const [thumbByJob, setThumbByJob] = useState<Record<string, string>>({})
  const thumbInflightRef = useRef<Set<string>>(new Set())

  const refresh = async () => {
    // 最近任务只认 AI 成片（kind=generated）。上传参数 / 任务输入图绝不能进这里。
    const list = (await listAssets())
      .filter((a) => a.kind === "generated")
      // 双保险：带 job-input / 参考图表签的一律排除
      .filter((a) => {
        const tags = a.tags || []
        if (tags.includes("job-input") || tags.some((t) => String(t).startsWith("input-field:"))) return false
        // 没有 blob 的空记录也不展示
        if (!a.blob || (a.blob as Blob).size < 32) return false
        return true
      })
      .filter((a) => matchItem(a))
      .sort((a, b) => b.createdAt - a.createdAt)
    setAssets(list)
  }
  useEffect(() => {
    refresh()
    // 轮询：生成完成 saveGeneratedImage 后刷新列表（略放慢，减轻 IDB 压力）
    const t = window.setInterval(refresh, 4000)
    const onHist = () => { void refresh() }
    window.addEventListener("gen-history-updated", onHist)
    return () => {
      window.clearInterval(t)
      window.removeEventListener("gen-history-updated", onHist)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterToolKey, filterMatch])

  // 记录「该任务缩略图对应的成片签名」：成片更新后必须重做缩略，不能卡在排队时的参考图
  const thumbSourceSigRef = useRef<Record<string, string>>({})

  // 为缺少轻量封面的任务异步生成缩略图（优先 IDB blob / 成片，再 http）
  useEffect(() => {
    let cancelled = false
    const run = async () => {
      const byJob = new Map<string, AssetRecord>()
      for (const a of assets) {
        const jid = a.jobId || a.id
        if (!byJob.has(jid)) byJob.set(jid, a)
      }
      const hist = (genHistory || []).filter((h) => matchItem(h))
      const candidates: Array<{ id: string; source: Blob | string; sig: string; force?: boolean }> = []
      const seen = new Set<string>()

      const resultSigOf = (h: LocalHistoryItem | undefined): string => {
        if (!h) return ""
        const imgs = (h.images || []).filter((u) => typeof u === "string" && u.length > 8)
        // 签名只跟成片内容走，不要拼 status（否则 running→succeeded 会无意义重做）
        if (imgs.length) return `img:${imgs[0]}|n:${imgs.length}`
        if (h.hasResult || h.status === "succeeded") {
          const c = String(h.coverUrl || "")
          if (c && !c.startsWith("data:")) return `cover:${c}`
        }
        return ""
      }

      for (const [jid, a] of byJob) {
        if (seen.has(jid)) continue
        const h = hist.find((x) => x.id === jid)
        const sig = resultSigOf(h) || (a.blob ? `blob:${a.blob.size}` : a.url ? `url:${a.url}` : "")
        const prevSig = thumbSourceSigRef.current[jid] || ""
        const hasLight = isLightThumbDataUrl(h?.coverDataUrl) || Boolean(thumbByJob[jid])
        // 已有缩略且来源签名未变 → 跳过；成片更新后签名变了必须重做
        if (hasLight && prevSig && sig && prevSig === sig) continue
        if (hasLight && !sig) continue
        if (thumbInflightRef.current.has(jid)) continue
        if (a.blob && a.blob.size >= 32) {
          seen.add(jid)
          candidates.push({ id: jid, source: a.blob, sig: sig || `blob:${a.blob.size}`, force: Boolean(sig && prevSig && sig !== prevSig) })
        } else if (
          a.url &&
          /^https?:\/\//i.test(a.url) &&
          !(isLoopbackHttpUrl(a.url) && !canFetchLoopbackImageUrl(a.url))
        ) {
          seen.add(jid)
          candidates.push({ id: jid, source: a.url, sig: sig || `url:${a.url}`, force: Boolean(sig && prevSig && sig !== prevSig) })
        }
      }
      for (const h of hist) {
        if (seen.has(h.id)) continue
        const sig = resultSigOf(h)
        const prevSig = thumbSourceSigRef.current[h.id] || ""
        const hasLight = isLightThumbDataUrl(h.coverDataUrl) || Boolean(thumbByJob[h.id])
        // 生成中/排队且无成片：不做任何缩略（侧栏只显示文字）
        if (!sig && (h.status === 'running' || h.status === 'queued')) continue
        // 无成片时：仅在没有轻量封面时用参考 coverUrl 做临时缩略
        // 有成片时：签名变化 / 还没有对应成片缩略 → 必须用成片重做
        if (!sig) {
          if (hasLight) continue
        } else if (hasLight && prevSig === sig) {
          continue
        }
        if (thumbInflightRef.current.has(h.id)) continue
        const pickUrl = (u: unknown): string => {
          if (typeof u !== "string" || !u) return ""
          if (u.startsWith("blob:")) return u
          if (!/^https?:\/\//i.test(u)) return ""
          if (isLoopbackHttpUrl(u) && !canFetchLoopbackImageUrl(u)) return ""
          return u
        }
        const src =
          (h.images || []).map(pickUrl).find(Boolean) ||
          (sig ? pickUrl(h.coverUrl) : "") ||
          (!sig ? pickUrl(h.coverUrl) : "") ||
          (h.images || []).find((u) => typeof u === "string" && u.startsWith("blob:")) ||
          ""
        if (!src) continue
        seen.add(h.id)
        candidates.push({
          id: h.id,
          source: src,
          sig: sig || `src:${src}`,
          force: Boolean(sig && prevSig && sig !== prevSig),
        })
      }

      // 侧栏可见优先：最多并行 3、一次最多 12
      const batch = candidates.slice(0, 12)
      const queue = [...batch]
      const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
        while (queue.length && !cancelled) {
          const item = queue.shift()
          if (!item) break
          thumbInflightRef.current.add(item.id)
          try {
            const thumb = await makeThumbDataUrl(item.source, 192)
            if (!cancelled && thumb) {
              thumbSourceSigRef.current[item.id] = item.sig
              setThumbByJob((prev) => (prev[item.id] === thumb ? prev : { ...prev, [item.id]: thumb }))
              // 回写历史，刷新后 localStorage 也能秒开
              try {
                p.patchGenHistory?.(item.id, { coverDataUrl: thumb })
              } catch { /* ignore */ }
            }
          } catch { /* ignore */ }
          finally {
            thumbInflightRef.current.delete(item.id)
          }
        }
      })
      await Promise.all(workers)
    }
    void run()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assets, genHistory, filterToolKey, filterMatch])

  // 从 IndexedDB 资产构造的历史条目（轻量封面 + 远程成片链）
  const assetItems: LocalHistoryItem[] = useMemo(() => {
    const grouped = new Map<string, AssetRecord[]>()
    for (const a of assets) {
      const key = a.jobId || a.id
      const list = grouped.get(key) || []
      list.push(a)
      grouped.set(key, list)
    }
    return Array.from(grouped.entries()).map(([jobId, list]) => {
      const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt)
      const first = sorted[0]
      const latest = sorted[sorted.length - 1]
      // 任务时间：优先用 jobId 里的时间戳（提交瞬间），避免用「成片落库时间」把新任务插到中间
      const jobTsFromId = (() => {
        const m = String(jobId || "").match(/(?:^|[-_])(\d{12,})/)
        const n = m ? Number(m[1]) : 0
        return Number.isFinite(n) && n > 1e11 ? n : 0
      })()
      // 侧栏不在这里批量 createObjectURL 整图——解码 2K 会卡死列表。
      // 成片链仅在点开任务 / 异步 thumb 时按需 materialize。
      const snap = latest.paramsSnapshot || first.paramsSnapshot
      const multiFn = snap?.multiUploadedFilenames || {}
      const multiImgs = snap?.multiUploadedImages || {}
      const batchKey =
        latest.toolKey === "face-swap" ? "poseBgImages"
        : latest.toolKey === "face-upscale" ? "images"
        : latest.toolKey === "outfit-change" ? "personImages"
        : latest.toolKey === "pose-transfer" || latest.toolKey === "product-shoot" ? "poseImages"
        : ""
      const fromMulti = batchKey
        ? Math.max(
            (multiFn as Record<string, string[]>)[batchKey]?.length || 0,
            (multiImgs as Record<string, unknown[]>)[batchKey]?.length || 0,
          )
        : 0
      const fromTitle = Number(String(latest.name || "").match(/·\s*(\d+)\s*张/)?.[1] || 0) || 0
      const fromScalar =
        Number.parseInt(String(latest.scalars?.imageCount || snap?.scalars?.imageCount || "0"), 10) || 0
      // 单次工具默认 1；只有明确批量线索才允许多张
      const singleTools = new Set(["face-swap", "outfit-change", "face-upscale", "product-shoot", "pose-transfer"])
      const expectN = Math.max(
        1,
        Math.min(
          30,
          fromMulti || fromTitle || fromScalar || (singleTools.has(String(latest.toolKey || "")) ? 1 : sorted.length),
        ),
      )
      // 同 job 多次 saveGenerated 时只取最早的 expectN 张（真成片通常先落；中间图后补的不要）
      const capped = sorted.slice(0, expectN)
      // images 用稳定远程 url（若有），否则空；侧栏靠 coverDataUrl/thumbByJob
      const imgs = capped
        .map((a) => (a.url && /^https?:\/\//i.test(a.url) ? a.url : ""))
        .filter(Boolean)
      // 列表排序用「任务创建时间」：jobId 时间戳 > 最早成片时间（更接近提交）> 最晚成片
      const createdAt = jobTsFromId || first.createdAt || latest.createdAt
      const light = isLightThumbDataUrl(thumbByJob[jobId]) ? thumbByJob[jobId] : null
      return {
        id: jobId,
        toolKey: latest.toolKey,
        images: imgs.length ? imgs : [],
        createdAt,
        prompt: latest.prompt,
        scalars: latest.scalars || {},
        favorite: latest.favorite,
        rating: latest.rating,
        paramsSnapshot: latest.paramsSnapshot || first.paramsSnapshot,
        status: 'succeeded' as const,
        title: latest.name,
        coverUrl: imgs[0] || null,
        coverDataUrl: light || null,
        hasResult: true,
        resultCount: Math.max(1, imgs.length || capped.length || expectN),
      }
    })
  }, [assets, thumbByJob])

  // genHistory：只有「点过立即生成」产生的任务才进最近任务。
  // 仅上传参数/换模特得到的 coverUrl 不算任务，绝不能刷出一条新记录。
  const liveItems: LocalHistoryItem[] = genHistory
    .filter((h) => matchItem(h))
    .filter((h) => {
      const st = h.status
      // 进行中 / 排队 / 失败 / 取消：必须展示（这是「任务消失」最高发误杀点）
      if (st === "queued" || st === "running" || st === "failed" || st === "cancelled") return true
      // 有云端/本机任务号：后台可能已跑完，绝不能藏
      if (String((h as any).aigcJobId || "").trim()) return true
      if (Array.isArray((h as any).aigcJobIds) && (h as any).aigcJobIds.some((x: any) => String(x || "").trim())) return true
      if (String((h as any).comfyPromptId || "").trim()) return true
      // 成功：优先认 hasResult/resultCount；没有图也先留着（点开再续查/从 IDB 取）
      if (st === "succeeded") {
        if (h.hasResult || (Number(h.resultCount) || 0) > 0) return true
        const resultN = Math.max(
          (h.imageDataUrls || []).filter((u) => typeof u === "string" && u.length > 8).length,
          (h.images || []).filter((u) => typeof u === "string" && u.length > 8).length,
        )
        if (resultN > 0) return true
        if (h.coverDataUrl && String(h.coverDataUrl).length > 32) return true
        if (h.coverUrl && String(h.coverUrl).length > 8) return true
        // 有标题/提示词/id 的成功态也展示，禁止「跑成功了侧栏空了」
        if (h.title || h.prompt || h.id) return true
        return true
      }
      // 无 status：历史脏数据，一律不展示（避免「上传就出现任务」）
      return false
    })
    .map((h) => {
      // 成片只认 imageDataUrls / images；cover 仅作进行中缩略，绝不能写进 images
      // 小 dataURL（≤140KB）是侧栏缩略，不能当 2K 成片
      const isTinyData = (u: string) =>
        typeof u === "string" && u.startsWith("data:") && u.length > 0 && u.length <= 140_000
      const httpImgs = (h.images || []).filter((u) => typeof u === "string" && /^https?:\/\//i.test(u))
      const bigData = (h.imageDataUrls || []).filter((u) => typeof u === "string" && u.startsWith("data:") && !isTinyData(u))
      const blobImgs = (h.images || []).filter((u) => typeof u === "string" && u.startsWith("blob:"))
      // 优先 http 成片 > 大 data > blob；绝不收录 tiny coverData
      const preferred =
        httpImgs.length ? httpImgs
        : bigData.length ? bigData
        : blobImgs
      const httpCover =
        preferred.find((u) => /^https?:\/\//i.test(u)) ||
        null
      const blobCover =
        preferred.find((u) => u.startsWith("blob:")) ||
        null
      const bigDataCover = preferred.find((u) => u.startsWith("data:") && !isTinyData(u)) || null
      const hasRealResult =
        preferred.length > 0 ||
        Boolean(h.hasResult) ||
        (Number(h.resultCount) || 0) > 0 ||
        h.status === "succeeded"
      const isInFlight = h.status === "running" || h.status === "queued"
      // 侧栏展示封面（80px 方格）：
      // 有成片：只认成片缩略 / 成片链，绝不沿用排队时参考图缩略
      // 进行中无成片：参考图预览
      const lightThumb =
        (isLightThumbDataUrl(h.coverDataUrl) ? String(h.coverDataUrl) : null) ||
        (isLightThumbDataUrl(thumbByJob[h.id]) ? thumbByJob[h.id] : null) ||
        null
      const resultCover = httpCover || blobCover || bigDataCover || null
      const inputCover =
        (h.coverUrl && (String(h.coverUrl).startsWith("blob:") || /^https?:\/\//i.test(String(h.coverUrl)))
          ? String(h.coverUrl)
          : null) || null
      // 有成片时：
      // - coverDataUrl 在成功落盘时会清掉旧参考缩略，再由成片重写 → 可直接信
      // - thumbByJob 可能仍是排队时参考图，只有来源签名匹配才信
      const resultSig = preferred[0]
        ? `img:${preferred[0]}|n:${preferred.length}`
        : (resultCover ? `cover:${resultCover}` : "")
      const thumbSig = thumbSourceSigRef.current[h.id] || ""
      const coverDataThumb = isLightThumbDataUrl(h.coverDataUrl) ? String(h.coverDataUrl) : null
      const jobThumb =
        isLightThumbDataUrl(thumbByJob[h.id]) && resultSig && thumbSig === resultSig
          ? thumbByJob[h.id]
          : null
      const resultLight = hasRealResult ? (coverDataThumb || jobThumb || null) : lightThumb
      // 进行中/排队：侧栏不挂任何参考缩略，只显示「生成中/排队中」文字
      return {
        ...h,
        // 进行中无成片时 images 必须为空，避免点开后被当成「已有结果」
        images: preferred,
        // coverUrl：有成片用成片；进行中不写参考图（避免外景侧栏串成棚拍丁真）
        coverUrl: hasRealResult ? (resultCover || null) : (isInFlight ? null : (inputCover || null)),
        coverDataUrl: hasRealResult
          ? (resultLight || null)
          : (isInFlight ? null : (lightThumb || null)),
        // 侧栏专用：有成片才出缩略；进行中强制空
        _sidebarThumb: hasRealResult
          ? (resultLight || null)
          : (isInFlight ? null : (lightThumb || inputCover || null)),
        _sidebarFull: hasRealResult ? resultCover : null,
      } as LocalHistoryItem & { _sidebarThumb?: string | null; _sidebarFull?: string | null }
    })

  // 合并去重：
  // - 成片封面优先 IndexedDB（assetItems）
  // - 参数快照优先「带上传图 blob / 更完整」的那份（内存 live 往往更新）
  const liveById = new Map(liveItems.map((h) => [h.id, h]))
  const mergedAssets = assetItems.map((a) => {
    const live = liveById.get(a.id)
    if (!live) return a
    const liveHasBlobs = !!(
      Object.keys(live.paramsSnapshot?.uploadedImages || {}).length ||
      Object.keys(live.paramsSnapshot?.multiUploadedImages || {}).length
    )
    const assetHasBlobs = !!(
      Object.keys(a.paramsSnapshot?.uploadedImages || {}).length ||
      Object.keys(a.paramsSnapshot?.multiUploadedImages || {}).length
    )
    const preferLiveSnap = liveHasBlobs && !assetHasBlobs
    // 状态合并：内存里明确 running/queued 时保持进行中（批量会边出边写图，不能一有图就变完成）
    const pickStatus = (): LocalHistoryItem["status"] => {
      const ls = live.status
      const as = a.status
      if (ls === "running" || ls === "queued") return ls
      if (ls === "failed" || ls === "cancelled" || ls === "succeeded") return ls
      if (as === "running" || as === "queued" || as === "failed" || as === "cancelled" || as === "succeeded") return as
      return ls || as
    }
    // 期望张数：标题「· N 张」/ 输入 multi 线索；没有则 1（避免 1 张任务被撑成 3）
    const expectFromTitle = Number(String(live.title || a.title || "").match(/·\s*(\d+)\s*张/)?.[1] || 0) || 0
    const expectN = Math.max(1, expectFromTitle || 1)
    // 进行中：live 更新；完成后优先「张数更接近期望」的那份，其次 dataURL，再次 asset blob
    const pickImages = (): string[] => {
      const liveImgs = (live.imageDataUrls?.length ? live.imageDataUrls : live.images) || []
      const assetImgs = a.images || []
      if (live.status === "running" || live.status === "queued") {
        return liveImgs.length ? liveImgs.slice(0, expectN) : assetImgs.slice(0, expectN)
      }
      const scoreList = (arr: string[]) => {
        if (!arr.length) return -1
        const over = Math.max(0, arr.length - expectN)
        const dataN = arr.filter((u) => String(u || "").startsWith("data:")).length
        // 越接近期望越好；超额重罚；data 加分
        return 1000 - over * 200 - Math.abs(arr.length - expectN) * 10 + dataN * 5
      }
      const best = scoreList(liveImgs) >= scoreList(assetImgs) ? liveImgs : assetImgs
      return best.slice(0, expectN)
    }
    const chosenImgs = pickImages()
    const liveData = (live.imageDataUrls || [])
      .filter((u) => String(u || "").startsWith("data:") && String(u).length > 140_000)
      .slice(0, expectN)
    // 排序时间：内存 live 的提交时间优先，绝不用落库时间把新任务挤到中间
    // 排序只认点击生成时间（live.createdAt）；资产落库时间不能把任务顶上去
    const createdAt = Number(live.createdAt) || Number(a.createdAt) || live.createdAt || a.createdAt
    return {
      ...a,
      images: chosenImgs,
      createdAt,
      // 结果图仍用 asset（稳定 blob URL）；参数用更完整的
      paramsSnapshot: preferLiveSnap
        ? live.paramsSnapshot
        : (a.paramsSnapshot || live.paramsSnapshot),
      scalars: { ...(a.scalars || {}), ...(live.scalars || {}) },
      prompt: live.prompt || a.prompt,
      title: live.title || a.title,
      status: pickStatus(),
      statusMessage: live.statusMessage || a.statusMessage,
      // 未读完成标记只在内存 genHistory 里，合并时必须保留
      unread: Boolean(live.unread),
      imageDataUrls: liveData.length ? liveData : undefined,
      coverDataUrl: liveData[0] || live.coverDataUrl || a.coverDataUrl,
      coverUrl: chosenImgs[0] || live.coverUrl || a.coverUrl,
      // 刷新后 images 可能被清，hasResult/resultCount 必须从任一侧保留
      hasResult: Boolean(live.hasResult || a.hasResult || chosenImgs.length > 0),
      resultCount: Math.max(
        Number(live.resultCount) || 0,
        Number(a.resultCount) || 0,
        chosenImgs.length,
        expectN > 1 && chosenImgs.length ? chosenImgs.length : 0,
        (live.hasResult || a.hasResult) ? 1 : 0,
      ) || undefined,
    }
  })
  const seen = new Set(mergedAssets.map((x) => x.id))
  // 再按 id 硬去重：同 id 只留一条（优先 live 状态 + 有封面）
  const mergedRaw = [
    ...mergedAssets,
    ...liveItems.filter((h) => !seen.has(h.id)),
  ]
  const byId = new Map<string, LocalHistoryItem>()
  for (const it of mergedRaw) {
    const prev = byId.get(it.id)
    if (!prev) {
      byId.set(it.id, it)
      continue
    }
    const expectN =
      Number(String(it.title || prev.title || "").match(/·\s*(\d+)\s*张/)?.[1] || 0) || 1
    const score = (x: LocalHistoryItem) => {
      const d = (x.imageDataUrls || []).filter((u) => typeof u === "string" && u.startsWith("data:")).length
      const i = new Set((x.images || []).filter(Boolean)).size
      const over = Math.max(0, i - expectN)
      // dataURL 加分；超额张数重罚（中间图/输入回显污染）
      return d * 100 + Math.min(i, expectN) * 10 - over * 50
    }
    const prefer =
      (it.status === "running" || it.status === "queued") && prev.status !== "running" && prev.status !== "queued"
        ? it
        : (prev.status === "running" || prev.status === "queued") && it.status !== "running" && it.status !== "queued"
          ? prev
          : score(it) > score(prev)
            ? it
            : score(prev) > score(it)
              ? prev
              : {
                  ...prev,
                  ...it,
                  status: it.status || prev.status,
                  // 张数取更稳且不超过期望的一份
                  imageDataUrls: (() => {
                    const a = (it.imageDataUrls || []).filter((u) => String(u || "").startsWith("data:"))
                    const b = (prev.imageDataUrls || []).filter((u) => String(u || "").startsWith("data:"))
                    const pick = a.length && a.length <= expectN ? a : b.length && b.length <= expectN ? b : (a.length <= b.length ? a : b)
                    return pick.slice(0, expectN)
                  })(),
                  images: (() => {
                    const a = it.images || []
                    const b = prev.images || []
                    // 有 data 用 data；否则取更接近 expect 且更短的一份
                    const ad = (it.imageDataUrls || []).filter((u) => String(u || "").startsWith("data:"))
                    const bd = (prev.imageDataUrls || []).filter((u) => String(u || "").startsWith("data:"))
                    if (ad.length) return ad.slice(0, expectN)
                    if (bd.length) return bd.slice(0, expectN)
                    const pick = Math.abs(a.length - expectN) <= Math.abs(b.length - expectN) ? a : b
                    return (pick.length ? pick : b).slice(0, expectN)
                  })(),
                }
    // 最终硬截断；createdAt 取两边更早的「任务时间」（提交优先，避免落库时间乱序）
    const finalImgs = (prefer.images || []).slice(0, expectN)
    const finalData = (prefer.imageDataUrls || []).filter((u) => String(u || "").startsWith("data:")).slice(0, expectN)
    const tsA = Number(it.createdAt) || 0
    const tsB = Number(prev.createdAt) || 0
    const createdAt =
      tsA > 0 && tsB > 0 ? Math.min(tsA, tsB) : (tsA || tsB || prefer.createdAt)
    byId.set(it.id, {
      ...prefer,
      createdAt,
      images: finalImgs,
      imageDataUrls: finalData.length ? finalData : prefer.imageDataUrls,
      coverUrl: finalImgs[0] || prefer.coverUrl || null,
      // 任一来源带未读都保留
      unread: Boolean((it as LocalHistoryItem).unread || (prev as LocalHistoryItem).unread || prefer.unread),
    })
  }

  // —— 状态归一 ——
  // 本地串行：最多 1 个 running（liveRunningId）；其它自称 running 的收成排队/完成
  // 云端并发（allowMultiRunning）：保留所有 status=running，不折叠
  // 关键：带云端/本机任务号的 running 在刷新后仍可续接，绝不能直接收成「已中断」
  const canResumeRemote = (it: LocalHistoryItem) => {
    const cloudIds = [
      String((it as any).aigcJobId || "").trim(),
      ...((Array.isArray((it as any).aigcJobIds) ? (it as any).aigcJobIds : []).map((x: any) => String(x || "").trim())),
    ].filter(Boolean)
    const comfyPid = String((it as any).comfyPromptId || "").trim()
    return cloudIds.length > 0 || !!comfyPid
  }
  const resumeMsg = (it: LocalHistoryItem) => {
    const cloudIds = [
      String((it as any).aigcJobId || "").trim(),
      ...((Array.isArray((it as any).aigcJobIds) ? (it as any).aigcJobIds : []).map((x: any) => String(x || "").trim())),
    ].filter(Boolean)
    if (cloudIds.length) {
      return it.statusMessage && /接回|恢复|云端|生成中|处理中/.test(String(it.statusMessage))
        ? it.statusMessage
        : "正在恢复生成进度…"
    }
    return it.statusMessage && /接回|恢复|本机|生成中|处理中/.test(String(it.statusMessage))
      ? it.statusMessage
      : "正在恢复生成进度…"
  }
  const normalized = Array.from(byId.values()).map((it) => {
    // 真成片：只看 images / imageDataUrls。cover 是参数缩略，不算完成。
    const hasRealResult = Boolean(
      (it.images || []).some((u) => typeof u === "string" && u.length > 8) ||
        (it.imageDataUrls || []).some((u) => typeof u === "string" && u.length > 8) ||
        it.hasResult ||
        (Number(it.resultCount) || 0) > 0,
    )
    const ageMs = Date.now() - (Number(it.createdAt) || 0)
    // 刚提交 / 仍在前端队列里的单：绝不能收成「已中断」（上一单结束、下一单还没拿到远端号时很常见）
    const looksQueuedMsg = /排队/.test(String(it.statusMessage || ""))
    const isFreshPending = ageMs >= 0 && ageMs < 2 * 60 * 60 * 1000 // 2 小时内仍可能是排队/刚开跑/待续查
    const keepAsQueue = () => ({
      ...it,
      status: "queued" as const,
      statusMessage: looksQueuedMsg ? it.statusMessage : (it.statusMessage || "排队中"),
    })

    if (multiRunning) {
      // 并发：内存 runner 在跑 → running；有远端任务号可续接 → 仍 running；有成片 → 成功
      // 否则优先保留排队，不要误杀「还没 taskId 的排队单」
      if (it.status === "running" || it.status === "queued") {
        const isLive = liveRunningSet.has(it.id)
        if (isLive) {
          return {
            ...it,
            status: "running" as const,
            statusMessage: it.statusMessage && !/排队/.test(it.statusMessage) ? it.statusMessage : undefined,
          }
        }
        if (hasRealResult) {
          return { ...it, status: "succeeded" as const, statusMessage: undefined }
        }
        if (canResumeRemote(it)) {
          return {
            ...it,
            status: "running" as const,
            statusMessage: resumeMsg(it),
          }
        }
        // 没有 live id 也不要杀：可能是并发列表短暂不同步 / 刚提交还没进 runningTaskIds
        // 一律保留为排队或 running，绝不「生成中一下就没了」
        if (it.status === "queued" || looksQueuedMsg) {
          return keepAsQueue()
        }
        if (isFreshPending) {
          return {
            ...it,
            status: "running" as const,
            statusMessage: it.statusMessage && !/排队/.test(String(it.statusMessage)) ? it.statusMessage : "生成中…",
          }
        }
        // 很久以前的幽灵 running 才标中断
        return {
          ...it,
          status: "cancelled" as const,
          statusMessage: it.statusMessage || "已中断",
        }
      }
      return it
    }
    if (liveRunningId && it.id === liveRunningId) {
      return {
        ...it,
        status: "running" as const,
        statusMessage: it.statusMessage && !/排队/.test(it.statusMessage) ? it.statusMessage : undefined,
      }
    }
    if (it.status === "queued") {
      return it
    }
    if (it.status === "running") {
      // 有真实 running，但本条不是它（本地串行）
      if (liveRunningId) {
        if (hasRealResult) {
          return { ...it, status: "succeeded" as const, statusMessage: undefined }
        }
        // 本条也有可续接远端号：保留 running，交给挂载续接，不要挤成排队
        if (canResumeRemote(it)) {
          return {
            ...it,
            status: "running" as const,
            statusMessage: resumeMsg(it),
          }
        }
        return keepAsQueue()
      }
      // 没有真实 running：可续接 → 保持 running；有真成片 → 完成
      // 排队中/新鲜任务 → 继续显示排队（等自动开跑），绝不能「已中断」
      if (canResumeRemote(it) && !hasRealResult) {
        return {
          ...it,
          status: "running" as const,
          statusMessage: resumeMsg(it),
        }
      }
      if (hasRealResult) {
        return { ...it, status: "succeeded" as const, statusMessage: undefined }
      }
      if (looksQueuedMsg || isFreshPending) {
        return keepAsQueue()
      }
      return {
        ...it,
        status: "cancelled" as const,
        statusMessage: "已中断",
      }
    }
    return it
  })

  // 排队位次按创建At 从旧到新编号（越早上车越靠前）
  const queuedOrdered = normalized
    .filter((x) => x.status === "queued")
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
  const queuePos = new Map(queuedOrdered.map((q, i) => [q.id, i + 1]))
  const items = normalized
    .map((it) => {
      if (it.status !== "queued") return it
      const pos = queuePos.get(it.id)
      return {
        ...it,
        statusMessage: pos ? `排队中（第 ${pos} 位）` : (it.statusMessage || "排队中"),
      }
    })
    .sort((a, b) => b.createdAt - a.createdAt)

  const confirmDelete = () => {
    if (!pendingDelete) return
    const targetId = pendingDelete.id
    const assetIds = assets.filter((a) => (a.jobId || a.id) === targetId).map((a) => a.id)
    if (assetIds.length > 0) {
      void deleteAssets(assetIds).then(() => {
        setRefreshTick((t) => t + 1)
        refresh()
      })
    }
    onDeleteTask?.(targetId)
    setPendingDelete(null)
  }

  return (
    <aside className="flex h-[calc(100vh-120px)] flex-col gap-2.5">
      <div className="flex items-center justify-between px-0.5">
        <h3 className="text-sm font-semibold text-foreground">最近任务</h3>
      </div>

      {/* 继续创建 */}
      <button
        type="button"
        onClick={() => {
          onNewTask?.()
          handleNewTask()
        }}
        className="group flex aspect-square w-full shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border/70 text-muted-foreground transition-all hover:border-primary hover:bg-primary/5 hover:text-primary"
      >
        <Plus className="h-4 w-4" strokeWidth={1.8} />
        <span className="text-xs font-medium">继续创建</span>
      </button>

      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-0.5">
        {items.length === 0 && (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/60 py-10 text-center">
            <Shirt className="h-6 w-6 text-muted-foreground/50" />
            <p className="text-xs text-muted-foreground">还没有生成记录</p>
          </div>
        )}
        {items.map((item: LocalHistoryItem) => {
          const active = item.id === (activeTaskIdOverride ?? activeTaskId)
          const queued = item.status === 'queued'
          const running = item.status === 'running'
          const failed = item.status === 'failed'
          const cancelled = item.status === 'cancelled'
          // 侧栏缩略图：优先轻量 data/thumb，禁止一上来就解码 2K 原图
          const side = item as LocalHistoryItem & { _sidebarThumb?: string | null; _sidebarFull?: string | null }
          const usableImgUrl = (u: unknown): string => {
            if (typeof u !== "string" || !u) return ""
            if (u.startsWith("blob:") || u.startsWith("data:")) return u
            if (!/^https?:\/\//i.test(u)) return ""
            // 远端预览页不展示本机 Comfy 死链（img 也会 Failed to fetch）
            if (isLoopbackHttpUrl(u) && !canFetchLoopbackImageUrl(u)) return ""
            return u
          }
          const resultImg =
            usableImgUrl(side._sidebarFull) ||
            (item.images || []).map(usableImgUrl).find(Boolean) ||
            (item.imageDataUrls || []).find((u) => typeof u === "string" && u.startsWith("data:") && u.length > 140_000) ||
            ""
          const hasResultImg = Boolean(
            resultImg ||
              item.hasResult ||
              (Number(item.resultCount) || 0) > 0 ||
              item.status === "succeeded" ||
              (item.images || []).some((u) => typeof u === "string" && u.length > 8),
          )
          // merge 阶段已算好的成片缩略（签名匹配）才可信；否则有成片时先显示成片链，避免卡在参考图 thumbByJob
          const trustedLight =
            (isLightThumbDataUrl(side._sidebarThumb) ? side._sidebarThumb : null) ||
            (isLightThumbDataUrl(item.coverDataUrl) ? String(item.coverDataUrl) : null) ||
            ""
          const fallbackLight =
            !hasResultImg && isLightThumbDataUrl(thumbByJob[item.id]) ? thumbByJob[item.id] : ""
          const light = trustedLight || fallbackLight || ""
          // 有成片：轻量成片缩略 > 成片链
          // 生成中/排队：不显示任何缩略（避免误用参数参考图，如棚拍丁真图串到外景）
          // 其它无成片终态：可回退封面
          const cover = (running || queued)
            ? ""
            : hasResultImg
              ? (light || resultImg || usableImgUrl(item.coverUrl) || "")
              : (
                  light ||
                  usableImgUrl(item.coverUrl) ||
                  (typeof item.imageDataUrls?.[0] === "string" && item.imageDataUrls[0].startsWith("data:")
                    ? item.imageDataUrls[0]
                    : "") ||
                  (item.images || []).map(usableImgUrl).find(Boolean) ||
                  ""
                )
          // 角标 = 成片张数。优先真实 images；绝不能把 params 里的输入参考图算进来。
          const multiCount = (() => {
            const imgs = (item.images || []).filter((u) => typeof u === "string" && u.length > 0)
            if (imgs.length > 0) return new Set(imgs).size
            const datas = (item.imageDataUrls || []).filter(
              (u) => typeof u === "string" && u.startsWith("data:") && u.length > 140_000,
            )
            if (datas.length > 0) return datas.length
            return 0
          })()
          return (
            <div
              key={item.id}
              className="group relative"
              title={item.statusMessage || item.title || ''}
            >
              {active && (
                <span className="absolute -left-2.5 top-1 bottom-1 w-1 rounded-r bg-primary" />
              )}
              <button
                type="button"
                onClick={() => {
                  if (onSelectTask) {
                    onSelectTask(item.id)
                    return
                  }
                  // 优先用 genHistory 里同 id 的原始条目，避免侧栏 merge 把别人的成片粘过来
                  const live = (genHistory || []).find((h) => h.id === item.id)
                  const payload = live
                    ? {
                        ...item,
                        ...live,
                        id: item.id,
                        toolKey: live.toolKey || item.toolKey,
                        // 成片以 live 为准（提交时写入）；没有再用侧栏 merge 的 images
                        images:
                          (live.images && live.images.length ? live.images : item.images) || [],
                        imageDataUrls:
                          (live.imageDataUrls && live.imageDataUrls.length
                            ? live.imageDataUrls
                            : item.imageDataUrls) || undefined,
                        coverUrl: live.coverUrl || item.coverUrl,
                        // 结果回填不用参考缩略
                        coverDataUrl: live.coverDataUrl,
                        paramsSnapshot: live.paramsSnapshot || item.paramsSnapshot,
                        scalars: { ...(item.scalars || {}), ...(live.scalars || {}) },
                        prompt: live.prompt || item.prompt,
                        status: live.status || item.status,
                        statusMessage: live.statusMessage || item.statusMessage,
                        createdAt: live.createdAt || item.createdAt,
                      }
                    : item
                  handleRestoreHistory(payload)
                }}
                className={cn(
                  "relative block w-full overflow-hidden rounded-xl border-2 bg-muted transition-all",
                  active
                    ? "border-primary shadow-[0_0_0_3px_hsl(var(--primary)/0.15)]"
                    : failed
                      ? "border-destructive/40 hover:border-destructive"
                      : cancelled
                        ? "border-border/50 opacity-60 hover:opacity-100"
                        : queued
                          ? "border-primary/30 hover:border-primary/50"
                          : "border-border hover:border-primary/60",
                )}
              >
                {item.unread && item.status === 'succeeded' && (
                  <span
                    className="absolute right-2 top-2 z-10 h-3 w-3 rounded-full bg-emerald-500 shadow-[0_0_0_3px_hsl(var(--card)/0.9),0_2px_8px_rgb(16_185_129/0.6)]"
                    title="新完成任务"
                    aria-label="新完成任务"
                  />
                )}
                <div className="relative aspect-square w-full">
                  {cover ? (
                    <img
                      src={cover}
                      alt=""
                      width={160}
                      height={160}
                      className="h-full w-full object-cover"
                      loading="lazy"
                      decoding="async"
                      fetchPriority="low"
                      onError={(ev) => {
                        const el = ev.currentTarget
                        // 1) 已有轻量 thumb 缓存
                        const cached = thumbByJob[item.id]
                        if (cached && el.getAttribute("src") !== cached) {
                          el.src = cached
                          return
                        }
                        // 2) 轻量 coverData
                        if (isLightThumbDataUrl(item.coverDataUrl) && el.getAttribute("src") !== item.coverDataUrl) {
                          el.src = String(item.coverDataUrl)
                          return
                        }
                        // 3) 可用成片链（跳过远端预览下的本机 Comfy 死链）
                        const altResult =
                          (item.images || []).find((u) => {
                            if (typeof u !== "string" || !u) return false
                            if (u === el.getAttribute("src")) return false
                            if (!/^https?:\/\//i.test(u)) return false
                            if (isLoopbackHttpUrl(u) && !canFetchLoopbackImageUrl(u)) return false
                            return true
                          }) || ""
                        if (altResult) {
                          el.src = altResult
                          // 顺手压一张小图，下次秒开
                          if (!thumbInflightRef.current.has(item.id)) {
                            thumbInflightRef.current.add(item.id)
                            void makeThumbDataUrl(altResult, 192).then((t) => {
                              thumbInflightRef.current.delete(item.id)
                              if (t) {
                                setThumbByJob((prev) => ({ ...prev, [item.id]: t }))
                                try { p.patchGenHistory?.(item.id, { coverDataUrl: t }) } catch { /* ignore */ }
                              }
                            })
                          }
                          return
                        }
                        // 4) IDB blob / 可访问 url → 只生成小 thumb，不挂整图 objectURL 到侧栏
                        const hit = assets.find((a) => {
                          if ((a.jobId || a.id) !== item.id) return false
                          if (a.blob && a.blob.size >= 32) return true
                          const u = String(a.url || "")
                          if (!u || !/^https?:\/\//i.test(u)) return false
                          if (isLoopbackHttpUrl(u) && !canFetchLoopbackImageUrl(u)) return false
                          return true
                        })
                        if (hit && !thumbInflightRef.current.has(item.id)) {
                          let src: Blob | string | "" =
                            hit.blob && hit.blob.size >= 32
                              ? hit.blob
                              : String(hit.url || "")
                          if (
                            typeof src === "string" &&
                            src &&
                            isLoopbackHttpUrl(src) &&
                            !canFetchLoopbackImageUrl(src)
                          ) {
                            src = ""
                          }
                          if (src) {
                            thumbInflightRef.current.add(item.id)
                            void makeThumbDataUrl(src, 192).then((t) => {
                              thumbInflightRef.current.delete(item.id)
                              if (t) {
                                setThumbByJob((prev) => ({ ...prev, [item.id]: t }))
                                try { p.patchGenHistory?.(item.id, { coverDataUrl: t }) } catch { /* ignore */ }
                                if (el.isConnected) el.src = t
                              } else {
                                el.style.visibility = "hidden"
                              }
                            })
                            return
                          }
                        }
                        el.style.visibility = "hidden"
                        try {
                          window.dispatchEvent(new Event("gen-history-updated"))
                        } catch { /* ignore */ }
                      }}
                    />
                  ) : running ? (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 bg-primary/5 text-primary">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span className="text-xs font-medium">生成中</span>
                    </div>
                  ) : queued ? (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 bg-muted text-muted-foreground">
                      <Clock className="h-4 w-4" />
                      <span className="text-xs font-medium">排队中</span>
                    </div>
                  ) : failed ? (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 bg-destructive/5 text-destructive/80">
                      <AlertCircle className="h-4 w-4" />
                      <span className="text-xs font-medium">失败</span>
                    </div>
                  ) : cancelled ? (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 text-muted-foreground/60">
                      <XCircle className="h-4 w-4" />
                      <span className="text-xs font-medium">
                        {/刷新|中断|断开|接回/.test(String(item.statusMessage || "")) ? "已中断" : "已取消"}
                      </span>
                    </div>
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-muted-foreground/40">
                      <Shirt className="h-4 w-4" />
                    </div>
                  )}
                  {running && cover && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 bg-background/55 text-primary backdrop-blur-[1px]">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span className="text-xs font-medium">生成中</span>
                    </div>
                  )}
                  {queued && cover && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 bg-background/55 text-muted-foreground backdrop-blur-[1px]">
                      <Clock className="h-4 w-4" />
                      <span className="text-xs font-medium">排队中</span>
                    </div>
                  )}
                  {/* 一次提交多张：角标显示张数，不拆成多条任务 */}
                  {multiCount > 1 && !queued && (
                    <div className="absolute bottom-1 right-1 flex items-center gap-0.5 rounded-md bg-foreground/75 px-1.5 py-0.5 text-[10px] font-semibold text-background backdrop-blur-sm">
                      <Images className="h-3 w-3" />
                      {multiCount}
                    </div>
                  )}
                  {/* 未读标记统一由任务卡右上角渲染，避免同一任务出现两个绿点。 */}
                  {/* 排队位次：从 statusMessage「排队中（第 N 位）」里取 */}
                  {queued && (
                    <div className="absolute bottom-1 right-1 rounded-md bg-foreground/75 px-1.5 py-0.5 text-[10px] font-semibold text-background backdrop-blur-sm">
                      {(() => {
                        const m = String(item.statusMessage || '').match(/第\s*(\d+)\s*位/)
                        return m ? `排${m[1]}` : '排队'
                      })()}
                    </div>
                  )}
                  {running && multiCount === 0 && item.statusMessage?.includes('/') && (
                    <div className="absolute bottom-1 left-1 right-1 truncate rounded-md bg-foreground/70 px-1 py-0.5 text-center text-[10px] font-medium text-background">
                      {item.statusMessage}
                    </div>
                  )}
                </div>
              </button>
              {onDeleteTask && (
                <button
                  type="button"
                  aria-label="删除任务"
                  onClick={(e) => {
                    e.stopPropagation()
                    setPendingDelete(item)
                  }}
                  className="absolute right-0.5 top-0.5 flex h-5 w-5 scale-0 items-center justify-center rounded-full bg-foreground/80 text-background shadow-md backdrop-blur-sm transition-transform hover:bg-destructive group-hover:scale-100"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          )
        })}
      </div>

      {onViewAll && items.length > 0 && (
        <button
          type="button"
          onClick={onViewAll}
          className="flex shrink-0 items-center justify-between rounded-lg px-2 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <span>全部任务</span>
          <ChevronRight className="h-4 w-4" />
        </button>
      )}

      <AlertDialog open={Boolean(pendingDelete)} onOpenChange={(open) => { if (!open) setPendingDelete(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除这条任务？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后，最近任务和历史记录里的相关图片都会一起移除。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </aside>
  )
}

interface Props {
  p: WorkbenchProps
}

export function ProductShootTool({ p }: Props) {
  const onRootDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer?.types?.includes("Files")) {
      e.preventDefault()
      e.dataTransfer.dropEffect = "copy"
    }
  }
  const onRootDrop = (e: React.DragEvent) => {
    if (!e.dataTransfer?.files?.length) return
    e.preventDefault()
    p.handleGlobalDrop?.(e.dataTransfer.files)
  }
  const goToHistory = () => {
    window.dispatchEvent(new CustomEvent('switch-tool', { detail: { tool: 'history', filter: 'product-shoot' } }))
  }
  return (
    <div
      className="flex items-stretch gap-5"
      onDragOver={onRootDragOver}
      onDrop={onRootDrop}
    >
      <div className="w-[75px] shrink-0">
        <RecentTasks
          p={p}
          filterToolKey="product-shoot"
          allowMultiRunning={(p.effectiveRuntimeMode || p.runtimeMode) === "cloud"}
          runningTaskIds={
            (p.effectiveRuntimeMode || p.runtimeMode) === "cloud"
              ? (p.cloudRunningTaskIds || [])
              : undefined
          }
          runningTaskId={
            (p.effectiveRuntimeMode || p.runtimeMode) === "cloud"
              ? null
              : undefined
          }
          onDeleteTask={(id) => p.deleteHistoryItem?.(id)}
          onViewAll={goToHistory}
        />
      </div>
      {/* 表单：参数可滚，生成按钮固定底部 */}
      <div className="min-w-0 flex-1">
        <StickyParamsPanel
          header={<ToolParamsHeader toolKey="product-shoot" title="棚拍图生成" className="mb-0" />}
          footer={<GenerateBar p={p} compact />}
        >
          <ParamsForm p={p} />
        </StickyParamsPanel>
      </div>

      {/* 右：结果 */}
      <div className="flex min-h-0 min-w-0 flex-[2] flex-col">
        <div className="min-h-0 flex-1 overflow-hidden rounded-2xl bg-card p-5 shadow-[0_4px_20px_rgba(20,20,20,0.05)]">
          <ResultPanel p={p} />
        </div>
      </div>
    </div>
  )
}
