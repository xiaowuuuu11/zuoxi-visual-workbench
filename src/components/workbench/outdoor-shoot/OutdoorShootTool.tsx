import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Check,
  Focus,
  ImageOff,
  Lock,
  RotateCcw,
  Sparkles,
  Trees,
  UserRound,
  Users,
} from "lucide-react"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Slider } from "@/components/ui/slider"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { ResultPanel } from "@/components/workbench/product-shoot/ResultPanel"
import { RecentTasks } from "@/components/workbench/product-shoot/ProductShootTool"
import { DropUploadBox, AssetPickerDialog } from "@/components/workbench/common/DropUploadBox"
import { MultiImageUploader, type SlotItem } from "@/components/workbench/common/MultiImageUploader"
import type { AssetCategory } from "@/lib/assetStore"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { cn } from "@/lib/utils"
import { ToolParamsHeader } from "@/components/workbench/common/ToolGuide"
import { StickyParamsPanel } from "@/components/workbench/common/StickyParamsPanel"
import { GenerateBar } from "@/components/workbench/product-shoot/GenerateBar"

/** 亮度 / 对比度 / 饱和度：0.60–1.40，步进 0.01 */
const TONE_MIN = 0.6
const TONE_MAX = 1.4
const TONE_STEP = 0.01
const TONE_DEFAULT = 1

function clampTone(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw)
  if (!Number.isFinite(n)) return TONE_DEFAULT
  const clamped = Math.min(TONE_MAX, Math.max(TONE_MIN, n))
  return Math.round(clamped * 100) / 100
}

function toneFilterCss(brightness: number, contrast: number, saturation: number): string {
  return `brightness(${brightness}) contrast(${contrast}) saturate(${saturation})`
}

function ToneSlider({
  label,
  value,
  onChange,
  lowHint,
  highHint,
}: {
  label: string
  value: number
  onChange: (v: number) => void
  lowHint: string
  highHint: string
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <Label className="text-sm font-normal text-foreground">{label}</Label>
        <span className="rounded-lg bg-muted/50 px-2.5 py-1 font-mono text-sm font-semibold tabular-nums text-primary">
          {value.toFixed(2)}
        </span>
      </div>
      <Slider
        min={TONE_MIN}
        max={TONE_MAX}
        step={TONE_STEP}
        value={[value]}
        onValueChange={(v) => onChange(clampTone(v[0] ?? TONE_DEFAULT))}
        className="w-full"
      />
      <div className="flex justify-between text-[11px] text-muted-foreground">
        <span>{lowHint} {TONE_MIN.toFixed(2)}</span>
        <span>{highHint} {TONE_MAX.toFixed(2)}</span>
      </div>
    </div>
  )
}

