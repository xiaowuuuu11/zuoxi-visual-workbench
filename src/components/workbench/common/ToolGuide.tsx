import { useState } from "react"
import { BookOpen, HelpCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

export type ToolGuideKey =
  | "product-shoot"
  | "face-upscale"
  | "pose-transfer"
  | "face-swap"
  | "outfit-change"
  | "outdoor-shoot"
  | "ai-background"
  | "freeform-gen"
  | "ai-chat"
  | "color-swap"
  | "person-three-view"
  | "flat-to-3d"
  | "prompt-generation"
  | "outfit-video"
  | "video-upscale"

export interface GuideImage {
  src: string
  alt?: string
  caption?: string
}

export interface GuideSection {
  title: string
  body: string[]
  /** 后期可补操作截图 / 示意图，路径放 public 下即可 */
  images?: GuideImage[]
}

export interface ToolGuideDoc {
  title: string
  subtitle: string
  sections: GuideSection[]
  tips?: string[]
  /** 弹窗顶部总览图（可选） */
  coverImages?: GuideImage[]
}

export const TOOL_GUIDES: Record<ToolGuideKey, ToolGuideDoc> = {
  "prompt-generation": {
    title: "提示词生成 · 使用说明",
    subtitle: "用参考图片和提示词要求生成 MiniMax H3 提示词",
    sections: [{ title: "操作步骤", body: ["上传任意数量参考图片。", "填写提示词要求并选择时长。", "生成后可复制，或传入服装展示视频。"] }],
  },
  "product-shoot": {
    title: "棚拍图生成 · 使用说明",
    subtitle: "用服装、人物、姿势等参考图，一键出电商棚拍成片",
    sections: [
      {
        title: "适合做什么",
        body: [
          "电商服装上身棚拍、多姿势成片、配饰搭配出图。",
          "左边传参考，中间调参数，右边看出图结果与历史。",
        ],
      },
      {
        title: "操作步骤",
        body: [
          "1. 选择或上传人物形象、身材比例（可从素材库选）。",
          "2. 上传服装参考；需要时再补帽子、鞋子、配饰等。",
          "3. 可批量加姿势参考，系统会按姿势出多张。",
          "4. 选好画面比例与清晰度，补充提示词后点生成。",
          "5. 右侧查看结果，可下载或送到其他工具继续处理。",
        ],
      },
      {
        title: "注意",
        body: [
          "服装图尽量平整、主体清晰；姿势图建议全身、姿态明确。",
          "生成中可去其他模块操作，互不影响。",
        ],
      },
    ],
    tips: ["成片可一键送到「高清放大」「AI 换装」等继续精修。"],
  },
  "face-upscale": {
    title: "高清放大 · 使用说明",
    subtitle: "细节修复与放大；可选高清 + 脸部修复",
    sections: [
      {
        title: "两种模式",
        body: [
          "仅高清放大：把成片拉清、修细节，适合大部分成片二次精修。",
          "高清 + 脸部修复：在放大同时优化五官；当前提供通用版本。",
        ],
      },
      {
        title: "操作步骤",
        body: [
          "1. 选择处理模式。",
          "2. 若选「高清 + 脸部修复」，再选参考版本（默认通用）。",
          "3. 上传 1 张或多张待处理图（支持批量）。",
          "4. 点「立即处理」，右侧查看进度与结果。",
        ],
      },
      {
        title: "注意",
        body: [
          "请先在「API 设置」补全云端账号；使用脸部修复时还需补全计费密钥。",
          "批量时会按顺序逐张处理，请耐心等待。",
        ],
      },
    ],
  },
  "pose-transfer": {
    title: "姿势迁移 · 使用说明",
    subtitle: "保留人物形象，按参考姿势重新摆拍",
    sections: [
      {
        title: "操作步骤",
        body: [
          "1. 上传人物图（脸与服装主体清晰）。",
          "2. 上传一张或多张姿势参考图。",
          "3. 选择模型版本后点生成。",
          "4. 右侧查看每张姿势对应的成片。",
        ],
      },
      {
        title: "注意",
        body: [
          "姿势参考尽量全身、肢体不被严重遮挡。",
          "多张姿势会批量出图，可在结果区逐张查看下载。",
        ],
      },
    ],
  },
  "face-swap": {
    title: "AI 换脸 · 使用说明",
    subtitle: "把人物脸合到姿势/背景参考图中",
    sections: [
      {
        title: "操作步骤",
        body: [
          "1. 上传「姿势及背景参考图」（目标场景与姿势）。",
          "2. 上传「人物形象参考图」（要换上的脸）。",
          "3. 可按需填写补充提示词。",
          "4. 点生成，右侧查看结果。",
        ],
      },
      {
        title: "注意",
        body: [
          "两张图光线、角度接近时效果通常更好。",
          "请先在「API 设置」补全云端账号后再生成。",
        ],
      },
    ],
  },
  "outfit-change": {
    title: "AI 换装 · 使用说明",
    subtitle: "三种方式：单件上装、单件下装、多件换装",
    sections: [
      {
        title: "三种换装",
        body: [
          "单件上装：只换上衣，下装保持原样。",
          "单件下装：只换下装，上衣保持原样。",
          "多件换装：同时上传上衣 + 下装，一次出完整穿搭。",
        ],
      },
      {
        title: "操作步骤",
        body: [
          "1. 选择换装方式：单件上装 / 单件下装 / 多件换装。",
          "2. 先上传对应服装参考，再上传待换装人物图。",
          "3. 可填补充提示词（材质、版型、光线等）。",
          "4. 点「开始换装」，右侧查看成片。",
        ],
      },
      {
        title: "注意",
        body: [
          "服装图主体清晰、背景干净更稳。",
          "请先在「API 设置」补全云端账号后再生成。",
        ],
      },
    ],
  },
  "outdoor-shoot": {
    title: "外景图生成 · 使用说明",
    subtitle: "自由外景或固定背景",
    sections: [
      {
        title: "两种玩法",
        body: [
          "自由外景：可调类型、构图、文字与影调，适合种草 / 主图 / 大片。",
          "固定背景：锁住场景与姿势，只换人换装（目前单人）。",
        ],
      },
      {
        title: "操作步骤",
        body: [
          "1. 选择玩法与人数。",
          "2. 上传主参考图与替换人物。",
          "3. 按需调整参数后点生成。",
        ],
      },
      {
        title: "注意",
        body: [
          "主参考尽量清晰、主体明确。",
          "固定背景暂仅支持单人。",
          "成片可再送高清放大、换装等继续精修。",
        ],
      },
    ],
  },
  "ai-background": {
    title: "背景生成 · 使用说明",
    subtitle: "详情页生成 / 背景替换（模块若下线则以页面提示为准）",
    sections: [
      {
        title: "操作步骤",
        body: [
          "1. 选择模式（详情页或背景替换）。",
          "2. 按提示上传对应参考图。",
          "3. 补充说明后生成，右侧查看结果。",
        ],
      },
    ],
  },
  "ai-chat": {
    title: "AI 聊天 · 使用说明",
    subtitle: "多轮对话写图片提示词，可带参考附件，一键送到一句话改图",
    sections: [
      {
        title: "适合做什么",
        body: [
          "写 / 改棚拍、外景、种草、换装等中文生图提示词。",
          "上传参考图、视频或资料文件，边聊边打磨到可直接生图。",
        ],
      },
      {
        title: "操作步骤",
        body: [
          "1. 在侧栏打开「AI 聊天」（在一句话改图上方）。",
          "2. 选择模型；需要看图时选带「看图」的型号。",
          "3. 可选上传参考，输入需求后发送，多轮修改。",
          "4. 对满意回复点「复制」，或「送到一句话改图」继续出图。",
        ],
      },
      {
        title: "注意",
        body: [
          "请先登录账号；费用按对话实际用量扣除。",
          "不支持看图的模型仍可聊文字；附件会按说明理解。",
        ],
      },
    ],
    tips: ["提示词满意后送到「一句话改图」可直接带参考图开跑。"],
  },
  "freeform-gen": {
    title: "一句话改图 · 使用说明",
    subtitle: "一句话描述改图需求，支持参考图与多模型出图",
    sections: [
      {
        title: "怎么用",
        body: [
          "可先上传参考图（可选）；缩略图会标「图片1 / 图片2…」。",
          "提示词里输入 @ 可点选引用参考图，插入后以标签显示。",
          "填写提示词，选择模型、分辨率（如有）、比例与生成张数后点生成。",
          "有参考图时自动按参考改图，没有则按文字出图。",
          "可选多种生图模型；按钮旁会显示当前参数下每张图的价格。",
        ],
      },
      {
        title: "注意",
        body: [
          "生成记录会出现在左侧最近任务与历史里。",
          "费用按实际出图扣除，首次会弹出确认；多张会按张数累计。",
        ],
      },
    ],
  },
  "person-three-view": {
    title: "人物三视图 · 使用说明",
    subtitle: "用人物形象（必填）+ 可选比例/服装，生成横向身份参考卡（支持本地 / 云端）",
    sections: [
      {
        title: "适合做什么",
        body: [
          "电商/设计用的人物身份参考卡：左侧面部特写 + 右侧全身正面/侧面/背面。",
          "先定脸与身份，再可选指定身材比例和穿搭。",
          "顶部可切「本地」或「云端」；云端已接入正式工作流。",
        ],
      },
      {
        title: "操作步骤",
        body: [
          "1. 上传人物形象图（必填，脸与发型清晰更好）。",
          "2. 可选上传人物比例图，约束身材比例。",
          "3. 可选上传 1～3 张服装图，统一各视角穿搭。",
          "4. 可填补充提示词后点生成。",
          "5. 右侧查看 16:9 / 2K 成片，可下载或送到其他工具。",
        ],
      },
      {
        title: "注意",
        body: [
          "画面比例与清晰度固定为 16:9 / 2K。",
          "当前请使用本机生成；生成前请在「API 设置」补全云端账号。",
          "服装最多 3 张。",
        ],
      },
    ],
    tips: ["成片可再送到「高清放大」「AI 换装」等继续精修。"],
  },
  "flat-to-3d": {
    title: "平铺转3D · 使用说明",
    subtitle: "用平铺图和参考图生成服装立体效果",
    sections: [
      {
        title: "操作步骤",
        body: [
          "1. 上传平铺图。",
          "2. 上传或从素材库选择参考图。",
          "3. 选择图片比例和分辨率。",
          "4. 确认本地 ComfyUI 已连接后点生成。",
        ],
      },
      {
        title: "注意",
        body: [
          "本地工作流当前需要平铺图和参考图各 1 张。",
          "参考图库的官方图片入口后续接入，当前可使用上传或素材库选择。",
        ],
      },
    ],
  },
  "color-swap": {
    title: "一键换色 · 使用说明",
    subtitle: "按参考色给款式快速换色（支持本地 / 云端）",
    sections: [
      {
        title: "操作步骤",
        body: [
          "1. 上传待换色的款式图。",
          "2. 上传参考色图片（色卡或带目标颜色的图）。",
          "3. 可按需填写补充提示词。",
          "4. 顶部可选「本地」或「云端」，点生成后右侧查看结果。",
        ],
      },
      {
        title: "注意",
        body: [
          "款式图主体清晰、背景干净更稳。",
          "参考色尽量纯净、占画面主体，效果更准。",
          "本地需连接本机服务；云端需在 API 设置里配好账号。",
        ],
      },
    ],
  },
  "outfit-video": {
    title: "服装展示视频 · 使用说明",
    subtitle: "用模特图和平铺图生成服装展示视频",
    sections: [
      {
        title: "操作步骤",
        body: [
          "1. 上传模特图，通常 4～5 张。",
          "2. 上传平铺图，通常正反面 2 张。",
          "3. 选择比例和时长，可填写提示词后开始生成。",
          "4. 生成完成后可下载，或送到「视频放大」。",
        ],
      },
      {
        title: "注意",
        body: [
          "图片会按模特图、平铺图的顺序提交。",
          "生成任务会在后台继续运行，切换工具不会中断。",
          "使用前请在「API 设置」补全 RunningHub 配置。",
        ],
      },
    ],
  },
  "video-upscale": {
    title: "视频放大 · 使用说明",
    subtitle: "上传视频或接收服装展示视频结果后一键放大",
    sections: [
      {
        title: "操作步骤",
        body: [
          "1. 上传本地视频，或从服装展示视频结果传入。",
          "2. 点击开始放大，等待后台任务完成。",
          "3. 在右侧查看结果并下载。",
        ],
      },
      {
        title: "注意",
        body: [
          "请先在「API 设置」补全 RunningHub 配置。",
          "生成任务会在后台继续运行，切换工具不会中断。",
        ],
      },
    ],
  },

}

/** 参数栏右上角：使用说明按钮 + 近全屏说明弹窗 */
export function ToolGuideButton({
  toolKey,
  className,
}: {
  toolKey: ToolGuideKey
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const doc = TOOL_GUIDES[toolKey]
  if (!doc) return null

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setOpen(true)}
        className={cn(
          "h-8 gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground hover:bg-primary/10 hover:text-primary",
          className,
        )}
      >
        <HelpCircle className="h-3.5 w-3.5" />
        使用说明
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className={cn(
            // 近全屏
            "flex h-[min(96vh,920px)] w-[min(96vw,1100px)] max-w-none translate-x-[-50%] translate-y-[-50%] flex-col gap-0 overflow-hidden rounded-2xl border border-border/60 p-0 shadow-2xl",
          )}
        >
          <DialogHeader className="shrink-0 border-b border-border/60 bg-card px-6 py-5 text-left">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
                <BookOpen className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <DialogTitle className="text-xl font-bold tracking-tight text-foreground">
                  {doc.title}
                </DialogTitle>
                <DialogDescription className="text-sm text-muted-foreground">
                  {doc.subtitle}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            <div className="mx-auto max-w-3xl space-y-6">
              {doc.coverImages && doc.coverImages.length > 0 && (
                <div className={cn(
                  "grid gap-3",
                  doc.coverImages.length === 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2",
                )}>
                  {doc.coverImages.map((img, i) => (
                    <figure key={i} className="overflow-hidden rounded-2xl border border-border/50 bg-muted/30">
                      <img
                        src={img.src}
                        alt={img.alt || doc.title}
                        className="max-h-[420px] w-full object-contain bg-background"
                        loading="lazy"
                      />
                      {img.caption && (
                        <figcaption className="border-t border-border/40 px-3 py-2 text-xs text-muted-foreground">
                          {img.caption}
                        </figcaption>
                      )}
                    </figure>
                  ))}
                </div>
              )}

              {doc.sections.map((sec) => (
                <section key={sec.title} className="rounded-2xl border border-border/50 bg-muted/20 p-5">
                  <h3 className="mb-3 text-base font-semibold text-foreground">{sec.title}</h3>
                  <ul className="mb-3 space-y-2">
                    {sec.body.map((line, i) => (
                      <li key={i} className="text-sm leading-relaxed text-foreground/85">
                        {line}
                      </li>
                    ))}
                  </ul>
                  {sec.images && sec.images.length > 0 && (
                    <div className={cn(
                      "mt-4 grid gap-3",
                      sec.images.length === 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2",
                    )}>
                      {sec.images.map((img, i) => (
                        <figure key={i} className="overflow-hidden rounded-xl border border-border/50 bg-background">
                          <img
                            src={img.src}
                            alt={img.alt || sec.title}
                            className="max-h-[360px] w-full object-contain"
                            loading="lazy"
                          />
                          {img.caption && (
                            <figcaption className="border-t border-border/40 px-3 py-2 text-xs text-muted-foreground">
                              {img.caption}
                            </figcaption>
                          )}
                        </figure>
                      ))}
                    </div>
                  )}
                </section>
              ))}
              {doc.tips && doc.tips.length > 0 && (
                <section className="rounded-2xl border border-primary/25 bg-primary/5 p-5">
                  <h3 className="mb-3 text-base font-semibold text-primary">小提示</h3>
                  <ul className="space-y-2">
                    {doc.tips.map((line, i) => (
                      <li key={i} className="text-sm leading-relaxed text-foreground/85">
                        {line}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          </div>

          <div className="shrink-0 border-t border-border/60 bg-card px-6 py-4">
            <Button type="button" className="w-full sm:w-auto" onClick={() => setOpen(false)}>
              知道了，开始使用
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** 参数卡片顶栏：左侧标题 + 右侧使用说明 */
export function ToolParamsHeader({
  toolKey,
  title,
  className,
}: {
  toolKey: ToolGuideKey
  title?: string
  className?: string
}) {
  return (
    <div className={cn("mb-4 flex items-center justify-between gap-3", className)}>
      <div className="min-w-0 text-sm font-semibold text-foreground">
        {title || "参数设置"}
      </div>
      <ToolGuideButton toolKey={toolKey} />
    </div>
  )
}
