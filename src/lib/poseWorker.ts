/**
 * 姿势迁移本地服务（pose-worker，默认 127.0.0.1:8791）的调用封装。
 * 不走 RunningHub API，由本机 Edge 模拟人操作 RunningHub 工作流页完成。
 */

export const POSE_WORKER_BASE = "http://127.0.0.1:8791"

export interface PoseWorkerTask {
  id: string
  createdAt: number
  updatedAt: number
  status: "queued" | "preparing" | "running" | "success" | "failed" | "cancelled" | string
  stage: string
  prompt: string
  poseName: string
  personName: string
  poseFile: string
  personFile: string
  previewFile: string
  finalFile: string
  previewUrl: string
  finalUrl: string
  previewAt: number
  rhTaskId: string
  progress: string
  error: string
  errorCode: string
  stageStartedAt: number
  startedAt: number
  finishedAt: number
  cancelRequested: boolean
  logs: string[]
}

export interface PoseWorkerStatus {
  ok: boolean
  browserAlive: boolean
  loggedIn: boolean | null
  running: number
  queued: number
  activeCount: number
  maxConcurrent: number
  workflowUrl: string
}

export interface PoseWorkerTasksResponse {
  ok: boolean
  tasks: PoseWorkerTask[]
  status: PoseWorkerStatus
}

export function poseFileUrl(relOrAbs: string): string {
  const s = String(relOrAbs || "")
  if (!s) return ""
  if (/^https?:\/\//i.test(s) || s.startsWith("data:") || s.startsWith("blob:")) return s
  return `${POSE_WORKER_BASE}${s.startsWith("/") ? "" : "/"}${s}`
}

async function requestJson<T>(path: string, init?: RequestInit, timeoutMs = 30000): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${POSE_WORKER_BASE}${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    })
    const text = await res.text()
    let data: unknown = null
    try { data = text ? JSON.parse(text) : null } catch { data = null }
    if (!res.ok) {
      const msg = (data && typeof data === "object" && "error" in data) ? String((data as { error?: string }).error || "") : ""
      throw new Error(msg || `请求失败（HTTP ${res.status}）`)
    }
    return data as T
  } finally {
    clearTimeout(timer)
  }
}

export async function getPoseStatus(): Promise<PoseWorkerStatus> {
  return requestJson<PoseWorkerStatus>("/status", { method: "GET" }, 8000)
}

export async function getPoseTasks(): Promise<PoseWorkerTasksResponse> {
  return requestJson<PoseWorkerTasksResponse>("/tasks", { method: "GET" }, 8000)
}

export async function submitPoseTask(payload: {
  poseData: string
  personData: string
  poseName?: string
  personName?: string
  prompt?: string
}): Promise<{ ok: boolean; task: PoseWorkerTask; status: PoseWorkerStatus }> {
  return requestJson("/tasks", { method: "POST", body: JSON.stringify(payload) }, 120000)
}

export async function cancelPoseTask(id: string): Promise<{ ok: boolean; task: PoseWorkerTask }> {
  return requestJson(`/tasks/${encodeURIComponent(id)}/cancel`, { method: "POST", body: "{}" }, 15000)
}

export async function deletePoseTask(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/tasks/${encodeURIComponent(id)}`, { method: "DELETE" }, 15000)
}

export async function openPoseBrowser(): Promise<{ ok: boolean; status: PoseWorkerStatus }> {
  return requestJson("/browser/open", { method: "POST", body: "{}" }, 40000)
}
