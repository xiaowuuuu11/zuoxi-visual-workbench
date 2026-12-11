export type ChatAttachKind = "image" | "video" | "file"

export interface ChatAttachment {
  id: string
  kind: ChatAttachKind
  fileName: string
  mime: string
  size: number
  /** 本地预览（blob / data URL） */
  previewUrl: string
  /** 发给 LLM 的 image_url（data URL）；仅图片会填 */
  dataUrl?: string
  /** 视频/大图上传后的公网 URL，供多模态模型拉取 */
  remoteUrl?: string
  /** 文本文件读入的正文片段 */
  textContent?: string
  file?: File
}

/** 引用某条历史消息（类似微信/钉钉引用） */
export interface ChatQuoteRef {
  messageId: string
  role: "user" | "assistant" | "system"
  /** 引用预览/发给模型的正文（截断前完整保存） */
  content: string
  /** 被引用消息是否带图 */
  hasImage?: boolean
  /** 引用来源被删除后，用于恢复本轮多模态请求的图片快照 */
  attachments?: ChatAttachment[]
}

export interface ChatMessageItem {
  id: string
  role: "user" | "assistant" | "system"
  content: string
  createdAt: number
  attachments?: ChatAttachment[]
  /** 用户发送时引用的上文 */
  quote?: ChatQuoteRef
  modelShort?: string
  jobStatus?: "idle" | "sending" | "success" | "failed" | "cancelled"
  errorText?: string
}

export interface ChatSession {
  id: string
  title: string
  modelShort: string
  createdAt: number
  updatedAt: number
  /** 置顶（数量不限）；排序时置顶在前 */
  pinned?: boolean
  pinnedAt?: number
  messages: ChatMessageItem[]
}

export interface AiChatModelOption {
  short: string
  label: string
  vision: boolean
  video: boolean
  group: string
}
