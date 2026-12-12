/**
 * 本机账号体系（账号管理 / 手机号验证码登录）
 *
 * 设计目标：
 * - 无后端也能完整跑通：账号、会话、验证码都落在 localStorage / sessionStorage；
 * - 接真实短信网关时只需替换 sendLoginCode 的实现（保留同样签名），
 *   校验逻辑与 UI 都不用动；
 * - 所有变更广播 `account-updated` 事件，页面各处（顶栏、历史记录、账号管理）
 *   自动同步，不用互相传 props。
 */

const ACCOUNTS_KEY = "zuoxi_accounts_v1"
const SESSION_KEY = "zuoxi_session_v1"
const CODES_KEY = "zuoxi_login_codes_v1"

export type AccountRole = "owner" | "member"

export interface Account {
  /** 用户ID（数字串，和截图里的 125205 风格一致） */
  id: string
  /** 展示昵称 */
  name: string
  phone: string
  role: AccountRole
  group: string
  createdAt: number
  updatedAt: number
  lastLoginAt: number
}

export interface LoginResult {
  ok: boolean
  account?: Account
  /** 失败原因：手机号格式、验证码错误/过期、未获取验证码等 */
  error?: string
  /** 首次登录自动注册 */
  isNew?: boolean
}

const PHONE_RE = /^1[3-9]\d{9}$/
const CODE_TTL_MS = 5 * 60 * 1000
const RESEND_COOLDOWN_MS = 60 * 1000

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return (parsed ?? fallback) as T
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* 隐私模式 / 配额不足时静默失败 */
  }
}

function emit() {
  window.dispatchEvent(new Event("account-updated"))
}

/** 统一手机号格式：去掉空格、横线、+86 前缀 */
export function normalizePhone(input: string): string {
  const digits = (input || "").replace(/\D/g, "")
  return digits.startsWith("86") && digits.length === 13 ? digits.slice(2) : digits
}

export function isValidPhone(phone: string): boolean {
  return PHONE_RE.test(normalizePhone(phone))
}

/** 脱敏：138****1234 */
export function maskPhone(phone: string): string {
  const p = normalizePhone(phone)
  if (p.length !== 11) return p
  return `${p.slice(0, 3)}****${p.slice(7)}`
}

/** 取姓：中文取首字，英文取首字母大写 */
export function surnameOf(name: string | undefined | null): string {
  const n = (name || "").trim()
  if (!n) return "友"
  const first = Array.from(n)[0]
  return /[a-zA-Z]/.test(first) ? first.toUpperCase() : first
}

export function listAccounts(): Account[] {
  const list = readJson<Account[]>(ACCOUNTS_KEY, [])
  return Array.isArray(list) ? list.slice().sort((a, b) => a.createdAt - b.createdAt) : []
}

function saveAccounts(list: Account[]) {
  writeJson(ACCOUNTS_KEY, list)
}

export function getCurrentAccount(): Account | null {
  const id = readJson<string | null>(SESSION_KEY, null)
  if (!id) return null
  return listAccounts().find((a) => a.id === id) || null
}

function nextAccountId(existing: Account[]): string {
  const base = 125200
  const used = new Set(existing.map((a) => Number(a.id)).filter((n) => Number.isFinite(n)))
  let n = base + 1
  while (used.has(n)) n += 1
  return String(n)
}

/* ------------------------------ 验证码 ------------------------------ */

interface PendingCode {
  code: string
  expiresAt: number
  sentAt: number
}

function readCodes(): Record<string, PendingCode> {
  return readJson<Record<string, PendingCode>>(CODES_KEY, {})
}

/**
 * 发送验证码。本地模式没有短信网关：直接生成并通过返回值给出，
 * 由登录页显式提示（不再额外写死一个万能码，避免上线后变成后门）。
 * 接真实网关时把这个函数换成 POST /api/sms/send 即可。
 */
export function sendLoginCode(phoneInput: string): { ok: boolean; error?: string; code?: string; retryAfter?: number } {
  const phone = normalizePhone(phoneInput)
  if (!isValidPhone(phone)) return { ok: false, error: "请输入正确的 11 位手机号" }

  const codes = readCodes()
  const prev = codes[phone]
  const now = Date.now()
  if (prev && now - prev.sentAt < RESEND_COOLDOWN_MS) {
    return { ok: false, error: "发送太频繁，请稍后再试", retryAfter: Math.ceil((RESEND_COOLDOWN_MS - (now - prev.sentAt)) / 1000) }
  }

  const code = String(Math.floor(100000 + Math.random() * 900000))
  codes[phone] = { code, expiresAt: now + CODE_TTL_MS, sentAt: now }
  writeJson(CODES_KEY, codes)
  return { ok: true, code }
}

