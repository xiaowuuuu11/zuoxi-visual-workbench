import { saveGeneratedImage } from "@/lib/assetStore"
import { convertBlobToImageFormat, downloadImage, materializeImageFile } from "@/lib/download"
import {
  readImageSavePreferences,
  withSaveExtension,
  writeImageSavePreferences,
  type ImageSaveFormat,
  type ImageSaveMode,
} from "@/lib/imageSavePreferences"
import { requestImageSaveChoice } from "@/lib/imageSavePrompt"

export type ImageSaveResult = "local" | "history"

export interface SaveImageByPreferenceOpts {
  /** 大图查看器里已显示的 img，优先从它导出，避免跨域抓取失败 */
  imgEl?: HTMLImageElement | null
  /** 历史记录归属任务；用于「存到历史」时去重 */
  jobId?: string
  toolKey?: string
  prompt?: string
  /** 历史记录展示名 */
  name?: string
  scalars?: Record<string, string | boolean>
  /** 临时覆盖格式（不弹窗时使用，如批量下载已统一选过） */
  format?: ImageSaveFormat
  /** 临时覆盖保存方式（不弹窗时使用） */
  mode?: ImageSaveMode
  /** 跳过弹窗：批量下载时由调用方先弹一次，循环里带上 format/mode 即可 */
  skipPrompt?: boolean
}

export interface ResolvedImageSaveChoice {
  format: ImageSaveFormat
  mode: ImageSaveMode
  remember: boolean
}

/**
 * 弹出「选格式 / 保存位置」弹窗；返回 null 表示用户取消。
 * 勾选「记住」时同步写入默认设置。
 */
export async function promptImageSaveChoice(): Promise<ResolvedImageSaveChoice | null> {
  const choice = await requestImageSaveChoice()
  if (!choice) return null
  if (choice.remember) {
    writeImageSavePreferences({ format: choice.format, mode: choice.mode })
  }
  return choice
}

/**
 * 统一保存入口：先弹窗选格式/保存方式，再读用户偏好决定存本地还是存历史，
 * 并统一处理 JPG/PNG 格式。调用方仍可自行 recordDownload；这里只负责真正落盘/落库。
 */
export async function saveImageByPreference(
  url: string,
  baseFilename: string,
  opts: SaveImageByPreferenceOpts = {},
): Promise<ImageSaveResult> {
  let pref = readImageSavePreferences()
  let format: ImageSaveFormat = opts.format || pref.format
  let mode: ImageSaveMode = opts.mode || pref.mode

  // 每次点击下载都先让用户确认格式与保存方式（批量下载传 skipPrompt）
  if (!opts.skipPrompt) {
    const choice = await promptImageSaveChoice()
    if (!choice) throw new Error("已取消下载")
    format = opts.format || choice.format
    mode = opts.mode || choice.mode
    pref = readImageSavePreferences()
  }

  const filename = withSaveExtension(baseFilename, format)

  if (pref.target === "history") {
    const file = await materializeImageFile(url, filename, { imgEl: opts.imgEl })
    if (!file) throw new Error("图片读取失败，无法保存到历史记录")
    const blob = await convertBlobToImageFormat(file, format)
    const jobId = String(opts.jobId || "").trim() || `manual-${filename.replace(/\.[^.]+$/, "")}`
    await saveGeneratedImage({
      blob,
      url,
      jobId,
      toolKey: opts.toolKey || "manual",
      prompt: opts.prompt,
      scalars: opts.scalars,
      name: opts.name || filename.replace(/\.[^.]+$/, ""),
    })
    return "history"
  }

  await downloadImage(url, filename, {
    imgEl: opts.imgEl,
    format,
    saveMode: mode,
  })
  return "local"
}
