import { useEffect, useMemo, useState } from "react"
import { Card } from "@/components/ui/card"
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface DayStat {
  date: string
  generated: number
  downloaded: number
}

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

function toDateKey(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function monthKeyFromDate(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`
}

function parseMonthKey(mk: string): { y: number; m: number } {
  const [ys, ms] = mk.split("-")
  return { y: Number(ys) || new Date().getFullYear(), m: Number(ms) || 1 }
}

function daysInMonth(y: number, m: number) {
  return new Date(y, m, 0).getDate()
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

/** 从生成历史 + 下载日志合并进持久统计（只增不减，防止历史被裁剪丢数据） */
function mergeLiveIntoDayMap(base: DayMap): DayMap {
  const map: DayMap = { ...base }
  try {
    const raw = localStorage.getItem("workbench_history_v1")
    if (raw) {
      const arr: any[] = JSON.parse(raw)
      // 按天汇总本次 history 里的生成张数
      const histDay: Record<string, number> = {}
      arr.forEach((h) => {
        if (!h?.createdAt) return
        // 失败/取消且无图不计入
        if ((h.status === "failed" || h.status === "cancelled") && !(h.images?.length || h.imageDataUrls?.length)) {
          return
        }
        const d = new Date(h.createdAt)
        if (Number.isNaN(d.getTime())) return
        const key = toDateKey(d)
        const count = Array.isArray(h.imageDataUrls) && h.imageDataUrls.length
          ? h.imageDataUrls.length
          : Array.isArray(h.images)
            ? h.images.length
            : h.status === "succeeded" || !h.status
              ? 1
              : 0
        histDay[key] = (histDay[key] || 0) + Math.max(0, count)
      })
      Object.entries(histDay).forEach(([k, v]) => {
        if (!map[k]) map[k] = { generated: 0, downloaded: 0 }
        // 取较大值：history 可能只剩近 N 条，不能覆盖掉更早累计
        map[k].generated = Math.max(map[k].generated || 0, v)
      })
    }

    const dlRaw = localStorage.getItem(DOWNLOAD_KEY)
    if (dlRaw) {
      const dl: Record<string, number> = JSON.parse(dlRaw)
      Object.entries(dl).forEach(([k, v]) => {
        if (!map[k]) map[k] = { generated: 0, downloaded: 0 }
        map[k].downloaded = Math.max(map[k].downloaded || 0, Number(v) || 0)
      })
    }

    // 硬约束：任意一天下载量 ≤ 生成量（展示与累计都遵守）
    Object.keys(map).forEach((k) => {
      const g = Number(map[k].generated) || 0
      const d = Number(map[k].downloaded) || 0
      if (g > 0 && d > g) map[k].downloaded = g
      // 生成还是 0 但下载 >0：多半是历史生成没落盘，不在 merge 里抹掉下载，
      // 但看板展示层会再钳一次；这里把 generated 抬到至少 downloaded 不合理，保持原样
    })
  } catch {
    /* ignore */
  }
  return map
}

/** Y 轴上限：贴合 0–100 量级，不要拉得过大 */
function niceYMax(rawMax: number) {
  const m = Math.max(0, rawMax)
  if (m <= 5) return 5
  if (m <= 10) return 10
  if (m <= 20) return 20
  if (m <= 30) return 30
  if (m <= 50) return 50
  if (m <= 80) return 80
  if (m <= 100) return 100
  // 再往上按 20 进位
  return Math.ceil((m * 1.1) / 20) * 20
}

export function Dashboard() {
  const [tick, setTick] = useState(0)
  const [monthKey, setMonthKey] = useState(() => monthKeyFromDate(new Date()))

  useEffect(() => {
    const refresh = () => setTick((n) => n + 1)
    window.addEventListener("stat-updated", refresh)
    window.addEventListener("gen-history-updated", refresh)
    // 同页 localStorage 变更兜底
    const t = window.setInterval(refresh, 4000)
    return () => {
      window.removeEventListener("stat-updated", refresh)
      window.removeEventListener("gen-history-updated", refresh)
      window.clearInterval(t)
    }
  }, [])

  // 全量持久统计（合并 history / 下载后写回）
  const allMap = useMemo(() => {
    const merged = mergeLiveIntoDayMap(loadDayMap())
    saveDayMap(merged)
    return merged
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick])

  // 当前月完整日历天（无数据补 0）
  const monthStats = useMemo<DayStat[]>(() => {
    const { y, m } = parseMonthKey(monthKey)
    const dim = daysInMonth(y, m)
    const out: DayStat[] = []
    for (let day = 1; day <= dim; day++) {
      const key = `${y}-${pad2(m)}-${pad2(day)}`
      const entry = allMap[key] || { generated: 0, downloaded: 0 }
      const g = Math.max(0, Number(entry.generated) || 0)
      const d = Math.max(0, Number(entry.downloaded) || 0)
      out.push({
        date: key,
        generated: g,
        // 展示层：下载不得超过生成
        downloaded: g > 0 ? Math.min(d, g) : 0,
      })
    }
    return out
  }, [allMap, monthKey])

  const chartData = useMemo(
    () =>
      monthStats.map((s) => ({
        ...s,
        label: s.date.slice(8), // 日
        fullDate: s.date,
      })),
    [monthStats],
  )

  const monthTotal = useMemo(
    () => ({
      generated: monthStats.reduce((a, b) => a + b.generated, 0),
      downloaded: monthStats.reduce((a, b) => a + b.downloaded, 0),
    }),
    [monthStats],
  )

  const todayGenerated = allMap[todayStr()]?.generated || 0

  /** 本月下载率 = 本月下载 / 本月生成 */
  const downloadRate = useMemo(() => {
    if (!monthTotal.generated) return null
    return Math.min(100, (monthTotal.downloaded / monthTotal.generated) * 100)
  }, [monthTotal])

  const yMax = useMemo(() => {
    const maxVal = Math.max(
      0,
      ...monthStats.map((s) => Math.max(s.generated, s.downloaded)),
    )
    return niceYMax(maxVal)
  }, [monthStats])

  const shiftMonth = (delta: number) => {
    const { y, m } = parseMonthKey(monthKey)
    const d = new Date(y, m - 1 + delta, 1)
    setMonthKey(monthKeyFromDate(d))
  }

  const monthLabel = useMemo(() => {
    const { y, m } = parseMonthKey(monthKey)
    return `${y} 年 ${m} 月`
  }, [monthKey])

  // 可选月份范围：有数据的最早月 ~ 本月
  const monthInputBounds = useMemo(() => {
    const keys = Object.keys(allMap).sort()
    const now = monthKeyFromDate(new Date())
    const min = keys.length ? keys[0].slice(0, 7) : now
    return { min, max: now }
  }, [allMap])

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-1">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-foreground">
            数据<span className="text-primary">看板</span>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            按月查看生成 / 下载趋势，历史数据会本地保留
          </p>
        </div>

        {/* 月份筛选 */}
        <div className="flex items-center gap-2 rounded-2xl border border-border/60 bg-card px-2 py-1.5 shadow-md">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-full"
            onClick={() => shiftMonth(-1)}
            title="上个月"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <div className="min-w-[7.5rem] text-center text-sm font-semibold text-foreground">
            {monthLabel}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-full"
            onClick={() => shiftMonth(1)}
            title="下个月"
            disabled={monthKey >= monthInputBounds.max}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          <input
            type="month"
            value={monthKey}
            min={monthInputBounds.min}
            max={monthInputBounds.max}
            onChange={(e) => {
              if (e.target.value) setMonthKey(e.target.value)
            }}
            className={cn(
              "h-8 rounded-lg border border-border bg-muted/40 px-2 text-xs text-foreground",
              "focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]",
            )}
            title="按月份筛选"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Card className="rounded-2xl border-border/60 p-4 shadow-md">
          <div className="text-xs text-muted-foreground">本月生成</div>
          <div className="mt-1 text-2xl font-bold text-foreground tabular-nums">
            {monthTotal.generated}
          </div>
        </Card>
        <Card className="rounded-2xl border-border/60 p-4 shadow-md">
          <div className="text-xs text-muted-foreground">本月下载</div>
          <div className="mt-1 text-2xl font-bold text-foreground tabular-nums">
            {monthTotal.downloaded}
          </div>
        </Card>
        <Card className="rounded-2xl border-border/60 p-4 shadow-md">
          <div className="text-xs text-muted-foreground">今日生成</div>
          <div className="mt-1 text-2xl font-bold text-primary tabular-nums">
            {todayGenerated}
          </div>
        </Card>
        <Card className="rounded-2xl border-border/60 p-4 shadow-md">
          <div className="text-xs text-muted-foreground">本月下载率</div>
          <div className="mt-1 text-2xl font-bold text-foreground tabular-nums">
            {downloadRate == null ? "—" : `${downloadRate.toFixed(downloadRate >= 10 ? 0 : 1)}%`}
          </div>
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            {monthTotal.generated
              ? `下载 ${monthTotal.downloaded} / 生成 ${monthTotal.generated}`
              : "本月暂无生成"}
          </div>
        </Card>
      </div>

      <Card className="rounded-2xl border-border/60 p-5 shadow-[var(--elev-raised)]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            每日趋势
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {monthLabel} · 共 {monthStats.length} 天
            </span>
          </h2>
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-primary" /> 生成（柱）
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-primary/60 ring-2 ring-primary/20" /> 下载（线）
            </span>
          </div>
        </div>

        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={chartData}
              margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                tickLine={false}
                axisLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                domain={[0, yMax]}
                allowDecimals={false}
                tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                tickLine={false}
                axisLine={false}
                width={36}
                ticks={Array.from({ length: 6 }, (_, i) => Math.round((yMax / 5) * i))}
              />
              <Tooltip
                contentStyle={{
                  borderRadius: 12,
                  border: "1px solid hsl(var(--border))",
                  background: "hsl(var(--card))",
                  boxShadow: "var(--elev-raised)",
                  fontSize: 12,
                  color: "hsl(var(--foreground))",
                }}
                labelFormatter={(_, payload) => {
                  const row = payload?.[0]?.payload
                  return row?.fullDate || ""
                }}
                formatter={(value: number, name: string) => [
                  value,
                  name === "generated" ? "生成" : name === "downloaded" ? "下载" : name,
                ]}
              />
              <Legend
                formatter={(v) => (v === "generated" ? "生成" : v === "downloaded" ? "下载" : v)}
                wrapperStyle={{ fontSize: 12 }}
              />
              <Bar
                dataKey="generated"
                name="generated"
                fill="hsl(var(--primary))"
                radius={[4, 4, 0, 0]}
                maxBarSize={18}
              />
              <Line
                type="monotone"
                dataKey="downloaded"
                name="downloaded"
                stroke="hsl(var(--primary))"
                strokeOpacity={0.55}
                strokeWidth={2}
                dot={{ r: 2.5, fill: "hsl(var(--primary))", fillOpacity: 0.75 }}
                activeDot={{ r: 4 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-2 text-center text-[11px] text-muted-foreground">
          纵轴按本月实际峰值自适应（当前上限 {yMax}），小流量也能看清涨跌
        </p>
      </Card>
    </div>
  )
}
