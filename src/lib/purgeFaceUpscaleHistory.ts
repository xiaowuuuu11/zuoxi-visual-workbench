import { deleteAssets, listAssets } from "@/lib/assetStore"

const FLAG_KEY = "workbench_purge_face_upscale_history_v1"

/** 是否属于「旧版高清放大」的历史条目：toolKey 命中，或无 toolKey 但标题以「高清放大」开头 */
function isFaceUpscaleItem(item: unknown): boolean {
  if (!item || typeof item !== "object") return false
  const it = item as { toolKey?: unknown; title?: unknown }
  const toolKey = String(it.toolKey || "")
  if (toolKey === "face-upscale") return true
  if (!toolKey) return /^高清放大/.test(String(it.title || ""))
  return false
}

/**
 * 一次性清除旧版高清放大留下的本地记录（历史/最近任务列表 + IndexedDB 成片与输入快照）。
 * 只在首次加载时执行一次，成功后写入标记；之后新生成的高清放大记录不受影响。
 * localStorage 部分同步执行（在页面首次读取前完成），IndexedDB 部分异步删除并广播刷新事件。
 */
export async function purgeFaceUpscaleHistoryOnce(): Promise<void> {
  try {
    if (localStorage.getItem(FLAG_KEY) === "1") return
  } catch {
    return
  }

  // 1) localStorage：历史 / 最近任务条目
  try {
    const raw = localStorage.getItem("workbench_history_v1")
    const arr = raw ? JSON.parse(raw) : []
    if (Array.isArray(arr)) {
      const next = arr.filter((h) => !isFaceUpscaleItem(h))
      if (next.length !== arr.length) {
        localStorage.setItem("workbench_history_v1", JSON.stringify(next))
      }
    }
  } catch {
    /* ignore */
  }

  // 2) IndexedDB：成片（generated）与输入快照（job-input）
  try {
    const all = await listAssets()
    const ids = all.filter((a) => String(a.toolKey || "") === "face-upscale").map((a) => a.id)
    if (ids.length) await deleteAssets(ids)
  } catch {
    /* ignore */
  }

  try {
    localStorage.setItem(FLAG_KEY, "1")
  } catch {
    /* ignore */
  }
  try {
    window.dispatchEvent(new Event("gen-history-updated"))
  } catch {
    /* ignore */
  }
}
