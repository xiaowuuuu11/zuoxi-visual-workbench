/** 工作台外观：浅色 / 暗黑 / 自定义配色模板 */

export type AppearanceMode = "light" | "dark" | "custom"

export type CustomTheme = {
  id: string
  name: string
  /** 页面底色 #RRGGBB */
  bg: string
  /** 主文字色 #RRGGBB */
  fg: string
  /** 主按钮 / 强调色 #RRGGBB */
  accent: string
  createdAt: number
}

export type CustomColors = {
  bg: string
  fg: string
  accent: string
}

export const APPEARANCE_STORAGE_KEY = "workbench_appearance"
export const CUSTOM_THEMES_KEY = "workbench_custom_themes"
export const ACTIVE_CUSTOM_THEME_KEY = "workbench_active_custom_theme"
export const DRAFT_CUSTOM_KEY = "workbench_custom_draft"

/** 自定义配色默认值与快捷预设（仅用于选色器，不是页面 UI token） */
export const DEFAULT_CUSTOM_BG = "#f5f6f8"
export const DEFAULT_CUSTOM_FG = "#1a1a1a"
export const DEFAULT_CUSTOM_ACCENT = "#3b82f6"
export const CUSTOM_COLOR_PRESETS: Array<{ bg: string; fg: string; accent: string; label: string }> = [
  { bg: "#f5f6f8", fg: "#1a1a1a", accent: "#3b82f6", label: "浅灰" },
  { bg: "#0f172a", fg: "#e2e8f0", accent: "#60a5fa", label: "深蓝" },
  { bg: "#1c1917", fg: "#fafaf9", accent: "#f59e0b", label: "暖黑" },
  { bg: "#ecfdf5", fg: "#064e3b", accent: "#10b981", label: "薄荷" },
  { bg: "#fff7ed", fg: "#7c2d12", accent: "#f97316", label: "杏橙" },
  { bg: "#fdf2f8", fg: "#831843", accent: "#ec4899", label: "玫瑰" },
]

/**
 * 平台设置里「浅色 / 暗黑」卡片的迷你预览色。
 * 必须固定，不能读当前 :root token——自定义主题生效时 token 已被染色，
 * 若用 bg-background 等类名，浅色/暗黑预览会一起被染成自定义色。
 */
export const LIGHT_THEME_PREVIEW = {
  shellBg: "#f4f4f5",
  shellBorder: "#e4e4e7",
  barBg: "#ffffff",
  barBorder: "#e4e4e7",
  cardBg: "#ffffff",
  cardBorder: "#e4e4e7",
  line: "#3f3f46",
  lineSoft: "#a1a1aa",
} as const

export const DARK_THEME_PREVIEW = {
  shellBg: "#18181b",
  shellBorder: "#27272a",
  barBg: "#27272a",
  barBorder: "#3f3f46",
  cardBg: "#27272a",
  cardBorder: "#3f3f46",
  line: "#e4e4e7",
  lineSoft: "#71717a",
} as const

const CUSTOM_VAR_KEYS = [
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--muted",
  "--muted-foreground",
  "--accent",
  "--accent-foreground",
  "--border",
  "--input",
  "--ring",
  "--sidebar-background",
  "--sidebar-foreground",
  "--sidebar-primary",
  "--sidebar-primary-foreground",
  "--sidebar-accent",
  "--sidebar-accent-foreground",
  "--sidebar-border",
  "--sidebar-ring",
  "--bg",
  "--surface",
  "--surface-warm",
  "--fg",
  "--fg-2",
  "--meta",
  "--accent-color",
  "--accent-on",
  "--accent-hover",
  "--accent-active",
  "--focus-ring",
  "--elev-ring",
  "--elev-raised",
  "--elev-sticky",
] as const

export type AppearanceState = {
  mode: AppearanceMode
  /** mode === custom 时的模板 id；草稿未保存时为空 */
  customThemeId: string | null
  /** 当前生效的自定义色（含草稿预览） */
  custom: CustomColors | null
}

function clamp(n: number, min = 0, max = 255) {
  return Math.min(max, Math.max(min, n))
}