/** 以替换人物为底图的影调实时预览 */
function TonePreview({
  urls,
  brightness,
  contrast,
  saturation,
}: {
  urls: string[]
  brightness: number
  contrast: number
  saturation: number
}) {
  const filter = toneFilterCss(brightness, contrast, saturation)

  if (urls.length === 0) {
    return (
      <div className="flex min-h-[280px] w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border/70 bg-muted/30 px-3 py-10 text-center sm:min-h-[320px]">
        <ImageOff className="h-9 w-9 text-muted-foreground/70" />
        <p className="text-sm text-muted-foreground">上传替换人物后预览</p>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <div
        className={cn(
          "grid gap-3",
          urls.length >= 3 ? "grid-cols-3" : urls.length > 1 ? "grid-cols-2" : "grid-cols-1",
        )}
      >
        {urls.map((url, idx) => (
          <div
            key={`${url}-${idx}`}
            className="relative overflow-hidden rounded-2xl border border-border/60 bg-muted/40 shadow-sm"
          >
            <div
              className={cn(
                "w-full",
                urls.length === 1 ? "aspect-[3/4] max-h-[420px] min-h-[280px]" : "aspect-[3/4] min-h-[200px]",
              )}
            >
              <img
                src={url}
                alt={urls.length > 1 ? `替换人物预览 ${idx + 1}` : "替换人物影调预览"}
                className="h-full w-full object-cover transition-[filter] duration-150"
                style={{ filter }}
                draggable={false}
              />
            </div>
            {urls.length > 1 && (
              <span className="absolute left-2 top-2 rounded-md bg-background/80 px-1.5 py-0.5 text-[10px] font-medium text-foreground shadow-sm backdrop-blur-sm">
                人物 {idx + 1}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

interface Props {
  p: WorkbenchProps
}

type PersonMode = "single" | "multi"
/** 外景场景模式：自由外景（现有）/ 固定背景（新工作流） */
type OutdoorSceneMode = "free" | "fixed"
type OutdoorType = "xiaohongshu" | "tmall" | "creative-poster"
/** 成片是否带文字：要 / 不要 */
type WithText = "yes" | "no"
/** 构图：全身 / 半身 */
type Composition = "full" | "half"
/** 姿势跟哪张图走：主参考图 / 替换人物图 */
type PoseSource = "scene" | "person"
type PickTarget = "scene" | "pose" | "poseMulti" | "detail"

const SINGLE_SLOT: Record<"scene" | "pose" | "detail", string> = {
  scene: "sceneImage",
  pose: "poseImage",
  detail: "detailImage",
}

/** 外景两大玩法：视觉语言刻意拉开，避免和人数切换长成一样 */
function OutdoorSceneModePicker({
  value,
  onChange,
}: {
  value: OutdoorSceneMode
  onChange: (v: OutdoorSceneMode) => void
}) {
  const cards: Array<{
    value: OutdoorSceneMode
    title: string
    tag: string
    summary: string
    bullets: string[]
    Icon: typeof Trees
  }> = [
    {
      value: "free",
      title: "自由外景",
      tag: "可创作",
      summary: "可调类型、构图、文字与影调",
      bullets: ["类型构图", "姿势可选", "影调预览"],
      Icon: Trees,
    },
    {
      value: "fixed",
      title: "固定背景",
      tag: "锁场景",
      summary: "锁背景与姿势，只换人换装",
      bullets: ["锁场景", "细节可选", "单人可用"],
      Icon: Focus,
    },
  ]

  return (
    <div className="space-y-3">
      <div className="px-0.5 text-sm font-semibold text-foreground">外景玩法</div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {cards.map((card) => {
          const active = value === card.value
          const Icon = card.Icon
          return (
            <button
              key={card.value}
              type="button"
              onClick={() => onChange(card.value)}
              aria-pressed={active}
              className={cn(
                "group relative overflow-hidden rounded-2xl border-2 p-3.5 text-left transition-all",
                active
                  ? "scale-[1.01] border-primary bg-primary/10 shadow-[0_12px_28px_hsl(var(--primary)/0.22)] ring-2 ring-primary/30"
                  : "border-border/70 bg-card/60 opacity-70 hover:border-primary/40 hover:bg-muted/30 hover:opacity-100",
              )}
            >
              {active && (
                <span className="absolute right-2.5 top-2.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
                  <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                </span>
              )}
              <div className="relative space-y-2.5 pr-6">
                <div className="flex items-start justify-between gap-2">
                  <span
                    className={cn(
                      "inline-flex h-10 w-10 items-center justify-center rounded-xl transition-colors",
                      active
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "bg-muted text-muted-foreground ring-1 ring-border/60",
                    )}
                  >
                    <Icon className="h-5 w-5" />
                  </span>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                      active ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {card.value === "free" ? <Sparkles className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
                    {card.tag}
                  </span>
                </div>

                <div className="space-y-0.5">
                  <div
                    className={cn(
                      "text-[15px] font-semibold tracking-tight",
                      active ? "text-primary" : "text-foreground",
                    )}
                  >
                    {card.title}
                  </div>
                  <p className="text-xs leading-snug text-muted-foreground">{card.summary}</p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {card.bullets.map((b) => (
                    <span
                      key={b}
                      className={cn(
                        "rounded-md px-1.5 py-0.5 text-[10px] font-medium",
                        active ? "bg-primary/10 text-primary" : "bg-muted/80 text-muted-foreground",
                      )}
                    >
                      {b}
                    </span>
                  ))}
                </div>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** 人数：次级分段，刻意弱于「外景玩法」 */
function PersonModeChips({
  value,
  onChange,
  fixedScene,
}: {
  value: PersonMode
  onChange: (v: PersonMode) => void
  fixedScene: boolean
}) {
  const options: Array<{ value: PersonMode; label: string; hint: string; Icon: typeof UserRound }> = [
    { value: "single", label: "单人", hint: "1 张人物", Icon: UserRound },
    {
      value: "multi",
      label: fixedScene ? "多人" : "多人",
      hint: "2～3 张人物",
      Icon: Users,
    },
  ]
  return (
    <div className="space-y-2">
      <div className="px-0.5">
        <Label className="text-sm font-medium text-foreground">人数</Label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {options.map((opt) => {
          const active = value === opt.value
          const Icon = opt.Icon
          const disabledLook = false
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              className={cn(
                "flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all",
                active
                  ? "border-primary bg-primary/10 shadow-sm"
                  : "border-border/70 bg-muted/20 hover:border-primary/30 hover:bg-muted/40",
                disabledLook && !active && "opacity-70",
              )}
            >
              <span
                className={cn(
                  "inline-flex h-8 w-8 items-center justify-center rounded-lg",
                  active ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground ring-1 ring-border/60",
                )}
              >
                <Icon className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className={cn("block text-sm font-medium", active ? "text-primary" : "text-foreground")}>
                  {opt.label}
                </span>
                <span className="block text-[11px] text-muted-foreground">{opt.hint}</span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** 参数项用的小分段控件（图片类型 / 文字 / 姿势等） */
function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: string; previewUrls?: string[] }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="flex rounded-xl border border-border bg-muted/30 p-1">
      {options.map((opt) => {
        const active = value === opt.value
        const urls = (opt.previewUrls || []).filter(Boolean)
        const btnClass = cn(
          "w-full rounded-lg px-3 py-1.5 text-sm font-normal transition-all",
          active
            ? "bg-primary text-primary-foreground shadow-sm"
            : "text-muted-foreground hover:bg-background/70 hover:text-foreground",
        )

        // 有图才出悬浮预览；无图保持普通按钮，避免空卡片打扰
        if (urls.length === 0) {
          return (
            <div key={opt.value} className="min-w-0 flex-1">
              <button type="button" onClick={() => onChange(opt.value)} className={btnClass}>
                {opt.label}
              </button>
            </div>
          )
        }

        return (
          <div key={opt.value} className="min-w-0 flex-1">
            <HoverCard openDelay={120} closeDelay={80}>
              <HoverCardTrigger asChild>
                <button type="button" onClick={() => onChange(opt.value)} className={btnClass}>
                  {opt.label}
                </button>
              </HoverCardTrigger>
              <HoverCardContent
                side="top"
                align="center"
                sideOffset={10}
                className="w-auto max-w-[min(92vw,360px)] border-border/80 bg-popover p-2 shadow-xl"
              >
                <div className="mb-1.5 px-0.5 text-xs font-medium text-muted-foreground">
                  {opt.label}预览
                </div>
                <div
                  className={cn(
                    "grid gap-1.5",
                    urls.length >= 3 ? "grid-cols-3" : urls.length === 2 ? "grid-cols-2" : "grid-cols-1",
                  )}
                >
                  {urls.slice(0, 3).map((url, idx) => (
                    <div
                      key={`${opt.value}-${idx}`}
                      className="overflow-hidden rounded-lg border border-border/60 bg-muted/30"
                    >
                      <img
                        src={url}
                        alt={`${opt.label}预览${urls.length > 1 ? ` ${idx + 1}` : ""}`}
                        className={cn(
                          "block object-cover",
                          urls.length === 1
                            ? "h-auto max-h-[280px] w-[240px] max-w-[min(72vw,240px)] object-contain"
                            : "h-[108px] w-[108px]",
                        )}
                        draggable={false}
                      />
                    </div>
                  ))}
                </div>
              </HoverCardContent>
            </HoverCard>
          </div>
        )
      })}
    </div>
  )
}

export function OutdoorShootTool({ p }: Props) {
  const {
    slots,
    multiSlots,
    scalars,
    setScalar,
    handleSlotChange,
    addMultiSlotFiles,
    setMultiSlotItems,
  } = p

  const getSlot = (key: string) =>
    slots[key] as
      | { previewUrl: string | null; status: string; fileName?: string | null; file?: File | null }
      | undefined

  const [picker, setPicker] = useState<{
    open: boolean
    kind: "asset" | "generated"
    category: AssetCategory | null
    target: PickTarget | null
  }>({ open: false, kind: "asset", category: null, target: null })

  const sceneModeRaw = String(scalars.outdoorSceneMode ?? "free").toLowerCase()
  const outdoorSceneMode: OutdoorSceneMode =
    sceneModeRaw === "fixed" || sceneModeRaw === "fixed-bg" || sceneModeRaw === "fixed_background"
      ? "fixed"
      : "free"

  const personMode: PersonMode = String(scalars.personMode ?? "single") === "multi" ? "multi" : "single"

  const outdoorRecentMatch = useCallback(
    (item: {
      title?: string
      scalars?: Record<string, string | boolean>
      paramsSnapshot?: { scalars?: Record<string, string | boolean> } | null
    }) => {
      const s = {
        ...(item.paramsSnapshot?.scalars || {}),
        ...(item.scalars || {}),
      }
      const mode = String(s.outdoorSceneMode || "").toLowerCase()
      const title = String(item.title || "")
      const isFixed =
        mode === "fixed" ||
        mode === "fixed-bg" ||
        mode === "fixed_background" ||
        title.includes("固定背景")
      const isMulti = String(s.personMode || "").toLowerCase() === "multi" || title.includes("多人")
      const sceneMatches = outdoorSceneMode === "fixed" ? isFixed : !isFixed
      // 外景最近任务按「自由/固定 + 单人/多人」双重隔离。
      // 没有模式标记的旧任务按自由外景单人兼容处理。
      const personMatches = personMode === "multi" ? isMulti : !isMulti
      return sceneMatches && personMatches
    },
    [outdoorSceneMode, personMode],
  )
  const outdoorTypeRaw = String(scalars.outdoorType ?? "xiaohongshu")
  const outdoorType: OutdoorType =
    outdoorTypeRaw === "tmall"
      ? "tmall"
      : outdoorTypeRaw === "creative-poster"
        ? "creative-poster"
        : "xiaohongshu"
  const withText: WithText = String(scalars.withText ?? "no") === "yes" ? "yes" : "no"
  const composition: Composition =
    scalars.fullBody === false || String(scalars.fullBody) === "false" || String(scalars.fullBody) === "half"
      ? "half"
      : "full"
  const poseSource: PoseSource =
    String(scalars.poseSource ?? "scene") === "person" ? "person" : "scene"

  useEffect(() => {
    if (!scalars.outdoorSceneMode) setScalar("outdoorSceneMode", "free")
    if (!scalars.personMode) setScalar("personMode", "single")
    if (!scalars.outdoorType) setScalar("outdoorType", "xiaohongshu")
    if (scalars.withText === undefined || scalars.withText === null || scalars.withText === "") {
      setScalar("withText", "no")
    }
    if (scalars.fullBody === undefined || scalars.fullBody === null || scalars.fullBody === "") {
      setScalar("fullBody", true)
    }
    if (!scalars.poseSource) setScalar("poseSource", "scene")
    // 自由外景 / 固定背景默认画幅均为 3:4（只在空值时写，不抢用户已选）
    if (!scalars.aspectRatio) {
      setScalar("aspectRatio", "3:4")
    }
    if (!scalars.resolution) setScalar("resolution", "2K")
    if (scalars.brightness === undefined || scalars.brightness === null || scalars.brightness === "") {
      setScalar("brightness", String(TONE_DEFAULT))
    }
    if (scalars.contrast === undefined || scalars.contrast === null || scalars.contrast === "") {
      setScalar("contrast", String(TONE_DEFAULT))
    }
    if (scalars.saturation === undefined || scalars.saturation === null || scalars.saturation === "") {
      setScalar("saturation", String(TONE_DEFAULT))
    }
  }, [
    scalars.outdoorSceneMode,
    scalars.personMode,
    scalars.outdoorType,
    scalars.withText,
    scalars.fullBody,
    scalars.poseSource,
    scalars.aspectRatio,
    scalars.resolution,
    scalars.brightness,
    scalars.contrast,
    scalars.saturation,
    outdoorSceneMode,
    setScalar,
  ])

  const brightness = clampTone(scalars.brightness ?? TONE_DEFAULT)
  const contrast = clampTone(scalars.contrast ?? TONE_DEFAULT)
  const saturation = clampTone(scalars.saturation ?? TONE_DEFAULT)
  const toneIsDefault =
    brightness === TONE_DEFAULT && contrast === TONE_DEFAULT && saturation === TONE_DEFAULT

  const resetTone = () => {
    setScalar("brightness", String(TONE_DEFAULT))
    setScalar("contrast", String(TONE_DEFAULT))
    setScalar("saturation", String(TONE_DEFAULT))
  }

  const goToHistory = () =>
    window.dispatchEvent(
      new CustomEvent("switch-tool", { detail: { tool: "history", filter: "outdoor-shoot" } }),
    )

  const setOutdoorSceneMode = (next: OutdoorSceneMode) => {
    if (next === outdoorSceneMode) return
    setScalar("outdoorSceneMode", next)
    if (next === "fixed") {
      // 固定背景与自由外景共用人数槽；固定背景多人由云端工作流处理。
      handleSlotChange("expressionImage", null)
      const poses = multiSlots.poseImages || []
      if (poses.length > 3) setMultiSlotItems("poseImages", poses.slice(0, 3))
      const details = multiSlots.detailImages || []
      if (details.length > 3) setMultiSlotItems("detailImages", details.slice(0, 3))
      if (!scalars.aspectRatio) setScalar("aspectRatio", "3:4")
    } else {
      // 回自由外景：清固定背景专属槽，避免下次再切回去误用旧图
      handleSlotChange("detailImage", null)
      setMultiSlotItems("detailImages", [])
      if (!scalars.aspectRatio) setScalar("aspectRatio", "3:4")
    }
  }

  const setPersonMode = (next: PersonMode) => {
    if (next === personMode) return
    setScalar("personMode", next)
    if (next === "multi") {
      // 切多人：清单人槽，防串参；多图槽最多保留 3 张（2–3 人）
      handleSlotChange("poseImage", null)
      const poses = multiSlots.poseImages || []
      if (poses.length > 3) setMultiSlotItems("poseImages", poses.slice(0, 3))
    } else {
      // 切单人：清多人槽
      setMultiSlotItems("poseImages", [])
    }
  }

  const sceneSlot = getSlot("sceneImage")
  const poseSlot = getSlot("poseImage")
  const detailSlot = getSlot("detailImage")
  const detailItems: SlotItem[] = multiSlots.detailImages || []

  const poseItems: SlotItem[] = multiSlots.poseImages || []

  const hasScene = Boolean(sceneSlot?.file)
  const readyPoseItems = poseItems.filter((item) => Boolean(item?.file))
  const hasReplacePerson =
    personMode === "multi"
      ? readyPoseItems.length >= 2 && readyPoseItems.length <= 3
      : Boolean(poseSlot?.file)
  // 自由外景 / 固定背景：主参考 + 替换人物必填；固定背景款式细节可选
  // 固定背景多人使用已发布的 fixed-multi 云端工作流。
  const canSubmit = hasScene && hasReplacePerson

  /** 影调预览底图：优先替换人物；多人最多展示已上传的人物图 */
  const tonePreviewUrls = useMemo(() => {
    if (personMode === "multi") {
      return poseItems
        .map((it) => it.previewUrl || "")
        .filter(Boolean)
        .slice(0, 3)
    }
    const single = poseSlot?.previewUrl || ""
    return single ? [single] : []
  }, [personMode, poseItems, poseSlot?.previewUrl])

  return (
    <div className="flex items-stretch gap-5">
      <div className="w-[75px] shrink-0">
        <RecentTasks
          p={p}
          filterToolKey="outdoor-shoot"
          filterMatch={outdoorRecentMatch}
          // 云端可多路同时展示；本地仍串行（allowMultiRunning=false）
          allowMultiRunning={(p.effectiveRuntimeMode || p.runtimeMode) === "cloud"}
          runningTaskIds={
            (p.effectiveRuntimeMode || p.runtimeMode) === "cloud"
              ? (p.cloudRunningTaskIds || [])
              : undefined
          }
          runningTaskId={
            (p.effectiveRuntimeMode || p.runtimeMode) === "cloud"
              ? null
              : undefined
          }
          onDeleteTask={(id) => p.deleteHistoryItem?.(id)}
          onViewAll={goToHistory}
        />
      </div>

      <div className="min-w-0 flex-1">
        <StickyParamsPanel
          header={
            <ToolParamsHeader
              toolKey="outdoor-shoot"
              title="外景图生成"
              className="mb-0"
            />
          }
          footer={
            <GenerateBar
              p={p}
              compact
              label={
                outdoorSceneMode === "fixed"
                  ? "立即生成"
                  : "立即生成"
              }
              disabled={!canSubmit}
            />
          }
        >
          <div className="space-y-5">
            <OutdoorSceneModePicker
              value={outdoorSceneMode}
              onChange={setOutdoorSceneMode}
            />

            <PersonModeChips
              value={personMode}
              onChange={setPersonMode}
              fixedScene={outdoorSceneMode === "fixed"}
            />

            <div className="space-y-5">
            {personMode === "single" ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label className="text-base font-normal text-foreground">
                    <span className="text-destructive">*</span> 主参考图
                  </Label>
                  <DropUploadBox
                    label="主参考图"
                    hint="上传主参考"
                    value={sceneSlot?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("sceneImage", f)}
                    onPickLibrary={() =>
                      setPicker({ open: true, kind: "asset", category: "bg", target: "scene" })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-base font-normal text-foreground">
                    <span className="text-destructive">*</span> 替换人物
                  </Label>
                  <DropUploadBox
                    label="替换人物"
                    hint="上传人物图"
                    value={poseSlot?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("poseImage", f)}
                    onPickLibrary={() =>
                      setPicker({ open: true, kind: "asset", category: "person", target: "pose" })
                    }
                  />
                </div>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <Label className="text-base font-normal text-foreground">
                    <span className="text-destructive">*</span> 主参考图
                  </Label>
                  <div className="w-full sm:w-[calc(50%-0.5rem)]">
                    <DropUploadBox
                      label="主参考图"
                      hint="上传主参考"
                      value={sceneSlot?.previewUrl ?? null}
                      onChange={(f) => handleSlotChange("sceneImage", f)}
                      onPickLibrary={() =>
                        setPicker({ open: true, kind: "asset", category: "bg", target: "scene" })
                      }
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label className="text-base font-normal text-foreground">
                    <span className="text-destructive">*</span>{" "}
                    替换人物（2～3 人）
                  </Label>
                  <MultiImageUploader
                    label=""
                    items={poseItems}
                    maxCount={3}
                    onChange={(items) => setMultiSlotItems("poseImages", items)}
                    onUpload={(files) => {
                      void addMultiSlotFiles("poseImages", files)
                    }}
                    onClearAll={() => setMultiSlotItems("poseImages", [])}
                    onPickLibrary={() =>
                      setPicker({ open: true, kind: "asset", category: "person", target: "poseMulti" })
                    }
                  />
                </div>
              </>
            )}

            {outdoorSceneMode === "fixed" && personMode === "single" && (
              <div className="space-y-2">
                <Label className="text-base font-normal text-foreground">
                  款式细节
                  <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                    可选
                  </span>
                </Label>
                <div className="w-full sm:w-[calc(50%-0.5rem)]">
                  <DropUploadBox
                    label="款式细节"
                    hint="颜色 / 面料 / 图标"
                    value={detailSlot?.previewUrl ?? null}
                    onChange={(f) => handleSlotChange("detailImage", f)}
                    onPickLibrary={() =>
                      setPicker({ open: true, kind: "asset", category: "outfit", target: "detail" })
                    }
                  />
                </div>
              </div>
            )}

            {outdoorSceneMode === "fixed" && personMode === "multi" && (
              <div className="space-y-2">
                <Label className="text-base font-normal text-foreground">
                  款式细节
                  <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                    可选，按人物顺序最多 3 张
                  </span>
                </Label>
                <MultiImageUploader
                  label=""
                  items={detailItems}
                  maxCount={3}
                  onChange={(items) => setMultiSlotItems("detailImages", items)}
                  onUpload={(files) => void addMultiSlotFiles("detailImages", files)}
                  onClearAll={() => setMultiSlotItems("detailImages", [])}
                  onPickLibrary={() =>
                    setPicker({ open: true, kind: "asset", category: "outfit", target: "detail" })
                  }
                />
              </div>
            )}

            {outdoorSceneMode === "free" && (
              <>
            <div className="space-y-2">
              <Label className="text-base font-normal text-foreground">图片类型</Label>
              <Segmented
                value={outdoorType}
                onChange={(v) => setScalar("outdoorType", v)}
                options={[
                  { value: "xiaohongshu", label: "小红书种草图" },
                  { value: "tmall", label: "天猫主图" },
                  { value: "creative-poster", label: "海报大片" },
                ]}
              />
            </div>

            <div className="space-y-2">
              <Label className="text-base font-normal text-foreground">构图</Label>
              <Segmented
                value={composition}
                onChange={(v) => setScalar("fullBody", v === "full")}
                options={[
                  { value: "full", label: "全身" },
                  { value: "half", label: "半身" },
                ]}
              />
            </div>

            <div className="space-y-2">
              <Label className="text-base font-normal text-foreground">文字</Label>
              <Segmented
                value={withText}
                onChange={(v) => setScalar("withText", v)}
                options={[
                  { value: "yes", label: "要" },
                  { value: "no", label: "不要" },
                ]}
              />
              {withText === "yes" && (
                <div className="space-y-2 rounded-xl border border-border/60 bg-muted/20 p-3">
                  <Textarea
                    value={String(scalars.textContent ?? "")}
                    onChange={(e) => setScalar("textContent", e.target.value)}
                    placeholder="标题或卖点"
                    className="min-h-[80px] resize-none rounded-xl border-border bg-background text-sm"
                  />
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label className="text-base font-normal text-foreground">姿势参考</Label>
              <Segmented
                value={poseSource}
                onChange={(v) => setScalar("poseSource", v)}
                options={[
                  {
                    value: "scene",
                    label: "主参考图",
                    previewUrls: sceneSlot?.previewUrl ? [sceneSlot.previewUrl] : [],
                  },
                  {
                    value: "person",
                    label: "替换人物",
                    previewUrls: tonePreviewUrls,
                  },
                ]}
              />
            </div>

            <div className="space-y-3 rounded-xl border border-border/60 bg-muted/20 p-4">
              <div className="flex items-start justify-between gap-3">
                <Label className="text-base font-normal text-foreground">影调</Label>
                <button
                  type="button"
                  onClick={resetTone}
                  disabled={toneIsDefault}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-lg border border-border/70 bg-background/80 px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors",
                    toneIsDefault
                      ? "cursor-not-allowed opacity-40"
                      : "hover:bg-muted/60 hover:text-primary",
                  )}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  重置
                </button>
              </div>

              <div className="space-y-4">
                <div className="min-w-0">
                  <div className="mx-auto w-full max-w-[360px] sm:max-w-[400px]">
                    <TonePreview
                      urls={tonePreviewUrls}
                      brightness={brightness}
                      contrast={contrast}
                      saturation={saturation}
                    />
                  </div>
                </div>
                <div className="space-y-4">
                  <ToneSlider
                    label="亮度"
                    value={brightness}
                    onChange={(v) => setScalar("brightness", String(v))}
                    lowHint="暗"
                    highHint="亮"
                  />
                  <ToneSlider
                    label="对比度"
                    value={contrast}
                    onChange={(v) => setScalar("contrast", String(v))}
                    lowHint="柔"
                    highHint="硬"
                  />
                  <ToneSlider
                    label="饱和度"
                    value={saturation}
                    onChange={(v) => setScalar("saturation", String(v))}
                    lowHint="淡"
                    highHint="艳"
                  />
                </div>
              </div>
            </div>
              </>
            )}

            <div className="space-y-3">
              <Label className="text-base font-normal text-foreground">画面</Label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">比例</Label>
                  <Select
                    value={String(
                      scalars.aspectRatio ?? "3:4",
                    )}
                    onValueChange={(v) => setScalar("aspectRatio", v)}
                  >
                    <SelectTrigger className="h-10 rounded-xl border-border bg-muted/30 text-sm transition-shadow focus:shadow-[var(--focus-ring)]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1:1">1:1</SelectItem>
                      <SelectItem value="4:3">4:3</SelectItem>
                      <SelectItem value="3:2">3:2</SelectItem>
                      <SelectItem value="16:9">16:9</SelectItem>
                      <SelectItem value="21:9">21:9</SelectItem>
                      <SelectItem value="3:4">3:4</SelectItem>
                      <SelectItem value="2:3">2:3</SelectItem>
                      <SelectItem value="4:5">4:5</SelectItem>
                      <SelectItem value="5:7">5:7</SelectItem>
                      <SelectItem value="9:16">9:16</SelectItem>
                      <SelectItem value="9:21">9:21</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">清晰度</Label>
                  <Select
                    value={(() => {
                      const raw = String(scalars.resolution ?? "2K")
                      const up = raw.toUpperCase()
                      return up === "1K" || up === "2K" || up === "4K" ? up : "2K"
                    })()}
                    onValueChange={(v) => setScalar("resolution", v)}
                  >
                    <SelectTrigger className="h-10 rounded-xl border-border bg-muted/30 text-sm transition-shadow focus:shadow-[var(--focus-ring)]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1K">1K</SelectItem>
                      <SelectItem value="2K">2K</SelectItem>
                      <SelectItem value="4K">4K</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-sm font-normal text-foreground">补充说明（可选）</Label>
              <Textarea
                value={String(scalars.prompt ?? "")}
                onChange={(e) => setScalar("prompt", e.target.value)}
                placeholder="光影、妆造等额外要求"
                className="min-h-[88px] resize-none rounded-xl border-border bg-muted/30 text-sm"
              />
            </div>
            </div>
          </div>
        </StickyParamsPanel>
      </div>

      <div className="flex min-h-0 min-w-0 flex-[2] flex-col">
        <div className="min-h-0 flex-1 overflow-hidden rounded-2xl bg-card p-5 shadow-md">
          <ResultPanel p={p} />
        </div>
      </div>

      <AssetPickerDialog
        open={picker.open}
        kind={picker.kind}
        category={picker.category || undefined}
        onClose={() => setPicker({ open: false, kind: "asset", category: null, target: null })}
        onPick={(file) => {
          const t = picker.target
          if (t === "poseMulti") void addMultiSlotFiles("poseImages", [file])
          else if (t && t in SINGLE_SLOT) {
            handleSlotChange(SINGLE_SLOT[t as keyof typeof SINGLE_SLOT], file)
          }
          setPicker({ open: false, kind: "asset", category: null, target: null })
        }}
      />
    </div>
  )
}
