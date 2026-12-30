// 统一的资产持久化（IndexedDB）：
//  - kind = "generated"：AI 成片（只读、自动归档，对应「历史记录」）
//  - kind = "asset"：用户上传的素材（对应「资产库/素材中心」）

const DB_NAME = "workbench_assets"
const DB_VERSION = 2
const STORE = "assets"

export type AssetCategory =
  | "person"      // 人物形象
  | "pose"        // 动作姿势
  | "outfit"      // 服装款式
  | "accessory"   // 配饰
  | "bg"          // 背景

export type AssetKind = "generated" | "asset" | "job-input"

export interface SnapshotImage {
  filename: string
  blob: Blob
  mime?: string
}

export interface ParamsSnapshot {
  toolKey: string
  scalars: Record<string, string | boolean>
  uploadedFilenames: Record<string, string>
  multiUploadedFilenames: Record<string, string[]>
  uploadedImages?: Record<string, SnapshotImage>
  multiUploadedImages?: Record<string, SnapshotImage[]>
  prompt?: string
}

export interface AssetRecord {
  id: string
  jobId: string
  toolKey: string
  kind: AssetKind
  // 仅 asset 用：分类
  category?: AssetCategory
  // 用户自定义标签
  tags: string[]
  // 用户备注/文件名
  name?: string
  blob: Blob
  // ComfyUI /view URL 备份
  url: string
  // generated 专用：参数快照
  prompt: string
  scalars: Record<string, string | boolean>
  paramsSnapshot?: ParamsSnapshot
  createdAt: number
  favorite: boolean
  rating: number
  width?: number
  height?: number
}

/** 资产库变更通知：历史成片弹窗等订阅后即时刷新缓存 */
export const ASSETS_CHANGED_EVENT = "workbench-assets-changed"

function notifyAssetsChanged(): void {
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(ASSETS_CHANGED_EVENT))
  } catch { /* ignore */ }
}

let dbPromise: Promise<IDBDatabase> | null = null

function getDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" })
        store.createIndex("createdAt", "createdAt")
        store.createIndex("kind", "kind")
        store.createIndex("favorite", "favorite")
        store.createIndex("category", "category")
        store.createIndex("jobId", "jobId")
      } else if ((req as IDBOpenDBRequest & { oldVersion?: number }).oldVersion! < 2) {
        // 升级：补 kind/category 索引
        const tx = req.transaction!
        const store = tx.objectStore(STORE)
        if (!store.indexNames.contains("kind")) store.createIndex("kind", "kind")
        if (!store.indexNames.contains("category")) store.createIndex("category", "category")
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

function tx(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  return getDb().then(
    (db) => db.transaction(STORE, mode).objectStore(STORE),
  )
}

function promisifyReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function saveAsset(record: AssetRecord): Promise<void> {
  const store = await tx("readwrite")
  await promisifyReq(store.put(record))
}

export async function getAsset(id: string): Promise<AssetRecord | undefined> {
  const store = await tx("readonly")
  return (await promisifyReq(store.get(id))) as AssetRecord | undefined
}

export async function listAssets(): Promise<AssetRecord[]> {
  const store = await tx("readonly")
  return (await promisifyReq(store.getAll())) as AssetRecord[]
}

/** 按 jobId 索引查询单个任务的资产：避免 getAll 全表反序列化（数据量大时卡数秒） */
export async function listAssetsByJob(jobId: string): Promise<AssetRecord[]> {
  if (!jobId) return []
  const store = await tx("readonly")
  try {
    const idx = store.index("jobId")
    return (await promisifyReq(idx.getAll(jobId))) as AssetRecord[]
  } catch {
    const all = (await promisifyReq(store.getAll())) as AssetRecord[]
    return all.filter((a) => a.jobId === jobId)
  }
}

/** 只查成片资产：走 kind 索引，避开大量 job-input 参考图记录 */
export async function listGeneratedAssets(): Promise<AssetRecord[]> {
  const store = await tx("readonly")
  try {
    const idx = store.index("kind")
    return (await promisifyReq(idx.getAll("generated"))) as AssetRecord[]
  } catch {
    const all = (await promisifyReq(store.getAll())) as AssetRecord[]
    return all.filter((a) => a.kind === "generated")
  }
}

export async function deleteAssets(ids: string[]): Promise<void> {
  const store = await tx("readwrite")
  await Promise.all(ids.map((id) => promisifyReq(store.delete(id))))
  if (ids.length) notifyAssetsChanged()
}

export async function updateAsset(id: string, patch: Partial<AssetRecord>): Promise<void> {
  const cur = await getAsset(id)
  if (!cur) return
  await saveAsset({ ...cur, ...patch, id })
}

// ---------- 业务辅助 ----------

/** 展示用 URL：优先本地 blob，否则公网 url（跨设备拉取后可能只有 url） */
/** 同一个 Blob 只生成一个 objectURL，避免资产库/历史列表反复重建造成卡顿与内存堆积 */
const objectUrlByBlob = new WeakMap<Blob, string>()

export function blobObjectUrl(blob?: Blob | null): string {
  if (!blob || blob.size <= 0) return ""
  let u = objectUrlByBlob.get(blob)
  if (!u) {
    try {
      u = URL.createObjectURL(blob)
      objectUrlByBlob.set(blob, u)
    } catch {
      return ""
    }
  }
  return u
}

export function assetObjectUrl(asset: AssetRecord): string {
  const local = blobObjectUrl(asset?.blob)
  if (local) return local
  const u = (asset?.url || "").trim()
  if (u && /^https?:\/\//i.test(u)) return u
  return ""
}

/** 是否有可展示内容（本地 blob 或远程 url） */
export function assetHasVisual(asset: AssetRecord | null | undefined): boolean {
  if (!asset) return false
  if (asset.blob && asset.blob.size > 0) return true
  const u = (asset.url || "").trim()
  return !!u && /^https?:\/\//i.test(u)
}

export const CATEGORY_LABELS: Record<AssetCategory, string> = {
  person: "人物形象",
  pose: "姿势参考",
  outfit: "服装款式",
  accessory: "配饰",
  bg: "背景",
}

/** 任务输入参考图内部标记（不进素材库） */
export const INPUT_REF_TAG = "job-input-ref"
const INPUT_FIELD_TAG_PREFIX = "ref-field:"
const INPUT_MULTI_TAG = "ref-multi"

/** 是否为用户素材库条目（排除 AI 成片、任务参考图内部存档） */
export function isUserLibraryAsset(a: AssetRecord | null | undefined): boolean {
  if (!a || !assetHasVisual(a)) return false
  // 新写入的任务参考图
  if (a.kind === "job-input" || a.kind === "generated") return false
  if (a.kind !== "asset") return false
  // 历史任务的输入参考图只给回填用，绝不能进素材库/素材选择弹窗
  if (a.tags?.includes(INPUT_REF_TAG)) return false
  if (a.tags?.includes("generated")) return false
  // 无 category 且挂在某次 job 下、id 像 ref 记录 → 当内部存档
  if (!a.category && a.jobId && /(?:^|-)ref-/.test(a.id)) return false
  // 旧数据：jobId 不是 manual- 开头且带 ref-field / ref-multi 标签
  if (a.tags?.some((t) => t.startsWith(INPUT_FIELD_TAG_PREFIX) || t === INPUT_MULTI_TAG)) return false
  return true
}

/** 素材库 /「从素材库导入」专用列表 */
export async function listUserLibraryAssets(): Promise<AssetRecord[]> {
  const list = await listAssets()
  return list
    .filter(isUserLibraryAsset)
    .sort((a, b) => b.createdAt - a.createdAt)
}

/** 直接存一张用户上传的素材 */
export async function saveUserAsset(file: File, category: AssetCategory, extra?: Partial<AssetRecord>): Promise<AssetRecord> {
  const buf = await file.arrayBuffer()
  const blob = new Blob([buf], { type: file.type || "image/png" })
  const record: AssetRecord = {
    id: `asset-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    jobId: `manual-${Date.now()}`,
    toolKey: "",
    kind: "asset",
    category,
    tags: extra?.tags || [],
    name: extra?.name || file.name,
    blob,
    url: "",
    prompt: "",
    scalars: {},
    createdAt: Date.now(),
    favorite: !!extra?.favorite,
    rating: extra?.rating || 0,
  }
  await saveAsset(record)
  return record
}

/** 成片指纹：同任务重复落库时用于去重（url 优先，否则 size+type+采样） */
async function fingerprintGenerated(blob: Blob, url?: string): Promise<string> {
  const u = String(url || "").trim()
  if (u && !u.startsWith("blob:") && !u.startsWith("data:")) {
    return `url:${u}`
  }
  const size = blob?.size || 0
  const type = String(blob?.type || "")
  // 采前 2KB 做轻量摘要，避免整图 hash 太慢
  try {
    const slice = blob.slice(0, Math.min(2048, size))
    const buf = await slice.arrayBuffer()
    const bytes = new Uint8Array(buf)
    let h = 2166136261
    for (let i = 0; i < bytes.length; i++) {
      h ^= bytes[i]
      h = Math.imul(h, 16777619)
    }
    // 再采尾部一点，降低「前缀相同」误判
    if (size > 2048) {
      const tail = blob.slice(Math.max(0, size - 512))
      const tbuf = await tail.arrayBuffer()
      const tb = new Uint8Array(tbuf)
      for (let i = 0; i < tb.length; i++) {
        h ^= tb[i]
        h = Math.imul(h, 16777619)
      }
    }
    return `b:${size}:${type}:${(h >>> 0).toString(16)}`
  } catch {
    return `b:${size}:${type}`
  }
}

function isGeneratedAsset(a: AssetRecord): boolean {
  if (a.kind === "job-input") return false
  if (a.tags?.includes(INPUT_REF_TAG)) return false
  return a.kind === "generated"
}

/** 存一张 AI 生成的成片（同任务同图会跳过，避免历史刷出几十张重复） */
export async function saveGeneratedImage(opts: {
  blob?: Blob
  url: string
  jobId: string
  toolKey: string
  paramsSnapshot?: ParamsSnapshot
  prompt?: string
  scalars?: Record<string, string | boolean>
  /** 历史 / 最近任务展示名 */
  name?: string
}): Promise<AssetRecord | null> {
  const remoteUrl = String(opts.url || "").trim()
  if (!opts.jobId || (!opts.blob && !/^https?:\/\//i.test(remoteUrl))) return null

  // 嵌套 Blob 在部分环境下 IDB 结构化克隆不稳定；快照里改存标记，参考图另存记录
  let paramsSnapshot = opts.paramsSnapshot
  if (paramsSnapshot?.multiUploadedImages || paramsSnapshot?.uploadedImages) {
    const { multiUploadedImages: _m, uploadedImages: _u, ...rest } = paramsSnapshot
    paramsSnapshot = {
      ...rest,
      // 保留文件名，真实 blob 由 saveJobInputImages / 成片关联恢复
      multiUploadedFilenames: paramsSnapshot.multiUploadedFilenames || {},
      uploadedFilenames: paramsSnapshot.uploadedFilenames || {},
    }
  }

  const blob = opts.blob || new Blob([], { type: "image/remote" })
  const fp = await fingerprintGenerated(blob, opts.url)
  try {
    const existing = (await listAssetsByJob(opts.jobId)).filter(
      (a) => isGeneratedAsset(a) && assetHasVisual(a),
    )
    for (const a of existing) {
      const aUrl = String(a.url || "").trim()
      if (aUrl && opts.url && aUrl === opts.url) return a
      if (a.blob && opts.blob && a.blob.size === opts.blob.size) {
        const oldFp = await fingerprintGenerated(a.blob, a.url)
        if (oldFp === fp) return a
      }
    }
  } catch {
    /* 去重失败不阻断落库 */
  }

  const record: AssetRecord = {
    id: `${opts.jobId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    jobId: opts.jobId,
    toolKey: opts.toolKey,
    kind: "generated",
    tags: ["generated", `fp:${fp}`],
    name: opts.name,
    blob,
    url: opts.url,
    prompt: opts.prompt || "",
    scalars: opts.scalars || {},
    paramsSnapshot,
    createdAt: Date.now(),
    favorite: false,
    rating: 0,
  }
  await saveAsset(record)
  notifyAssetsChanged()
  return record
}

/**
 * 清理历史库里「同一任务同一张图」的重复成片，只留最早一条。
 * 历史页打开时调用一次即可；失败静默。
 */
export async function dedupeGeneratedAssets(): Promise<number> {
  try {
    const list = (await listGeneratedAssets()).filter((a) => isGeneratedAsset(a) && assetHasVisual(a))
    const byJob = new Map<string, AssetRecord[]>()
    for (const a of list) {
      const jid = String(a.jobId || a.id)
      const arr = byJob.get(jid) || []
      arr.push(a)
      byJob.set(jid, arr)
    }
    const toDelete: string[] = []
    for (const [, arr] of byJob) {
      if (arr.length <= 1) continue
      arr.sort((a, b) => a.createdAt - b.createdAt)
      const seen = new Set<string>()
      for (const a of arr) {
        let fp = (a.tags || []).find((t) => t.startsWith("fp:"))?.slice(3) || ""
        if (!fp && a.blob) {
          try {
            fp = await fingerprintGenerated(a.blob, a.url)
          } catch {
            fp = `id:${a.id}`
          }
        }
        if (!fp) fp = `id:${a.id}`
        if (seen.has(fp)) toDelete.push(a.id)
        else seen.add(fp)
      }
    }
    if (toDelete.length) await deleteAssets(toDelete)
    return toDelete.length
  } catch {
    return 0
  }
}

function fieldTag(fieldKey: string): string {
  return `${INPUT_FIELD_TAG_PREFIX}${fieldKey}`
}

function parseFieldTag(tags: string[] | undefined): string {
  const hit = (tags || []).find((t) => t.startsWith(INPUT_FIELD_TAG_PREFIX))
  return hit ? hit.slice(INPUT_FIELD_TAG_PREFIX.length) : ""
}

/** 把某次任务的参考图单独落库（IndexedDB 顶层 blob，恢复稳定） */
export async function saveJobInputImages(opts: {
  jobId: string
  toolKey: string
  images: SnapshotImage[]
  /** 单槽字段名；不传时按 freeform 的 refImages 兼容旧逻辑 */
  fieldKey?: string
}): Promise<void> {
  if (!opts.images?.length) return
  const fieldKey = opts.fieldKey || "refImages"
  // 先清掉同 job + 同字段旧参考，避免重复堆积
  try {
    const existing = (await listAssetsByJob(opts.jobId)).filter((a) => {
      if (!a.tags?.includes(INPUT_REF_TAG)) return false
      const fk = parseFieldTag(a.tags) || "refImages"
      return fk === fieldKey
    })
    if (existing.length) await deleteAssets(existing.map((a) => a.id))
  } catch { /* ignore */ }

  for (let i = 0; i < opts.images.length; i++) {
    const img = opts.images[i]
    if (!img?.blob) continue
    const record: AssetRecord = {
      id: `${opts.jobId}-ref-${fieldKey}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      jobId: opts.jobId,
      toolKey: opts.toolKey,
      kind: "job-input",
      tags: [
        INPUT_REF_TAG,
        fieldTag(fieldKey),
        INPUT_MULTI_TAG,
        `ref-index:${i}`,
      ],
      name: img.filename || `${fieldKey}-${i + 1}`,
      blob: img.blob,
      url: "",
      prompt: "",
      scalars: { refIndex: String(i), fieldKey, multi: "1" },
      createdAt: Date.now(),
      favorite: false,
      rating: 0,
    }
    await saveAsset(record)
  }
}

/**
 * 把整次任务的上传槽位（单图 + 多图）按 fieldKey 落库。
 * 历史/最近任务回填依赖这里——paramsSnapshot 里的嵌套 blob 会被剥掉。
 */
export async function saveJobInputSnapshot(opts: {
  jobId: string
  toolKey: string
  uploadedImages?: Record<string, SnapshotImage>
  multiUploadedImages?: Record<string, SnapshotImage[]>
}): Promise<void> {
  if (!opts.jobId) return
  // 清掉该 job 全部旧输入图
  try {
    const existing = (await listAssetsByJob(opts.jobId)).filter(
      (a) => a.tags?.includes(INPUT_REF_TAG),
    )
    if (existing.length) await deleteAssets(existing.map((a) => a.id))
  } catch { /* ignore */ }

  const writes: Promise<void>[] = []
  for (const [fieldKey, img] of Object.entries(opts.uploadedImages || {})) {
    if (!img?.blob) continue
    const record: AssetRecord = {
      id: `${opts.jobId}-ref-${fieldKey}-0-${Math.random().toString(36).slice(2, 6)}`,
      jobId: opts.jobId,
      toolKey: opts.toolKey,
      kind: "job-input",
      tags: [INPUT_REF_TAG, fieldTag(fieldKey), `ref-index:0`],
      name: img.filename || fieldKey,
      blob: img.blob,
      url: "",
      prompt: "",
      scalars: { refIndex: "0", fieldKey, multi: "0" },
      createdAt: Date.now(),
      favorite: false,
      rating: 0,
    }
    writes.push(saveAsset(record))
  }
  for (const [fieldKey, list] of Object.entries(opts.multiUploadedImages || {})) {
    ;(list || []).forEach((img, i) => {
      if (!img?.blob) return
      const record: AssetRecord = {
        id: `${opts.jobId}-ref-${fieldKey}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        jobId: opts.jobId,
        toolKey: opts.toolKey,
        kind: "job-input",
        tags: [INPUT_REF_TAG, fieldTag(fieldKey), INPUT_MULTI_TAG, `ref-index:${i}`],
        name: img.filename || `${fieldKey}-${i + 1}`,
        blob: img.blob,
        url: "",
        prompt: "",
        scalars: { refIndex: String(i), fieldKey, multi: "1" },
        createdAt: Date.now(),
        favorite: false,
        rating: 0,
      }
      writes.push(saveAsset(record))
    })
  }
  await Promise.all(writes)
}

/** 按任务 id 取回参考图（按 refIndex 排序；兼容旧 freeform 无 fieldKey 记录） */
export async function listJobInputImages(jobId: string): Promise<SnapshotImage[]> {
  if (!jobId) return []
  const list = (await listAssetsByJob(jobId)).filter(
    (a) => a.tags?.includes(INPUT_REF_TAG) && assetHasVisual(a),
  )
  list.sort((a, b) => {
    const ia = Number(a.scalars?.refIndex ?? 0)
    const ib = Number(b.scalars?.refIndex ?? 0)
    return ia - ib
  })
  const out: SnapshotImage[] = []
  for (let i = 0; i < list.length; i++) {
    const a = list[i]
    let blob = a.blob
    if ((!blob || blob.size === 0) && a.url) {
      try {
        const res = await fetch(a.url)
        if (res.ok) blob = await res.blob()
      } catch {
        /* ignore */
      }
    }
    if (!blob || blob.size === 0) continue
    out.push({
      filename: a.name || `ref-${i + 1}.png`,
      blob,
      mime: blob.type || "image/png",
    })
  }
  return out
}

/** 按 fieldKey 还原上传槽位，供换脸/换装/棚拍历史回填 */
export async function loadJobInputSnapshot(jobId: string): Promise<{
  uploadedImages: Record<string, SnapshotImage>
  multiUploadedImages: Record<string, SnapshotImage[]>
}> {
  const uploadedImages: Record<string, SnapshotImage> = {}
  const multiUploadedImages: Record<string, SnapshotImage[]> = {}
  if (!jobId) return { uploadedImages, multiUploadedImages }

  const list = (await listAssetsByJob(jobId)).filter(
    (a) => a.tags?.includes(INPUT_REF_TAG) && assetHasVisual(a),
  )
  list.sort((a, b) => {
    const ia = Number(a.scalars?.refIndex ?? 0)
    const ib = Number(b.scalars?.refIndex ?? 0)
    return ia - ib
  })

  for (const a of list) {
    const fieldKey = String(a.scalars?.fieldKey || parseFieldTag(a.tags) || "refImages")
    let blob = a.blob
    if ((!blob || blob.size === 0) && a.url) {
      try {
        const res = await fetch(a.url)
        if (res.ok) blob = await res.blob()
      } catch {
        /* ignore */
      }
    }
    if (!blob || blob.size === 0) continue
    const img: SnapshotImage = {
      filename: a.name || `${fieldKey}.png`,
      blob,
      mime: blob.type || "image/png",
    }
    const isMulti =
      a.scalars?.multi === "1" ||
      a.tags?.includes(INPUT_MULTI_TAG) ||
      // 旧 freeform：只有 ref-index，无 fieldKey → 当 multi refImages
      (!a.scalars?.fieldKey && !parseFieldTag(a.tags))
    if (isMulti) {
      if (!multiUploadedImages[fieldKey]) multiUploadedImages[fieldKey] = []
      multiUploadedImages[fieldKey].push(img)
    } else if (!uploadedImages[fieldKey]) {
      uploadedImages[fieldKey] = img
    }
  }
  return { uploadedImages, multiUploadedImages }
}

/** 按任务 id 取回生成成片（kind=generated，按创建时间） */
export async function listJobGeneratedImages(jobId: string): Promise<SnapshotImage[]> {
  if (!jobId) return []
  const list = (await listAssetsByJob(jobId)).filter((a) => {
    if (!assetHasVisual(a)) return false
    // 只收成片；排除参考图 / 输入快照，避免点开任务时串成参考人物
    if (a.kind === "job-input") return false
    if (a.tags?.includes(INPUT_REF_TAG)) return false
    if (a.kind !== "generated") return false
    return true
  })
  list.sort((a, b) => a.createdAt - b.createdAt)
  const out: SnapshotImage[] = []
  for (let i = 0; i < list.length; i++) {
    const a = list[i]
    let blob = a.blob
    if ((!blob || blob.size === 0) && a.url) {
      try {
        const res = await fetch(a.url)
        if (res.ok) blob = await res.blob()
      } catch {
        /* ignore */
      }
    }
    if (!blob || blob.size === 0) continue
    out.push({
      filename: a.name || `result-${i + 1}.png`,
      blob,
      mime: blob.type || "image/png",
    })
  }
  return out
}

/** 简单的内容分类启发式（仅根据文件名/提示词/扩展属性猜；后续可接入模型） */
export function guessCategory(file: File): AssetCategory {
  const n = file.name.toLowerCase()
  if (/pose|姿势|动作|姿态/.test(n)) return "pose"
  if (/bg|background|背景|场景/.test(n)) return "bg"
  if (/hat|shoe|bag|帽|鞋|包|配饰/.test(n)) return "accessory"
  if (/outfit|cloth|dress|服装|衣服|款式|上衣|裤/.test(n)) return "outfit"
  if (/person|face|人物|模特|脸/.test(n)) return "person"
  return "person"
}