/** 规范化为 #rrggbb，非法则返回 null */
export function normalizeHex(input: string): string | null {
  const s = String(input || "").trim()
  const m3 = s.match(/^#?([0-9a-fA-F]{3})$/)
  if (m3) {
    const [r, g, b] = m3[1].split("")
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase()
  }
  const m6 = s.match(/^#?([0-9a-fA-F]{6})$/)
  if (m6) return `#${m6[1].toLowerCase()}`
  return null
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const n = normalizeHex(hex)
  if (!n) return null
  return {
    r: parseInt(n.slice(1, 3), 16),
    g: parseInt(n.slice(3, 5), 16),
    b: parseInt(n.slice(5, 7), 16),
  }
}

/** 相对亮度 0~1（sRGB） */
export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex)
  if (!rgb) return 0.5
  const lin = [rgb.r, rgb.g, rgb.b].map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

export function isDarkBg(bg: string): boolean {
  return relativeLuminance(bg) < 0.45
}

/** 混合两色，t=0 全 a，t=1 全 b */
export function mixHex(a: string, b: string, t: number): string {
  const A = hexToRgb(a)
  const B = hexToRgb(b)
  if (!A || !B) return normalizeHex(a) || "#000000"
  const u = Math.min(1, Math.max(0, t))
  const r = clamp(Math.round(A.r + (B.r - A.r) * u))
  const g = clamp(Math.round(A.g + (B.g - A.g) * u))
  const bl = clamp(Math.round(A.b + (B.b - A.b) * u))
  return `#${[r, g, bl].map((x) => x.toString(16).padStart(2, "0")).join("")}`
}

/** #rrggbb → "H S% L%"（shadcn 变量用，无 hsl() 包裹） */
export function hexToHslTriple(hex: string): string {
  const rgb = hexToRgb(hex)
  if (!rgb) return "0 0% 50%"
  const r = rgb.r / 255
  const g = rgb.g / 255
  const b = rgb.b / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  let h = 0
  let s = 0
  const l = (max + min) / 2
  const d = max - min
  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case r:
        h = ((g - b) / d + (g < b ? 6 : 0)) / 6
        break
      case g:
        h = ((b - r) / d + 2) / 6
        break
      default:
        h = ((r - g) / d + 4) / 6
        break
    }
  }
  return `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function listCustomThemes(): CustomTheme[] {
  const list = readJson<CustomTheme[]>(CUSTOM_THEMES_KEY, [])
  if (!Array.isArray(list)) return []
  return list
    .filter(
      (t) =>
        t &&
        typeof t.id === "string" &&
        typeof t.name === "string" &&
        normalizeHex(t.bg) &&
        normalizeHex(t.fg),
    )
    .map((t) => ({
      id: t.id,
      name: String(t.name).slice(0, 32) || "未命名",
      bg: normalizeHex(t.bg)!,
      fg: normalizeHex(t.fg)!,
      accent: normalizeHex((t as any).accent || "") || DEFAULT_CUSTOM_ACCENT,
      createdAt: Number(t.createdAt) || Date.now(),
    }))
    .sort((a, b) => b.createdAt - a.createdAt)
}

function persistThemes(list: CustomTheme[]) {
  try {
    localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify(list))
  } catch {
    /* ignore */
  }
}

export function saveCustomTheme(input: {
  name: string
  bg: string
  fg: string
  accent?: string
  id?: string
}): CustomTheme | null {
  const bg = normalizeHex(input.bg)
  const fg = normalizeHex(input.fg)
  const accent = normalizeHex(input.accent || "") || DEFAULT_CUSTOM_ACCENT
  if (!bg || !fg) return null
  const name = (input.name || "").trim().slice(0, 32) || "我的配色"
  const list = listCustomThemes()
  const id = input.id || `ct-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  const next: CustomTheme = { id, name, bg, fg, accent, createdAt: Date.now() }
  const idx = list.findIndex((t) => t.id === id)
  if (idx >= 0) list[idx] = { ...list[idx], ...next, createdAt: list[idx].createdAt }
  else list.unshift(next)
  persistThemes(list)
  return next
}

