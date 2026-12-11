import { useEffect, useMemo, useState } from "react"
import {
  Check,
  History,
  Moon,
  Palette,
  Plus,
  Settings2,
  ShieldCheck,
  Sun,
  Tag,
  Trash2,
  Wand2,
} from "lucide-react"
import {
  getCurrentPlatformVersion,
  listPlatformChangelog,
} from "@/config/platformVersion"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  CUSTOM_COLOR_PRESETS,
  DARK_THEME_PREVIEW,
  DEFAULT_CUSTOM_ACCENT,
  DEFAULT_CUSTOM_BG,
  LIGHT_THEME_PREVIEW,
  type AppearanceState,
  type CustomTheme,
  applyCustomTheme,
  contrastRatio,
  deleteCustomTheme,
  listCustomThemes,
  normalizeHex,
  pickOnAccent,
  previewCustomColors,
  readAppearanceState,
  readDraftCustom,
  saveCustomTheme,
  setAppearance,
  softFgOnBg,
} from "@/lib/appearance"
import { PasswordSettings } from "@/components/workbench/lock/AccessLock"

type PlatformSection = "appearance" | "password" | "version"

const SECTIONS: Array<{
  id: PlatformSection
  label: string
  desc: string
  Icon: typeof Palette
}> = [
  {
    id: "appearance",
    label: "外观配色",
    desc: "浅色 / 暗黑 / 自定义",
    Icon: Palette,
  },
  {
    id: "password",
    label: "访问密码",
    desc: "打开工具前校验",
    Icon: ShieldCheck,
  },
  {
    id: "version",
    label: "版本与更新",
    desc: "版本号与更新记录",
    Icon: History,
  },
]

