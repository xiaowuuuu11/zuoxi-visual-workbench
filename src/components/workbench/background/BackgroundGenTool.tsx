import { ImagePlus, ListPlus, Palette, Replace } from "lucide-react"
import { Label } from "@/components/ui/label"
import { ImageUploader } from "@/components/workbench/common/ImageUploader"
import { PageModeSection } from "@/components/workbench/common/PageModeSwitcher"
import { ResultPanel } from "@/components/workbench/product-shoot/ResultPanel"
import { RecentTasks } from "@/components/workbench/product-shoot/ProductShootTool"
import type { WorkbenchProps } from "@/pages/Workbench/useWorkbench"
import { ToolParamsHeader } from "@/components/workbench/common/ToolGuide"

interface Props {
  p: WorkbenchProps
}

export function BackgroundGenTool({ p }: Props) {
  const { slots, scalars, setScalar, handleSlotChange, handleGenerate, isGenerating } = p
  const getSlot = (key: string) => slots[key] as { previewUrl: string | null; status: string; fileName?: string | null; file?: File | null } | undefined
  const mode = String(scalars.bgMode || "detail") as "detail" | "bg"

  const goToHistory = () => window.dispatchEvent(new CustomEvent('switch-tool', { detail: 'history' }))
  return (
    <div className="flex items-stretch gap-5">
      <div className="w-[75px] shrink-0">
        <RecentTasks
          p={p}
          filterToolKey="ai-background"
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
      <div className="min-w-0 flex-1 space-y-4">
        <div className="rounded-2xl bg-card p-6">
          
          <ToolParamsHeader toolKey="ai-background" title="背景生成" />
<div className="mb-5 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-[0_4px_14px_hsl(var(--primary)/0.45)]">
              <Palette className="h-4 w-4" strokeWidth={2.2} />
            </div>
            <div className="flex-1">
              <h2 className="text-lg font-bold tracking-tight text-foreground leading-none">背景生成</h2>
            </div>
            <span className="rounded-full bg-primary px-2.5 py-0.5 text-[10px] font-bold text-primary-foreground">AI</span>
          </div>

          <div className="space-y-5">
            <PageModeSection
              title="生成模式"
              value={mode}
              onChange={(v) => setScalar("bgMode", v)}
              options={[
                { value: "detail", label: "详情页生成", Icon: ImagePlus },
                { value: "bg", label: "背景替换", Icon: Replace },
              ]}
            />

            <div className="space-y-5 border-t border-border/50 pt-5">
            {mode === "detail" && (
              <div className="space-y-4">
                <div>
                  <Label className="text-base font-semibold text-foreground">详情页参考图</Label>
                  <div className="mt-2 max-w-sm">
                    <ImageUploader label="" required value={getSlot("detailRefImage")?.previewUrl ?? null}
                      onChange={(file) => handleSlotChange("detailRefImage", file)} />
                  </div>
                </div>
                <div>
                  <Label className="text-base font-semibold text-foreground">人物穿搭参考图</Label>
                  <div className="mt-2 max-w-sm">
                    <ImageUploader label="" required value={getSlot("outfitImage")?.previewUrl ?? null}
                      onChange={(file) => handleSlotChange("outfitImage", file)} />
                  </div>
                </div>
                <div>
                  <Label className="text-base font-semibold text-foreground">款式高清图<span className="ml-1 text-xs font-normal text-muted-foreground">（可选）</span></Label>
                  <div className="mt-2 max-w-sm">
                    <ImageUploader label="" value={getSlot("styleImage")?.previewUrl ?? null}
                      onChange={(file) => handleSlotChange("styleImage", file)} />
                  </div>
                </div>
                <div>
                  <Label className="text-base font-semibold text-foreground">人物形象图<span className="ml-1 text-xs font-normal text-muted-foreground">（可选）</span></Label>
                  <div className="mt-2 max-w-sm">
                    <ImageUploader label="" value={getSlot("personImage")?.previewUrl ?? null}
                      onChange={(file) => handleSlotChange("personImage", file)} />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label className="text-base font-semibold text-foreground">补充提示词</Label>
                  <textarea
                    value={(scalars.prompt as string) || ""}
                    onChange={(e) => setScalar("prompt", e.target.value)}
                    rows={3}
                    placeholder="描述想要的详情页风格、场景、光影等"
                    className="w-full rounded-xl border border-border bg-muted/30 px-3 py-2 text-sm outline-none focus:border-primary resize-none"
                  />
                </div>
              </div>
            )}

            {mode === "bg" && (
              <div className="space-y-4">
                <div>
                  <Label className="text-base font-semibold text-foreground">背景参考图</Label>
                  <div className="mt-2 max-w-sm">
                    <ImageUploader label="" required value={getSlot("bgImage")?.previewUrl ?? null}
                      onChange={(file) => handleSlotChange("bgImage", file)} />
                  </div>
                </div>
                <div>
                  <Label className="text-base font-semibold text-foreground">人物穿搭参考图</Label>
                  <div className="mt-2 max-w-sm">
                    <ImageUploader label="" required value={getSlot("outfitImage")?.previewUrl ?? null}
                      onChange={(file) => handleSlotChange("outfitImage", file)} />
                  </div>
                </div>
                <div>
                  <Label className="text-base font-semibold text-foreground">表情参考图<span className="ml-1 text-xs font-normal text-muted-foreground">（可选）</span></Label>
                  <div className="mt-2 max-w-sm">
                    <ImageUploader label="" value={getSlot("faceImage")?.previewUrl ?? null}
                      onChange={(file) => handleSlotChange("faceImage", file)} />
                  </div>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => handleGenerate()}
              disabled={false}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-base font-bold text-primary-foreground shadow-[0_6px_20px_hsl(var(--primary)/0.45)] transition-all hover:brightness-105 disabled:opacity-50"
            >
              {isGenerating && p.runtimeMode === "local" ? (
                <>
                  <ListPlus className="h-4 w-4" />
                  加入排队
                </>
              ) : (
                "立即生成"
              )}
            </button>
            </div>
          </div>
        </div>
      </div>

      <div className="min-w-0 flex-[2] rounded-2xl bg-card p-5">
        <ResultPanel p={p} />
      </div>
    </div>
  )
}