export function deleteCustomTheme(id: string): CustomTheme[] {
  const list = listCustomThemes().filter((t) => t.id !== id)
  persistThemes(list)
  try {
    if (localStorage.getItem(ACTIVE_CUSTOM_THEME_KEY) === id) {
      localStorage.removeItem(ACTIVE_CUSTOM_THEME_KEY)
    }
  } catch {
    /* ignore */
  }
  return list
}

export function getCustomTheme(id: string | null | undefined): CustomTheme | null {
  if (!id) return null
  return listCustomThemes().find((t) => t.id === id) || null
}

export function readDraftCustom(): CustomColors {
  const d = readJson<{ bg?: string; fg?: string; accent?: string } | null>(DRAFT_CUSTOM_KEY, null)
  const bg = normalizeHex(d?.bg || "") || DEFAULT_CUSTOM_BG
  const fg = normalizeHex(d?.fg || "") || DEFAULT_CUSTOM_FG
  const accent = normalizeHex(d?.accent || "") || DEFAULT_CUSTOM_ACCENT
  return { bg, fg, accent }
}

/** 文字相对底色的对比度（WCAG） */
export function contrastRatio(bg: string, fg: string): number {
  const L1 = relativeLuminance(bg)
  const L2 = relativeLuminance(fg)
  const light = Math.max(L1, L2)
  const dark = Math.min(L1, L2)
  return (light + 0.05) / (dark + 0.05)
}

/** 用混合色模拟「前景透明叠在底上」，避免页面写 rgba */
export function softFgOnBg(fg: string, bg: string, amountTowardBg: number): string {
  return mixHex(fg, bg, amountTowardBg)
}

export function writeDraftCustom(bg: string, fg: string, accent?: string) {
  const b = normalizeHex(bg)
  const f = normalizeHex(fg)
  const a = normalizeHex(accent || "") || DEFAULT_CUSTOM_ACCENT
  if (!b || !f) return
  try {
    localStorage.setItem(DRAFT_CUSTOM_KEY, JSON.stringify({ bg: b, fg: f, accent: a }))
  } catch {
    /* ignore */
  }
}

/** 根据按钮底色挑可读的按钮文字色（黑/白） */
export function pickOnAccent(accent: string): string {
  return relativeLuminance(accent) > 0.55 ? "#111111" : "#ffffff"
}

export function readAppearance(): AppearanceMode {
  try {
    const v = localStorage.getItem(APPEARANCE_STORAGE_KEY)
    if (v === "dark" || v === "light" || v === "custom") return v
  } catch {
    /* ignore */
  }
  return "light"
}

export function readActiveCustomThemeId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_CUSTOM_THEME_KEY)
  } catch {
    return null
  }
}

export function readAppearanceState(): AppearanceState {
  const mode = readAppearance()
  if (mode !== "custom") {
    return { mode, customThemeId: null, custom: null }
  }
  const id = readActiveCustomThemeId()
  const theme = getCustomTheme(id)
  if (theme) {
    return {
      mode: "custom",
      customThemeId: theme.id,
      custom: { bg: theme.bg, fg: theme.fg, accent: theme.accent || DEFAULT_CUSTOM_ACCENT },
    }
  }
  const draft = readDraftCustom()
  return { mode: "custom", customThemeId: null, custom: draft }
}

function clearCustomCssVars(root: HTMLElement) {
  for (const k of CUSTOM_VAR_KEYS) {
    root.style.removeProperty(k)
  }
}