/** 仅用于本地模式的提示：取当前仍有效的验证码 */
export function peekLoginCode(phoneInput: string): string | null {
  const phone = normalizePhone(phoneInput)
  const pending = readCodes()[phone]
  if (!pending || pending.expiresAt < Date.now()) return null
  return pending.code
}

/* ------------------------------ 登录 / 注册 ------------------------------ */

export function loginWithPhone(phoneInput: string, codeInput: string, nickname?: string): LoginResult {
  const phone = normalizePhone(phoneInput)
  if (!isValidPhone(phone)) return { ok: false, error: "请输入正确的 11 位手机号" }

  const codes = readCodes()
  const pending = codes[phone]
  if (!pending) return { ok: false, error: "请先获取验证码" }
  if (pending.expiresAt < Date.now()) {
    delete codes[phone]
    writeJson(CODES_KEY, codes)
    return { ok: false, error: "验证码已过期，请重新获取" }
  }
  if (pending.code !== codeInput.trim()) return { ok: false, error: "验证码不正确" }

  delete codes[phone]
  writeJson(CODES_KEY, codes)

  const now = Date.now()
  const accounts = listAccounts()
  const existing = accounts.find((a) => a.phone === phone)

  if (existing) {
    existing.lastLoginAt = now
    existing.updatedAt = now
    if (nickname && nickname.trim() && nickname.trim() !== existing.name) existing.name = nickname.trim()
    saveAccounts(accounts)
    writeJson(SESSION_KEY, existing.id)
    emit()
    return { ok: true, account: existing }
  }

  const account: Account = {
    id: nextAccountId(accounts),
    name: (nickname || "").trim() || `左西用户${phone.slice(-4)}`,
    phone,
    // 第一个手机号登录的账号作为主账号（管理员），后续加入的为普通成员
    role: accounts.length === 0 ? "owner" : "member",
    group: "未分组",
    createdAt: now,
    updatedAt: now,
    lastLoginAt: now,
  }
  saveAccounts([...accounts, account])
  writeJson(SESSION_KEY, account.id)
  emit()
  return { ok: true, account, isNew: true }
}

export function logoutAccount() {
  try { localStorage.removeItem(SESSION_KEY) } catch { /* ignore */ }
  emit()
}

export function switchAccount(id: string) {
  if (!listAccounts().some((a) => a.id === id)) return
  writeJson(SESSION_KEY, id)
  emit()
}

export function updateAccount(id: string, patch: Partial<Pick<Account, "name" | "group" | "role">>): Account | null {
  const accounts = listAccounts()
  const idx = accounts.findIndex((a) => a.id === id)
  if (idx < 0) return null
  accounts[idx] = { ...accounts[idx], ...patch, updatedAt: Date.now() }
  saveAccounts(accounts)
  emit()
  return accounts[idx]
}

export function addMember(input: { name: string; phone: string; group?: string; role?: AccountRole }): { ok: boolean; error?: string; account?: Account } {
  const phone = normalizePhone(input.phone)
  if (!isValidPhone(phone)) return { ok: false, error: "请输入正确的 11 位手机号" }
  const accounts = listAccounts()
  if (accounts.some((a) => a.phone === phone)) return { ok: false, error: "该手机号已在成员列表中" }
  const now = Date.now()
  const account: Account = {
    id: nextAccountId(accounts),
    name: input.name.trim() || `成员${phone.slice(-4)}`,
    phone,
    role: input.role || "member",
    group: input.group?.trim() || "未分组",
    createdAt: now,
    updatedAt: now,
    lastLoginAt: 0,
  }
  saveAccounts([...accounts, account])
  emit()
  return { ok: true, account }
}

export function removeMember(id: string): { ok: boolean; error?: string } {
  const accounts = listAccounts()
  const target = accounts.find((a) => a.id === id)
  if (!target) return { ok: false, error: "成员不存在" }
  if (target.role === "owner") return { ok: false, error: "主账号不可删除" }
  saveAccounts(accounts.filter((a) => a.id !== id))
  if (readJson<string | null>(SESSION_KEY, null) === id) logoutAccount()
  else emit()
  return { ok: true }
}

/* ------------------------------ React 订阅 ------------------------------ */

export function subscribeAccount(cb: () => void): () => void {
  const handler = () => cb()
  window.addEventListener("account-updated", handler)
  window.addEventListener("storage", handler)
  return () => {
    window.removeEventListener("account-updated", handler)
    window.removeEventListener("storage", handler)
  }
}

export function formatAccountTime(ts?: number): string {
  if (!ts) return "—"
  const d = new Date(ts)
  const two = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}
