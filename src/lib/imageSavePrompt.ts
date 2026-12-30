/**
 * 图片下载前的「格式 / 保存方式」选择弹窗桥接。
 * 任意下载入口（结果大图、结果卡片、历史记录、素材预览）都先 await requestImageSaveChoice()，
 * 由全局挂载的 ImageSaveChoiceDialog 负责渲染并回传选择结果；取消时返回 null。
 */

export interface ImageSaveChoice {
  format: "png" | "jpg"
  mode: "ask" | "direct"
  /** 是否同步写入默认设置 */
  remember: boolean
}

interface PromptRequest {
  id: number
  resolve: (choice: ImageSaveChoice | null) => void
}

let current: PromptRequest | null = null
let seq = 0
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((l) => {
    try {
      l()
    } catch {
      /* ignore */
    }
  })
}

export function subscribeImageSavePrompt(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getImageSavePromptRequest(): PromptRequest | null {
  return current
}

/** 打开弹窗等待用户选择；若已有未完成弹窗，先按取消处理上一个 */
export function requestImageSaveChoice(): Promise<ImageSaveChoice | null> {
  return new Promise((resolve) => {
    if (current) {
      const prev = current
      current = null
      prev.resolve(null)
    }
    current = { id: ++seq, resolve }
    emit()
  })
}

/** 弹窗内确认或取消 */
export function answerImageSaveChoice(choice: ImageSaveChoice | null): void {
  const req = current
  current = null
  emit()
  req?.resolve(choice)
}

/** 当前浏览器环境是否支持弹出系统「另存为」（File System Access API） */
export function canPickSaveLocation(): boolean {
  try {
    return typeof window !== "undefined" && typeof (window as any).showSaveFilePicker === "function"
  } catch {
    return false
  }
}