/** 根据底色/文字色/按钮色推导并写入一套可读的 shadcn + 设计 token */
export function applyCustomColors(bgRaw: string, fgRaw: string, accentRaw?: string) {
  if (typeof document === "undefined") return
  const bg = normalizeHex(bgRaw)
  const fg = normalizeHex(fgRaw)
  const accent = normalizeHex(accentRaw || "") || DEFAULT_CUSTOM_ACCENT
  if (!bg || !fg) return

  const root = document.documentElement
  const dark = isDarkBg(bg)
  root.classList.toggle("dark", dark)
  root.dataset.appearance = "custom"

  // 卡片略亮/略暗于底
  const card = dark ? mixHex(bg, "#ffffff", 0.08) : mixHex(bg, "#ffffff", 0.55)
  const mutedBg = dark ? mixHex(bg, "#ffffff", 0.06) : mixHex(bg, fg, 0.06)
  const mutedFg = mixHex(fg, bg, 0.35)
  const border = dark ? mixHex(bg, "#ffffff", 0.14) : mixHex(bg, fg, 0.12)
  const secondary = dark ? mixHex(bg, "#ffffff", 0.1) : mixHex(bg, fg, 0.08)
  const fg2 = mixHex(fg, bg, 0.22)
  const surfaceWarm = dark ? mixHex(bg, "#ffffff", 0.04) : mixHex(bg, "#fff8e7", 0.35)
  const onAccent = pickOnAccent(accent)
  const accentHover = dark ? mixHex(accent, "#ffffff", 0.12) : mixHex(accent, "#000000", 0.08)
  const accentActive = dark ? mixHex(accent, "#ffffff", 0.2) : mixHex(accent, "#000000", 0.16)
  const rgbA = hexToRgb(accent) || { r: 59, g: 130, b: 246 }

  const setHsl = (key: string, hex: string) => {
    root.style.setProperty(key, hexToHslTriple(hex))
  }

  setHsl("--background", bg)
  setHsl("--foreground", fg)
  setHsl("--card", card)
  setHsl("--card-foreground", fg)
  setHsl("--popover", card)
  setHsl("--popover-foreground", fg)
  setHsl("--primary", accent)
  setHsl("--primary-foreground", onAccent)
  setHsl("--secondary", secondary)
  setHsl("--secondary-foreground", fg)
  setHsl("--muted", mutedBg)
  setHsl("--muted-foreground", mutedFg)
  setHsl("--accent", accent)
  setHsl("--accent-foreground", onAccent)
  setHsl("--border", border)
  setHsl("--input", border)
  setHsl("--ring", accent)
  setHsl("--sidebar-background", dark ? mixHex(bg, "#000000", 0.15) : mixHex(bg, "#ffffff", 0.4))
  setHsl("--sidebar-foreground", fg)
  setHsl("--sidebar-primary", accent)
  setHsl("--sidebar-primary-foreground", onAccent)
  setHsl("--sidebar-accent", accent)
  setHsl("--sidebar-accent-foreground", onAccent)
  setHsl("--sidebar-border", border)
  setHsl("--sidebar-ring", accent)

  // 设计 token 用完整色值
  root.style.setProperty("--bg", bg)
  root.style.setProperty("--surface", card)
  root.style.setProperty("--surface-warm", surfaceWarm)
  root.style.setProperty("--fg", fg)
  root.style.setProperty("--fg-2", fg2)
  root.style.setProperty("--meta", accent)
  root.style.setProperty("--accent-color", accent)
  root.style.setProperty("--accent-on", onAccent)
  root.style.setProperty("--accent-hover", accentHover)
  root.style.setProperty("--accent-active", accentActive)
  root.style.setProperty("--focus-ring", `0 0 0 3px rgba(${rgbA.r}, ${rgbA.g}, ${rgbA.b}, 0.35)`)

  if (dark) {
    root.style.setProperty(
      "--elev-ring",
      "0 0 0 1px rgba(255,255,255,0.04) inset, 0 0 0 1px rgba(0,0,0,0.35)",
    )
    root.style.setProperty(
      "--elev-raised",
      "0 10px 36px rgba(0, 0, 0, 0.45), 0 1px 0 rgba(255,255,255,0.04) inset",
    )
    root.style.setProperty("--elev-sticky", "0 1px 0 rgba(255,255,255,0.04)")
  } else {
    root.style.setProperty(
      "--elev-ring",
      "0 0 0 1px rgba(255,255,255,0.6) inset, 0 0 0 1px rgba(0,0,0,0.04)",
    )
    root.style.setProperty(
      "--elev-raised",
      "0 8px 32px rgba(20, 20, 20, 0.06), 0 1px 0 rgba(255,255,255,0.6) inset",
    )
    root.style.setProperty("--elev-sticky", "0 1px 0 rgba(0,0,0,0.04)")
  }
}

