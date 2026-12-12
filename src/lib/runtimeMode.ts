// 工作台全局运行版本：本地 ComfyUI / 云端 RunningHub
// 仅前端状态 + localStorage，供顶栏切换与生成链路分流。

export type RuntimeMode = "local" | "cloud"

const LS_KEY = "workbench_runtime_mode_v1"

export const RUNTIME_MODE_OPTIONS: Array<{
  value: RuntimeMode
  label: string
  shortLabel: string
  description: string
}> = [
  {
    value: "local",
    label: "本地",
    shortLabel: "本地",
    description: "本机生成",
  },
  {
    value: "cloud",
    label: "云端",
    shortLabel: "云端",
    description: "云端生成",
  },
]

export function loadRuntimeMode(): RuntimeMode {
  // 已统一走云端 API（RunningHub），不再提供「本地 / 云端」切换；
  // 历史 localStorage 里的 local 一律忽略，避免老用户仍落到本机链路。
  return "cloud"
}

export function saveRuntimeMode(mode: RuntimeMode): void {
  try {
    localStorage.setItem(LS_KEY, mode)
  } catch {
    /* ignore */
  }
}

export function runtimeModeLabel(mode: RuntimeMode): string {
  return RUNTIME_MODE_OPTIONS.find((o) => o.value === mode)?.label || mode
}

/** 当前运行版本对应的后端类型（与 toolRegistry.ToolBackend 对齐） */
export function backendForRuntimeMode(mode: RuntimeMode): "runninghub" | "comfyui-local" {
  return mode === "cloud" ? "runninghub" : "comfyui-local"
}