/** 浅色/暗黑卡片的迷你示意图：固定色预览，避免被当前自定义主题 token 染色 */
const BUILTIN_OPTIONS: Array<{
  value: "light" | "dark"
  label: string
  desc: string
  Icon: typeof Sun
  preview: typeof LIGHT_THEME_PREVIEW | typeof DARK_THEME_PREVIEW
}> = [
  {
    value: "light",
    label: "浅色",
    desc: "白底 + 深色文字，日常最清晰",
    Icon: Sun,
    preview: LIGHT_THEME_PREVIEW,
  },
  {
    value: "dark",
    label: "暗黑",
    desc: "黑底 + 浅色文字，夜间更护眼",
    Icon: Moon,
    preview: DARK_THEME_PREVIEW,
  },
]

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (hex: string) => void
}) {
  const hex = normalizeHex(value) || DEFAULT_CUSTOM_BG
  return (
    <div className="space-y-1.5">
      <Label className="text-sm text-foreground">{label}</Label>
      <div className="flex items-center gap-2">
        <label className="relative h-10 w-12 shrink-0 cursor-pointer overflow-hidden rounded-xl border border-border shadow-sm">
          <span className="absolute inset-0" style={{ backgroundColor: hex }} />
          <input
            type="color"
            value={hex}
            onChange={(e) => onChange(e.target.value)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            aria-label={label}
          />
        </label>
        <Input
          value={hex.toUpperCase()}
          onChange={(e) => {
            const n = normalizeHex(e.target.value)
            if (n) onChange(n)
          }}
          className="h-10 flex-1 rounded-xl font-mono text-sm uppercase"
          placeholder="底色色值"
          maxLength={7}
        />
      </div>
    </div>
  )
}

function CustomPreview({ bg, fg, accent }: { bg: string; fg: string; accent: string }) {
  const ratio = useMemo(() => contrastRatio(bg, fg), [bg, fg])
  const ok = ratio >= 3
  const lineMid = softFgOnBg(fg, bg, 0.4)
  const panel = softFgOnBg(fg, bg, 0.92)
  const panelBorder = softFgOnBg(fg, bg, 0.82)
  const barBg = softFgOnBg(fg, bg, 0.94)
  const onAccent = pickOnAccent(accent)

  return (
    <div
      className="overflow-hidden rounded-2xl border border-border shadow-sm"
      style={{ backgroundColor: bg, color: fg }}
    >
      <div
        className="flex items-center gap-2 border-b px-3 py-2"
        style={{ borderColor: panelBorder, backgroundColor: barBg }}
      >
        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: accent }} />
        <span className="h-2 w-16 rounded-full" style={{ backgroundColor: lineMid }} />
        <span className="ml-auto text-xs opacity-70">{ok ? "对比度良好" : "对比度偏低"}</span>
      </div>
      <div className="grid grid-cols-[72px_1fr] gap-2 p-3">
        <div
          className="min-h-16 rounded-lg border"
          style={{ borderColor: panelBorder, backgroundColor: panel }}
        />
        <div
          className="min-h-16 space-y-2 rounded-lg border p-2.5"
          style={{ borderColor: panelBorder, backgroundColor: panel }}
        >
          <div className="text-xs font-semibold">工作台预览</div>
          <div className="text-xs opacity-75">底色、文字与按钮色会立刻反映到整站</div>
          <div className="flex flex-wrap gap-1.5">
            <div
              className="inline-flex rounded-md px-2 py-1 text-xs font-semibold"
              style={{ backgroundColor: accent, color: onAccent }}
            >
              主按钮
            </div>
            <div
              className="inline-flex rounded-md border px-2 py-1 text-xs font-semibold"
              style={{ borderColor: accent, color: accent }}
            >
              次要
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * 整站 / 工作台级设置入口。
 * 左侧小菜单栏切换分区，右侧展示对应内容（对齐 API 设置布局）。
 */
export function PlatformSettings() {
  const [section, setSection] = useState<PlatformSection>("appearance")
  const [state, setState] = useState<AppearanceState>(() => readAppearanceState())
  const [themes, setThemes] = useState<CustomTheme[]>(() => listCustomThemes())

  const draft0 = readDraftCustom()
  const [draftBg, setDraftBg] = useState(draft0.bg)
  const [draftFg, setDraftFg] = useState(draft0.fg)
  const [draftAccent, setDraftAccent] = useState(draft0.accent || DEFAULT_CUSTOM_ACCENT)
  const [templateName, setTemplateName] = useState("")

  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent)?.detail as AppearanceState | undefined
      if (detail?.mode) {
        setState({
          mode: detail.mode,
          customThemeId: detail.customThemeId ?? null,
          custom: detail.custom ?? null,
        })
        if (detail.mode === "custom" && detail.custom) {
          setDraftBg(detail.custom.bg)
          setDraftFg(detail.custom.fg)
          setDraftAccent(detail.custom.accent || DEFAULT_CUSTOM_ACCENT)
        }
      } else {
        setState(readAppearanceState())
      }
      setThemes(listCustomThemes())
    }
    window.addEventListener("workbench-appearance-changed", onChange as EventListener)
    return () => window.removeEventListener("workbench-appearance-changed", onChange as EventListener)
  }, [])

  const mode = state.mode
  const activeMeta = SECTIONS.find((s) => s.id === section) || SECTIONS[0]
  const contrast = contrastRatio(draftBg, draftFg)
  const btnContrast = contrastRatio(draftAccent, pickOnAccent(draftAccent))

  const pickBuiltin = (next: "light" | "dark") => {
    setAppearance(next)
    setState(readAppearanceState())
  }

  const openCustomEditor = () => {
    const cur = state.custom || readDraftCustom()
    setDraftBg(cur.bg)
    setDraftFg(cur.fg)
    setDraftAccent(cur.accent || DEFAULT_CUSTOM_ACCENT)
    previewCustomColors(cur.bg, cur.fg, cur.accent)
    setState(readAppearanceState())
  }

  const applyDraft = (bg: string, fg: string, accent: string) => {
    const b = normalizeHex(bg)
    const f = normalizeHex(fg)
    const a = normalizeHex(accent) || DEFAULT_CUSTOM_ACCENT
    if (!b || !f) return
    setDraftBg(b)
    setDraftFg(f)
    setDraftAccent(a)
    previewCustomColors(b, f, a)
    setState(readAppearanceState())
  }

  const handleSaveTemplate = () => {
    const b = normalizeHex(draftBg)
    const f = normalizeHex(draftFg)
    const a = normalizeHex(draftAccent) || DEFAULT_CUSTOM_ACCENT
    if (!b || !f) {
      toast.error("请先选择有效的底色和文字色")
      return
    }
    const displayName = templateName.trim() || `自定义 ${themes.length + 1}`
    const saved = saveCustomTheme({ name: displayName, bg: b, fg: f, accent: a })
    if (!saved) {
      toast.error("保存失败，请检查颜色格式")
      return
    }
    setThemes(listCustomThemes())
    setTemplateName("")
    applyCustomTheme(saved.id)
    setState(readAppearanceState())
    toast.success(`已保存模板「${saved.name}」`)
  }

  const handleApplyTheme = (id: string) => {
    if (applyCustomTheme(id)) {
      setState(readAppearanceState())
      const t = listCustomThemes().find((x) => x.id === id)
      if (t) {
        setDraftBg(t.bg)
        setDraftFg(t.fg)
        setDraftAccent(t.accent || DEFAULT_CUSTOM_ACCENT)
      }
      toast.success("已应用自定义模板")
    }
  }

  const handleDeleteTheme = (id: string, displayName: string) => {
    deleteCustomTheme(id)
    setThemes(listCustomThemes())
    if (state.customThemeId === id) {
      const d = readDraftCustom()
      previewCustomColors(d.bg, d.fg, d.accent)
    }
    setState(readAppearanceState())
    toast.success(`已删除「${displayName}」`)
  }

  const customChipLine = softFgOnBg(draftFg, draftBg, 0.45)
  const customChipSoft = softFgOnBg(draftFg, draftBg, 0.7)
  const customPanel = softFgOnBg(draftFg, draftBg, 0.9)
  const customBorder = softFgOnBg(draftFg, draftBg, 0.8)
  const customBar = softFgOnBg(draftFg, draftBg, 0.94)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-border/60 bg-card/80 px-5 py-4 shadow-[var(--elev-raised)] backdrop-blur-md">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Settings2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-foreground">平台设置</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              管理工作台全局偏好；接口密钥在左侧「API 设置」（含 RunningHub）
            </p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1 text-xs text-muted-foreground">
          <span>
            当前：
            <span className="ml-1 font-medium text-foreground">{activeMeta.label}</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 font-semibold text-primary">
            <Tag className="h-3 w-3" />
            v{getCurrentPlatformVersion().version}
          </span>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <aside className="rounded-2xl border border-border/60 bg-card/80 p-3 shadow-[var(--elev-raised)] backdrop-blur-md lg:min-h-[420px]">
          <p className="mb-2 px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            设置分区
          </p>
          <nav className="space-y-1" aria-label="平台设置菜单">
            {SECTIONS.map((item) => {
              const active = section === item.id
              const Icon = item.Icon
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors",
                    active
                      ? "bg-primary/10 text-foreground ring-1 ring-primary/25"
                      : "text-muted-foreground hover:bg-muted/40 hover:text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                      active ? "bg-primary text-primary-foreground" : "bg-muted/50 text-muted-foreground",
                    )}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className={cn("block text-sm font-semibold", active && "text-foreground")}>
                      {item.label}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{item.desc}</span>
                  </span>
                </button>
              )
            })}
          </nav>
        </aside>

        <div className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-[var(--elev-raised)] backdrop-blur-md lg:min-h-[420px]">
          {section === "appearance" && (
            <section className="space-y-6">
              <div>
                <h3 className="text-sm font-semibold text-foreground">外观配色</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  内置浅色 / 暗黑，也可自选底色、文字与按钮色并保存为模板
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                {BUILTIN_OPTIONS.map((opt) => {
                  const active = mode === opt.value
                  const Icon = opt.Icon
                  const pv = opt.preview
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => pickBuiltin(opt.value)}
                      className={cn(
                        "group relative overflow-hidden rounded-2xl border p-4 text-left transition-all",
                        active
                          ? "border-primary bg-primary/5 ring-2 ring-primary/30"
                          : "border-border/70 bg-muted/20 hover:border-primary/40 hover:bg-muted/35",
                      )}
                    >
                      {/* 迷你示意图用固定色，不吃当前主题 token */}
                      <div
                        className="mb-3 overflow-hidden rounded-xl border"
                        style={{ backgroundColor: pv.shellBg, borderColor: pv.shellBorder }}
                      >
                        <div
                          className="flex items-center gap-2 border-b px-3 py-2"
                          style={{ backgroundColor: pv.barBg, borderColor: pv.barBorder }}
                        >
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: pv.lineSoft }}
                          />
                          <span
                            className="h-2 w-10 rounded-full"
                            style={{ backgroundColor: pv.lineSoft }}
                          />
                        </div>
                        <div className="grid grid-cols-[48px_1fr] gap-2 p-2">
                          <div
                            className="min-h-12 rounded-lg border"
                            style={{ backgroundColor: pv.cardBg, borderColor: pv.cardBorder }}
                          />
                          <div
                            className="min-h-12 space-y-1.5 rounded-lg border p-2"
                            style={{ backgroundColor: pv.cardBg, borderColor: pv.cardBorder }}
                          >
                            <div
                              className="h-2 w-12 rounded-full"
                              style={{ backgroundColor: pv.line }}
                            />
                            <div
                              className="h-2 w-16 rounded-full"
                              style={{ backgroundColor: pv.lineSoft }}
                            />
                          </div>
                        </div>
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                            <Icon className="h-4 w-4 text-primary" />
                            {opt.label}
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{opt.desc}</p>
                        </div>
                        <span
                          className={cn(
                            "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors",
                            active
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background text-transparent",
                          )}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </span>
                      </div>
                    </button>
                  )
                })}

                <button
                  type="button"
                  onClick={openCustomEditor}
                  className={cn(
                    "group relative overflow-hidden rounded-2xl border p-4 text-left transition-all",
                    mode === "custom"
                      ? "border-primary bg-primary/5 ring-2 ring-primary/30"
                      : "border-border/70 bg-muted/20 hover:border-primary/40 hover:bg-muted/35",
                  )}
                >
                  <div
                    className="mb-3 overflow-hidden rounded-xl border border-border"
                    style={
                      mode === "custom"
                        ? { backgroundColor: draftBg, color: draftFg }
                        : undefined
                    }
                  >
                    <div
                      className={cn(
                        "flex items-center gap-2 border-b px-3 py-2",
                        mode !== "custom" && "border-border bg-card",
                      )}
                      style={
                        mode === "custom"
                          ? { borderColor: customBorder, backgroundColor: customBar }
                          : undefined
                      }
                    >
                      <Wand2 className={cn("h-3.5 w-3.5", mode !== "custom" && "text-primary")} />
                      <span className={cn("text-xs font-medium", mode !== "custom" && "text-muted-foreground")}>
                        自由搭配
                      </span>
                    </div>
                    <div className="grid grid-cols-[48px_1fr] gap-2 p-2">
                      <div
                        className={cn("min-h-12 rounded-lg border", mode !== "custom" && "border-border bg-card")}
                        style={
                          mode === "custom"
                            ? { borderColor: customBorder, backgroundColor: customPanel }
                            : undefined
                        }
                      />
                      <div
                        className={cn(
                          "min-h-12 space-y-1.5 rounded-lg border p-2",
                          mode !== "custom" && "border-border bg-card",
                        )}
                        style={
                          mode === "custom"
                            ? { borderColor: customBorder, backgroundColor: customPanel }
                            : undefined
                        }
                      >
                        <div
                          className={cn("h-2 w-12 rounded-full", mode !== "custom" && "bg-foreground/55")}
                          style={mode === "custom" ? { backgroundColor: customChipLine } : undefined}
                        />
                        <div
                          className={cn("h-2 w-16 rounded-full", mode !== "custom" && "bg-foreground/25")}
                          style={mode === "custom" ? { backgroundColor: customChipSoft } : undefined}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                        <Palette className="h-4 w-4 text-primary" />
                        自定义
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        自选底色、文字与按钮色，可保存为模板
                      </p>
                    </div>
                    <span
                      className={cn(
                        "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors",
                        mode === "custom"
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-background text-transparent",
                      )}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </button>
              </div>

              {mode === "custom" && (
                <div className="space-y-4 rounded-2xl border border-border/60 bg-muted/15 p-4">
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-foreground">自定义配色</h4>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        可调底色、文字与按钮色；调整后立即预览，满意再保存为模板
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-1 text-xs font-medium",
                          contrast >= 4.5
                            ? "bg-primary/15 text-primary"
                            : contrast >= 3
                              ? "bg-muted text-muted-foreground"
                              : "bg-destructive/10 text-destructive",
                        )}
                      >
                        文字 {contrast.toFixed(1)}
                        {contrast >= 4.5 ? " · 清晰" : contrast >= 3 ? " · 一般" : " · 偏弱"}
                      </span>
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-1 text-xs font-medium",
                          btnContrast >= 4.5
                            ? "bg-primary/15 text-primary"
                            : btnContrast >= 3
                              ? "bg-muted text-muted-foreground"
                              : "bg-destructive/10 text-destructive",
                        )}
                      >
                        按钮 {btnContrast.toFixed(1)}
                      </span>
                    </div>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-3">
                      <ColorField label="底色" value={draftBg} onChange={(h) => applyDraft(h, draftFg, draftAccent)} />
                      <ColorField label="文字颜色" value={draftFg} onChange={(h) => applyDraft(draftBg, h, draftAccent)} />
                      <ColorField label="按钮颜色" value={draftAccent} onChange={(h) => applyDraft(draftBg, draftFg, h)} />
                      <div className="flex flex-wrap gap-2 pt-1">
                        {CUSTOM_COLOR_PRESETS.map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            onClick={() => applyDraft(p.bg, p.fg, p.accent)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                            title={`${p.bg} / ${p.fg} / ${p.accent}`}
                          >
                            <span
                              className="h-3.5 w-3.5 rounded-full border border-border"
                              style={{
                                backgroundImage: `conic-gradient(${p.bg} 0 120deg, ${p.fg} 120deg 240deg, ${p.accent} 240deg 360deg)`,
                              }}
                            />
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <CustomPreview bg={draftBg} fg={draftFg} accent={draftAccent} />
                  </div>

                  <div className="flex flex-col gap-2 border-t border-border/50 pt-4 sm:flex-row sm:items-end">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <Label className="text-sm text-foreground">模板名称</Label>
                      <Input
                        value={templateName}
                        onChange={(e) => setTemplateName(e.target.value)}
                        placeholder="例如：深夜蓝、米色办公"
                        className="h-10 rounded-xl"
                        maxLength={32}
                      />
                    </div>
                    <Button
                      type="button"
                      onClick={handleSaveTemplate}
                      className="h-10 gap-1.5 rounded-xl bg-primary text-primary-foreground"
                    >
                      <Plus className="h-4 w-4" />
                      保存为新模板
                    </Button>
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-foreground">我的模板</h4>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      点击应用；不需要的可以删除（仅保存在本机浏览器）
                    </p>
                  </div>
                  <span className="text-xs text-muted-foreground">{themes.length} 个</span>
                </div>

                {themes.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-border/70 bg-muted/10 px-4 py-8 text-center">
                    <Palette className="mx-auto mb-2 h-8 w-8 text-muted-foreground/50" />
                    <p className="text-sm text-muted-foreground">还没有自定义模板</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      选中「自定义」，调好颜色后点「保存为新模板」
                    </p>
                    {mode !== "custom" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-3 h-8 rounded-lg"
                        onClick={openCustomEditor}
                      >
                        开始自定义
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {themes.map((t) => {
                      const active = mode === "custom" && state.customThemeId === t.id
                      return (
                        <div
                          key={t.id}
                          className={cn(
                            "flex items-center gap-3 rounded-2xl border p-3 transition-colors",
                            active
                              ? "border-primary bg-primary/5 ring-1 ring-primary/25"
                              : "border-border/70 bg-card hover:border-primary/30",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => handleApplyTheme(t.id)}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <span
                              className="h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-border shadow-sm"
                              style={{
                                backgroundImage: `conic-gradient(${t.bg} 0 120deg, ${t.fg} 120deg 240deg, ${t.accent || DEFAULT_CUSTOM_ACCENT} 240deg 360deg)`,
                              }}
                              aria-hidden
                            />
                            <span className="min-w-0">
                              <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                                <span className="truncate">{t.name}</span>
                                {active && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                              </span>
                              <span className="mt-0.5 block font-mono text-xs text-muted-foreground">
                                {(t.accent || DEFAULT_CUSTOM_ACCENT).toUpperCase()} · {t.bg.toUpperCase()}
                              </span>
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={`删除模板 ${t.name}`}
                            onClick={() => handleDeleteTheme(t.id, t.name)}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </section>
          )}

          {section === "password" && <PasswordSettings />}

          {section === "version" && (
            <section className="space-y-6">
              <div>
                <h3 className="text-sm font-semibold text-foreground">版本与更新</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  按「功能更新 / 前端更新」分类存档；有较大更新时再说一声，再记一版（不必天天记）
                </p>
              </div>

              {(() => {
                const current = getCurrentPlatformVersion()
                const releaseList = listPlatformChangelog()
                const NoteGroup = ({
                  label,
                  tone,
                  items,
                }: {
                  label: string
                  tone: "feature" | "frontend"
                  items: string[]
                }) => {
                  if (!items.length) return null
                  const isFeature = tone === "feature"
                  return (
                    <div
                      className={cn(
                        "rounded-xl border p-3",
                        isFeature
                          ? "border-primary/20 bg-primary/[0.06]"
                          : "border-border/70 bg-muted/20",
                      )}
                    >
                      <div className="mb-2 flex items-center gap-2">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                            isFeature
                              ? "bg-primary/15 text-primary"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          {label}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {items.length} 条
                        </span>
                      </div>
                      <ul className="space-y-1.5">
                        {items.map((line) => (
                          <li
                            key={line}
                            className="flex gap-2 text-sm leading-relaxed text-foreground/90"
                          >
                            <span
                              className={cn(
                                "mt-2 h-1.5 w-1.5 shrink-0 rounded-full",
                                isFeature ? "bg-primary" : "bg-muted-foreground/50",
                              )}
                            />
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )
                }

                return (
                  <>
                    <div className="rounded-2xl border border-primary/25 bg-primary/5 p-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-sm font-bold text-primary-foreground">
                              <Tag className="h-3.5 w-3.5" />
                              v{current.version}
                            </span>
                            <span className="rounded-full bg-background/80 px-2.5 py-1 text-xs font-medium text-muted-foreground ring-1 ring-border/60">
                              当前版本
                            </span>
                          </div>
                          <h4 className="pt-1 text-base font-semibold text-foreground">
                            {current.title}
                          </h4>
                          <p className="text-xs text-muted-foreground">发布于 {current.date}</p>
                        </div>
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/15 text-primary">
                          <History className="h-6 w-6" />
                        </div>
                      </div>
                      <div className="mt-4 grid gap-3 border-t border-primary/15 pt-4 sm:grid-cols-2">
                        <NoteGroup label="功能更新" tone="feature" items={current.features} />
                        <NoteGroup label="前端更新" tone="frontend" items={current.frontend} />
                      </div>
                    </div>

                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold text-foreground">历史版本</h4>
                        <span className="text-xs text-muted-foreground">
                          共 {releaseList.length} 个版本
                        </span>
                      </div>
                      <ol className="relative space-y-3 border-l border-border/70 pl-4">
                        {releaseList.map((rel, idx) => (
                          <li key={rel.version} className="relative">
                            <span
                              className={cn(
                                "absolute -left-[1.3rem] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-card",
                                idx === 0 ? "bg-primary" : "bg-muted-foreground/40",
                              )}
                            />
                            <div
                              className={cn(
                                "rounded-2xl border p-4",
                                idx === 0
                                  ? "border-primary/20 bg-primary/[0.04]"
                                  : "border-border/60 bg-muted/10",
                              )}
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold text-foreground">
                                  v{rel.version}
                                </span>
                                <span className="text-xs text-muted-foreground">{rel.date}</span>
                                {idx === 0 && (
                                  <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                                    最新
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-sm font-medium text-foreground/90">
                                {rel.title}
                              </p>
                              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                                {rel.features.length > 0 && (
                                  <div className="rounded-xl border border-primary/15 bg-primary/[0.04] p-3">
                                    <div className="mb-1.5 text-[11px] font-semibold text-primary">
                                      功能更新
                                    </div>
                                    <ul className="space-y-1">
                                      {rel.features.map((line) => (
                                        <li
                                          key={`${rel.version}-f-${line}`}
                                          className="text-xs leading-relaxed text-muted-foreground"
                                        >
                                          · {line}
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                                {rel.frontend.length > 0 && (
                                  <div className="rounded-xl border border-border/60 bg-muted/15 p-3">
                                    <div className="mb-1.5 text-[11px] font-semibold text-muted-foreground">
                                      前端更新
                                    </div>
                                    <ul className="space-y-1">
                                      {rel.frontend.map((line) => (
                                        <li
                                          key={`${rel.version}-ui-${line}`}
                                          className="text-xs leading-relaxed text-muted-foreground"
                                        >
                                          · {line}
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                              </div>
                            </div>
                          </li>
                        ))}
                      </ol>
                    </div>
                  </>
                )
              })()}
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