export function applyAppearance(mode: AppearanceMode, custom?: CustomColors | null) {
  if (typeof document === "undefined") return
  const root = document.documentElement

  if (mode === "custom") {
    const colors = custom || readAppearanceState().custom || readDraftCustom()
    applyCustomColors(colors.bg, colors.fg, colors.accent)
    return
  }

  clearCustomCssVars(root)
  if (mode === "dark") root.classList.add("dark")
  else root.classList.remove("dark")
  try {
    root.dataset.appearance = mode
  } catch {
    /* ignore */
  }
}

function emitChange(state: AppearanceState) {
  try {
    window.dispatchEvent(new CustomEvent("workbench-appearance-changed", { detail: state }))
  } catch {
    /* ignore */
  }
}

export function setAppearance(mode: AppearanceMode, opts?: { customThemeId?: string | null; custom?: CustomColors | null }) {
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, mode)
  } catch {
    /* ignore */
  }

  let customThemeId: string | null = null
  let custom: CustomColors | null = null

  if (mode === "custom") {
    if (opts?.customThemeId) {
      const t = getCustomTheme(opts.customThemeId)
      if (t) {
        customThemeId = t.id
        custom = { bg: t.bg, fg: t.fg, accent: t.accent || DEFAULT_CUSTOM_ACCENT }
        try {
          localStorage.setItem(ACTIVE_CUSTOM_THEME_KEY, t.id)
        } catch {
          /* ignore */
        }
      }
    }
    if (!custom && opts?.custom) {
      const bg = normalizeHex(opts.custom.bg)
      const fg = normalizeHex(opts.custom.fg)
      const accent = normalizeHex(opts.custom.accent || "") || DEFAULT_CUSTOM_ACCENT
      if (bg && fg) {
        custom = { bg, fg, accent }
        writeDraftCustom(bg, fg, accent)
        try {
          localStorage.removeItem(ACTIVE_CUSTOM_THEME_KEY)
        } catch {
          /* ignore */
        }
      }
    }
    if (!custom) {
      const id = readActiveCustomThemeId()
      const t = getCustomTheme(id)
      if (t) {
        customThemeId = t.id
        custom = { bg: t.bg, fg: t.fg, accent: t.accent || DEFAULT_CUSTOM_ACCENT }
      } else {
        custom = readDraftCustom()
      }
    }
    applyAppearance("custom", custom)
  } else {
    try {
      localStorage.removeItem(ACTIVE_CUSTOM_THEME_KEY)
    } catch {
      /* ignore */
    }
    applyAppearance(mode)
  }

  emitChange({ mode, customThemeId, custom })
}

/** 预览自定义色（立即生效，并切到 custom） */
export function previewCustomColors(bg: string, fg: string, accent?: string) {
  const b = normalizeHex(bg)
  const f = normalizeHex(fg)
  const a = normalizeHex(accent || "") || DEFAULT_CUSTOM_ACCENT
  if (!b || !f) return
  writeDraftCustom(b, f, a)
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, "custom")
    localStorage.removeItem(ACTIVE_CUSTOM_THEME_KEY)
  } catch {
    /* ignore */
  }
  applyCustomColors(b, f, a)
  emitChange({ mode: "custom", customThemeId: null, custom: { bg: b, fg: f, accent: a } })
}

/** 应用已保存模板 */
export function applyCustomTheme(id: string): boolean {
  const t = getCustomTheme(id)
  if (!t) return false
  setAppearance("custom", {
    customThemeId: t.id,
    custom: { bg: t.bg, fg: t.fg, accent: t.accent || DEFAULT_CUSTOM_ACCENT },
  })
  return true
}

/** 启动时尽早应用，避免闪白 */
export function initAppearance() {
  const state = readAppearanceState()
  if (state.mode === "custom" && state.custom) {
    applyCustomColors(state.custom.bg, state.custom.fg, state.custom.accent)
  } else {
    applyAppearance(state.mode === "custom" ? "light" : state.mode)
  }
}
