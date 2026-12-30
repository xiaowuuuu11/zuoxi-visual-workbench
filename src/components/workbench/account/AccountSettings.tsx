import { useMemo, useState } from "react"
import { Crown, LogOut, Pencil, Plus, ShieldCheck, Trash2, UserRound } from "lucide-react"
import { cn } from "@/lib/utils"
import { useAccount } from "@/hooks/useAccount"
import {
  addMember,
  formatAccountTime,
  logoutAccount,
  maskPhone,
  removeMember,
  surnameOf,
  updateAccount,
} from "@/lib/account"
import { readUsageLog, summarizeUsage } from "@/lib/usageLog"
import { formatCredits } from "@/lib/credits"
import { ImageSaveSettings } from "@/components/workbench/common/ImageSaveSettings"
import { StorageSettingsCard } from "@/components/workbench/common/StorageManage"
import { RhAccountCard } from "@/components/workbench/account/RhAccountCard"
import { WB_BTN_PRIMARY, WB_BTN_SECONDARY, WorkbenchDialog } from "@/components/workbench/common/WorkbenchDialog"

/**
 * 账号管理：本机账号资料卡 + 成员管理表。
 * 结构对齐参考站（资料卡 + 成员管理表格），配色沿用工作台米色系。
 */
export function AccountSettings() {
  const { account, accounts } = useAccount()
  const [editOpen, setEditOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [name, setName] = useState(account?.name || "")
  const [group, setGroup] = useState(account?.group || "未分组")
  const [newMember, setNewMember] = useState({ name: "", phone: "", group: "未分组" })
  const [addError, setAddError] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)

  const summary = useMemo(() => summarizeUsage(readUsageLog()), [])

  if (!account) {
    return (
      <div className="rounded-2xl border border-[#ECEBE4] bg-white p-8 text-center text-[12px] text-muted-foreground">
        尚未登录，请重新登录后查看账号信息
      </div>
    )
  }

  const isOwner = account.role === "owner"

  const openEdit = () => {
    setName(account.name)
    setGroup(account.group)
    setEditOpen(true)
  }

  const saveEdit = () => {
    updateAccount(account.id, { name: name.trim() || account.name, group: group.trim() || "未分组" })
    setEditOpen(false)
  }

  const submitAdd = () => {
    setAddError(null)
    const res = addMember({ ...newMember })
    if (!res.ok) {
      setAddError(res.error || "添加失败")
      return
    }
    setAddOpen(false)
    setNewMember({ name: "", phone: "", group: "未分组" })
  }

  const handleRemove = (id: string) => {
    const res = removeMember(id)
    setListError(res.ok ? null : res.error || "删除失败")
  }

  return (
    <div className="space-y-4">
      {/* RunningHub 账号绑定与余额 */}
      <RhAccountCard />

      {/* 资料卡 */}
      <section className="rounded-2xl border border-[#ECEBE4] bg-white px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#F3E7CF] text-[20px] font-semibold text-[#8A6B33] ring-1 ring-[#E8D9BC]">
              {surnameOf(account.name)}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[17px] font-semibold tracking-tight text-foreground">{account.name}</span>
                <span className="rounded-full border border-[#E8D9BC] bg-[#FBF6EC] px-2 py-[1px] text-[10px] font-medium text-[#8A6B33]">
                  {isOwner ? "主账号 · 管理员" : "子账号 · 成员"}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">
                {maskPhone(account.phone)} · 按权限范围查看账号与分组
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5">
            <div className="text-right">
              <div className="text-[10px] text-muted-foreground">累计成片</div>
              <div className="text-[15px] font-semibold tabular-nums text-foreground">{summary.imageCount} 张</div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-muted-foreground">累计消耗</div>
              <div className="text-[15px] font-semibold tabular-nums text-foreground">{formatCredits(summary.totalAmount)}</div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={openEdit}
                className="flex h-8 items-center gap-1.5 rounded-lg border border-[#E3E7EE] bg-white px-2.5 text-[12px] text-foreground/80 transition-colors hover:border-[#C79A4B] hover:text-[#8A6B33]"
              >
                <Pencil className="h-3.5 w-3.5" /> 编辑资料
              </button>
              <button
                type="button"
                onClick={() => logoutAccount()}
                className="flex h-8 items-center gap-1.5 rounded-lg border border-[#E3E7EE] bg-white px-2.5 text-[12px] text-muted-foreground transition-colors hover:border-destructive/40 hover:text-destructive"
              >
                <LogOut className="h-3.5 w-3.5" /> 退出登录
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 下载与保存偏好 */}
      <ImageSaveSettings />

      {/* 本地图片存储：旧参考图自动压缩略图 / 清理入口 */}
      <StorageSettingsCard />

      {/* 成员管理 */}
      <section className="rounded-2xl border border-[#ECEBE4] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0EFE9] px-5 py-3">
          <div className="flex items-baseline gap-2">
            <h2 className="border-b-2 border-[#C79A4B] pb-0.5 text-[13px] font-semibold text-foreground">成员管理</h2>
            <span className="text-[11px] text-muted-foreground">共 {accounts.length} 个账号</span>
          </div>
          <div className="flex items-center gap-2">
            {listError && <span className="text-[11px] text-destructive">{listError}</span>}
            <button
              type="button"
              disabled={!isOwner}
              onClick={() => { setAddError(null); setAddOpen(true) }}
              title={isOwner ? "添加成员" : "仅主账号可添加成员"}
              className="flex h-8 items-center gap-1.5 rounded-lg bg-[#B98A3E] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[#A6792F] disabled:cursor-not-allowed disabled:bg-[#E4DFD3]"
            >
              <Plus className="h-3.5 w-3.5" /> 添加成员
            </button>
          </div>
        </div>

        <div className="overflow-x-auto px-1">
          <table className="w-full min-w-[820px] text-[12px]">
            <thead>
              <tr className="text-[11px] text-muted-foreground">
                <th className="px-4 py-2.5 text-left font-medium">用户ID</th>
                <th className="px-4 py-2.5 text-left font-medium">昵称</th>
                <th className="px-4 py-2.5 text-left font-medium">手机号</th>
                <th className="px-4 py-2.5 text-left font-medium">分组</th>
                <th className="px-4 py-2.5 text-left font-medium">修改时间</th>
                <th className="px-4 py-2.5 text-left font-medium">最近登录</th>
                <th className="px-4 py-2.5 text-left font-medium">用户身份</th>
                <th className="px-4 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => {
                const isSelf = a.id === account.id
                return (
                  <tr key={a.id} className={cn("border-t border-[#F4F3EE]", isSelf && "bg-[#FDFAF4]")}>
                    <td className="px-4 py-2.5 tabular-nums text-foreground/80">{a.id}</td>
                    <td className="px-4 py-2.5">
                      <span className="inline-flex items-center gap-1.5 text-foreground">
                        {a.name}
                        {isSelf && <span className="rounded bg-[#F3E7CF] px-1 py-[1px] text-[9px] text-[#8A6B33]">我</span>}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-foreground/80">{maskPhone(a.phone)}</td>
                    <td className="px-4 py-2.5 text-foreground/70">{a.group}</td>
                    <td className="px-4 py-2.5 tabular-nums text-foreground/70">{formatAccountTime(a.updatedAt)}</td>
                    <td className="px-4 py-2.5 tabular-nums text-foreground/70">
                      {a.lastLoginAt ? formatAccountTime(a.lastLoginAt) : "从未登录"}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-2 py-[1px] text-[10px]",
                        a.role === "owner"
                          ? "border-[#E8D9BC] bg-[#FBF6EC] text-[#8A6B33]"
                          : "border-[#E7E9ED] bg-[#F7F8FA] text-muted-foreground",
                      )}>
                        {a.role === "owner" ? <Crown className="h-2.5 w-2.5" /> : <UserRound className="h-2.5 w-2.5" />}
                        {a.role === "owner" ? "主账号" : "普通用户"}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {a.role === "owner" ? (
                        <span className="text-[11px] text-muted-foreground/60">主账号</span>
                      ) : (
                        <button
                          type="button"
                          disabled={!isOwner}
                          onClick={() => handleRemove(a.id)}
                          title={isOwner ? "移除成员" : "仅主账号可移除"}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Trash2 className="h-3 w-3" /> 移除
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <p className="flex items-center gap-1.5 border-t border-[#F4F3EE] px-5 py-2.5 text-[11px] text-muted-foreground">
          <ShieldCheck className="h-3 w-3" /> 账号数据保存在本机浏览器；同一手机号换设备登录需先接入云端账号服务
        </p>
      </section>

      {/* 编辑资料 */}
      <WorkbenchDialog
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="编辑资料"
        icon={<Pencil className="h-4 w-4" />}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setEditOpen(false)} className={WB_BTN_SECONDARY}>
              取消
            </button>
            <button type="button" onClick={saveEdit} className={WB_BTN_PRIMARY}>
              保存
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted-foreground">昵称</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 12))}
              className="h-9 w-full rounded-lg border border-[#E5E4DC] bg-white px-2.5 text-[12px] text-foreground outline-none focus:border-[#C79A4B] dark:border-border dark:bg-muted"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted-foreground">分组</span>
            <input
              value={group}
              onChange={(e) => setGroup(e.target.value.slice(0, 12))}
              className="h-9 w-full rounded-lg border border-[#E5E4DC] bg-white px-2.5 text-[12px] text-foreground outline-none focus:border-[#C79A4B] dark:border-border dark:bg-muted"
            />
          </label>
          <p className="text-[10px] leading-relaxed text-muted-foreground">昵称会显示在历史记录的「账户」一栏，头像取昵称首字。</p>
        </div>
      </WorkbenchDialog>

      {/* 添加成员 */}
      <WorkbenchDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="添加成员"
        icon={<UserRound className="h-4 w-4" />}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setAddOpen(false)} className={WB_BTN_SECONDARY}>
              取消
            </button>
            <button type="button" onClick={submitAdd} className={WB_BTN_PRIMARY}>
              添加
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted-foreground">昵称</span>
            <input
              value={newMember.name}
              onChange={(e) => setNewMember((s) => ({ ...s, name: e.target.value.slice(0, 12) }))}
              placeholder="成员显示名"
              className="h-9 w-full rounded-lg border border-[#E5E4DC] bg-white px-2.5 text-[12px] text-foreground outline-none placeholder:text-muted-foreground/70 focus:border-[#C79A4B] dark:border-border dark:bg-muted"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted-foreground">手机号</span>
            <input
              value={newMember.phone}
              onChange={(e) => setNewMember((s) => ({ ...s, phone: e.target.value.replace(/\D/g, "").slice(0, 11) }))}
              inputMode="numeric"
              placeholder="11 位手机号"
              className="h-9 w-full rounded-lg border border-[#E5E4DC] bg-white px-2.5 text-[12px] tabular-nums text-foreground outline-none placeholder:text-muted-foreground/70 focus:border-[#C79A4B] dark:border-border dark:bg-muted"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted-foreground">分组</span>
            <input
              value={newMember.group}
              onChange={(e) => setNewMember((s) => ({ ...s, group: e.target.value.slice(0, 12) }))}
              className="h-9 w-full rounded-lg border border-[#E5E4DC] bg-white px-2.5 text-[12px] text-foreground outline-none focus:border-[#C79A4B] dark:border-border dark:bg-muted"
            />
          </label>
          <p className="text-[10px] leading-relaxed text-muted-foreground">成员用该手机号验证码登录后即可进入工作台。</p>
          {addError && <p className="text-[11px] text-destructive">{addError}</p>}
        </div>
      </WorkbenchDialog>
    </div>
  )
}
