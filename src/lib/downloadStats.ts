/**
 * 生成 / 下载计数的本地统计。
 * 原「数据看板」页面已随旧工作台下线，这里只保留计数的读写接口。
 */

const DOWNLOAD_KEY = "download_log_v1"
/** 已计过下载的图片指纹（同一张图终身最多 +1，避免反复点击/失败重试刷量） */
const DOWNLOAD_SEEN_KEY = "download_seen_v1"
/** 持久化每日统计：历史记录被裁剪后仍保留过往生成量 */
const DAY_STATS_KEY = "workbench_day_stats_v1"

function pad2(n: number) {
  return String(n).padStart(2, "0")
}

function todayStr() {
  const d = new Date()
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** 把图片 URL / 任务键收成稳定指纹，供去重 */
function normalizeDownloadKey(raw?: string | null): string {
  const s = String(raw || "").trim()
  if (!s) return ""

  // 优先认「任务#序号」稳定键：task-xxx#0 / task-xxx#0:任意后缀
  // blob URL 每次 materialize 都会变，绝不能进指纹
  const taskIdx = s.match(/^([\w.-]+)#(\d+)(?::.*)?$/)
  if (taskIdx) return `${taskIdx[1]}#${taskIdx[2]}`

  // asset id 一类短稳定键
  if (/^[a-z0-9][a-z0-9_-]{5,80}$/i.test(s) && !s.includes("://") && !s.startsWith("blob:") && !s.startsWith("data:")) {
    return `id:${s}`
  }

  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s)
      // 去掉 query/hash：CDN 签名参数变化不应算新图
      // 本机 Comfy /view 用 filename 作键
      if (u.pathname.endsWith("/view") || u.searchParams.has("filename")) {
        const fn = u.searchParams.get("filename") || ""
        const sub = u.searchParams.get("subfolder") || ""
        const typ = u.searchParams.get("type") || "output"
        if (fn) return `comfy:${typ}:${sub}:${fn}`
      }
      return `${u.origin}${u.pathname}`
    } catch {
      return s.split("?")[0].split("#")[0]
    }
  }

  // blob:/data: 极不稳定，尽量不要单独当键；无任务 id 时用弱指纹兜底
  if (s.startsWith("data:") || s.startsWith("blob:")) {
    const sample = s.length > 240 ? `${s.slice(0, 120)}${s.slice(-120)}` : s
    let h = 0
    for (let i = 0; i < sample.length; i++) {
      h = (Math.imul(31, h) + sample.charCodeAt(i)) | 0
    }
    return `${s.startsWith("data:") ? "data" : "blob"}:${s.length}:${h}`
  }
  return s
}

function markDownloadSeen(key: string): boolean {
  if (!key) return true // 无键时仍计数（兼容旧调用），但尽量都传键
  try {
    const raw = localStorage.getItem(DOWNLOAD_SEEN_KEY)
    const seen: Record<string, 1> = raw ? JSON.parse(raw) : {}
    if (seen[key]) return false
    seen[key] = 1
    // 控制体积：超出后丢掉最早一批（对象键顺序近似插入序）
    const keys = Object.keys(seen)
    if (keys.length > 6000) {
      for (let i = 0; i < keys.length - 5000; i++) delete seen[keys[i]]
    }
    localStorage.setItem(DOWNLOAD_SEEN_KEY, JSON.stringify(seen))
    return true
  } catch {
    return true
  }
}

/**
 * 记录一次「成功下载」。
 * - 同一张图（按 imageKey 去重）最多计 1 次，重复点击 / 下载失败重试不再加
 * - 请在 download 成功后调用；失败不要调
 * @returns 是否真正计入统计
 */
export function recordDownload(imageKey?: string | null): boolean {
  try {
    const key = normalizeDownloadKey(imageKey)
    // 没有稳定键时不计（避免 blob 每次变都 +1）
    if (!key) return false
    if (key.startsWith("blob:") || key.startsWith("data:")) {
      // 弱指纹仍可能碰撞/膨胀；没有任务 id 时只允许记一次弱键
      if (!markDownloadSeen(key)) return false
    } else if (!markDownloadSeen(key)) {
      return false
    }

    const t = todayStr()
    const dayMap = loadDayMap()
    if (!dayMap[t]) dayMap[t] = { generated: 0, downloaded: 0 }

    // 下载量不得超过生成量（同一天下载率语义上限 100%）
    const gen = Number(dayMap[t].generated) || 0
    const cur = Number(dayMap[t].downloaded) || 0
    if (gen > 0 && cur >= gen) {
      // 仍标记 seen，避免反复尝试
      window.dispatchEvent(new Event("stat-updated"))
      return false
    }

    dayMap[t].downloaded = cur + 1
    // 若尚无生成记录，允许先记下载，但后续 merge/展示会钳制
    saveDayMap(dayMap)

    // 兼容旧 download_log
    const raw = localStorage.getItem(DOWNLOAD_KEY)
    const map: Record<string, number> = raw ? JSON.parse(raw) : {}
    map[t] = dayMap[t].downloaded
    localStorage.setItem(DOWNLOAD_KEY, JSON.stringify(map))

    window.dispatchEvent(new Event("stat-updated"))
    return true
  } catch {
    return false
  }
}

/**
 * 记录成功生成的图片张数（按天累加）。
 * 在任务成功落盘时调用；同一 taskId 多次调用会按 seen 去重，只加增量。
 */
export function recordGenerated(count: number, taskKey?: string | null): boolean {
  try {
    const n = Math.max(0, Math.floor(Number(count) || 0))
    if (n <= 0) return false
    const t = todayStr()
    const dayMap = loadDayMap()
    if (!dayMap[t]) dayMap[t] = { generated: 0, downloaded: 0 }

    let add = n
    if (taskKey) {
      const seenKey = `gen:${normalizeDownloadKey(taskKey) || taskKey}`
      // 用 DOWNLOAD_SEEN 旁路存生成去重（独立前缀）
      try {
        const raw = localStorage.getItem(DOWNLOAD_SEEN_KEY)
        const seen: Record<string, number> = raw ? JSON.parse(raw) : {}
        const prev = Number(seen[seenKey]) || 0
        if (n <= prev) {
          // 已记过相同或更多张
          return false
        }
        add = n - prev
        seen[seenKey] = n
        localStorage.setItem(DOWNLOAD_SEEN_KEY, JSON.stringify(seen))
      } catch {
        /* 去重失败则按全量加一次 */
      }
    }

    dayMap[t].generated = (Number(dayMap[t].generated) || 0) + add
    // 下载不得高于生成
    if ((dayMap[t].downloaded || 0) > dayMap[t].generated) {
      dayMap[t].downloaded = dayMap[t].generated
    }
    saveDayMap(dayMap)
    window.dispatchEvent(new Event("stat-updated"))
    return true
  } catch {
    return false
  }
}

type DayMap = Record<string, { generated: number; downloaded: number }>

function loadDayMap(): DayMap {
  try {
    const raw = localStorage.getItem(DAY_STATS_KEY)
    if (!raw) return {}
    const data = JSON.parse(raw)
    return data && typeof data === "object" ? data : {}
  } catch {
    return {}
  }
}

function saveDayMap(map: DayMap) {
  try {
    localStorage.setItem(DAY_STATS_KEY, JSON.stringify(map))
  } catch {
    /* ignore */
  }
}

