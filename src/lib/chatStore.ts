/** AI 聊天会话持久化（本机 IndexedDB；同一台电脑重开仍在） */
import type { ChatSession } from "@/components/workbench/ai-chat/types"

const DB_NAME = "workbench_ai_chat_db"
const DB_VERSION = 1
const STORE = "sessions"
const META = "meta"

let dbPromise: Promise<IDBDatabase> | null = null

function getDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onerror = () => reject(req.error || new Error("idb open failed"))
    req.onsuccess = () => resolve(req.result)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" })
      }
      if (!db.objectStoreNames.contains(META)) {
        db.createObjectStore(META, { keyPath: "key" })
      }
    }
  })
  return dbPromise
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function idbLoadSessions(): Promise<ChatSession[]> {
  try {
    const db = await getDb()
    const tx = db.transaction(STORE, "readonly")
    const store = tx.objectStore(STORE)
    const all = await reqToPromise(store.getAll())
    return Array.isArray(all) ? (all as ChatSession[]) : []
  } catch {
    return []
  }
}

export async function idbSaveSessions(sessions: ChatSession[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(STORE, "readwrite")
  const store = tx.objectStore(STORE)
  await reqToPromise(store.clear())
  for (const s of sessions) {
    // 去掉不可结构化克隆的 File
    const clean: ChatSession = {
      ...s,
      messages: (s.messages || []).map((m) => ({
        ...m,
        attachments: (m.attachments || []).map((a) => {
          const { file: _f, ...rest } = a as typeof a & { file?: File }
          return rest
        }),
      })),
    }
    store.put(clean)
  }
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export async function idbLoadActiveId(): Promise<string> {
  try {
    const db = await getDb()
    const tx = db.transaction(META, "readonly")
    const row = await reqToPromise(tx.objectStore(META).get("active"))
    return row && (row as { value?: string }).value
      ? String((row as { value?: string }).value)
      : ""
  } catch {
    return ""
  }
}

export async function idbSaveActiveId(activeId: string): Promise<void> {
  try {
    const db = await getDb()
    const tx = db.transaction(META, "readwrite")
    tx.objectStore(META).put({ key: "active", value: activeId || "" })
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  } catch {
    /* ignore */
  }
}
